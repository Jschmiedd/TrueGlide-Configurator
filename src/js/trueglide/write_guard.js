// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide (audit du 06/11/2026) : protection de la configuration de la vraie carte quand la carte hors ligne ou
// Studio lui envoient des réglages.
//  - avant toute écriture : « diff all » de la carte, enregistré dans un fichier sur l'ordinateur (restauration :
//    coller ce fichier dans l'onglet CLI, puis « save ») ;
//  - comparaison avec la récolte : la carte a-t-elle été changée depuis ?
//  - après « save » : attente de la reconnexion, puis nouveau « diff all » ; une configuration perdue (coupure
//    pendant l'enregistrement, carte revenue aux réglages d'usine) est signalée avec le fichier de sauvegarde.

import semver from "semver";
import { timeStamp } from "./horodatage.js";
import {
    send,
    saveAndReconnect,
    isMspCliSupported,
    MIN_FC_VERSION_FOR_MSP_CLI,
} from "../../composables/useMspCliSession";
import { getConnectionState, State } from "../connection_state";
import { isUsableDiff } from "./studio_tab.js";
import { useFlightControllerStore } from "../../stores/fc";
import { useConnectionStore } from "../../stores/connection";
import { OFFLINE_PATH } from "../protocols/OfflineBoardSerial.js";
import { uptimeSeconds } from "./clean_boot";
import { boardIdentity } from "./offline/identity.js";

// Lignes de réglage d'un « diff all », comparables d'une lecture à l'autre (sans commentaires ni lignes d'identité).
export function settingLines(lines) {
    return (lines ?? [])
        .map((l) => String(l).trim())
        .filter(
            (l) =>
                l &&
                !l.startsWith("#") &&
                !/^(batch|defaults|save|board_name|manufacturer_id|mcu_id|signature|diff|dump|version)\b/i.test(l),
        );
}

// Différences entre deux « diff all » : lignes disparues et lignes nouvelles.
export function compareDiffs(before, after) {
    const a = new Set(settingLines(before));
    const b = new Set(settingLines(after));
    return { missing: [...a].filter((l) => !b.has(l)), added: [...b].filter((l) => !a.has(l)) };
}

// TrueGlide (audit du 29/12, point 4) : comparaison profil par profil. Chaque réglage est rangé sous la section où il
// est écrit (profile N, rateprofile N…) ; les profils choisis à la fin (« restore original profile selection ») sont
// comparés aussi. « set p_roll = 50 » du profil 1 au lieu du profil 0 est un écart.
const SECTION = /^(profile|rateprofile|battery_profile|osd_profile)\s+(\d+)$/i;
function sectionKeys(lines) {
    const keys = new Set();
    const selected = {};
    let section = "master";
    for (const l of settingLines(lines)) {
        const h = l.match(SECTION);
        if (h) {
            section = `${h[1].toLowerCase()} ${Number(h[2])}`;
            selected[h[1].toLowerCase()] = Number(h[2]);
            continue;
        }
        keys.add(`${section} | ${l}`);
    }
    for (const [kind, n] of Object.entries(selected)) {
        keys.add(`choisi | ${kind} ${n}`);
    }
    return keys;
}

export function compareDiffsByProfile(before, after) {
    const a = sectionKeys(before);
    const b = sectionKeys(after);
    return { missing: [...a].filter((k) => !b.has(k)), added: [...b].filter((k) => !a.has(k)) };
}

// Configuration perdue après l'enregistrement : la lecture n'est pas utilisable, ou les réglages de la sauvegarde que
// l'envoi ne change pas ont disparu (carte revenue aux réglages d'usine). TrueGlide (29/12/2026, défaut 4) : plus de
// seuil de 10 lignes : une seule ligne non touchée par l'envoi suffit à juger ; la plupart disparues = perdue.
export function looksLost(backup, after, commands = [], touched = []) {
    if (!isUsableDiff(after)) {
        return true;
    }
    const setName = (l) => l.match(/^set\s+(\w+)\s*=/i)?.[1].toLowerCase() ?? null;
    const head = (l) => l.split(/\s+/)[0].toLowerCase();
    const sent = (commands ?? []).map((c) => String(c).trim());
    const sentNames = new Set(sent.map(setName).filter(Boolean));
    const sentHeads = new Set(sent.filter((c) => !setName(c)).map(head));
    // touched : réglages changés par les écritures d'onglet (règles de TAB_WRITE_SETTINGS, en texte)
    const tabRules = (touched ?? []).map((r) => new RegExp(r, "i"));
    const kept = settingLines(backup).filter((l) => {
        const name = setName(l);
        if (tabRules.some((r) => r.test(l))) {
            return false;
        }
        return name ? !sentNames.has(name) : !sentHeads.has(head(l));
    });
    if (!kept.length) {
        return false;
    }
    const now = new Set(settingLines(after).map((l) => l.toLowerCase()));
    const still = kept.filter((l) => now.has(l.toLowerCase())).length;
    return still === 0 || still < kept.length / 2;
}

export function backupFileName(label, date = new Date()) {
    return `${String(label || "carte").replace(/[^A-Za-z0-9_-]+/g, "_")}_sauvegarde_avant_envoi_${timeStamp(date)}.txt`;
}

function download(name, lines) {
    if (typeof document === "undefined") {
        return;
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([`${lines.join("\n")}\n`], { type: "text/plain" }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// TrueGlide (audit du 29/12, défaut 12 b) : sauvegardes lues sur la carte par backupBeforeWrite, en mémoire du logiciel.
// Seules celles-ci peuvent être remises (étalonnages compris) : jamais une copie du navigateur, un fichier carte ou des
// écritures hors ligne.
const readFromBoard = new WeakSet();
export function isBoardBackup(backup) {
    return Boolean(backup) && typeof backup === "object" && readFromBoard.has(backup);
}
// dernière sauvegarde lue sur chaque carte (numéro unique), en mémoire du logiciel seulement : pour proposer la remise
// aussi après une relecture faite à une connexion suivante (audit du protocole ed035187) ; perdue si la page est
// rechargée (la remise n'est alors pas proposée, le fichier reste la sauvegarde)
const lastBackupByUid = new Map();
export function boardBackupFor(uid, file) {
    const b = uid ? lastBackupByUid.get(uid) : null;
    return b && b.file === file ? b : null;
}

// « diff all » de la carte branchée, enregistré sur l'ordinateur. { ok, lines, file } ou { ok: false, reason }.
/** Le logiciel est-il connecté à la carte hors ligne (récoltée ou simulée) ? */
export function offlineBoardOpen() {
    return useConnectionStore().connectedTo === OFFLINE_PATH;
}

export async function backupBeforeWrite(label) {
    if (!isMspCliSupported()) {
        return {
            ok: false,
            reason: `firmware trop ancien (il faut ${MIN_FC_VERSION_FOR_MSP_CLI} ou plus récent, ou TRUEGLIDE)`,
        };
    }
    let lines;
    try {
        lines = await send("diff all", { timeoutMs: 20000 });
    } catch (e) {
        return { ok: false, reason: String(e?.message ?? e) };
    }
    if (!isUsableDiff(lines)) {
        return { ok: false, reason: "diff all illisible" };
    }
    // (contre-audit de 4ba9f86f, G6) carte hors ligne : ce « diff all » n'est pas celui de la vraie carte : ni fichier, ni
    // rangé parmi les sauvegardes, jamais proposé à la remise
    if (offlineBoardOpen()) {
        return { ok: true, lines, file: "", offline: true };
    }
    const date = new Date();
    const file = backupFileName(label, date);
    // aussi gardée dans le navigateur : le téléchargement peut être bloqué sans que le logiciel le sache
    keepBackup(file, lines);
    download(file, lines);
    // date et carte de la sauvegarde : pour la remettre sur la même carte seulement (défaut 12), en mémoire du logiciel
    const backup = {
        ok: true,
        lines,
        file,
        date: date.toISOString(),
        identity: boardIdentity(useFlightControllerStore().config ?? {}),
    };
    readFromBoard.add(backup);
    if (backup.identity.uid) {
        lastBackupByUid.set(backup.identity.uid, backup);
    }
    return backup;
}

// Sauvegardes avant envoi gardées dans le navigateur (les 10 dernières, et toujours la dernière de chaque carte), téléchargeables depuis le Tableau de bord.
const BACKUPS_KEY = "trueglide-sauvegardes-avant-envoi";
export const MAX_KEPT_BACKUPS = 10;

export function keptBackups(storage = globalThis.localStorage) {
    try {
        const list = JSON.parse(storage?.getItem(BACKUPS_KEY) ?? "[]");
        return Array.isArray(list) ? list.filter((b) => b && typeof b.file === "string" && Array.isArray(b.lines)) : [];
    } catch {
        return [];
    }
}

// carte d'une sauvegarde : son numéro unique (« mcu_id » du « diff all »), sinon son nom de fichier sans la date
const boardOfBackup = (b) =>
    b.lines.map(String).find((l) => /^mcu_id\s+\S/i.test(l)) ?? b.file.replace(/[-\d]+\.txt$/, "");

// TrueGlide (01/01/2027) : liste (la plus récente d'abord) sans la plus ancienne sauvegarde en trop. La dernière de chaque
// carte n'est jamais enlevée à cause d'une autre carte ; null s'il n'y a rien à enlever
function withoutOldest(list) {
    for (let i = list.length - 1; i > 0; i--) {
        if (list.slice(0, i).some((b) => boardOfBackup(b) === boardOfBackup(list[i]))) {
            return list.filter((_, k) => k !== i);
        }
    }
    return null;
}

export function keepBackup(file, lines, storage = globalThis.localStorage) {
    let list = [{ file, date: new Date().toISOString(), lines }, ...keptBackups(storage)];
    while (list && list.length > MAX_KEPT_BACKUPS) {
        const fewer = withoutOldest(list);
        if (!fewer) {
            break;
        }
        list = fewer;
    }
    while (list) {
        try {
            storage?.setItem(BACKUPS_KEY, JSON.stringify(list));
            return;
        } catch {
            // stockage plein : sans la plus ancienne en trop ; sinon la liste d'avant reste, et le fichier téléchargé est
            // la sauvegarde
            list = withoutOldest(list);
        }
    }
}

export function downloadKeptBackup(backup) {
    download(backup.file, backup.lines);
}

// TrueGlide (audit du 06/11/2026, mineur) : power_guard_current de 1 à 9 A limite les gaz presque tout de suite :
// le drone ne peut plus voler (valeur des essais au banc, 2 A). 0 = arrêt. Renvoie la valeur basse trouvée, sinon null.
export const LOW_CURRENT_LIMIT_A = 10;
export function lowCurrentLimit(commands) {
    for (const command of commands ?? []) {
        const m = String(command)
            .trim()
            .match(/^set\s+power_guard_current\s*=\s*(\d+)\s*$/i);
        if (m && Number(m[1]) > 0 && Number(m[1]) < LOW_CURRENT_LIMIT_A) {
            return Number(m[1]);
        }
    }
    return null;
}

// Commandes à risque (moteurs, mélangeur, ressources, failsafe, armement, orientation) avec leur valeur avant
// (lue dans la sauvegarde) : [{ command, before }]. Contre-audit N4.
const RISKY_SET =
    /^set\s+(failsafe_\w+|yaw_motors_reversed|motor_output_reordering|3d_\w+|motor_pwm_protocol|motor_pwm_rate|dshot_bidir|align_board_\w+|small_angle|runaway_takeoff_\w+|mixer_type|min_command|max_throttle|dshot_idle_value|motor_idle|motor_output_limit|gyro_\w*sensor_align\w*|gyro_\d+_align_\w+|gyro_offset_yaw|align_mag|mag_align_\w+|ap_rx_loss_policy|serialrx_\w+|\w+_uart)\s*=/i;
// TrueGlide (contre-audit de b6528127, D1) : noms réels du « dump all » TRUEGLIDE / Betaflight 2025.12-2026.12 : le
// ralenti DShot est motor_idle (dshot_idle_value n'existe plus, gardé pour les anciens firmwares) ; orientation du
// gyro (gyro_1_sensor_align, gyro_1_align_roll…, gyro_offset_yaw) et du compas (align_mag, mag_align_*) ; fréquence et DShot
// bidirectionnel des moteurs ; limite des moteurs.
// TrueGlide (audit du 07/11/2026, F5) : aussi l'arrêt moteur (MOTOR_STOP) et les ports série (port du récepteur).
// Firmware 2026.12 : les ports sont des réglages par fonction (rx_uart, msp_1_uart…), dans RISKY_SET (15/12/2026).
// TrueGlide (28/12/2026) : aussi le protocole du récepteur (serialrx_provider, serialrx_inverted…).
const RISKY_LINE = /^(mixer|mmix|smix|resource|timer|dma|map|aux|rxfail|serial)\b|^feature\s+-?(3D|MOTOR_STOP)\b/i;

// TrueGlide (audit indépendant du 07/11/2026 ; 29/12/2026, défaut 10) : PID. Chaque PID changé est dans la question
// des réglages à risque, avec sa valeur d'avant (avant : seulement plus de 50 % d'écart ou au-delà de 150).
const PID_SET = /^set\s+((?:p|i|d|f|d_max)_(?:roll|pitch|yaw)|pidsum_limit(?:_yaw)?)\s*=\s*(-?\d+)/i;
// Valeurs par défaut du firmware (src/main/flight/pid.h, Betaflight 2026.6.2 / TRUEGLIDE) : un PID resté à sa valeur
// par défaut n'apparaît pas dans le diff all ; il est alors comparé à cette valeur (audit du 07/11/2026).
export const PID_DEFAULTS = {
    p_roll: 45,
    i_roll: 80,
    d_roll: 30,
    f_roll: 120,
    d_max_roll: 40,
    p_pitch: 47,
    i_pitch: 84,
    d_pitch: 34,
    f_pitch: 125,
    d_max_pitch: 46,
    p_yaw: 45,
    i_yaw: 80,
    d_yaw: 0,
    f_yaw: 120,
    d_max_yaw: 0,
    pidsum_limit: 500,
    pidsum_limit_yaw: 400,
};
// TrueGlide (29/11/2026, audit) : les PID sont propres à chaque profil. Lignes de la sauvegarde (diff all) du profil
// PID « profile N » seulement ; profil null : toutes les lignes (ancien comportement).
const PROFILE_HEADER = /^(profile|rateprofile|battery_profile|osd_profile)\s+(\d+)$/i;
function profileSectionLines(before, profile) {
    if (!Number.isInteger(profile)) {
        return before;
    }
    const out = [];
    let inside = false;
    for (const l of before) {
        const h = l.match(PROFILE_HEADER);
        if (h) {
            inside = h[1].toLowerCase() === "profile" && Number(h[2]) === profile;
            continue;
        }
        if (inside) {
            out.push(l);
        }
    }
    return out;
}
// profil PID actif d'après la sauvegarde : la dernière ligne « profile N » (« restore original profile selection »)
export function activePidProfile(before) {
    let active = null;
    for (const l of before) {
        const h = l.match(PROFILE_HEADER);
        if (h && h[1].toLowerCase() === "profile") {
            active = Number(h[2]);
        }
    }
    return active;
}
// valeur d'avant d'un PID : la ligne de la sauvegarde (dans le profil donné) ; absente (valeur par défaut), la valeur
// du « dump all » récolté sur cette carte (audit du 29/12, point 3) ; sinon la valeur par défaut écrite ici
function pidBefore(name, before, profile = null, dump = null) {
    const find = (lines) => lines.find((l) => new RegExp(`^set\\s+${name}\\s*=`, "i").test(l)) ?? null;
    const line = find(profileSectionLines(before, profile));
    if (line) {
        return { line, value: Number(line.split("=")[1]) };
    }
    if (Array.isArray(dump) && dump.length) {
        const fromDump = find(profileSectionLines(settingLines(dump), profile));
        if (fromDump) {
            return {
                line: `${fromDump} (valeur par défaut, lue sur la carte)`,
                value: Number(fromDump.split("=")[1]),
            };
        }
    }
    const def = PID_DEFAULTS[name];
    return def === undefined
        ? { line: null, value: NaN }
        : { line: `set ${name} = ${def} (valeur par défaut)`, value: def };
}
// valeur d'avant inconnue : changé (la question le montre)
export function pidChanged(before, after) {
    return Number.isFinite(after) && after !== before;
}

// MSP_SET_PID (onglet PID, carte hors ligne) : 3 octets P, I, D par axe (roulis, tangage, lacet). Comparé aux
// « set p_/i_/d_<axe> » de la sauvegarde ; même règle que les commandes CLI.
export function pidMspRisky(bytes, backupLines, profile = null, dump = null) {
    const before = settingLines(backupLines);
    const inProfile = Number.isInteger(profile) ? profile : activePidProfile(before);
    const axes = ["roll", "pitch", "yaw"];
    const terms = ["p", "i", "d"];
    const out = [];
    axes.forEach((axis, a) => {
        terms.forEach((t, k) => {
            const value = bytes?.[a * 3 + k];
            if (!Number.isFinite(value)) {
                return;
            }
            const name = `${t}_${axis}`;
            const b = pidBefore(name, before, inProfile, dump);
            if (pidChanged(b.value, value)) {
                out.push({ command: `set ${name} = ${value} (onglet PID)`, before: b.line });
            }
        });
    });
    return out;
}

// MSP_SET_PID_ADVANCED (onglet PID) : feedforward (F) et D max de chaque axe, PID par PID (audit du 29/12, point 3).
// Place des octets : src/js/msp/MSPHelper.ts (MSP_SET_PID_ADVANCED) : F roulis, tangage, lacet sur 2 octets aux
// octets 32, 34, 36 ; D max aux octets 39, 40, 41.
export function pidAdvancedMspRisky(bytes, backupLines, profile = null, dump = null) {
    const before = settingLines(backupLines);
    const inProfile = Number.isInteger(profile) ? profile : activePidProfile(before);
    const u16 = (i) =>
        Number.isFinite(bytes?.[i]) && Number.isFinite(bytes?.[i + 1]) ? bytes[i] | (bytes[i + 1] << 8) : NaN;
    const u8 = (i) => (Number.isFinite(bytes?.[i]) ? bytes[i] : NaN);
    const values = {
        f_roll: u16(32),
        f_pitch: u16(34),
        f_yaw: u16(36),
        d_max_roll: u8(39),
        d_max_pitch: u8(40),
        d_max_yaw: u8(41),
    };
    const out = [];
    for (const [name, value] of Object.entries(values)) {
        if (!Number.isFinite(value)) {
            continue;
        }
        const b = pidBefore(name, before, inProfile, dump);
        if (pidChanged(b.value, value)) {
            out.push({ command: `set ${name} = ${value} (onglet PID)`, before: b.line });
        }
    }
    return out;
}

// Lignes de la sauvegarde qui comptent pour ce profil PID : tout sauf les sections des autres profils PID (profil
// inconnu : toutes).
function linesForProfile(before, profile) {
    if (!Number.isInteger(profile)) {
        return before;
    }
    let other = false;
    return before.filter((l) => {
        const h = l.match(PROFILE_HEADER);
        if (h) {
            other = h[1].toLowerCase() === "profile" && Number(h[2]) !== profile;
        }
        return !other;
    });
}

// sameAsTabs (contre-audit de 0829b0a1, E4) : envoi hors ligne : un réglage qui pose la question depuis un onglet
// (TAB_WRITE_SETTINGS) la pose aussi depuis le CLI. Les onglets carte branchée gardent leur liste.
export function riskyChanges(commands, backupLines, startProfile = null, dump = null, { sameAsTabs = false } = {}) {
    const before = settingLines(backupLines);
    const out = [];
    // profil PID où vont les « set » suivants : celui de départ (actif), puis chaque « profile N » de la liste
    let profile = Number.isInteger(startProfile) ? startProfile : activePidProfile(before);
    for (const command of commands ?? []) {
        const c = String(command).trim();
        const sw = c.match(/^profile\s+(\d+)$/i);
        if (sw) {
            profile = Number(sw[1]);
            continue;
        }
        let previous = null;
        const set = c.match(/^set\s+(\w+)\s*=/i);
        const pid = c.match(PID_SET);
        const likeTab = sameAsTabs && Object.values(TAB_WRITE_SETTINGS).some((rule) => rule.test(c));
        if (pid) {
            const b = pidBefore(pid[1].toLowerCase(), before, profile, dump);
            previous = b.line;
            if (!pidChanged(b.value, Number(pid[2]))) {
                continue;
            }
        } else if (set && (likeTab || RISKY_SET.test(c) || lowCurrentLimit([c]) !== null)) {
            const name = set[1].toLowerCase();
            // la valeur d'un autre profil ne compte pas (elle cacherait la question si elle est égale)
            previous =
                linesForProfile(before, profile).find((l) => new RegExp(`^set\\s+${name}\\s*=`, "i").test(l)) ?? null;
        } else if (likeTab || RISKY_LINE.test(c)) {
            const words = c.split(/\s+/);
            // même réglage : « resource MOTOR 1 », « aux 0 », « mmix 0 », « rxfail 3 », « mixer », « feature 3D »
            const key = /^(resource|timer|dma)$/i.test(words[0])
                ? words.slice(0, 3)
                : /^(mixer|map|feature)$/i.test(words[0])
                  ? words.slice(0, 1)
                  : words.slice(0, 2);
            const prefix = key.join(" ").toLowerCase();
            const featureName = (words[1] ?? "").replace(/^-/, "");
            previous = /^feature$/i.test(words[0])
                ? before.filter((l) => new RegExp(`^feature\\s+-?${featureName}\\b`, "i").test(l)).join(" · ") || null
                : (before.find((l) => l.toLowerCase() === prefix || l.toLowerCase().startsWith(`${prefix} `)) ?? null);
        } else {
            continue;
        }
        if (previous !== c) {
            out.push({ command: c, before: previous });
        }
    }
    return out;
}

// Réglages envoyés relus après l'enregistrement : chaque « set x = v » hors changement de profil est relu par
// « get x » ; les autres lignes sont cherchées dans le « diff all » relu, puis dans le « dump all » (valeurs d'usine).
// { checked, mismatches, unchecked, unanswered } ; unanswered : parmi les non relues, celles où la carte n'a pas répondu
// (une nouvelle relecture peut les contrôler ; les autres, jamais).
export async function verifySent(commands, afterDiff, getFn = (c) => send(c, { timeoutMs: 5000 }), afterDump = null) {
    // TrueGlide (22/11/2026) : chaque ligne du diff all est rattachée à son profil (comme withContext de delta.js), pour
    // retrouver un « set » de profil dans la section de ce même profil ; trouvé dans un autre profil = non relu.
    const profileLine = /^(profile|rateprofile|battery_profile|osd_profile)\s+\d+$/i;
    const after = new Set();
    let section = "";
    for (const l of settingLines(afterDiff).map((x) => x.toLowerCase())) {
        if (profileLine.test(l)) {
            section = l;
            continue;
        }
        after.add(l.startsWith("set ") ? `${section}\n${l}` : l);
    }
    // TrueGlide (11/12/2026) : les choix de profil (profile N, rateprofile N…) sont comptés à part ; chaque ligne envoyée
    // tombe ainsi dans un seul compte (contrôlée, non relue ou choix de profil) et la somme égale le nombre envoyé.
    // TrueGlide (14/12/2026, essai TG-2612-L3) : un même réglage envoyé plusieurs fois (dans le même profil) : seule la
    // dernière valeur compte, comme sur la carte ; les lignes d'avant sont comptées « remplacées », pas relues (avant :
    // « envoyé UART6, relu UART1 » à tort quand la dernière ligne remettait UART1).
    const list = (commands ?? []).map((command) => String(command).trim());
    const lastIndex = new Map();
    {
        let ctx = "";
        list.forEach((c, i) => {
            if (profileLine.test(c)) {
                ctx = c.toLowerCase().replace(/\s+/g, " ");
                return;
            }
            const set = c.match(/^set\s+(\w+)\s*=/i);
            if (set) {
                lastIndex.set(`${ctx}\n${set[1].toLowerCase()}`, i);
            }
        });
    }
    // « dump all » relu (s'il y en a un) : « profil\nnom » -> valeur
    const dumped = new Map();
    const dumpedLines = new Set();
    {
        let section = "";
        for (const l of settingLines(afterDump ?? [])) {
            if (profileLine.test(l)) {
                section = l.toLowerCase().replace(/\s+/g, " ");
                continue;
            }
            dumpedLines.add(l.toLowerCase());
            const m = l.match(/^set\s+(\w+)\s*=\s*(.*)$/i);
            if (m) {
                dumped.set(`${section}\n${m[1].toLowerCase()}`, m[2].trim());
            }
        }
    }
    // « dump all » liste « feature -X » pour toutes les fonctions, même allumées : X est éteinte si « feature X » n'y est pas
    const inDump = (line) => {
        const off = line.match(/^(feature|beeper|beacon)\s+-(.+)$/);
        return dumpedLines.has(line) && !(off && dumpedLines.has(`${off[1]} ${off[2]}`));
    };
    const result = { checked: 0, mismatches: [], unchecked: 0, unanswered: 0, profiles: 0, replaced: 0 };
    let inProfile = false;
    let profile = "";
    for (const [i, c] of list.entries()) {
        if (profileLine.test(c)) {
            inProfile = true;
            profile = c.toLowerCase().replace(/\s+/g, " ");
            result.profiles++;
            continue;
        }
        const set = c.match(/^set\s+(\w+)\s*=\s*(.*)$/i);
        if (set && lastIndex.get(`${profile}\n${set[1].toLowerCase()}`) !== i) {
            result.replaced++;
            continue;
        }
        if (set && !inProfile) {
            // juste après le redémarrage, le CLI peut ne pas répondre encore : jusqu'à 3 essais
            let reply = null;
            for (let essai = 0; essai < 3 && reply === null; essai++) {
                try {
                    reply = await getFn(`get ${set[1]}`);
                } catch {
                    reply = null;
                    await new Promise((r) => setTimeout(r, essai === 2 ? 0 : 1000));
                }
            }
            if (reply === null) {
                result.unchecked++;
                result.unanswered++;
                continue;
            }
            const line = (reply ?? []).map(String).find((l) => l.toLowerCase().startsWith(`${set[1].toLowerCase()} =`));
            const value = line ? line.slice(line.indexOf("=") + 1).trim() : null;
            result.checked++;
            if (value === null || value.toLowerCase() !== set[2].trim().toLowerCase()) {
                result.mismatches.push(`${set[1]} : envoyé ${set[2].trim()}, relu ${value ?? "?"}`);
            }
        } else if (set && after.has(`${profile}\n${`set ${set[1]} = ${set[2].trim()}`.toLowerCase()}`)) {
            result.checked++;
        } else if (set && dumped.has(`${profile}\n${set[1].toLowerCase()}`)) {
            // TrueGlide (29/12/2026, défaut 4) : réglage de profil revenu à sa valeur d'usine (absent du diff all) : relu
            // dans « dump all » (toutes les valeurs, profil par profil)
            const got = dumped.get(`${profile}\n${set[1].toLowerCase()}`);
            result.checked++;
            if (got.toLowerCase() !== set[2].trim().toLowerCase()) {
                result.mismatches.push(`${set[1]} (${profile}) : envoyé ${set[2].trim()}, relu ${got}`);
            }
        } else if (set && dumped.has(`\n${set[1].toLowerCase()}`)) {
            // TrueGlide (01/01/2027) : réglage général envoyé après un « profile N » : il n'est dans aucun profil
            const got = dumped.get(`\n${set[1].toLowerCase()}`);
            result.checked++;
            if (got.toLowerCase() !== set[2].trim().toLowerCase()) {
                result.mismatches.push(`${set[1]} : envoyé ${set[2].trim()}, relu ${got}`);
            }
        } else if (!set && (after.has(c.toLowerCase()) || inDump(c.toLowerCase()))) {
            result.checked++;
        } else {
            result.unchecked++;
            result.unanswered += dumpedLines.size ? 0 : 1;
        }
    }
    return result;
}

function waitFor(test, timeoutMs) {
    return new Promise((resolve) => {
        const t0 = Date.now();
        const tick = () => {
            if (test()) {
                resolve(true);
            } else if (Date.now() - t0 > timeoutMs) {
                resolve(false);
            } else {
                setTimeout(tick, 250);
            }
        };
        tick();
    });
}

// « save », reconnexion, puis vérification. { ok, verified, lost, after } ou { ok: false, reason: "save", error }.
export async function saveAndVerify(
    backupLines,
    { timeoutMs = 45000, commands = [], file = "", tabExpected = {}, touched = [], pending = true } = {},
) {
    // carte enregistrée : la relecture se fera à sa prochaine connexion si le logiciel ne la reconnecte pas tout seul
    const uid = boardIdentity(useFlightControllerStore().config ?? {}).uid;
    // lu avant « save » : la liaison peut se couper
    const offline = offlineBoardOpen();
    const savedAt = Date.now();
    const saved = await saveAndReconnect();
    // TrueGlide (30/12/2026) : carte hors ligne : rien n'a été envoyé à la vraie carte. Pas de relecture, et surtout pas de
    // relecture en attente : elle porterait le numéro de la VRAIE carte, comparée à sa connexion à des réglages jamais
    // envoyés, avec la remise d'une « sauvegarde » de la carte hors ligne
    if (offline) {
        return saved.ok
            ? { ok: true, verified: false, lost: false, offline: true }
            : { ok: false, reason: "save", uncertain: false, error: saved.error };
    }
    // TrueGlide (audit du 29/12, défaut 11) : « save » refusé par la carte (mot d'erreur) : rien n'est enregistré.
    // Pas de réponse à temps, ou liaison qui ne se coupe pas : la carte a PEUT-ÊTRE enregistré : incertain, relecture
    // gardée en attente pour la prochaine connexion
    const uncertain = (error) => {
        if (pending) {
            savePendingVerification({ uid, commands, backupLines, file, tabExpected, touched });
        }
        return { ok: false, reason: "save", uncertain: true, error };
    };
    if (!saved.ok) {
        const text = String(saved.error?.message ?? saved.error ?? "");
        return /###ERROR/i.test(text)
            ? { ok: false, reason: "save", uncertain: false, error: saved.error }
            : uncertain(saved.error);
    }
    const state = () => getConnectionState().state;
    // la carte redémarre : d'abord la déconnexion, puis la reconnexion
    const restarted = await waitFor(() => state() !== State.CONNECTED, 8000);
    // TrueGlide (audit du 07/11/2026, mineur) : liaison jamais coupée = la carte n'a pas redémarré, l'enregistrement
    // n'est pas confirmé (les changements peuvent n'être qu'en mémoire vive) : on le dit au lieu de relire
    if (!restarted) {
        return uncertain(
            "la carte n'a pas redémarré après « save » : enregistrement non confirmé, débrancher puis rebrancher et vérifier",
        );
    }
    // reconnexion, ou abandon de la reconnexion (logiciel revenu au repos pendant plusieurs secondes)
    let idleSince = null;
    await waitFor(() => {
        const s = state();
        if (s === State.IDLE || s === State.FAILED) {
            idleSince ??= Date.now();
        } else {
            idleSince = null;
        }
        return s === State.CONNECTED || (idleSince !== null && Date.now() - idleSince > 6000);
    }, timeoutMs);
    const back = state() === State.CONNECTED;
    if (!back) {
        // « Connexion automatique » coupée : Betaflight ne reconnecte pas après le redémarrage. La relecture attend
        // la prochaine connexion de cette carte (Tableau de bord).
        if (pending) {
            savePendingVerification({ uid, commands, backupLines, file, tabExpected, touched });
        }
        return { ok: true, verified: false, lost: false, pending: pending && Boolean(uid) };
    }
    // TrueGlide (01/01/2027) : une AUTRE carte branchée à la place pendant l'attente : elle n'est ni relue ni comparée.
    // La relecture attend la carte de cet envoi
    if (uid && boardIdentity(useFlightControllerStore().config ?? {}).uid !== uid) {
        if (pending) {
            savePendingVerification({ uid, commands, backupLines, file, tabExpected, touched });
        }
        return { ok: true, verified: false, lost: false, pending, otherBoard: true };
    }
    // la connexion vient de se faire : laisser le logiciel finir ses lectures avant d'ouvrir le CLI
    await new Promise((r) => setTimeout(r, 2000));
    // TrueGlide (contre-audit de 4ba9f86f, G8) : la carte a-t-elle vraiment redémarré ? L'état du logiciel ne le prouve pas
    // (il change dès la demande) : son temps de fonctionnement doit être plus court que le temps passé depuis « save »
    const up = uptimeSeconds(await send("status", { timeoutMs: 5000 }).catch(() => []));
    if (up !== null && up * 1000 > Date.now() - savedAt + 2000) {
        return uncertain(
            "la carte n'a pas redémarré après « save » : enregistrement non confirmé, débrancher puis rebrancher et vérifier",
        );
    }
    let after;
    try {
        after = await send("diff all", { timeoutMs: 20000 });
    } catch {
        if (pending) {
            savePendingVerification({ uid, commands, backupLines, file, tabExpected, touched });
        }
        return { ok: true, verified: false, lost: false, pending: pending && Boolean(uid) };
    }
    const lost = looksLost(backupLines, after, commands, touched);
    let check = { checked: 0, mismatches: [], unchecked: 0, profiles: 0, replaced: 0 };
    if (!lost && commands.length) {
        try {
            check = await verifySent(
                commands,
                after,
                undefined,
                await profileDump(commands, after, (c, o) => send(c, o)),
            );
        } catch {
            check = { checked: 0, mismatches: [], unchecked: commands.length, profiles: 0, replaced: 0 };
        }
    }
    return { ok: true, verified: true, lost, after, ...check };
}

// Codes MSP des onglets qui touchent les moteurs, le mélangeur, le failsafe, l'armement ou l'orientation.
export const RISKY_MSP_NAMES = [
    "MSP_SET_MIXER_CONFIG",
    "MSP_SET_MOTOR_CONFIG",
    "MSP_SET_MOTOR_3D_CONFIG",
    "MSP2_SET_MOTOR_OUTPUT_REORDERING",
    "MSP_SET_FAILSAFE_CONFIG",
    "MSP_SET_FEATURE_CONFIG",
    "MSP_SET_BOARD_ALIGNMENT_CONFIG",
    "MSP_SET_MODE_RANGE",
    "MSP_SET_ARMING_CONFIG",
    "MSP_SET_RX_MAP",
    "MSP_SET_RXFAIL_CONFIG",
    // TrueGlide (audit du 07/11/2026, F5) : protocole moteur, orientation du gyro, réglages PID avancés, trims
    "MSP_SET_ADVANCED_CONFIG",
    "MSP_SET_SENSOR_ALIGNMENT",
    "MSP_SET_PID_ADVANCED",
    // TrueGlide (29/12/2026, défaut 10) : curseurs de réglage simplifié (ils changent les PID)
    "MSP_SET_SIMPLIFIED_TUNING",
    "MSP_SET_ACC_TRIM",
    // TrueGlide (15/12/2026) : onglet Ports (port du récepteur, MSP…)
    "MSP_SET_CF_SERIAL_CONFIG",
    "MSP2_COMMON_SET_SERIAL_CONFIG",
    // TrueGlide (28/12/2026) : onglet Récepteur (protocole du récepteur)
    "MSP_SET_RX_CONFIG",
];

// TrueGlide (28/12/2026) : réglages du CLI touchés par chaque écriture d'onglet à risque, pour montrer la valeur d'avant
// (lignes de la sauvegarde) dans la question ; avant : seulement « voir la sauvegarde ». Noms du firmware 2026.12.
export const TAB_WRITE_SETTINGS = {
    MSP_SET_MIXER_CONFIG: /^set\s+(mixer_type|yaw_motors_reversed)\s*=|^mixer\s/i,
    MSP_SET_MOTOR_CONFIG: /^set\s+(min_command|max_throttle|motor_poles|motor_kv|dshot_bidir)\s*=/i,
    MSP_SET_MOTOR_3D_CONFIG: /^set\s+3d_\w+\s*=/i,
    MSP2_SET_MOTOR_OUTPUT_REORDERING: /^set\s+motor_output_reordering\s*=/i,
    MSP_SET_FAILSAFE_CONFIG: /^set\s+failsafe_\w+\s*=/i,
    MSP_SET_FEATURE_CONFIG: /^feature\s/i,
    MSP_SET_BOARD_ALIGNMENT_CONFIG: /^set\s+align_board_\w+\s*=/i,
    MSP_SET_MODE_RANGE: /^aux\s/i,
    MSP_SET_ARMING_CONFIG: /^set\s+(auto_disarm_delay|small_angle|gyro_cal_on_first_arm)\s*=/i,
    MSP_SET_RX_MAP: /^map\s/i,
    MSP_SET_RXFAIL_CONFIG: /^rxfail\s/i,
    MSP_SET_ADVANCED_CONFIG:
        /^set\s+(motor_pwm_protocol|motor_pwm_rate|motor_pwm_inversion|pid_process_denom|dshot_idle_value|motor_idle|dshot_bidir|use_unsynced_pwm|gyro_to_use|debug_mode)\s*=/i,
    MSP_SET_SENSOR_ALIGNMENT: /^set\s+(gyro_\w*align\w*|acc_align\w*|align_mag|mag_align_\w+)\s*=/i,
    MSP_SET_PID_ADVANCED:
        /^set\s+(f_(?:roll|pitch|yaw)|feedforward_\w+|iterm_\w+|anti_gravity_\w+|d_max_\w+|throttle_boost\w*|acro_trainer_\w+|angle_limit|horizon_\w+|tpa_\w+|vbat_sag_compensation|thrust_linear|motor_output_limit|auto_profile_cell_count|dyn_idle_\w+|launch_\w+|pidsum_limit\w*|yaw_lowpass_hz)\s*=/i,
    MSP_SET_SIMPLIFIED_TUNING: /^set\s+simplified_\w+\s*=/i,
    MSP_SET_ACC_TRIM: /^set\s+acc_trim_\w+\s*=/i,
    MSP_SET_CF_SERIAL_CONFIG: /^serial\s|^set\s+\w+_uart\s*=/i,
    MSP2_COMMON_SET_SERIAL_CONFIG: /^serial\s|^set\s+\w+_uart\s*=/i,
    MSP_SET_RX_CONFIG:
        /^set\s+(serialrx_\w+|rx_spi_\w+|rx_min_usec|rx_max_usec|rc_smoothing\w*|airmode_start_throttle_percent|rssi_channel|fpv_mix_degrees|mid_rc|spektrum_sat_bind)\s*=/i,
};
const TAB_BEFORE_MAX_LINES = 6;

// Valeur d'avant d'une écriture d'onglet à risque : ses lignes dans la sauvegarde (diff all). Aucune ligne trouvée :
// « onglet » (« comparer avec la sauvegarde »), jamais « valeur par défaut » : la liste des réglages d'un onglet peut
// être incomplète. Avec profile (profil PID de l'écriture), les lignes des autres profils PID sont laissées de côté.
export function tabWriteBefore(name, backupLines, profile = null) {
    const rule = TAB_WRITE_SETTINGS[name];
    if (!rule) {
        return "onglet";
    }
    let section = null;
    const lines = [];
    for (const raw of backupLines ?? []) {
        const l = String(raw).trim();
        const p = l.match(/^profile\s+(\d+)$/i);
        if (p) {
            section = Number(p[1]);
            continue;
        }
        if (/^(rateprofile|battery_profile)\s+\d+$/i.test(l)) {
            section = null;
            continue;
        }
        if (rule.test(l) && (profile === null || section === null || section === profile)) {
            lines.push(l);
        }
    }
    if (!lines.length) {
        return "onglet";
    }
    const shown = lines.slice(0, TAB_BEFORE_MAX_LINES).join(" ; ");
    return lines.length > TAB_BEFORE_MAX_LINES ? `${shown} ; …` : shown;
}

// TrueGlide (01/01/2027) : réglages qui ont leur propre phrase dans la question, parce que « touchent les moteurs… » est
// faux pour eux : le mode debug et le choix du gyroscope.
const OWN_TEXT = { gyro_to_use: "tfRiskyTouchesGyro", debug_mode: "tfRiskyTouchesDebug" };
const GYRO_TO_USE = ["FIRST", "SECOND", "BOTH"];
// Écritures d'onglet qui portent ces réglages : place dans la lecture de chaque octet écrit, et octets de la lecture qui
// sont ces réglages. null : autre format, pas comparé. gyro_to_use n'existe plus à partir de l'API 1.47.
const OWN_TEXT_WRITES = {
    MSP_SET_ADVANCED_CONFIG: (payload, old) => ({
        places: [...payload.keys()],
        settings: old ? { 10: "gyro_to_use", 18: "debug_mode" } : { 18: "debug_mode" },
    }),
    // la lecture a un octet en plus (gyroscopes détectés) avant gyro_to_use
    MSP_SET_SENSOR_ALIGNMENT: (payload, old) =>
        old && payload.length === 6 ? { places: [0, 1, 2, 4, 5, 6], settings: { 4: "gyro_to_use" } } : null,
};

// Écriture d'onglet qui change seulement ces réglages, comparée à la lecture de la vraie carte (current, octets) : les
// mêmes lignes que par le CLI, [{ command, before }]. null : autre chose change, rien ne change, ou comparaison
// impossible : la question reste alors celle de l'écriture entière.
export function tabWriteOwnText(name, payload, current, apiVersion, debugModes) {
    const format = OWN_TEXT_WRITES[name]?.(payload, semver.lt(apiVersion ?? "0.0.0", "1.47.0"));
    if (!format || !current || format.places.some((i) => current[i] === undefined)) {
        return null;
    }
    const out = [];
    for (const [i, place] of format.places.entries()) {
        if (payload[i] === current[place]) {
            continue;
        }
        const setting = format.settings[place];
        if (!setting) {
            return null;
        }
        const values = setting === "debug_mode" ? debugModes : GYRO_TO_USE;
        const line = (v) => `set ${setting} = ${values[v] ?? v}`;
        out.push({ command: line(payload[i]), before: line(current[place]) });
    }
    return out.length ? out : null;
}

// Texte de la confirmation des changements à risque (msg : (clé, [args]) -> texte).
export function riskyQuestion(risky, msg) {
    // before : ligne de la sauvegarde ; null : valeur par défaut ; "onglet" : réglage d'onglet (MSP), voir la sauvegarde
    const label = (b) => (b === null ? msg("tfRiskyDefault") : b === "onglet" ? msg("tfRiskyTabSetting") : b);
    const lines = risky.map((r) => `• ${r.command}\n   ${msg("tfRiskyBefore", [label(r.before)])}`).join("\n");
    const names = new Set(
        risky.map((r) =>
            String(r.command)
                .match(/^set\s+(\w+)\s*=/i)?.[1]
                .toLowerCase(),
        ),
    );
    if (names.size && [...names].every((n) => n in OWN_TEXT)) {
        const touches = Object.keys(OWN_TEXT).filter((n) => names.has(n));
        return msg("tfRiskyConfirmOwn", [touches.map((n) => msg(OWN_TEXT[n])).join("\n"), lines]);
    }
    return msg("tfRiskyConfirm", [lines]);
}

// Message du résultat après l'enregistrement (msg : (clé, [args]) -> texte).
export function verificationMessage(saved, file, msg) {
    if (saved.offline) {
        return msg("tfOfflinePreparedOnly");
    }
    if (saved.lost) {
        return msg("tfOfflineSentLost", [file]);
    }
    if (!saved.verified) {
        if (saved.pending && saved.otherBoard) {
            return msg("tfVerifyPendingOther", [file]);
        }
        return msg(saved.pending ? "tfVerifyPending" : "tfOfflineSentNotVerified", [file]);
    }
    if (saved.mismatches?.length) {
        return msg("tfVerifyMismatch", [saved.mismatches.length, saved.mismatches.slice(0, 5).join(" ; "), file]);
    }
    if (!saved.checked) {
        // réglages du CLI non relus (carte muette) : pas « en place » ; réglages d'onglets seulement : à vérifier à l'écran
        return saved.unchecked ? msg("tfVerifyNotRead", [saved.unchecked, file]) : msg("tfVerifyNone");
    }
    // choix de profil envoyés (profile N, rateprofile N, battery_profile N, osd_profile N) : normal, pas relus un par un
    // TrueGlide (14/12/2026) : lignes remplacées par une ligne suivante du même réglage (seule la dernière compte)
    const profiles =
        (saved.profiles ? msg("tfVerifyProfiles", [saved.profiles]) : "") +
        (saved.replaced ? msg("tfVerifyReplaced", [saved.replaced]) : "");
    return saved.unchecked
        ? msg("tfVerifyPartial", [saved.checked, saved.unchecked, profiles])
        : msg("tfVerifyAllOk", [saved.checked, profiles]);
}

// « dump all » relu seulement si l'envoi change un profil ou a une ligne absente du « diff all » relu (revenue à sa
// valeur d'usine) ; sinon null ; illisible : null (« non relu »).
async function profileDump(commands, after, sendFn) {
    const lines = new Set(settingLines(after).map((l) => l.toLowerCase()));
    const needed = (c) =>
        /^(profile|rateprofile|battery_profile|osd_profile)\s+\d+$/i.test(c) ||
        (!/^set\s/i.test(c) && !lines.has(c.toLowerCase()));
    if (!(commands ?? []).some((c) => needed(String(c).trim()))) {
        return null;
    }
    try {
        const lines = await sendFn("dump all", { timeoutMs: 30000 });
        return isUsableDiff(lines) ? lines : null;
    } catch {
        return null;
    }
}

// Relecture en attente (une seule : la dernière écriture), faite à la prochaine connexion de la même carte.
const PENDING_KEY = "trueglide-relecture-en-attente";

// TrueGlide (29/12/2026, défaut 3) : une relecture en attente PAR CARTE (numéro unique), plus une seule pour toutes ;
// avec les lectures attendues des écritures d'onglet (tabExpected : { « code:paramètres » : hex }).
function readPending(storage) {
    try {
        const o = JSON.parse(storage?.getItem(PENDING_KEY) ?? "null");
        if (o && typeof o === "object" && !Array.isArray(o)) {
            // ancien format (une seule relecture) : { uid, … }
            return typeof o.uid === "string" ? { [o.uid]: o } : o;
        }
    } catch {
        // illisible : rien en attente
    }
    return {};
}

function writePending(all, storage) {
    try {
        storage?.setItem(PENDING_KEY, JSON.stringify(all));
    } catch {
        // stockage indisponible : le message demande alors de vérifier avec diff all
    }
}

export function savePendingVerification(
    { uid, commands, backupLines, file, tabExpected = {}, touched = [] },
    storage = globalThis.localStorage,
) {
    if (!uid) {
        return;
    }
    const all = readPending(storage);
    all[uid] = { uid, commands, backupLines, file, tabExpected, touched, date: new Date().toISOString() };
    writePending(all, storage);
}

function pendingFor(uid, storage) {
    return uid ? (readPending(storage)[uid] ?? null) : null;
}

/** Vrai si une relecture de cette carte est prévue à sa prochaine connexion (runPendingVerification). */
export function hasPendingVerification(uid, storage = globalThis.localStorage) {
    return pendingFor(uid, storage) !== null;
}

function dropPending(uid, storage) {
    const all = readPending(storage);
    delete all[uid];
    writePending(all, storage);
}

// Relecture de la carte branchée si une écriture l'attend : { verified: true, lost, checked, mismatches, unchecked,
// file } ou null (rien en attente pour cette carte). Gardée en attente tant que la relecture n'a pas pu se faire.
export async function runPendingVerification(
    uid,
    { sendFn = (c) => send(c, { timeoutMs: 20000 }), readFn = null, storage } = {},
) {
    const store = storage ?? globalThis.localStorage;
    const p = pendingFor(uid, store);
    if (!p) {
        return null;
    }
    let after;
    try {
        after = await sendFn("diff all");
    } catch {
        return { verified: false, lost: false, file: p.file };
    }
    if (!isUsableDiff(after)) {
        return { verified: false, lost: false, file: p.file };
    }
    // TrueGlide (audit du 29/12, point 8) : la relecture en attente n'est effacée qu'après une relecture complète
    // (avant : effacée d'abord ; un contrôle interrompu ou incomplet ne laissait plus aucune relecture prévue)
    const lost = looksLost(p.backupLines, after, p.commands, p.touched);
    let check;
    try {
        check = lost
            ? { checked: 0, mismatches: [], unchecked: 0, unanswered: 0, profiles: 0, replaced: 0 }
            : await verifySent(
                  p.commands,
                  after,
                  (c) => sendFn(c),
                  await profileDump(p.commands, after, (c) => sendFn(c)),
              );
        // écritures d'onglet : relues par MSP, comparées octet par octet
        const tabExpected = p.tabExpected ?? {};
        if (!lost && Object.keys(tabExpected).length) {
            const { checkTabReread, mspReader } = await import("./offline/tab_reread.js");
            const MSPCodes = (await import("../msp/MSPCodes")).default;
            const MSP = readFn ? null : (await import("../msp")).default;
            const t = await checkTabReread(tabExpected, MSPCodes, readFn ?? mspReader(MSP));
            check = {
                ...check,
                checked: check.checked + t.checked,
                mismatches: [...check.mismatches, ...t.mismatches],
                unchecked: check.unchecked + t.unchecked,
                unanswered: check.unanswered + t.unchecked,
            };
        }
    } catch {
        return { verified: false, lost: false, file: p.file };
    }
    // TrueGlide (01/01/2027) : attendue encore seulement si la carte n'a pas répondu ; une ligne que la carte ne montre
    // jamais telle quelle resterait sinon attendue sans fin (dite « non relue » à l'écran, comme après un envoi relu tout
    // de suite)
    if (lost || check.unanswered === 0) {
        dropPending(uid, store);
    }
    return {
        verified: true,
        lost,
        ...check,
        file: p.file,
        after,
        commands: p.commands,
        tabExpected: p.tabExpected ?? {},
    };
}
