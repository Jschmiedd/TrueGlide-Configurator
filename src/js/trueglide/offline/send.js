// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : envoi à la vraie carte des changements préparés hors ligne. Seulement vers la carte récoltée, avec le
// même firmware. Les écritures partent dans l'ordre où elles ont été faites ; à la première refusée, rien n'est
// enregistré (la carte redémarre sans sauvegarder) ; sinon « save ».

import { dire } from "./textes.js";
import MSP from "../../msp";
import { i18n } from "../../localization";
import MSPCodes from "../../msp/MSPCodes";
import { useFlightControllerStore } from "../../../stores/fc";
import { send, isConnectionClosedError } from "../../../composables/useMspCliSession";
import {
    RISKY_MSP_NAMES,
    pidAdvancedMspRisky,
    pidMspRisky,
    backupBeforeWrite,
    compareDiffsByProfile,
    hasPendingVerification,
    riskyChanges,
    saveAndVerify,
    settingLines,
    tabWriteBefore,
    tabWriteOwnText,
    TAB_WRITE_SETTINGS,
} from "../write_guard.js";
import { dumpApresEnvoi, dumpDelta } from "./delta.js";
import { fromHex } from "./frames.js";
import { boardIdentity, sameBoard } from "./identity.js";
import { recordingSerialProblem } from "./serial_rules.js";
import {
    boardId,
    commandesSimulees,
    findBoardIndex,
    loadBoard,
    openBoard,
    saveBoard,
    setActiveBoard,
} from "./store.js";
import { actualiserListe } from "./simulation.js";
import { boardChanged } from "./harvest_state.js";
import { cliRefused, listingRefused } from "../studio_tab.js";
import { apiTooNew } from "../api_guard";
import { MEASURED_ONLY } from "../cli_safety.js";
import { getDebugModes } from "../../utils/debugModes";
import { API_VERSION_MAX_SUPPORTED } from "../../data_storage";
import { forbiddenWrite } from "./safety.js";
import { finalProfiles, harvestedProfiles, unknownSettingWrite } from "./profiles.js";
import { applyWrite } from "./writes.js";
import { invalidSetValue, writeCodes } from "./board.js";
import { cleMsp } from "./lignes.js";
import { mettreDeCote } from "./retirer.js";
import { nouveauDepart } from "./accord.js";
import {
    ajouterACorriger,
    champLu,
    cleChamp,
    commandeACorriger,
    fonctionsCoupees,
    ligneACorriger,
    lignesLisibles,
} from "./a_corriger.js";
import {
    escCoherenceProblems,
    escLegacyPendingCount,
    escPendingCount,
    escUidOf,
    readEscDrone,
    readFcMotorState,
    changesEscLinked,
} from "./esc_link.js";
import { escPassthroughPending, isEscTabHoldingPort } from "../esc_tab.js";
import { consumeCleanBoot, markSendEnded, markSendStarted, proveCleanBoot, sendInProgress } from "../clean_boot";
import {
    checkTabReread,
    describeTabChanges,
    mspReader,
    planTabWrites,
    prepareTabReread,
    readExpected,
    writeAndCheck,
} from "./tab_reread.js";

// Texte d'un refus, jamais vide : un refus reste un refus même sans traduction chargée.
const say = (key, args) => i18n.getMessage(key, args) || key;

// TrueGlide (22/11/2026) : résultat d'un envoi réussi, avec tout le résultat de la relecture (relecture en attente,
// réglages contrôlés, réglages relus avec une autre valeur) ; sinon l'écran disait « non relue » au lieu de « relue à
// la prochaine connexion », et un réglage relu avec une autre valeur n'était jamais signalé.
// TrueGlide (contre-audit de 4ba9f86f, G10) : profils actifs de la vraie carte après un envoi relu depuis la carte
// simulée (« profile N » envoyés) ; sans cela, l'envoi suivant était refusé (« autres profils actifs »). Pas pour la
// carte récoltée : ses lectures restent celles de l'ancien profil, il faut une nouvelle récolte (refus gardé).
function followSentProfiles(rec) {
    const last = finalProfiles(commandesSimulees(rec));
    for (const [kind, field] of [
        ["profile", "profil"],
        ["rateprofile", "profilRate"],
        ["battery_profile", "profilBatterie"],
    ]) {
        if (Number.isInteger(last[kind]) && Number.isInteger(rec.carte?.[field])) {
            rec.carte[field] = last[kind];
        }
    }
}

// TrueGlide (contre-audit de b6528127, D9) : carte hors ligne gardée après l'envoi ; impossible (mémoire du navigateur
// pleine, carte changée dans un autre onglet) : rend la raison, que l'écran dit (avant : exception, écran bloqué sur
// « envoi »). Rien n'est alors changé dans le navigateur : les changements préparés y restent.
function keepBoard(rec) {
    try {
        saveBoard(rec);
        boardChanged();
        return null;
    } catch (e) {
        return String(e?.message ?? e);
    }
}

export function sentResult(count, saved, file) {
    return {
        ok: true,
        count,
        verified: saved.verified,
        lost: saved.lost,
        pending: saved.pending,
        otherBoard: saved.otherBoard,
        checked: saved.checked,
        mismatches: saved.mismatches,
        unchecked: saved.unchecked,
        profiles: saved.profiles,
        replaced: saved.replaced,
        toFix: saved.toFix,
        file,
    };
}

// Relecture des écritures d'onglet ajoutée à celle du CLI : contrôlées, différentes, non relues (jamais « OK » sans
// relecture : carte pas reconnectée, configuration perdue, lecture impossible).
async function withTabReread(saved, plan) {
    const expected = Object.keys(plan.expected).length;
    const t =
        saved.verified && !saved.lost
            ? await checkTabReread(plan.expected, MSPCodes, mspReader(MSP))
            : { checked: 0, mismatches: [], unchecked: expected };
    return {
        ...saved,
        checked: (saved.checked ?? 0) + t.checked,
        mismatches: [...(saved.mismatches ?? []), ...t.mismatches],
        unchecked: (saved.unchecked ?? 0) + t.unchecked + plan.unchecked,
    };
}

// TrueGlide (28/12/2026, audit du protocole hors ligne) : écritures d'onglet de la carte hors ligne active, « champ :
// avant → après », la valeur d'avant lue sur la vraie carte branchée (rien n'est écrit). Pour la question d'envoi.
export async function previewTabChanges() {
    const own = findBoardIndex(boardIdentity(useFlightControllerStore().config).uid);
    if (own >= 0) {
        setActiveBoard(own);
    }
    const rec = loadBoard();
    const writes = commandesSimulees(rec).length ? [] : (rec?.writes ?? []);
    if (!writes.some((w) => w.cli === undefined)) {
        return [];
    }
    const plan = await prepareTabReread(writes, MSPCodes, rec.msp, mspReader(MSP));
    const { decodeIsolated } = await import("../../msp/MSPHelper");
    const lines = describeTabChanges(plan, MSPCodes, decodeIsolated);
    // une écriture d'onglet sans « avant → après » (lecture impossible ou inconnue) : la question le dira
    return Object.assign(lines, { incomplete: plan.unchecked > 0 });
}

// TrueGlide (29/12/2026, lot II) : pour la question d'envoi : la ligne « ESC du drone » (jamais le numéro unique), et
// le nombre de changements ESC préparés pas encore envoyés (ou envoi ESC incomplet).
export function escContext() {
    const uid = escUidOf(useFlightControllerStore().config.uid);
    // changements ESC en attente comptés même si leur lecture est « inconnue » (audit D4)
    return { escDrone: readEscDrone(uid), escPending: escPendingCount(uid), escLegacy: escLegacyPendingCount() };
}

// TrueGlide (29/12/2026, défaut 2) : relecture en attente faite à la connexion : tout en place (relu, rien de perdu,
// aucun écart, rien de non relu) : les changements préparés gardés pour cette relecture sont effacés. Rend true si
// effacés.
export function settlePendingSend(uid, result) {
    return settlePendingSendDetails(uid, result).settled;
}

// Carte hors ligne de ce drone qui attend une relecture : { rec, storageError } (rec null : aucune). Rien pendant un
// envoi de cet onglet : il tient lui-même cette carte à jour.
function waitingBoard(uid) {
    const own = sendInProgress() ? -1 : findBoardIndex(uid);
    if (own < 0) {
        return { rec: null, storageError: null };
    }
    try {
        setActiveBoard(own);
    } catch (e) {
        return { rec: null, storageError: String(e?.message ?? e) };
    }
    const rec = loadBoard();
    return { rec: rec?.enAttenteRelecture ? rec : null, storageError: null };
}

// TrueGlide (contre-audit de 0829b0a1, E6) : la carte hors ligne attend une relecture qui n'est plus prévue (liste des
// relectures effacée avant que la carte hors ligne ait pu être enregistrée, mémoire du navigateur pleine ou vidée) :
// l'attente est levée, les changements préparés restent. { released, storageError } : l'écran dit les deux.
export function releaseLostReread(uid) {
    const { rec, storageError: unread } = hasPendingVerification(uid)
        ? { rec: null, storageError: null }
        : waitingBoard(uid);
    if (!rec) {
        return { released: false, storageError: unread };
    }
    rec.enAttenteRelecture = false;
    const storageError = keepBoard(rec);
    return { released: storageError === null, storageError };
}

// TrueGlide (audit du lot 4 de b6528127, P2) : même chose, avec la raison si la carte hors ligne n'a pas pu être mise à
// jour (mémoire du navigateur pleine…) : { settled, storageError }. L'écran la dit (avant : « relu, tout en place »,
// et les changements restaient en attente sans le dire).
export function settlePendingSendDetails(uid, result) {
    const { rec, storageError: unread } = result ? waitingBoard(uid) : { rec: null, storageError: null };
    if (!rec) {
        return { settled: false, storageError: unread };
    }
    // TrueGlide (contre-audit de 0829b0a1, E6) : relecture incomplète : refaite à la connexion suivante
    // (runPendingVerification), toujours attendue
    if (!result.lost && (!result.verified || (result.unanswered ?? result.unchecked))) {
        return { settled: false, storageError: null };
    }
    // relecture complète mais pas tout en place : les changements restent préparés (pour un nouvel envoi) et la
    // relecture n'est plus attendue : la carte hors ligne peut de nouveau préparer
    if (result.lost || result.mismatches?.length) {
        rec.enAttenteRelecture = false;
        return { settled: false, storageError: keepBoard(rec) };
    }
    nouveauDepart(rec);
    rec.notReread = [];
    rec.enAttenteRelecture = false;
    // référence du prochain envoi, comme après un envoi relu tout de suite
    rec.reference = result.after ? settingLines(result.after) : null;
    if (commandesSimulees(rec).length) {
        followSentProfiles(rec);
        simulatedSent(rec.simulee);
    }
    const storageError = keepBoard(rec);
    return { settled: storageError === null, storageError };
}

// TrueGlide (contre-audit de 4ba9f86f, G11) : lignes du « dump all » qui sont des valeurs PAR DÉFAUT : celles absentes du
// « diff all » de la même récolte, profil par profil (avant : une valeur réglée à la récolte, remise par défaut depuis
// sur la vraie carte, passait pour la valeur d'avant, et la question à risque n'était pas posée). null sans les deux.
export function defaultLines(dump, diff) {
    if (!Array.isArray(dump) || !Array.isArray(diff)) {
        return null;
    }
    const walk = (lines, visit) => {
        let section = "";
        for (const raw of lines) {
            const line = String(raw).trim();
            if (/^(profile|rateprofile|battery_profile|osd_profile)\s+\d+$/i.test(line)) {
                section = line.toLowerCase();
                visit(line, null);
            } else {
                visit(line, `${section}|${line.match(/^set\s+(\w+)\s*=/i)?.[1]?.toLowerCase() ?? line}`);
            }
        }
    };
    const set = new Set();
    walk(diff, (line, key) => key && set.add(key));
    const out = [];
    walk(dump, (line, key) => (key === null || !set.has(key)) && out.push(line));
    return out;
}

// Envoi relu depuis la carte simulée : la vraie carte est comme elle, sauf les commandes mises de côté
function simulatedSent(simulee) {
    const exclues = simulee.exclues ?? [];
    const apres = simulee.baseApres ?? simulee.base;
    simulee.base = dumpApresEnvoi(simulee.base, apres, exclues);
    // les commandes mises de côté restent dans la liste, avec leur profil : la carte simulée les a encore
    simulee.commandes = exclues.length ? dumpDelta(simulee.base, apres) : [];
}

// Écriture refusée par la vraie carte : elle passe dans « À corriger » et ne repart pas toute seule ; le reste demeure
// préparé, et le pilote choisit à l'envoi suivant.
// { aside, storageError } ; aside false : un « profile N » refusé reste (ses réglages iraient dans un autre profil).
async function setAside(rec, n, w, refus) {
    const { decodeIsolated } = await import("../../msp/MSPHelper");
    const mise = mettreDeCote(rec, writeCodes(MSPCodes), n, decodeIsolated);
    if (!mise) {
        return { aside: false, storageError: null };
    }
    const raison = dire("tfHlRealRefused", refus);
    ajouterACorriger(
        rec,
        w.cli === undefined ? pageACorriger(w, mise, raison) : [commandeACorriger(w.cli, mise.contexte, { raison })],
    );
    return { aside: true, storageError: keepBoard(rec) };
}

// Page d'un onglet refusée : une ligne par réglage perdu, en clair ; la page elle-même seulement si rien n'en est connu
function pageACorriger(w, { profils, perdus = [], champs = [] }, raison) {
    const { cle, precision } = cleMsp(w.code, fromHex(w.payload ?? ""), MSPCodes, profils);
    const lignes = [
        ...perdus.map((p) => commandeACorriger(p.commande, p.contexte, { raison })),
        ...champs.map(({ contexte, texte }) => {
            const { champ, reglage, valeur } = champLu(texte);
            const profil = contexte ? ` (${contexte})` : "";
            return ligneACorriger({
                cle: `${cle}:${cleChamp(champ)}${profil}`,
                page: cle,
                reglage: contexte ? dire("tfHlPair", reglage, `(${contexte})`) : reglage,
                valeur,
                raison,
            });
        }),
    ];
    const nom = Object.keys(MSPCodes).find((k) => MSPCodes[k] === Number(w.code)) ?? `MSP ${w.code}`;
    return lignes.length ? lignes : [ligneACorriger({ cle, reglage: `${nom}${precision}`, raison })];
}

// Fonction que le firmware a coupée en enregistrant (GPS sans port série) : la carte l'a acceptée avant « save », la
// renvoyer telle quelle donnerait le même résultat. Elle passe dans « À corriger », le reste de l'envoi est confirmé.
async function functionsCutBySave(rec, saved, expected, commands, read) {
    const code = MSPCodes.MSP_FEATURE_CONFIG;
    const key = Object.keys(expected).find((k) => Number(k.split(":")[0]) === code);
    if (!key && !commands.some((c) => /^feature\s/i.test(c))) {
        return saved;
    }
    const got = await read(code, "").catch(() => null);
    if (!got) {
        return saved;
    }
    const { lignes, seules } = fonctionsCoupees(key ?? `${code}:`, expected[key] ?? null, got, commands);
    if (!lignes.length) {
        return saved;
    }
    ajouterACorriger(rec, lignes);
    const mismatches = saved.mismatches.filter((m) => !(seules && m.startsWith("MSP_FEATURE_CONFIG")));
    return { ...saved, mismatches, toFix: lignesLisibles(lignes) };
}

// TrueGlide (01/01/2027) : même contrôle pour une relecture faite plus tard (connexion automatique éteinte). r : résultat
// de runPendingVerification ; rendu avec toFix, ou tel quel.
export async function cutFunctionsAfterReread(uid, r, read = mspReader(MSP)) {
    const rec = r?.verified && !r.lost ? waitingBoard(uid).rec : null;
    if (!rec) {
        return r;
    }
    const checked = await functionsCutBySave(rec, r, r.tabExpected ?? {}, r.commands ?? [], read);
    // « À corriger » pas enregistrable : l'écart reste signalé et les changements restent préparés
    return checked.toFix && keepBoard(rec) === null ? checked : r;
}

// TrueGlide (01/01/2027) : écritures d'onglet qui changent seulement le mode debug ou le choix du gyroscope, lues sur la
// vraie carte : écriture -> lignes « réglage, valeur d'avant » (Map). Lecture impossible : écriture absente de la Map.
async function ownTextLines(writes) {
    const out = new Map();
    const api = useFlightControllerStore().config?.apiVersion;
    const read = mspReader(MSP);
    for (const name of ["MSP_SET_ADVANCED_CONFIG", "MSP_SET_SENSOR_ALIGNMENT"]) {
        const own = writes.filter((w) => w.cli === undefined && Number(w.code) === MSPCodes[name]);
        const current = own.length ? await read(MSPCodes[name.replace("_SET_", "_")], "").catch(() => null) : null;
        for (const w of current ? own : []) {
            const lines = tabWriteOwnText(name, fromHex(w.payload ?? ""), fromHex(current), api, getDebugModes(api));
            if (lines) {
                out.set(w, lines);
            }
        }
    }
    return out;
}

// Rend { ok } ou { ok: false, reason, index, write, reply }.
// TrueGlide (28/12/2026, audit) : contrôles faits avant toute sauvegarde ou question (firmware, carte, écritures,
// valeurs, ports). Rend { ok: true, rec, writes } ou le refus { ok: false, reason, … }.
export async function checkBeforeSend() {
    // TrueGlide (15/12/2026) : carte au firmware plus récent que ce logiciel (récoltée par un logiciel plus récent,
    // par exemple) : lecture seule, rien n'est envoyé, même par le CLI
    const api = useFlightControllerStore().config?.apiVersion;
    if (apiTooNew(api, API_VERSION_MAX_SUPPORTED)) {
        return { ok: false, reason: "api", reply: api };
    }
    // TrueGlide (29/12/2026, lot II) : jamais pendant que l'onglet ESC tient la carte, ni avant que la carte ait
    // redémarré après la passerelle ESC (elle est alors relue avant toute écriture)
    if (isEscTabHoldingPort() || escPassthroughPending({ uid: boardIdentity(useFlightControllerStore().config).uid })) {
        return { ok: false, reason: "esc" };
    }
    // TrueGlide (29/12/2026, audit du lot II, D5) : avant chaque envoi, la carte est redémarrée sans rien enregistrer
    // (mémoire vive = mémoire enregistrée), puis relue ; rien d'écrit depuis
    // (preuve : temps de fonctionnement de la carte lu dans « status », audit du 29/12)
    if (!(await proveCleanBoot((c) => send(c, { timeoutMs: 5000 })))) {
        return { ok: false, reason: "redemarrage" };
    }
    // la carte hors ligne de ce drone (même numéro unique que la carte branchée), parmi celles gardées
    const own = findBoardIndex(boardIdentity(useFlightControllerStore().config).uid);
    if (own >= 0) {
        setActiveBoard(own);
    }
    if (loadBoard()?.simulee?.enregistrementEnCours) {
        return { ok: false, reason: "enregistrementPerdu" };
    }
    if (loadBoard()?.simulee?.listePerimee) {
        let fresh = false;
        try {
            fresh = await actualiserListe(boardId(openBoard()));
        } catch (e) {
            // mémoire du navigateur pleine : la liste ne peut pas être gardée
            console.warn("[OFFLINE]", e?.message ?? e);
        }
        boardChanged();
        if (!fresh) {
            return { ok: false, reason: "listePerimee" };
        }
    }
    const rec = loadBoard();
    // carte simulée : commandes du CLI tirées des « dump all » ; sinon, écritures gardées par la carte hors ligne.
    // TrueGlide (08/12/2026) : plus de retour aux profils actifs récoltés ; le dernier profil choisi reste actif.
    // TrueGlide (contre-audit de 0829b0a1, E7) : changements préparés sur la carte simulée ET sur la carte récoltée
    // (carte gardée par une version d'avant) : un envoi ne prendrait que les premiers et effacerait les autres
    if (commandesSimulees(rec).length && rec.writes?.length) {
        return { ok: false, reason: "deuxCartes" };
    }
    const writes = commandesSimulees(rec).length
        ? commandesSimulees(rec).map((cli) => ({ cli }))
        : [...(rec?.writes ?? [])];
    if (!writes.length) {
        return { ok: false, reason: "vide" };
    }
    // jamais une commande qui agit tout de suite sur la carte (fichier carte modifié à la main, par exemple)
    const forbidden = forbiddenWrite(writes, MSPCodes);
    if (forbidden) {
        return { ok: false, reason: "interdit", write: forbidden };
    }
    // réglage au nom inconnu de la carte (faute de frappe gardée par un ancien logiciel, fichier modifié) : rien n'est envoyé
    const unknown = unknownSettingWrite(rec, writes);
    if (unknown) {
        return { ok: false, reason: "interdit", write: unknown };
    }
    // TrueGlide (28/12/2026) : valeurs contrôlées à nouveau à l'envoi (fichier carte modifié, logiciel plus ancien) :
    // « set » sans « = » (« set nom », « set nom valeur »), valeur vide, ou hors de la liste ou de la plage données par la carte
    const badValue = writes.find(
        (w) =>
            w.cli !== undefined &&
            ((/^set\s/i.test(w.cli.trim()) && !/^set\s+\w+\s*=/i.test(w.cli.trim())) ||
                invalidSetValue(rec, w.cli) !== null),
    );
    if (badValue) {
        // TrueGlide (29/12/2026, défaut 5) : message à part (avant : « n'est pas un réglage »)
        return { ok: false, reason: "valeur", write: badValue };
    }
    const check = sameBoard(rec.carte, boardIdentity(useFlightControllerStore().config));
    if (!check.ok) {
        return { ok: false, reason: check.reason };
    }
    // ports que le firmware refuserait (il les remettrait tous par défaut, récepteur compris) : rien n'est envoyé.
    // TrueGlide (contre-audit de b6528127, D11) : carte simulée aussi (règle 5), sur ses commandes à envoyer (avant :
    // pas de contrôle, « le firmware simulé les a jugés »)
    const ports = recordingSerialProblem(
        commandesSimulees(rec).length ? { ...rec, writes: commandesSimulees(rec).map((cli) => ({ cli })) } : rec,
        MSPCodes,
    );
    if (ports) {
        return { ok: false, reason: "ports", reply: ports };
    }
    // TrueGlide (29/12/2026, lot II) : l'envoi change un réglage qui doit aller avec les ESC (sens, 3D, protocole,
    // DShot bidirectionnel, mélangeur) : il faut une lecture des ESC de ce drone (onglet ESC) pour vérifier l'accord
    const escLinked = await changesEscLinked(writes, MSPCodes, mspReader(MSP), applyWrite);
    if (escLinked && !readEscDrone(escUidOf(useFlightControllerStore().config.uid))) {
        return { ok: false, reason: "escInconnus" };
    }
    // TrueGlide (28/12/2026, audit ; 29/12, défaut 7) : écriture d'onglet que la carte ne pourra pas relire (pas de
    // lecture connue, ou lecture d'un profil quand l'envoi change de profil), à risque ou non : refusée ici, avant la
    // sauvegarde et les questions
    const blind = planTabWrites(writes, MSPCodes, rec.msp).find((p) => !p.checkable);
    if (blind) {
        const profile = writes.some((w) =>
            /^(profile|rateprofile|battery_profile)\s+\d+$/i.test(String(w.cli ?? "").trim()),
        );
        return { ok: false, reason: "nonRelisible", profile, write: blind.write };
    }
    return { ok: true, rec, writes, escLinked };
}

// TrueGlide (contre-audit de b6528127, D3) : la marque « envoi en cours » est retirée à la fin, quelle qu'elle soit ;
// seule une page coupée pendant l'envoi la laisse (la carte est alors redémarrée sans enregistrer à sa connexion).
// TrueGlide (contre-audit de 0829b0a1, E1) : retirée seulement si l'envoi a réussi ; arrêté après des écritures, elle
// reste (la carte est redémarrée sans enregistrer à sa prochaine connexion, même si le redémarrage demandé ici n'a pas
// eu lieu : liaison coupée).
export async function sendPrepared(options = {}) {
    let result;
    try {
        result = await sendPreparedSteps(options);
        return result;
    } finally {
        markSendEnded({ keep: !result?.ok });
    }
}

async function sendPreparedSteps({
    onProgress,
    force = false,
    risksOk = false,
    backup: earlier = null,
    seen = null,
} = {}) {
    const pre = await checkBeforeSend();
    if (!pre.ok) {
        return pre;
    }
    // TrueGlide (contre-audit de 0829b0a1, E3) : la carte hors ligne montrée dans les questions (seen : son id et sa
    // version lus avant la 1re question) a changé depuis (autre onglet du navigateur) : rien n'est envoyé, un
    // changement pas montré ne part jamais
    if (seen && (pre.rec?.id !== seen.id || (pre.rec?.rev ?? 0) !== (seen.rev ?? 0))) {
        return { ok: false, reason: "changeeAilleurs" };
    }
    const { rec, writes } = pre;
    // nombre dit à l'écran : des réglages, comme la liste « Changements préparés »
    const { pendingCount } = await import("./nombre.js");
    const count = pendingCount(rec);
    // sauvegarde de la vraie carte sur l'ordinateur avant toute écriture (audit du 06/11/2026)
    // (la sauvegarde faite juste avant la question « envoyer quand même ? » est reprise : un seul fichier)
    const backup = earlier?.ok ? earlier : await backupBeforeWrite(rec.carte?.drone || rec.carte?.nom);
    if (!backup.ok) {
        return { ok: false, reason: "sauvegarde", reply: backup.reason };
    }
    // la carte a-t-elle changé depuis la récolte (ou depuis le dernier envoi vérifié) ? L'envoi écraserait ces
    // changements : le pilote décide, en connaissance de cause.
    const reference = rec.reference ?? (rec.envoye ? null : rec.cli?.["diff all"]);
    // (contre-audit de 0829b0a1, E8) profil par profil : un profil remis par défaut est vu même si la même ligne est
    // dans un autre profil
    const changes = reference ? compareDiffsByProfile(reference, backup.lines) : null;
    const changed = !reference || changes.missing.length + changes.added.length > 0;
    if (changed && !force) {
        const lignes = changes ? [...changes.added, ...changes.missing] : [];
        // « section | set nom = valeur » : les valeurs mesurées par la carte, que l'envoi ne remplace pas, à part
        const reglages = lignes.filter((l) => !MEASURED_ONLY.test(l.split(" | ")[1]));
        const dites = reglages.length ? reglages : lignes;
        return {
            ok: false,
            reason: reference ? "changee" : "inconnue",
            count: dites.length,
            lignes: dites.slice(0, 10),
            mesures: lignes.length > 0 && !reglages.length,
            mesurees: lignes.length - reglages.length,
            file: backup.file,
            backup,
        };
    }
    // changements à risque (moteurs, mélangeur, failsafe, armement, orientation) : confirmation à part, avec la valeur
    // d'avant (contre-audit N4)
    const cliCommands = writes.filter((w) => w.cli !== undefined).map((w) => w.cli);
    // profil PID de chaque écriture : le profil actif récolté, puis chaque « profile N » gardé, dans l'ordre (les PID
    // envoyés sont comparés à la valeur de ce profil, pas à celle d'un autre)
    const startProfile = harvestedProfiles(rec)?.profile ?? null;
    let running = startProfile;
    const profileOf = writes.map((w) => {
        const m = String(w.cli ?? "").match(/^profile\s+(\d+)$/i);
        if (m) {
            running = Number(m[1]);
        }
        return running;
    });
    const riskyCodes = new Set(RISKY_MSP_NAMES.map((n) => MSPCodes[n]).filter((c) => c !== undefined));
    // PID absents de la sauvegarde (valeur par défaut) : valeur du « dump all » récolté sur cette carte, seulement pour
    // ceux qui étaient déjà par défaut à la récolte
    const dump = defaultLines(rec.cli?.["dump all"], rec.cli?.["diff all"]);
    const ownText = await ownTextLines(writes);
    const risky = [
        ...riskyChanges(cliCommands, backup.lines, startProfile, dump, { sameAsTabs: true }),
        ...writes
            .filter((w) => w.cli === undefined && riskyCodes.has(Number(w.code)) && !ownText.has(w))
            .map((w) => {
                const name = Object.keys(MSPCodes).find((k) => MSPCodes[k] === Number(w.code));
                const profile = profileOf[writes.indexOf(w)];
                return { command: name ?? `MSP ${w.code}`, before: tabWriteBefore(name, backup.lines, profile) };
            }),
        // la même page enregistrée deux fois : une seule ligne
        ...new Map([...ownText.values()].flat().map((r) => [r.command, r])).values(),
        // chaque PID changé depuis l'onglet PID (défaut 10), F et D max compris (audit du 29/12, point 3)
        ...writes.flatMap((w, i) => {
            if (w.cli !== undefined) {
                return [];
            }
            const code = Number(w.code);
            if (code === MSPCodes.MSP_SET_PID) {
                return pidMspRisky([...fromHex(w.payload)], backup.lines, profileOf[i], dump);
            }
            if (code === MSPCodes.MSP_SET_PID_ADVANCED) {
                return pidAdvancedMspRisky([...fromHex(w.payload)], backup.lines, profileOf[i], dump);
            }
            return [];
        }),
    ];
    if (risky.length && !risksOk) {
        return { ok: false, reason: "risque", risky, file: backup.file, backup };
    }
    // TrueGlide (28/12/2026) : réponses attendues des lectures que changent les écritures d'onglet, pour les relire
    // après l'enregistrement (lues sur la vraie carte avant toute écriture)
    // TrueGlide (28/12/2026, audit) : chaque écriture d'onglet relisible est contrôlée par la carte juste avant et
    // juste après elle, en mémoire vive ; valeur pas prise telle quelle, ou lecture impossible d'une écriture à risque :
    // arrêt, la carte redémarre sans enregistrer
    const plan = planTabWrites(writes, MSPCodes, rec.msp);
    const read = mspReader(MSP);
    const tabUnchecked = plan.filter((p) => !p.checkable).length;
    const stop = async (i, w, reply, unread = false) => {
        const { reinitializeConnection } = await import("../../serial_backend");
        reinitializeConnection();
        const { aside, storageError } = unread
            ? { aside: false, storageError: null }
            : await setAside(rec, i, w, reply);
        return {
            ok: false,
            reason: "refus",
            index: i,
            write: w,
            reply,
            file: backup.file,
            aside,
            storageError,
        };
    };
    // le redémarrage d'avant l'envoi est utilisé : le prochain envoi en demandera un autre
    consumeCleanBoot();
    markSendStarted(boardIdentity(useFlightControllerStore().config).uid);
    for (let i = 0; i < writes.length; i++) {
        onProgress?.({ step: i + 1, total: writes.length });
        const w = writes[i];
        let refused = null;
        try {
            if (w.cli !== undefined) {
                refused = cliRefused(await send(w.cli), w.cli);
                // TrueGlide (29/12/2026, défaut 6) : commande sans réponse précise : relue dans sa liste
                if (!refused) {
                    refused = await listingRefused(w.cli, (c) => send(c));
                }
            } else {
                const p = plan.find((x) => x.write === w);
                const writeNow = async () => {
                    const r = await MSP.promise(w.code, fromHex(w.payload));
                    refused = r?.unsupported ? say("tfOfflineReplyUnsupported") : null;
                };
                if (p?.checkable) {
                    const c = await writeAndCheck(p, MSPCodes, read, writeNow);
                    if (!refused && c.unreadable) {
                        // TrueGlide (29/12/2026, défaut 7) : lecture impossible : arrêt, à risque ou non
                        return await stop(i, w, say("tfOfflineReplyRiskyUnread"), true);
                    } else if (!refused && !c.ok) {
                        refused = say("tfOfflineReplyNotTaken", [c.mismatches.slice(0, 3).join(" ; ")]);
                    }
                } else {
                    await writeNow();
                }
            }
        } catch (e) {
            if (isConnectionClosedError(e)) {
                // liaison coupée : rien n'a été enregistré (les réglages envoyés n'étaient qu'en mémoire vive)
                return { ok: false, reason: "coupure", index: i, file: backup.file };
            }
            refused = String(e?.message ?? e);
        }
        if (refused) {
            // rien n'est enregistré : la carte redémarre sans sauvegarder
            return await stop(i, w, refused);
        }
    }
    // TrueGlide (29/12/2026, lot II) : accord carte / ESC vérifié sur la carte elle-même, en mémoire vive, après toutes
    // les écritures et avant « save » ; désaccord ou lecture impossible : la carte redémarre sans enregistrer
    if (pre.escLinked) {
        const escDrone = readEscDrone(escUidOf(useFlightControllerStore().config.uid));
        let fc = null;
        try {
            fc = await readFcMotorState((c) => send(c), backup.lines);
        } catch {
            fc = null;
        }
        const problems = !escDrone || !fc ? [say("tfOfflineEscNotChecked")] : escCoherenceProblems(fc, escDrone);
        if (problems.length) {
            const { reinitializeConnection } = await import("../../serial_backend");
            reinitializeConnection();
            return { ok: false, reason: "escDesaccord", reply: problems.join(" ; "), file: backup.file };
        }
    }
    // réponse attendue après « save » : l'état en mémoire vive après toutes les écritures (CLI compris)
    const keys = [...new Set(plan.filter((p) => p.checkable).flatMap((p) => p.keys))];
    const expected = await readExpected(keys, MSPCodes, read);
    const tabPlan = {
        expected,
        unchecked: tabUnchecked + keys.filter((k) => !(k in expected)).length,
        total: plan.length,
    };
    // réglages changés par les écritures d'onglet : leur ligne de la sauvegarde peut disparaître sans perte (défaut 4)
    const names = Object.fromEntries(Object.entries(MSPCodes).map(([k, v]) => [v, k]));
    const touched = [
        ...new Set(
            writes
                .filter((w) => w.cli === undefined)
                .map((w) => TAB_WRITE_SETTINGS[names[Number(w.code)]]?.source)
                .filter(Boolean),
        ),
    ];
    // TrueGlide (contre-audit de 0829b0a1, E10) : envoi depuis la carte récoltée : le « dump all » de la récolte n'est
    // plus celui de la vraie carte ; la carte simulée, qui en part, ne s'ouvre plus avant une nouvelle récolte
    if (!commandesSimulees(rec).length) {
        rec.recolteDepassee = true;
    }
    let saved = await saveAndVerify(backup.lines, {
        commands: cliCommands,
        file: backup.file,
        tabExpected: expected,
        touched,
    });
    if (saved.ok && tabPlan.total) {
        saved = await withTabReread(saved, tabPlan);
    }
    if (saved.ok && saved.verified && !saved.lost) {
        saved = await functionsCutBySave(rec, saved, expected, cliCommands, read);
    }
    if (!saved.ok) {
        // TrueGlide (28/12/2026) : enregistrement non confirmé : la carte redémarre sans enregistrer, pour que les
        // réglages envoyés ne restent pas actifs en mémoire vive (avant : la carte gardait de quoi voler avec)
        const { reinitializeConnection } = await import("../../serial_backend");
        reinitializeConnection();
        const reply = String(saved.error?.message ?? saved.error);
        if (saved.uncertain) {
            // la carte a peut-être enregistré : changements préparés gardés, relecture à la prochaine connexion
            rec.enAttenteRelecture = true;
            rec.dernierEnvoi = {
                date: new Date().toISOString(),
                count,
                verified: false,
                lost: false,
                file: backup.file,
            };
            const storageError = keepBoard(rec);
            return { ok: false, reason: "saveIncertain", reply, file: backup.file, storageError };
        }
        return { ok: false, reason: "save", reply, file: backup.file };
    }
    // TrueGlide (28/12/2026) : relecture qui trouve la configuration perdue ou un réglage différent : les changements
    // préparés sont gardés, pour un nouvel envoi (avant : ils étaient effacés)
    // TrueGlide (29/12/2026, défaut 2) : enregistré mais pas encore relu (carte pas reconnectée) : gardés aussi, jusqu'à
    // la relecture à la prochaine connexion (avant : effacés sans relecture)
    if (saved.lost || saved.mismatches?.length || !saved.verified) {
        rec.envoye = new Date().toISOString();
        rec.reference = null;
        rec.enAttenteRelecture = !saved.verified && !saved.lost;
        rec.dernierEnvoi = {
            date: rec.envoye,
            count,
            verified: saved.verified,
            lost: saved.lost,
            file: backup.file,
        };
        const storageError = keepBoard(rec);
        // kept : changements encore préparés, dit à l'écran (l'envoi a eu lieu, mais rien n'est confirmé)
        return { ...sentResult(count, saved, backup.file), kept: count, storageError };
    }
    nouveauDepart(rec);
    rec.notReread = [];
    rec.enAttenteRelecture = false;
    if (commandesSimulees(rec).length) {
        // la vraie carte est maintenant comme la carte simulée : nouveau départ
        followSentProfiles(rec);
        simulatedSent(rec.simulee);
    }
    rec.envoye = new Date().toISOString();
    // référence pour le prochain envoi : la carte relue après l'enregistrement (sinon inconnue)
    rec.reference = saved.verified && !saved.lost ? settingLines(saved.after) : null;
    rec.dernierEnvoi = {
        date: rec.envoye,
        count,
        verified: saved.verified,
        lost: saved.lost,
        file: backup.file,
    };
    const storageError = keepBoard(rec);
    return { ...sentResult(count, saved, backup.file), storageError };
}
