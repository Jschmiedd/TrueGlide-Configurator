// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : carte hors ligne. La récolte enregistre, carte branchée, chaque demande du logiciel et la réponse de la
// carte. Hors ligne, la carte hors ligne rend ces mêmes réponses : le logiciel affiche ses onglets exactement comme
// carte branchée. Les écritures sont gardées dans l'ordre, pour être envoyées plus tard à la vraie carte.
// Format du fichier carte : « trueglide-carte » (propre à TrueGlide).

import { isSettingCommand } from "../cli_safety.js";
import { hasSendCheck } from "../studio_tab.js";
import { FrameReader, encodeCli, encodeResponse, fromHex, hex } from "./frames.js";
import { applyCliSet, applyWrite } from "./writes.js";
import {
    currentProfiles,
    harvestedProfiles,
    knownSettings,
    profileGet,
    profileSwitch,
    setName,
    setOutsideActive,
} from "./profiles.js";
import { applyToViewedProfile, profileResponse, selectProfile, shareCommonBytes } from "./profile_harvest.js";
import { planTabWrites } from "./tab_reread.js";

// TrueGlide (audit du 29/12, point 9) : une écriture d'onglet qui lit un profil ne peut pas être relue par la carte si
// l'envoi change aussi de profil (tab_reread.js, planTabWrites). Refusée dès la préparation (avant : à l'envoi), avec la
// raison : avec ces écritures, une écriture d'onglet de profil non relisible ; null si tout reste relisible.
export const PROFILE_TAB_REFUSAL =
    "écriture d'onglet d'un profil (PID, rates, filtres, batterie) et changement de profil dans le même envoi : la carte ne pourrait pas la relire. Envoyez d'abord l'un, puis l'autre.";
function profileTabBlocked(writes, names, msp) {
    if (!names) {
        return false;
    }
    const switched = writes.some((w) =>
        /^(profile|rateprofile|battery_profile)\s+\d+$/i.test(String(w.cli ?? "").trim()),
    );
    return switched && planTabWrites(writes, names, msp).some((p) => p.keys.length > 0 && !p.checkable);
}

export const FORMAT = "trueglide-carte";
export const VERSION = 1;

export function key(code, payload) {
    return `${code}:${typeof payload === "string" ? payload : hex(payload)}`;
}

export function emptyRecording() {
    return { format: FORMAT, version: VERSION, date: "", carte: {}, msp: {}, unsupported: {}, cli: {}, writes: [] };
}

// TrueGlide (contre-audit de b6528127, D10) : demandes gardées au plus (une récolte en fait quelques centaines) ;
// lecture de la mémoire de vol (MSP_DATAFLASH_READ, 71) jamais gardée : un téléchargement remplirait la mémoire du
// navigateur, et la carte hors ligne n'en a pas besoin.
export const MAX_REQUESTED = 5000;
const NOT_RECORDED = new Set([71]);

// Enregistreur : branché sur le port pendant que la carte est connectée.
export class Recorder {
    constructor() {
        this.requests = new FrameReader("request");
        this.responses = new FrameReader("response");
        this.lastRequest = new Map();
        // TrueGlide (DÉVELOPPEMENT, relecture de ed035187, défaut 9) : chaque demande MSP vue (« code:paramètres »),
        // pour contrôler à la récolte que chacune a reçu une réponse
        this.requested = new Set();
        // codes qui ont reçu au moins une réponse (ou un refus)
        this.answered = new Set();
        this.cliQueue = [];
        this.data = emptyRecording();
    }

    /**
     * TrueGlide (contre-audit de b6528127, D10) : début d'une récolte : tout ce qui a été vu avant est oublié (vieux
     * « get X », réponses d'avant un changement), sauf les lectures de la connexion (keepCodes : version, identité,
     * état), que les onglets ne relisent pas.
     */
    startHarvest(keepCodes = []) {
        const keep = new Set(keepCodes);
        const old = this.data;
        this.data = emptyRecording();
        for (const [k, v] of Object.entries(old.msp)) {
            if (keep.has(Number(k.split(":")[0]))) {
                this.data.msp[k] = v;
            }
        }
        for (const k of Object.keys(old.unsupported)) {
            if (keep.has(Number(k.split(":")[0]))) {
                this.data.unsupported[k] = true;
            }
        }
        this.requested.clear();
    }

    sent(octets) {
        for (const m of this.requests.feed(octets)) {
            if (m.type === "msp") {
                this.lastRequest.set(m.code, hex(m.payload));
                if (NOT_RECORDED.has(m.code)) {
                    continue;
                }
                this.requested.add(key(m.code, m.payload));
                if (this.requested.size > MAX_REQUESTED) {
                    this.requested.delete(this.requested.values().next().value);
                }
            } else {
                this.cliQueue.push(m.command);
            }
        }
    }

    received(octets) {
        for (const m of this.responses.feed(octets)) {
            if (m.type === "cli") {
                const command = this.cliQueue.shift();
                if (command !== undefined) {
                    this.data.cli[command] = m.lines;
                }
                continue;
            }
            this.answered.add(m.code);
            if (NOT_RECORDED.has(m.code)) {
                continue;
            }
            const k = key(m.code, this.lastRequest.get(m.code) ?? "");
            if (m.error) {
                this.data.unsupported[k] = true;
                delete this.data.msp[k];
            } else {
                this.data.msp[k] = hex(m.payload);
                delete this.data.unsupported[k];
            }
        }
    }
}

// Commandes qui agissent tout de suite sur la carte (moteurs, voies radio, horloge, étalonnage, passerelle ESC,
// effacement de la mémoire) : jamais gardées pour l'envoi, ni exécutées hors ligne.
export const LIVE_CODE_NAMES = [
    "MSP_SET_MOTOR",
    "MSP_SET_RAW_RC",
    "MSP_SET_RTC",
    // les deux noms de chaque code : Betaflight App 2026.6 (MSP_ARMING_DISABLE, MSP_SET_REBOOT) puis 2026.12
    // (MSP_SET_ARMING_DISABLED, MSP_REBOOT) ; même numéro
    "MSP_ARMING_DISABLE",
    "MSP_SET_ARMING_DISABLED",
    "MSP_SET_REBOOT",
    "MSP_REBOOT",
    "MSP_EEPROM_WRITE",
    "MSP_ACC_CALIBRATION",
    "MSP_MAG_CALIBRATION",
    "MSP_SET_PASSTHROUGH",
    // TrueGlide (audit du 07/11/2026, F4) : autre nom possible du code 245 (passerelle ESC), absent du MSPCodes actuel ;
    // le 245 est de toute façon refusé par son numéro (safety.js). Identité de la carte (écrite pour toujours) et
    // GPS / cap / points de passage simulés.
    "MSP_SET_4WAY_IF",
    "MSP_SET_BOARD_INFO",
    "MSP_SET_SIGNATURE",
    "MSP_SET_RAW_GPS",
    "MSP_SET_HEADING",
    "MSP_SET_WP",
    "MSP_DATAFLASH_ERASE",
    "MSP2_SEND_DSHOT_COMMAND",
];

// Copie ou remise à zéro d'un profil : refusées hors ligne (le logiciel affiche l'erreur habituelle). Le changement de
// profil (MSP_SELECT_SETTING) est accepté si la récolte a lu chaque profil (profile_harvest.js), refusé sinon.
export const OFFLINE_REFUSED_NAMES = ["MSP_SELECT_SETTING", "MSP_COPY_PROFILE", "MSP_SET_RESET_CURR_PID"];
// TrueGlide (contre-audit de b6528127, D6 et D12) : écritures « une entrée à la fois » (index dans la demande) que la
// carte hors ligne ne sait pas reporter dans sa lecture, ou qui n'ont pas de lecture relisible à l'envoi : refusées dès
// la préparation, avec l'onglet en cause (avant : affichage faux, puis tout l'envoi refusé avec un texte faux).
const UNMODELED_WRITES = {
    MSP_SET_OSD_CONFIG: "onglet OSD",
    MSP_SET_LED_STRIP_CONFIG: "onglet LED",
    MSP_SET_LED_STRIP_MODECOLOR: "onglet LED",
    MSP2_SET_LED_STRIP_CONFIG_VALUES: "onglet LED",
    // (D20) MSP_SET_VTX_CONFIG n'a pas l'ordre des champs de MSP_VTX_CONFIG (MSPHelper.ts, crunch / décodage)
    MSP_SET_VTX_CONFIG: "onglet VTX",
    MSP_SET_VTXTABLE_BAND: "table VTX",
    MSP_SET_VTXTABLE_POWERLEVEL: "table VTX",
    MSP_SET_SERVO_CONFIGURATION: "onglet Servos",
    MSP_SET_SERVO_MIX_RULE: "onglet Servos",
    MSP2_SET_MOTOR_OUTPUT_REORDERING: "ordre des moteurs",
};
// TrueGlide (contre-audit de b6528127, D8) : l'ordre des moteurs se trouve en faisant tourner chaque moteur : jamais
// préparé hors ligne (l'ordre cliqué serait au hasard), ni par l'assistant ni par le CLI
export const MOTOR_ORDER_REASON =
    "ordre des moteurs : jamais préparé hors ligne (les moteurs ne tournent pas, l'ordre serait au hasard). Faites-le carte branchée.";
const unmodeledReason = (label) =>
    label === "ordre des moteurs"
        ? MOTOR_ORDER_REASON
        : `${label} : pas pris en charge hors ligne (ce changement ne pourrait pas être relu sur la vraie carte). Faites-le carte branchée, ou par le CLI (set …).`;
// TrueGlide (contre-audit de b6528127, D19) : actions refusées hors ligne qui ne sont pas des écritures de réglage :
// la raison est dite (avant : refus sans message).
const OFFLINE_ACTIONS = {
    MSP_RESET_CONF: "remise aux réglages d'usine : impossible hors ligne (rien n'est fait).",
    MSP2_BETAFLIGHT_BIND: "appairage du récepteur : impossible hors ligne (rien n'est fait).",
    MSP_OSD_CHAR_WRITE: "envoi de la police OSD : impossible hors ligne (rien n'est envoyé).",
};
// TrueGlide (relecture de ed035187 puis de 1057299f) : MSP_SET_SIMPLIFIED_TUNING : le firmware recalcule alors les PID et
// les filtres (applySimplifiedTuning), que la carte hors ligne ne connaît pas. L'onglet Réglages de PID l'envoie à
// chaque « Enregistrer » : curseurs inchangés (octets des curseurs égaux à la lecture récoltée) = accepté, rien n'est
// gardé (les filtres partent par MSP_SET_FILTER_CONFIG) ; curseurs changés = refusé.
export const SIMPLIFIED_REFUSAL =
    "curseurs du réglage simplifié changés : la carte recalculerait les PID, que la carte hors ligne ne connaît pas. Remettez les curseurs, et changez les PID un par un.";
// octets des curseurs dans MSP_SET_SIMPLIFIED_TUNING / MSP_SIMPLIFIED_TUNING (src/js/msp/MSPHelper.ts) : PID 0-8,
// filtre D 17-18, filtre gyro 35-36 ; le reste : fréquences des filtres et octets réservés
const SLIDER_BYTES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 17, 18, 35, 36];
// modes des curseurs (PID, filtre D, filtre gyro) : l'onglet les remet à 0 quand la carte dit qu'ils ne vont plus avec
// ses PID ou ses filtres (useTuningSliders.ts, validateTuningSliders). À 0, le firmware ne recalcule rien : c'est
// seulement le réglage « mode = OFF », gardé pour l'envoi par le CLI.
const SLIDER_MODE_OFF = { 0: "simplified_pids_mode", 17: "simplified_dterm_filter", 35: "simplified_gyro_filter" };
// Rend null (curseurs illisibles ou changés), ou la liste des réglages « mode = OFF » à garder (vide : inchangés).
function sliderChanges(payload, harvestedHex) {
    if (typeof harvestedHex !== "string" || !harvestedHex.length) {
        return null;
    }
    const before = fromHex(harvestedHex);
    const off = [];
    for (const i of SLIDER_BYTES) {
        if (i >= before.length || i >= payload.length) {
            return null;
        }
        if (before[i] === payload[i]) {
            continue;
        }
        if (SLIDER_MODE_OFF[i] && payload[i] === 0) {
            off.push(i);
            continue;
        }
        return null;
    }
    return off;
}
// lectures répétées en arrière-plan (état, batterie, GPS…) : elles ne coupent pas un « Enregistrer » en cours
const LIVE_READ_NAMES = [
    "MSP_STATUS",
    "MSP_STATUS_EX",
    "MSP_BATTERY_STATE",
    "MSP_ANALOG",
    "MSP_BOXNAMES",
    "MSP_RAW_GPS",
    "MSP_RAW_IMU",
    "MSP_ATTITUDE",
    "MSP_ATTITUDE_QUATERNION",
    "MSP_ALTITUDE",
    "MSP_SONAR_ALTITUDE",
    "MSP_MOTOR",
    "MSP_MOTOR_TELEMETRY",
    "MSP_SERVO",
    "MSP_RC",
    "MSP_COMP_GPS",
    "MSP_GPSSVINFO",
    "MSP_DEBUG",
    "MSP_SDCARD_SUMMARY",
    "MSP_DATAFLASH_SUMMARY",
    "MSP2_GET_VTX_DEVICE_STATUS",
    "MSP2_GET_OSD_WARNINGS",
];
// au-delà, deux écritures ne sont plus du même « Enregistrer »
const BURST_GAP_MS = 2000;

const HASH = 0x23;
const LF = 0x0a;
const CR = 0x0d;
const TAB = 0x09;

// Commandes du CLI qui ne changent pas la configuration : rendues depuis la récolte.
// « waypoint list » : lecture (contre-audit de b6528127, D15), rien n'est gardé
const CLI_READ =
    /^(get|diff|dump|version|status|help|tasks|waypoint\s+list$|resource|serial$|feature$|map$|aux$|mmix$|smix$|vtxtable$|led$|color$|mode_color$|adjrange$|rxrange$|rxfail$|profile$|rateprofile$|batch\s+end|#)|^(mixer|feature|beeper|beacon|timer|dma|resource|mmix|smix|servo)\s+(list|show)\b|^(timer|dma|beeper|beacon|mixer)$/i;

// TrueGlide (contre-audit de b6528127, D14) : réponse d'une commande gardée, comme celle du firmware (cli.c), pour
// que les contrôles des onglets (cliRefused) la jugent comme sur la vraie carte (avant : « # commande », vu comme un
// refus : 1re ligne gardée, puis erreur). Une seule ligne (autocomplétion du CLI, 09/12/2026).
function firmwareReply(c, rec) {
    const set = c.match(/^set\s+(\w+)\s*=\s*(.*)$/i);
    if (set) {
        return `${set[1]} set to ${firmwareValue(rec, set[1], set[2].trim())}`;
    }
    const feature = c.match(/^feature\s+(-?)(\S+)$/i);
    if (feature) {
        return `${feature[1] ? "Disabled" : "Enabled"} ${feature[2].toUpperCase()}`;
    }
    // aux, map, serial, mmix… : le firmware répond la ligne en place, ici celle gardée
    return c.replace(/\s+/g, " ");
}

// TrueGlide (audit de d3ccc4b3, D14) : valeur telle que le firmware l'écrit : celle de la liste récoltée (« on » →
// « ON ») ou le nombre sans zéro devant (« 007 » → « 7 ») ; sinon telle que tapée (texte libre)
function firmwareValue(rec, name, value) {
    const wanted = String(name).toLowerCase();
    for (const lines of Object.values(rec?.cli ?? {})) {
        for (let i = 0; i < lines.length; i++) {
            const l = String(lines[i]).match(/^(\w+)\s*=/);
            if (!l || l[1].toLowerCase() !== wanted) {
                continue;
            }
            for (let j = i + 1; j < lines.length && lines[j] !== "" && !/^\w+\s*=/.test(lines[j]); j++) {
                const values = String(lines[j]).match(/^Allowed values:\s*(.*)$/i);
                if (values) {
                    const hit = values[1]
                        .split(",")
                        .map((v) => v.trim())
                        .find((v) => v.toLowerCase() === value.toLowerCase());
                    return hit ?? value;
                }
                if (/^Allowed range:/i.test(String(lines[j])) && /^-?\d+$/.test(value)) {
                    return String(Number(value));
                }
            }
        }
    }
    return value;
}

// TrueGlide (audit de d3ccc4b3, D18) : un « set » du CLI ne change pas les lectures MSP des onglets : un « Enregistrer »
// d'onglet renverrait l'ancienne valeur après lui et le déferait, sans écart à la relecture. Pas de mélange dans une
// même préparation : changement de profil et « mode = OFF » des curseurs (gardés par l'onglet) mis à part.
const NEUTRAL_CLI =
    /^(profile|rateprofile|battery_profile)\s+\d+$|^set\s+(simplified_pids_mode|simplified_dterm_filter|simplified_gyro_filter)\s*=\s*OFF$/i;
const hasCliSettings = (rec) => (rec.writes ?? []).some((w) => w.cli !== undefined && !NEUTRAL_CLI.test(String(w.cli)));
const hasTabWrites = (rec) => (rec.writes ?? []).some((w) => w.cli === undefined);
// TrueGlide (contre-audit de 0829b0a1, E6) : un envoi attend sa relecture (« save » pas confirmé) : rien de nouveau
// n'est préparé avant elle (la relecture réussie efface les changements préparés : un nouveau serait perdu)
export const PENDING_REREAD_REFUSAL =
    "un envoi attend d'être relu sur la vraie carte : branchez-la d'abord (elle est relue à la connexion), puis préparez d'autres changements.";
// (E7) changements déjà préparés sur la carte simulée, qui n'a pas pu s'ouvrir cette fois : l'envoi ne prend qu'eux
export const SIMULATED_FIRST_REFUSAL = "des changements sont déjà préparés sur la carte simulée : envoyez-les d'abord.";
function preparationBlocked(rec) {
    if (rec.enAttenteRelecture) {
        return PENDING_REREAD_REFUSAL;
    }
    return rec.simulee?.commandes?.length ? SIMULATED_FIRST_REFUSAL : null;
}
export const MIX_CLI_FIRST =
    "un réglage tapé au CLI est déjà préparé : continuez au CLI, ou envoyez d'abord (l'onglet montre encore l'ancienne valeur, son « Enregistrer » déferait ce réglage).";
export const MIX_TAB_FIRST =
    "un changement d'onglet est déjà préparé : continuez dans les onglets, ou envoyez d'abord (les onglets ne verraient pas ce réglage du CLI).";

// Carte hors ligne. codes : { writes: Set des codes d'écriture, live: Set des codes immédiats, eepromWrite, reboot }.
export class OfflineBoard {
    constructor(recording, codes) {
        this.rec = recording;
        this.codes = codes;
        this.reader = new FrameReader("request");
        if (!Array.isArray(this.rec.writes)) {
            this.rec.writes = [];
        }
    }

    // Octets reçus du logiciel -> { replies: [Uint8Array], events: ["reboot" | "save"] }
    handle(octets) {
        const replies = [];
        const events = [];
        for (const o of octets) {
            // onglet CLI : texte brut (« # » pour entrer, puis des lignes), comme le CLI série de la vraie carte
            if (this.rawCli || (o === HASH && this.reader.state === "idle")) {
                const text = this.rawCliByte(o);
                if (text !== null) {
                    replies.push(Uint8Array.from(Array.from(text, (c) => c.charCodeAt(0) & 0xff)));
                }
                continue;
            }
            this.handleMessages(this.reader.feed([o]), replies, events);
        }
        return { replies, events };
    }

    // Onglet CLI hors ligne : mêmes réponses et même liste blanche que le CLI par MSP (cli()). « exit » quitte le mode
    // texte sans redémarrer (rien n'est enregistré sur une carte : les réglages restent gardés pour l'envoi).
    rawCliByte(o) {
        if (!this.rawCli) {
            this.rawCli = true;
            this.rawLine = [];
            this.rawAfterCr = false;
            return "\r\nEntering CLI Mode (carte hors ligne : les réglages tapés sont gardés pour l'envoi), type 'exit' to return\r\n\r\n# ";
        }
        // fin de ligne : CR ou LF, comme le firmware (« exit » + CR en quittant l'onglet CLI ; avant : CR ignoré, la carte
        // restait dans le CLI, ne répondait plus aux onglets et la liaison tombait) ; LF juste après CR : même fin de ligne
        const afterCr = this.rawAfterCr;
        this.rawAfterCr = o === CR;
        if (o === LF && afterCr) {
            return null;
        }
        // Tab (complétion du firmware) : rien n'est réaffiché, le logiciel renvoie donc la ligne entière : le début déjà
        // reçu est oublié (avant : il se collait devant elle)
        if (o === TAB) {
            this.rawLine = [];
            return null;
        }
        if (o !== LF && o !== CR) {
            this.rawLine.push(o);
            return null;
        }
        // TrueGlide (08/12/2026, essai SEQURE H743 V1) : octets UTF-8 décodés comme tels (avant : « é » devenait « Ã© »)
        const line = new TextDecoder().decode(Uint8Array.from(this.rawLine)).trim();
        this.rawLine = [];
        // TrueGlide (14/12/2026, essai TG-2612-L3) : la ligne tapée est réaffichée après l'invite « # », comme l'écho de la
        // vraie carte (avant : « get rx_uart » n'apparaissait pas, seulement « # # » puis la réponse) ; la réponse qui
        // répète déjà la ligne (« set … », commentaire) n'est pas écrite deux fois.
        if (/^exit$/i.test(line)) {
            this.rawCli = false;
            return `${line}\r\nLeaving CLI mode (carte hors ligne)\r\n`;
        }
        if (/^save$/i.test(line)) {
            return `${line}\r\n# save : rien à enregistrer hors ligne, les réglages sont déjà gardés. Envoi à la vraie carte : Tableau de bord.\r\n# `;
        }
        const reply = line ? this.cli(line) : [];
        const lines = reply[0] === line || reply[0] === `# ${line}` ? reply.slice(1) : reply;
        return `${line}\r\n${lines.map((l) => `${l}\r\n`).join("")}# `;
    }

    handleMessages(messages, replies, events) {
        for (const m of messages) {
            if (m.type === "cli") {
                replies.push(encodeCli(this.cli(m.command)));
                continue;
            }
            const { reply, event } = this.msp(m);
            replies.push(reply);
            if (event) {
                events.push(event);
            }
        }
    }

    // TrueGlide (audit de 1aec7018) : une écriture refusée depuis le dernier enregistrement : l'enregistrement de l'onglet
    // (MSP_EEPROM_WRITE) est refusé aussi, pour que l'onglet ne marque pas comme enregistrées des valeurs refusées
    msp(m) {
        const { writes, live, eepromWrite } = this.codes;
        // (audit de 53f8b736) le refus vaut jusqu'à l'enregistrement suivant, ou 2 s après la dernière écriture refusée
        // (onglet arrêté sans enregistrer : l'« Enregistrer » correct suivant n'est pas refusé à tort) ; une lecture ne
        // l'efface jamais
        if (this.refusedSinceSave && Date.now() - this.refusedAt > BURST_GAP_MS) {
            this.refusedSinceSave = false;
        }
        if (m.code === eepromWrite && this.refusedSinceSave) {
            this.refusedSinceSave = false;
            return {
                reply: encodeResponse(m.version, m.code, new Uint8Array(0), true),
                event: {
                    refus: "enregistrement refusé : une écriture de cet enregistrement a été refusée (voir plus haut) ; relisez l'onglet.",
                },
            };
        }
        const names = this.codes.names ?? {};
        const action = Object.keys(OFFLINE_ACTIONS).find((n) => names[n] !== undefined && names[n] === m.code);
        if (action) {
            return {
                reply: encodeResponse(m.version, m.code, new Uint8Array(0), true),
                event: { refus: OFFLINE_ACTIONS[action] },
            };
        }
        const out = this.mspInner(m);
        if (m.code === eepromWrite) {
            this.refusedSinceSave = false;
        } else if (writes.has(m.code) && !live.has(m.code) && out.reply?.[2] === 0x21 && !out.event?.absente) {
            // réponse en erreur (« ! ») à une écriture
            this.refusedSinceSave = true;
            this.refusedAt = Date.now();
            // (contre-audit de b6528127, D4) tout refus suit la règle des curseurs : raison dite, toute la suite
            // (« Enregistrer ») retirée, écritures suivantes refusées
            const undone = this.undoBurst();
            this.burstRefused = true;
            const reason = out.event?.refus ?? this.refusalReason(m.code);
            out.event = {
                ...(out.event ?? {}),
                refus: undone
                    ? `${reason} Rien de cet « Enregistrer » n'est gardé (${undone} écriture(s) retirée(s)).`
                    : reason,
            };
        }
        return out;
    }

    mspInner(m) {
        const k = key(m.code, m.payload);
        const { writes, live, eepromWrite, reboot } = this.codes;
        // TrueGlide (audit de e3b6e37d) : un « Enregistrer » d'onglet est une suite d'écritures sans lecture entre elles.
        // L'état d'avant la première est gardé : si une écriture de la suite est refusée (curseurs changés), toute la
        // suite est retirée (rien d'un « Enregistrer » refusé ne reste préparé).
        const names = this.codes.names ?? {};
        // Changer de profil est un choix à part, pas une écriture d'« Enregistrer » : il ferme la suite en cours, n'est
        // jamais refusé à cause d'elle, et n'est pas retiré si l'« Enregistrer » suivant est refusé.
        const isSelect = m.code === names.MSP_SELECT_SETTING;
        const isWrite = writes.has(m.code) && !live.has(m.code) && !isSelect;
        const liveRead = LIVE_READ_NAMES.some((n) => names[n] === m.code);
        if ((this.burst || this.burstRefused) && isWrite && Date.now() - this.burstAt > BURST_GAP_MS) {
            this.burst = null;
            this.burstRefused = false;
        }
        if (isSelect || (!isWrite && !liveRead)) {
            this.burst = null;
            this.burstRefused = false;
        } else if (isWrite && !this.burst) {
            this.burst = structuredClone({
                writes: this.rec.writes,
                msp: this.rec.msp,
                profils: this.rec.profils ?? null,
                notReread: this.rec.notReread ?? null,
            });
        }
        if (isWrite) {
            this.burstAt = Date.now();
        }
        // TrueGlide (audit de 5266f631) : MSP.promise ne rejette pas une réponse en erreur (elle revient « non
        // gérée ») : l'onglet continue sa suite d'écritures après le refus. Les écritures suivantes du même
        // « Enregistrer » sont refusées aussi : rien ne reste préparé.
        if (isWrite && this.burstRefused) {
            return {
                reply: encodeResponse(m.version, m.code, new Uint8Array(0), true),
                event: { refus: "écriture refusée : elle suit, dans le même « Enregistrer », une écriture refusée." },
            };
        }
        // changement de profil dans l'onglet « Réglages de PID » : gardé pour l'envoi comme « profile N »
        if (m.code === this.codes.names?.MSP_SELECT_SETTING) {
            if (preparationBlocked(this.rec)) {
                return {
                    reply: encodeResponse(m.version, m.code, new Uint8Array(0), true),
                    event: { refus: `changement de profil refusé : ${preparationBlocked(this.rec)}` },
                };
            }
            const sel = selectProfile(this.rec, m.payload?.[0] ?? 0);
            if (sel.ok && profileTabBlocked([...this.rec.writes, { cli: sel.cli }], this.codes.names, this.rec.msp)) {
                return {
                    reply: encodeResponse(m.version, m.code, new Uint8Array(0), true),
                    event: { refus: PROFILE_TAB_REFUSAL },
                };
            }
            if (sel.ok) {
                this.rec.writes.push({ cli: sel.cli });
                return { reply: encodeResponse(m.version, m.code) };
            }
            return { reply: encodeResponse(m.version, m.code, new Uint8Array(0), true) };
        }
        // TrueGlide (28/12/2026) : réglage écrit par son nom (« nom = valeur », onglet DroneCAN) : mêmes contrôles et même
        // garde pour l'envoi qu'un « set » tapé dans le CLI ; refusé sinon (avant : perdu sans message). Sans « = »,
        // c'est une lecture : réponse récoltée, plus bas.
        if (m.code === this.codes.names?.MSP2_CLI_SETTING) {
            const text = new TextDecoder().decode(Uint8Array.from(m.payload ?? [])).trim();
            const set = text.match(/^(\w+)\s*=\s*(.*)$/);
            if (set) {
                const value = set[2].trim();
                const before = this.rec.writes.length;
                // valeur vide : refusée par le CLI hors ligne, comme « set nom = »
                this.cli(`set ${set[1]} = ${value}`);
                const kept = this.rec.writes.length > before;
                const echo = new TextEncoder().encode(`${set[1]} = ${value}`);
                return { reply: encodeResponse(m.version, m.code, kept ? echo : new Uint8Array(0), !kept) };
            }
            // lecture d'un réglage déjà changé hors ligne : la valeur gardée pour l'envoi, pas celle de la récolte
            const kept = /^\w+$/.test(text) ? keptSetValue(this.rec, text) : null;
            if (kept !== null) {
                const echo = new TextEncoder().encode(`${text} = ${kept}`);
                return { reply: encodeResponse(m.version, m.code, echo) };
            }
        }
        if (m.code === this.codes.names?.MSP_SET_SIMPLIFIED_TUNING) {
            const readKey = key(this.codes.names.MSP_SIMPLIFIED_TUNING, "");
            // (audit de 6c2baf81) firmware sans réglage simplifié : lecture récoltée « non gérée ». Il n'y a pas de
            // curseurs : rien n'est gardé, l'« Enregistrer » continue (comme en ligne, où cette écriture « non gérée »
            // ne l'arrête pas) ; ce n'est pas un refus
            if (readKey in (this.rec.unsupported ?? {}) && !(readKey in this.rec.msp)) {
                return { reply: encodeResponse(m.version, m.code) };
            }
            const harvested = profileResponse(this.rec, this.codes.names, readKey) ?? this.rec.msp[readKey];
            // lecture absente (récolte d'avant) : refus, avec la vraie raison
            if (typeof harvested !== "string") {
                const undone = this.undoBurst();
                this.burstRefused = true;
                return {
                    reply: encodeResponse(m.version, m.code, new Uint8Array(0), true),
                    event: {
                        refus: `réglage simplifié non récolté : récoltez de nouveau la carte.${undone ? ` Rien de cet « Enregistrer » n'est gardé (${undone} écriture(s) retirée(s)).` : ""}`,
                    },
                };
            }
            const off = sliderChanges(m.payload ?? new Uint8Array(0), harvested);
            if (off && off.every((i) => this.keepSliderOff(SLIDER_MODE_OFF[i]))) {
                // la lecture hors ligne suit : modes remis à 0, dans la réponse du profil affiché (carte récoltée avec
                // ses profils) ou dans celle du profil actif
                if (off.length) {
                    const patch = (r) => {
                        if (typeof r.msp[readKey] !== "string") {
                            return false;
                        }
                        const b = fromHex(r.msp[readKey]);
                        for (const i of off) {
                            b[i] = 0;
                        }
                        r.msp[readKey] = hex(b);
                        return true;
                    };
                    if (applyToViewedProfile(this.rec, this.codes.names, patch) === null) {
                        patch(this.rec);
                    }
                }
                return { reply: encodeResponse(m.version, m.code) };
            }
            const undone = this.undoBurst();
            this.burstRefused = true;
            return {
                reply: encodeResponse(m.version, m.code, new Uint8Array(0), true),
                event: {
                    refus: undone
                        ? `${SIMPLIFIED_REFUSAL} Rien de cet « Enregistrer » n'est gardé (${undone} écriture(s) retirée(s)).`
                        : SIMPLIFIED_REFUSAL,
                },
            };
        }
        if (this.codes.refused?.has(m.code)) {
            return { reply: encodeResponse(m.version, m.code, new Uint8Array(0), true) };
        }
        const unmodeled = Object.keys(UNMODELED_WRITES).find((n) => names[n] !== undefined && names[n] === m.code);
        if (unmodeled) {
            return {
                reply: encodeResponse(m.version, m.code, new Uint8Array(0), true),
                event: { refus: unmodeledReason(UNMODELED_WRITES[unmodeled]) },
            };
        }
        // écriture d'une fonction que la carte récoltée n'a pas (lecture refusée à la récolte) : refusée comme par la
        // vraie carte, qui garde le reste de l'« Enregistrer » (MSP_SET_COMPASS_CONFIG de l'onglet Capteurs, sans boussole)
        if (writes.has(m.code) && !live.has(m.code) && this.readRefused(m.code)) {
            return {
                reply: encodeResponse(m.version, m.code, new Uint8Array(0), true),
                event: { absente: true, refus: this.refusalReason(m.code) },
            };
        }
        if (writes.has(m.code) && !live.has(m.code) && preparationBlocked(this.rec)) {
            return {
                reply: encodeResponse(m.version, m.code, new Uint8Array(0), true),
                event: {
                    refus: `${this.refusalReason(m.code).replace(/ refusé hors ligne\.$/, "")} refusé : ${preparationBlocked(this.rec)}`,
                },
            };
        }
        if (writes.has(m.code) && !live.has(m.code) && hasCliSettings(this.rec)) {
            return {
                reply: encodeResponse(m.version, m.code, new Uint8Array(0), true),
                event: {
                    refus: `${this.refusalReason(m.code).replace(/ refusé hors ligne\.$/, "")} refusé : ${MIX_CLI_FIRST}`,
                },
            };
        }
        if (writes.has(m.code) && !live.has(m.code)) {
            const write = { code: m.code, payload: hex(m.payload) };
            if (profileTabBlocked([...this.rec.writes, write], this.codes.names, this.rec.msp)) {
                return {
                    reply: encodeResponse(m.version, m.code, new Uint8Array(0), true),
                    event: { refus: PROFILE_TAB_REFUSAL },
                };
            }
            this.rec.writes.push(write);
            // la lecture correspondante rend la nouvelle valeur ; sinon, elle est notée (affichage pas à jour)
            const names = this.codes.names;
            const onProfile = names
                ? applyToViewedProfile(this.rec, names, (r) => applyWrite(r, names, m.code, m.payload))
                : null;
            if (names && !(onProfile ?? applyWrite(this.rec, names, m.code, m.payload))) {
                this.rec.notReread = [...new Set([...(this.rec.notReread ?? []), m.code])];
            }
            if (names) {
                shareCommonBytes(this.rec, names);
            }
            return { reply: encodeResponse(m.version, m.code) };
        }
        if (live.has(m.code)) {
            const event = m.code === reboot ? "reboot" : m.code === eepromWrite ? "save" : null;
            return { reply: encodeResponse(m.version, m.code), event };
        }
        const shown = this.codes.names ? profileResponse(this.rec, this.codes.names, k) : undefined;
        if (shown !== undefined) {
            return { reply: encodeResponse(m.version, m.code, fromHex(shown)) };
        }
        if (k in this.rec.msp) {
            return { reply: encodeResponse(m.version, m.code, fromHex(this.rec.msp[k])) };
        }
        // TrueGlide (contre-audit de b6528127, D5) : lecture pas récoltée avec ces paramètres (ou refusée à la
        // récolte) : « non gérée ». Avant : la réponse d'un autre paramètre (nom du pilote = nom du drone, autre bande
        // VTX…), montrée puis réécrite par un « Enregistrer ».
        return { reply: encodeResponse(m.version, m.code, new Uint8Array(0), true) };
    }

    // raison d'un refus d'écriture qui n'en donne pas déjà une (D4)
    refusalReason(code) {
        const names = this.codes.names ?? {};
        const name = Object.keys(names).find((n) => names[n] === code) ?? `MSP ${code}`;
        if (code === names.MSP_SELECT_SETTING) {
            return "changement de profil refusé hors ligne : la récolte ne connaît que les profils actifs (changez de profil carte branchée).";
        }
        if (code === names.MSP_COPY_PROFILE || code === names.MSP_SET_RESET_CURR_PID) {
            return "copie ou remise à zéro d'un profil : refusées hors ligne.";
        }
        if (this.readRefused(code)) {
            return `${name} refusé : la carte récoltée n'a pas cette fonction (sa lecture a été refusée à la récolte). Le reste de l'« Enregistrer » n'est pas touché.`;
        }
        return `${name} refusé hors ligne.`;
    }

    // « set <mode> = OFF » gardé pour l'envoi (contrôles habituels du CLI hors ligne) ; true si gardé ou déjà gardé
    keepSliderOff(name) {
        const cmd = `set ${name} = OFF`;
        if (this.rec.writes.some((w) => String(w.cli ?? "").toLowerCase() === cmd.toLowerCase())) {
            return true;
        }
        const before = this.rec.writes.length;
        this.cli(cmd);
        return this.rec.writes.length > before;
    }

    // retire les écritures de la suite en cours (« Enregistrer » refusé) ; rend leur nombre
    undoBurst() {
        if (!this.burst) {
            return 0;
        }
        const undone = this.rec.writes.length - this.burst.writes.length;
        this.rec.writes = this.burst.writes;
        this.rec.msp = this.burst.msp;
        if (this.burst.profils) {
            this.rec.profils = this.burst.profils;
        }
        if (this.burst.notReread) {
            this.rec.notReread = this.burst.notReread;
        } else {
            delete this.rec.notReread;
        }
        this.burst = null;
        return Math.max(0, undone);
    }

    readRefused(code) {
        const name = Object.keys(this.codes.names ?? {}).find((k) => this.codes.names[k] === code);
        const read = this.codes.names?.[name?.replace("_COMMON_SET_", "_COMMON_").replace("_SET_", "_")];
        return read !== undefined && `${read}:` in this.rec.unsupported;
    }

    cli(command) {
        const c = command.trim();
        // TrueGlide (08/12/2026, essai SEQURE H743 V1) : ligne vide ignorée ; commentaire d'un diff all collé renvoyé
        // tel quel, comme l'écho de la carte (avant : « pas de réponse récoltée » après chaque commentaire). L'écho est
        // nécessaire : l'autocomplétion du CLI envoie un repère « # 0.123… » et attend de le relire (09/12 : « Failed! »).
        // TrueGlide (contre-audit de b6528127, D16) : chaque refus commence par « ###ERROR », comme ceux du firmware :
        // les presets, le Studio et les onglets TrueGlide le voient (avant : « # … refusée », pris pour un commentaire)
        if (!c) {
            return [];
        }
        if (c.startsWith("#")) {
            return [c];
        }
        // réglage d'un autre profil que l'actif : valeur du dump all récolté et des réglages gardés pour ce profil
        const fromProfile = profileGet(this.rec, c);
        if (fromProfile) {
            return fromProfile;
        }
        // (contre-audit de 0829b0a1, E9) seulement les réponses récoltées : jamais « constructor », « toString »…
        if (Object.hasOwn(this.rec.cli, c)) {
            return this.rec.cli[c];
        }
        // changement de profil : gardé pour l'envoi, les « set » suivants vont dans ce profil
        const sw = profileSwitch(this.rec, c);
        if (sw && preparationBlocked(this.rec)) {
            return [`###ERROR ${c} : refusée hors ligne : ${preparationBlocked(this.rec)}`];
        }
        if (sw) {
            const kept = { cli: c.toLowerCase().replace(/\s+/g, " ") };
            if (sw.ok && profileTabBlocked([...this.rec.writes, kept], this.codes.names, this.rec.msp)) {
                return [`###ERROR ${c} : refusé hors ligne : ${PROFILE_TAB_REFUSAL}`];
            }
            if (sw.ok) {
                this.rec.writes.push({ cli: c.toLowerCase().replace(/\s+/g, " ") });
                return sw.reply;
            }
            return sw.reply.map((l) => String(l).replace(/^#\s*/, "###ERROR "));
        }
        // TrueGlide (09/12/2026, essai SEQURE H743 V1) : « profile » seul, hors ligne : le profil qui sera actif après
        // l'envoi (dernier choisi), et celui de la récolte
        const ask = c.match(/^(profile|rateprofile|battery_profile)$/i);
        if (ask) {
            const kind = ask[1].toLowerCase();
            const now = currentProfiles(this.rec)?.[kind];
            const before = harvestedProfiles(this.rec)?.[kind];
            if (Number.isInteger(now)) {
                return [
                    `# ${kind} ${now}`,
                    `# (carte hors ligne : actif après l'envoi ; à la récolte : ${Number.isInteger(before) ? before : "inconnu"})`,
                ];
            }
        }
        // une seule ligne (09/12/2026) : une réponse de deux lignes dont la première tombait encore dans l'autocomplétion
        // laissait une ligne grise seule après « Done! »
        if (CLI_READ.test(c)) {
            return [`# ${c} : pas de réponse récoltée (carte hors ligne)`];
        }
        // réglages déjà gardés : « save » n'a rien à faire, ce n'est pas un refus
        if (/^save$/i.test(c)) {
            return ["# save : réglages déjà gardés hors ligne, rien n'est envoyé à la vraie carte"];
        }
        if (/^(save|exit|defaults|bl|dfu|reboot|flash_erase)\b/i.test(c)) {
            return [`###ERROR ${c} : impossible hors ligne`];
        }
        // TrueGlide (28/12/2026) : « set nom » sans « = » est une lecture sur la vraie carte : réponse de « get nom »,
        // rien n'est gardé pour l'envoi (avant : la ligne était gardée comme changement préparé)
        const read = c.match(/^set\s+(\w+)$/i);
        if (read) {
            return this.cli(`get ${read[1]}`);
        }
        // TrueGlide (audit du 29/12, point 3) : « simplified_tuning apply » recalcule des PID que l'envoi ne pourrait pas
        // montrer un par un dans la question des risques : refusé hors ligne
        if (/^simplified_tuning\b/i.test(c)) {
            return [`###ERROR ${c} : refusée hors ligne (changez les PID un par un)`];
        }
        // seulement des réglages : jamais une commande qui agit tout de suite sur la carte (moteurs, passerelle…)
        if (!isSettingCommand(c)) {
            return [`###ERROR ${c} : refusée hors ligne (seuls les réglages sont gardés pour l'envoi)`];
        }
        if (/^set\s+motor_output_reordering\s*=/i.test(c)) {
            return [`###ERROR ${c} : refusée hors ligne : ${MOTOR_ORDER_REASON}`];
        }
        if (!hasSendCheck(c)) {
            return [
                `###ERROR ${c} : refusée hors ligne : l'envoi ne pourrait pas vérifier que la carte l'a prise (rien n'est gardé pour l'envoi)`,
            ];
        }
        // nom de réglage inconnu de la carte récoltée (faute de frappe) : refusé, rien n'est gardé pour l'envoi
        const name = setName(c);
        const known = knownSettings(this.rec);
        if (name !== null && !known.size) {
            return [`###ERROR ${c} : récolte incomplète (pas de dump all), refusé : refaire la récolte`];
        }
        if (name !== null && !known.has(name)) {
            return [`###ERROR ${c} : réglage inconnu de cette carte, refusé (rien n'est gardé pour l'envoi)`];
        }
        // « set nom valeur » sans « = » : la vraie carte le refuserait (nom invalide) ; rien n'est gardé
        if (/^set\s/i.test(c) && !/^set\s+\w+\s*=/i.test(c)) {
            return [`###ERROR ${c} : il manque « = » (set nom = valeur), refusé (rien n'est gardé pour l'envoi)`];
        }
        const set = c.match(/^set\s+(\w+)\s*=/i);
        // TrueGlide (15/12/2026, essai TG-2612-L4) : « set nom = » sans valeur, ou valeur hors de la liste ou de la plage
        // que la carte a donnée (« Allowed values » / « Allowed range » récoltés) : refusé comme sur la vraie carte, rien
        // n'est gardé pour l'envoi (avant : la ligne vide était gardée comme changement préparé)
        const bad = set ? invalidSetValue(this.rec, c) : null;
        if (bad) {
            return [`###ERROR ${c} : ${bad}, refusé (rien n'est gardé pour l'envoi)`];
        }
        if (preparationBlocked(this.rec)) {
            return [`###ERROR ${c} : refusée hors ligne : ${preparationBlocked(this.rec)}`];
        }
        if (!NEUTRAL_CLI.test(c) && hasTabWrites(this.rec)) {
            return [`###ERROR ${c} : refusée hors ligne : ${MIX_TAB_FIRST}`];
        }
        this.rec.writes.push({ cli: c });
        // les onglets montrent le profil actif : un réglage d'un autre profil ne change pas leur affichage
        if (!set || !setOutsideActive(this.rec, set[1])) {
            applyCliSet(this.rec, c);
        }
        return [firmwareReply(c, this.rec)];
    }
}

// Dernière valeur gardée pour l'envoi par « set nom = valeur » (nom sans tenir compte des majuscules), ou null.
export function keptSetValue(rec, name) {
    const wanted = String(name).toLowerCase();
    let value = null;
    for (const w of rec?.writes ?? []) {
        const m = String(w.cli ?? "").match(/^set\s+(\w+)\s*=\s*(.*)$/i);
        if (m && m[1].toLowerCase() === wanted) {
            value = m[2].trim();
        }
    }
    return value;
}

// Valeur d'un « set » : vide, ou hors de ce que la carte a annoncé pour ce réglage (« Allowed values: A, B » ou
// « Allowed range: min - max » dans une réponse récoltée) -> raison du refus ; sinon null (rien de connu : accepté).
export function invalidSetValue(rec, command) {
    const m = String(command).match(/^set\s+(\w+)\s*=\s*(.*)$/i);
    if (!m) {
        return null;
    }
    const name = m[1].toLowerCase();
    const value = m[2].trim();
    if (!value) {
        return "valeur manquante";
    }
    for (const lines of Object.values(rec?.cli ?? {})) {
        for (let i = 0; i < lines.length; i++) {
            const l = String(lines[i]).match(/^(\w+)\s*=/);
            if (!l || l[1].toLowerCase() !== name) {
                continue;
            }
            for (let j = i + 1; j < lines.length && lines[j] !== "" && !/^\w+\s*=/.test(lines[j]); j++) {
                const values = String(lines[j]).match(/^Allowed values:\s*(.*)$/i);
                if (values) {
                    const list = values[1].split(",").map((v) => v.trim().toLowerCase());
                    return list.includes(value.toLowerCase())
                        ? null
                        : `valeur non permise (permises : ${values[1].trim()})`;
                }
                const range = String(lines[j]).match(/^Allowed range:\s*(-?\d+)\s*-\s*(-?\d+)/i);
                if (range) {
                    const n = Number(value);
                    const ok = /^-?\d+$/.test(value) && n >= Number(range[1]) && n <= Number(range[2]);
                    return ok ? null : `valeur hors plage (${range[1]} à ${range[2]})`;
                }
            }
        }
    }
    return null;
}

export function writeCodes(MSPCodes) {
    const writes = new Set();
    const live = new Set();
    const refused = new Set(OFFLINE_REFUSED_NAMES.map((n) => MSPCodes[n]).filter((c) => c !== undefined));
    for (const [name, code] of Object.entries(MSPCodes)) {
        if (/^MSP2?_(COMMON_)?SET_|^MSP2?_SET_|^MSP_COPY_PROFILE$|^MSP_SELECT_SETTING$|^MSP_EEPROM_WRITE$/.test(name)) {
            writes.add(code);
        }
        if (LIVE_CODE_NAMES.includes(name)) {
            live.add(code);
            writes.add(code);
        }
    }
    return {
        writes,
        live,
        eepromWrite: MSPCodes.MSP_EEPROM_WRITE,
        reboot: MSPCodes.MSP_REBOOT ?? MSPCodes.MSP_SET_REBOOT,
        names: MSPCodes,
        refused,
    };
}
