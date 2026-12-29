// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : envoi à la vraie carte des changements préparés hors ligne. Seulement vers la carte récoltée, avec le
// même firmware. Les écritures partent dans l'ordre où elles ont été faites ; à la première refusée, rien n'est
// enregistré (la carte redémarre sans sauvegarder) ; sinon « save ».

import MSP from "../../msp";
import { i18n } from "../../localization";
import MSPCodes from "../../msp/MSPCodes";
import { useFlightControllerStore } from "../../../stores/fc";
import { send, isConnectionClosedError } from "../../../composables/useMspCliSession";
import {
    RISKY_MSP_NAMES,
    pidMspRisky,
    backupBeforeWrite,
    compareDiffs,
    riskyChanges,
    saveAndVerify,
    settingLines,
    tabWriteBefore,
} from "../write_guard.js";
import { fromHex } from "./frames.js";
import { boardIdentity, sameBoard } from "./identity.js";
import { recordingSerialProblem } from "./serial_rules.js";
import { findBoardIndex, loadBoard, saveBoard, setActiveBoard } from "./store.js";
import { boardChanged } from "./harvest_state.js";
import { cliRefused } from "../studio_tab.js";
import { apiTooNew } from "../api_guard";
import { API_VERSION_MAX_SUPPORTED } from "../../data_storage";
import { forbiddenWrite } from "./safety.js";
import { harvestedProfiles, unknownSettingWrite } from "./profiles.js";
import { invalidSetValue } from "./board.js";
import { escCoherenceProblems, escUidOf, readEscDrone, readFcMotorState, touchesEscLinked } from "./esc_link.js";
import { escPassthroughPending, isEscTabHoldingPort } from "../esc_tab.js";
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
export function sentResult(count, saved, file) {
    return {
        ok: true,
        count,
        verified: saved.verified,
        lost: saved.lost,
        pending: saved.pending,
        checked: saved.checked,
        mismatches: saved.mismatches,
        unchecked: saved.unchecked,
        profiles: saved.profiles,
        replaced: saved.replaced,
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
    const writes = rec?.simulee?.commandes?.length ? [] : (rec?.writes ?? []);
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
    const escDrone = readEscDrone(escUidOf(useFlightControllerStore().config.uid));
    return { escDrone, escPending: escDrone?.prepared ?? 0 };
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
    if (isEscTabHoldingPort() || escPassthroughPending()) {
        return { ok: false, reason: "esc" };
    }
    // la carte hors ligne de ce drone (même numéro unique que la carte branchée), parmi celles gardées
    const own = findBoardIndex(boardIdentity(useFlightControllerStore().config).uid);
    if (own >= 0) {
        setActiveBoard(own);
    }
    const rec = loadBoard();
    // carte simulée : commandes du CLI tirées des « dump all » ; sinon, écritures gardées par la carte hors ligne.
    // TrueGlide (08/12/2026) : plus de retour aux profils actifs récoltés ; le dernier profil choisi reste actif.
    const writes = rec?.simulee?.commandes?.length
        ? rec.simulee.commandes.map((cli) => ({ cli }))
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
        return { ok: false, reason: "interdit", write: badValue };
    }
    const check = sameBoard(rec.carte, boardIdentity(useFlightControllerStore().config));
    if (!check.ok) {
        return { ok: false, reason: check.reason };
    }
    // ports que le firmware refuserait (il les remettrait tous par défaut, récepteur compris) : rien n'est envoyé.
    // La carte simulée fait tourner le vrai firmware : elle les a déjà jugés elle-même.
    const ports = rec.simulee?.commandes?.length ? null : recordingSerialProblem(rec, MSPCodes);
    if (ports) {
        return { ok: false, reason: "ports", reply: ports };
    }
    // TrueGlide (29/12/2026, lot II) : l'envoi change un réglage qui doit aller avec les ESC (sens, 3D, protocole,
    // DShot bidirectionnel, mélangeur) : il faut une lecture des ESC de ce drone (onglet ESC) pour vérifier l'accord
    if (touchesEscLinked(writes, MSPCodes) && !readEscDrone(escUidOf(useFlightControllerStore().config.uid))) {
        return { ok: false, reason: "escInconnus" };
    }
    // TrueGlide (28/12/2026, audit) : écriture d'onglet à risque (moteurs, failsafe, ports, récepteur…) que la carte ne
    // pourra pas relire (pas de lecture connue, ou lecture d'un profil quand l'envoi change de profil) : refusée ici,
    // avant la sauvegarde et les questions
    const riskyCodes = new Set(RISKY_MSP_NAMES.map((n) => MSPCodes[n]).filter((c) => c !== undefined));
    const blind = planTabWrites(writes, MSPCodes, rec.msp).find((p) => !p.checkable && riskyCodes.has(p.code));
    if (blind) {
        const profile = writes.some((w) =>
            /^(profile|rateprofile|battery_profile)\s+\d+$/i.test(String(w.cli ?? "").trim()),
        );
        return { ok: false, reason: "nonRelisible", profile, write: blind.write };
    }
    return { ok: true, rec, writes };
}

export async function sendPrepared({ onProgress, force = false, risksOk = false, backup: earlier = null } = {}) {
    const pre = await checkBeforeSend();
    if (!pre.ok) {
        return pre;
    }
    const { rec, writes } = pre;
    // sauvegarde de la vraie carte sur l'ordinateur avant toute écriture (audit du 06/11/2026)
    // (la sauvegarde faite juste avant la question « envoyer quand même ? » est reprise : un seul fichier)
    const backup = earlier?.ok ? earlier : await backupBeforeWrite(rec.carte?.drone || rec.carte?.nom);
    if (!backup.ok) {
        return { ok: false, reason: "sauvegarde", reply: backup.reason };
    }
    // la carte a-t-elle changé depuis la récolte (ou depuis le dernier envoi vérifié) ? L'envoi écraserait ces
    // changements : le pilote décide, en connaissance de cause.
    const reference = rec.reference ?? (rec.envoye ? null : rec.cli?.["diff all"]);
    const changes = reference ? compareDiffs(reference, backup.lines) : null;
    const changed = !reference || changes.missing.length + changes.added.length > 0;
    if (changed && !force) {
        return {
            ok: false,
            reason: reference ? "changee" : "inconnue",
            count: changes ? changes.missing.length + changes.added.length : 0,
            lignes: changes ? [...changes.added, ...changes.missing].slice(0, 10) : [],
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
    const risky = [
        ...riskyChanges(cliCommands, backup.lines, startProfile),
        ...writes
            .filter((w) => w.cli === undefined && riskyCodes.has(Number(w.code)))
            .map((w) => {
                const name = Object.keys(MSPCodes).find((k) => MSPCodes[k] === Number(w.code));
                const profile = profileOf[writes.indexOf(w)];
                return { command: name ?? `MSP ${w.code}`, before: tabWriteBefore(name, backup.lines, profile) };
            }),
        // PID changés fortement depuis l'onglet PID (audit du 07/11/2026)
        ...writes.flatMap((w, i) =>
            w.cli === undefined && Number(w.code) === MSPCodes.MSP_SET_PID
                ? pidMspRisky([...fromHex(w.payload)], backup.lines, profileOf[i])
                : [],
        ),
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
    let tabUnchecked = plan.filter((p) => !p.checkable).length;
    const stop = async (i, w, reply) => {
        const { reinitializeConnection } = await import("../../serial_backend");
        reinitializeConnection();
        return { ok: false, reason: "refus", index: i, write: w, reply, file: backup.file };
    };
    for (let i = 0; i < writes.length; i++) {
        onProgress?.({ step: i + 1, total: writes.length });
        const w = writes[i];
        let refused = null;
        try {
            if (w.cli !== undefined) {
                refused = cliRefused(await send(w.cli), w.cli);
            } else {
                const p = plan.find((x) => x.write === w);
                const writeNow = async () => {
                    const r = await MSP.promise(w.code, fromHex(w.payload));
                    refused = r?.unsupported ? say("tfOfflineReplyUnsupported") : null;
                };
                if (p?.checkable) {
                    const c = await writeAndCheck(p, MSPCodes, read, writeNow);
                    if (!refused && c.unreadable) {
                        if (riskyCodes.has(Number(w.code))) {
                            return await stop(i, w, say("tfOfflineReplyRiskyUnread"));
                        }
                        tabUnchecked++;
                        p.checkable = false;
                        await writeNow();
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
    if (touchesEscLinked(writes, MSPCodes)) {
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
    const expected = await readExpected(keys, read);
    const tabPlan = {
        expected,
        unchecked: tabUnchecked + keys.filter((k) => !(k in expected)).length,
        total: plan.length,
    };
    let saved = await saveAndVerify(backup.lines, { commands: cliCommands, file: backup.file });
    if (saved.ok && tabPlan.total) {
        saved = await withTabReread(saved, tabPlan);
    }
    if (!saved.ok) {
        // TrueGlide (28/12/2026) : enregistrement non confirmé : la carte redémarre sans enregistrer, pour que les
        // réglages envoyés ne restent pas actifs en mémoire vive (avant : la carte gardait de quoi voler avec)
        const { reinitializeConnection } = await import("../../serial_backend");
        reinitializeConnection();
        return { ok: false, reason: "save", reply: String(saved.error?.message ?? saved.error), file: backup.file };
    }
    // TrueGlide (28/12/2026) : relecture qui trouve la configuration perdue ou un réglage différent : les changements
    // préparés sont gardés, pour un nouvel envoi (avant : ils étaient effacés)
    if (saved.lost || saved.mismatches?.length) {
        rec.envoye = new Date().toISOString();
        rec.reference = null;
        rec.dernierEnvoi = {
            date: rec.envoye,
            count: writes.length,
            verified: saved.verified,
            lost: saved.lost,
            file: backup.file,
        };
        saveBoard(rec);
        boardChanged();
        // kept : changements encore préparés, dit à l'écran (l'envoi a eu lieu, mais rien n'est confirmé)
        return { ...sentResult(writes.length, saved, backup.file), kept: writes.length };
    }
    rec.writes = [];
    rec.notReread = [];
    if (rec.simulee?.commandes?.length) {
        // la vraie carte est maintenant comme la carte simulée : nouveau départ
        rec.simulee.base = rec.simulee.baseApres ?? rec.simulee.base;
        rec.simulee.commandes = [];
    }
    rec.envoye = new Date().toISOString();
    // référence pour le prochain envoi : la carte relue après l'enregistrement (sinon inconnue)
    rec.reference = saved.verified && !saved.lost ? settingLines(saved.after) : null;
    rec.dernierEnvoi = {
        date: rec.envoye,
        count: writes.length,
        verified: saved.verified,
        lost: saved.lost,
        file: backup.file,
    };
    saveBoard(rec);
    boardChanged();
    return sentResult(writes.length, saved, backup.file);
}
