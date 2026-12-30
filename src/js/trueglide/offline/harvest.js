// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : récolte d'une carte branchée. Le logiciel ouvre chacun de ses onglets tout seul (il demande alors à la
// carte tout ce qu'il affiche), puis lit « diff all » et « dump all ». Tout ce que la carte a répondu depuis la
// connexion est gardé : hors ligne, la carte hors ligne rendra ces réponses. Rien n'est écrit dans la carte.

import { useFlightControllerStore } from "../../../stores/fc";
import { useNavigationStore } from "../../../stores/navigation";
import { serial } from "../../serial";
import { switchTab } from "../../tab_switch";
import { sidebarItems } from "../../../components/sidebar/sidebar_items";
import { send, isMspCliSupported, MIN_FC_VERSION_FOR_MSP_CLI } from "../../../composables/useMspCliSession";
import { addBoard } from "./store.js";
import { controlerTable, lecturesUtiles } from "./accord.js";
import { writeCodes } from "./board.js";
import { fromHex } from "./frames.js";
import MSP from "../../msp";
import { harvestTabs } from "./harvest_tabs.js";
import { boardIdentity } from "./identity.js";
import { boardChanged, offlineState } from "./harvest_state.js";
import MSPCodes from "../../msp/MSPCodes";
import { apiTooNew } from "../api_guard";
import { API_VERSION_MAX_SUPPORTED } from "../../data_storage";

const fcConfig = () => useFlightControllerStore().config;
const navigation = () => useNavigationStore();

function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// Nombre de réponses différentes déjà récoltées.
function harvested() {
    const d = serial.recorder?.data;
    return d ? Object.keys(d.msp).length + Object.keys(d.unsupported).length + Object.keys(d.cli).length : 0;
}

// Lectures qu'aucun onglet n'a faites (table VTX, noms, LED d'une carte sans la fonction…) mais qui relient CLI et onglets.
// Sans réponse : les réglages en cause ne seront pas reliés, la récolte continue.
async function readTheRest() {
    const data = serial.recorder.data;
    // deux tours : la table VTX dit d'abord combien de bandes elle a
    for (let i = 0; i < 2; i++) {
        const missing = lecturesUtiles(data, MSPCodes).filter((k) => !(k in data.msp) && !(k in data.unsupported));
        for (const k of missing) {
            const [code, param] = k.split(":");
            await MSP.promise(Number(code), param ? fromHex(param) : undefined, { notifyTimeout: false }).catch(
                () => null,
            );
        }
    }
}

// TrueGlide (28/12/2026) : réponse de « diff all » ou « dump all » inutilisable (vide, erreur de la carte, sans les
// lignes attendues) : texte du problème, sinon null. Avant, une telle réponse était gardée comme la vraie carte.
export function cliHarvestProblem(command, lines) {
    const all = (lines ?? []).map((l) => String(l).trim());
    const error = all.find((l) => /^###ERROR/i.test(l));
    if (error) {
        return `« ${command} » refusé par la carte : ${error}`;
    }
    // « diff all » d'une carte aux réglages d'usine n'a aucun « set » : sa fin (« batch end ») ou son en-tête suffit ;
    // « dump all » a toujours des « set »
    const complete =
        command === "diff all"
            ? all.some((l) => /^(set\s+\w+\s*=|batch end$|# version\b|board_name\s)/i.test(l))
            : command === "get"
              ? all.some((l) => /^Allowed (range|values):/i.test(l))
              : all.some((l) => /^set\s+\w+\s*=/i.test(l));
    if (!complete) {
        return `« ${command} » : réponse vide ou incomplète de la carte`;
    }
    return null;
}

// TrueGlide (contre-audit de b6528127, D10) : lectures faites à la connexion (serial_backend.ts, onOpen) et pas
// relues par les onglets : gardées au début de la récolte, tout le reste est oublié
export const CONNECTION_READ_NAMES = [
    "MSP_API_VERSION",
    "MSP_FC_VARIANT",
    "MSP_FC_VERSION",
    "MSP_BUILD_INFO",
    "MSP_BOARD_INFO",
    "MSP_UID",
    "MSP_NAME",
    "MSP2_GET_TEXT",
    "MSP_STATUS",
    "MSP_STATUS_EX",
    "MSP_FEATURE_CONFIG",
    "MSP_BATTERY_CONFIG",
    "MSP_BATTERY_STATE",
    "MSP_ANALOG",
    "MSP_BLACKBOX_CONFIG",
    "MSP_DATAFLASH_SUMMARY",
    "MSP_SDCARD_SUMMARY",
    "MSP_BOXNAMES",
    "MSP_RAW_GPS",
];

// TrueGlide (29/12/2026, défaut 9) : lectures de configuration indispensables à la carte hors ligne et à l'envoi (en
// plus du « calme » de chaque onglet) : chacune doit avoir répondu (ou être refusée par la carte : fonction absente).
export const REQUIRED_READS = [
    "MSP_FEATURE_CONFIG",
    "MSP_MIXER_CONFIG",
    "MSP_MOTOR_CONFIG",
    "MSP_ADVANCED_CONFIG",
    "MSP_FAILSAFE_CONFIG",
    "MSP_RX_CONFIG",
    "MSP_RX_MAP",
    "MSP_BOARD_ALIGNMENT_CONFIG",
    "MSP_SENSOR_ALIGNMENT",
    "MSP_ARMING_CONFIG",
    "MSP_MODE_RANGES",
    "MSP_PID",
    "MSP_PID_ADVANCED",
    "MSP_RC_TUNING",
    "MSP_FILTER_CONFIG",
];

/**
 * Lectures indispensables absentes de la récolte (noms), vide si toutes y sont. TrueGlide (audit du 29/12, point 6) :
 * une lecture refusée par la carte (« non gérée ») ne compte pas comme lue : la récolte s'arrête aussi.
 */
export function missingHarvestReads(data, names) {
    return REQUIRED_READS.filter((n) => {
        const code = names[n];
        if (code === undefined) {
            return false;
        }
        const key = `${code}:`;
        return !(key in (data?.msp ?? {})) || key in (data?.unsupported ?? {});
    });
}

/**
 * TrueGlide (DÉVELOPPEMENT, relecture de ed035187, défaut 9) : lectures demandées par les onglets restées sans réponse
 * (ni réponse gardée, ni refus de la carte) : noms, vide si toutes ont répondu. Les écritures et les commandes
 * immédiates ne comptent pas.
 */
export function unansweredReads(recorder, names) {
    const { writes, live } = writeCodes(names);
    const byCode = new Map(Object.entries(names).map(([n, c]) => [c, n]));
    const out = new Set();
    for (const k of recorder?.requested ?? []) {
        const code = Number(k.split(":")[0]);
        if (writes.has(code) || live.has(code)) {
            continue;
        }
        if (k in (recorder.data?.msp ?? {}) || k in (recorder.data?.unsupported ?? {})) {
            continue;
        }
        // code jamais répondu ; ou lecture sans paramètre restée sans réponse. (Une lecture avec paramètres d'un code
        // déjà répondu n'est pas jugée : l'enregistreur range chaque réponse sous la dernière demande de ce code, deux
        // demandes du même code en même temps ne se distinguent pas.)
        if (!recorder.answered?.has(code) || k === `${code}:`) {
            out.add(byCode.get(code) ?? `MSP ${code}`);
        }
    }
    return [...out];
}

// TrueGlide (28/12/2026) : onglet non récolté (pas ouvert, ou encore en train de répondre au bout du temps) : texte du
// problème, sinon null.
export function tabHarvestProblem(label, { opened, quiet }) {
    if (!opened) {
        return `l'onglet ${label} ne s'est pas ouvert`;
    }
    if (!quiet) {
        return `l'onglet ${label} n'a pas fini de répondre`;
    }
    return null;
}

// Attend que l'onglet soit affiché, puis qu'aucune réponse nouvelle n'arrive pendant un moment. Les demandes
// répétées en continu (état, capteurs) ne comptent pas : seules les réponses jamais vues relancent l'attente.
// Rend true si l'onglet s'est calmé : rien de nouveau pendant `quietTicks` tours et chaque lecture demandée a sa réponse ;
// false au bout du temps. TrueGlide (30/12/2026, H2) : des tours, pas du temps écoulé : une page figée (affichage d'un
// gros onglet) ne compte que pour un tour (avant : l'onglet était cru calme, et la récolte s'arrêtait à tort).
export async function settle({
    quietTicks = 12,
    minTicks = 15,
    maxMs = 30000,
    count = harvested,
    busy = () => navigation().tabSwitchInProgress || unansweredReads(serial.recorder, MSPCodes).length > 0,
    pause = () => wait(100),
} = {}) {
    const start = Date.now();
    let last = count();
    let quiet = 0;
    for (let tick = 1; Date.now() - start < maxMs; tick++) {
        await pause();
        const n = count();
        if (busy() || n !== last) {
            last = n;
            quiet = 0;
        } else if (++quiet >= quietTicks && tick >= minTicks) {
            return true;
        }
    }
    return false;
}

// Récolte de la carte branchée ; l'avancement est dans offlineState. Rend la récolte (déjà gardée dans ce navigateur).
export async function harvest() {
    if (offlineState.running) {
        return null;
    }
    Object.assign(offlineState, {
        running: true,
        step: 0,
        total: 0,
        tab: "",
        done: "",
        error: "",
        sent: "",
        sentReread: false,
    });
    try {
        if (!serial.recorder) {
            throw new Error("Pas de carte branchée à récolter.");
        }
        // TrueGlide (audit du 07/11/2026, mineur) : firmware sans CLI par MSP (Betaflight avant 4.5.4) : message clair
        // au lieu d'un « Timed out » en anglais
        if (!isMspCliSupported()) {
            throw new Error(
                `Firmware trop ancien pour la carte hors ligne (${fcConfig()?.flightControllerIdentifier ?? ""} ${fcConfig()?.flightControllerVersion ?? "?"}) : il faut Betaflight ${MIN_FC_VERSION_FOR_MSP_CLI} ou plus récent, ou TRUEGLIDE.`,
            );
        }
        // TrueGlide (15/12/2026) : firmware plus récent que ce logiciel : ses réglages pourraient être mal lus, et
        // l'envoi passerait par le CLI, à côté de la lecture seule des onglets : pas de carte hors ligne
        if (apiTooNew(fcConfig()?.apiVersion, API_VERSION_MAX_SUPPORTED)) {
            throw new Error(
                `Firmware plus récent que ce logiciel (API ${fcConfig()?.apiVersion}) : pas de carte hors ligne. Mettez à jour TrueGlide Configurator.`,
            );
        }
        // demandes et réponses de cette récolte seulement (une demande perdue avant ne l'arrête pas, une vieille réponse
        // n'est pas gardée) ; les lectures de la connexion restent (contre-audit de b6528127, D10)
        if (serial.recorder.startHarvest) {
            serial.recorder.startHarvest(CONNECTION_READ_NAMES.map((n) => MSPCodes[n]).filter((c) => c !== undefined));
        } else {
            serial.recorder.requested?.clear();
        }
        const tabs = harvestTabs(sidebarItems, navigation().allowedTabs);
        offlineState.total = tabs.length + 1;
        const startTab = navigation().activeTab;
        for (let i = 0; i < tabs.length; i++) {
            Object.assign(offlineState, { step: i + 1, tab: tabs[i].i18n });
            switchTab(tabs[i].tab, { mode: tabs[i].mode });
            const quiet = await settle();
            const opened = navigation().activeTab === tabs[i].tab;
            // chaque lecture de l'onglet a sa réponse (ou le refus de la carte), pas seulement un onglet calme ; nommées
            // d'abord : c'est la raison la plus utile
            const unanswered = opened ? unansweredReads(serial.recorder, MSPCodes) : [];
            if (unanswered.length && !quiet) {
                throw new Error(
                    `Récolte arrêtée, rien n'est gardé : onglet ${tabs[i].tab}, lecture(s) sans réponse de la carte : ${unanswered.join(", ")}.`,
                );
            }
            const problem = tabHarvestProblem(tabs[i].tab, { opened, quiet });
            if (problem) {
                throw new Error(`Récolte arrêtée, rien n'est gardé : ${problem}.`);
            }
        }
        const missing = missingHarvestReads(serial.recorder.data, MSPCodes);
        if (missing.length) {
            throw new Error(
                `Récolte arrêtée, rien n'est gardé : lecture(s) de la carte absente(s) : ${missing.join(", ")}.`,
            );
        }
        await readTheRest();
        Object.assign(offlineState, { step: offlineState.total, tab: "tabCLI" });
        for (const [command, timeoutMs] of [
            ["diff all", 20000],
            ["dump all", 30000],
            // TrueGlide (29/12/2026, défaut 5) : plages et listes de TOUS les réglages (« get » sans nom), pour contrôler
            // chaque valeur hors ligne et à l'envoi (avant : seulement les réglages lus un par un)
            ["get", 60000],
        ]) {
            const problem = cliHarvestProblem(command, await send(command, { timeoutMs }));
            if (problem) {
                throw new Error(`Récolte arrêtée, rien n'est gardé : ${problem}.`);
            }
        }
        const recording = structuredClone(serial.recorder.data);
        recording.date = new Date().toISOString();
        recording.carte = boardIdentity(fcConfig());
        recording.writes = [];
        // CLI et onglets reliés : contrôlé sur les réponses de cette carte
        controlerTable(recording, MSPCodes);
        // TrueGlide (29/12/2026, défaut 8) : aucun changement de profil sur la carte pendant la récolte (avant : chaque
        // profil était choisi un moment en mémoire vive). Les réglages de tous les profils sont dans le « dump all »
        // récolté ; hors ligne, l'onglet ne montre que les profils actifs (changer de profil y est refusé).
        // la récolte remplace la carte du même drone (même numéro unique), sinon prend une place libre
        addBoard(recording);
        offlineState.done = recording.carte.drone || recording.carte.nom || "?";
        boardChanged();
        if (startTab) {
            switchTab(startTab, { mode: "connected" });
        }
        return recording;
    } catch (e) {
        offlineState.error = String(e?.message ?? e);
        return null;
    } finally {
        offlineState.running = false;
    }
}
