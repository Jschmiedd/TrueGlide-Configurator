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
import { harvestTabs } from "./harvest_tabs.js";
import { boardIdentity } from "./identity.js";
import { boardChanged, offlineState } from "./harvest_state.js";
import MSP from "../../msp";
import MSPCodes from "../../msp/MSPCodes";
import { fromHex } from "./frames.js";
import { profileCount } from "./profiles.js";
import { apiTooNew } from "../api_guard";
import { API_VERSION_MAX_SUPPORTED } from "../../data_storage";
import { harvestProfiles, restoredProfilesProblem } from "./profile_harvest.js";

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

/** Lectures indispensables absentes de la récolte (noms), vide si toutes y sont. */
export function missingHarvestReads(data, names) {
    return REQUIRED_READS.filter((n) => {
        const code = names[n];
        if (code === undefined) {
            return false;
        }
        const key = `${code}:`;
        return !(key in (data?.msp ?? {})) && !(key in (data?.unsupported ?? {}));
    });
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
// Rend true si l'onglet s'est calmé, false au bout du temps (onglet encore en train de changer ou de répondre).
async function settle({ quietMs = 1200, minMs = 1500, maxMs = 10000 } = {}) {
    const start = Date.now();
    let count = harvested();
    let quietSince = Date.now();
    while (Date.now() - start < maxMs) {
        await wait(100);
        const n = harvested();
        if (navigation().tabSwitchInProgress || n !== count) {
            count = n;
            quietSince = Date.now();
        } else if (Date.now() - start >= minMs && Date.now() - quietSince >= quietMs) {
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
        const tabs = harvestTabs(sidebarItems, navigation().allowedTabs);
        offlineState.total = tabs.length + 1;
        const startTab = navigation().activeTab;
        for (let i = 0; i < tabs.length; i++) {
            Object.assign(offlineState, { step: i + 1, tab: tabs[i].i18n });
            switchTab(tabs[i].tab, { mode: tabs[i].mode });
            const quiet = await settle();
            const problem = tabHarvestProblem(tabs[i].tab, { opened: navigation().activeTab === tabs[i].tab, quiet });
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
        // profils PID, rates et batterie non actifs, pour les onglets hors ligne (mémoire vive seulement)
        const active = {
            pid: recording.carte.profil,
            rate: recording.carte.profilRate,
            battery: recording.carte.profilBatterie,
        };
        if (Number.isInteger(active.pid) && Number.isInteger(active.rate)) {
            const profilesProblem = (why) =>
                new Error(
                    `Récolte arrêtée, rien n'est gardé : ${why}. Vérifier les profils PID, rates et batterie de la carte (onglet Réglages de PID) avant de voler ; débrancher puis rebrancher la carte les remet comme enregistrés.`,
                );
            recording.profils = await harvestProfiles({
                msp: recording.msp,
                names: MSPCodes,
                active,
                counts: {
                    pid: fcConfig().numProfiles || profileCount(recording, "profile"),
                    rate: profileCount(recording, "rateprofile"),
                    battery: fcConfig().numberOfBatteryProfiles || profileCount(recording, "battery_profile"),
                },
                io: {
                    select: (value) => MSP.promise(MSPCodes.MSP_SELECT_SETTING, [value]),
                    read: async (code, param) => {
                        await MSP.promise(code, param ? fromHex(param) : undefined);
                        const k = `${code}:${param}`;
                        return serial.recorder.data.unsupported[k] ? null : (serial.recorder.data.msp[k] ?? null);
                    },
                },
            }).catch((e) => {
                throw profilesProblem(String(e?.message ?? e));
            });
            // TrueGlide (28/12/2026) : profils actifs relus sur la carte (pas une ancienne réponse gardée)
            const statusKey = `${MSPCodes.MSP_STATUS_EX}:`;
            delete serial.recorder.data.msp[statusKey];
            await MSP.promise(MSPCodes.MSP_STATUS_EX).catch(() => null);
            const restored = restoredProfilesProblem(serial.recorder.data.msp[statusKey], active);
            if (restored) {
                throw profilesProblem(restored);
            }
            // les lectures du profil actif reviennent dans l'enregistreur (pour une prochaine récolte)
            for (const k of Object.keys(recording.msp)) {
                if (
                    ["pid", "rate", "battery"].some((kind) =>
                        Object.values(recording.profils[kind] ?? {}).some((v) => k in v),
                    )
                ) {
                    const [code, param] = k.split(":");
                    await MSP.promise(Number(code), param ? fromHex(param) : undefined);
                }
            }
        }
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
