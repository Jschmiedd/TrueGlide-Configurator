// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : la récolte s'arrête, sans rien garder, si un onglet ou le CLI n'a pas répondu (28/12/2026).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useNavigationStore } from "../../src/stores/navigation";
import { useFlightControllerStore } from "../../src/stores/fc";
// importés avant le premier test : à l'import, certains modules choisissent leur propre Pinia
import { harvest } from "../../src/js/trueglide/offline/harvest.js";
import { offlineState } from "../../src/js/trueglide/offline/harvest_state.js";
import { REQUIRED_READS } from "../../src/js/trueglide/offline/harvest.js";
import * as MSPCodes from "../../src/js/msp/MSPCodes";

const cliReplies = {};
const addBoard = vi.fn();
let opens = true;

vi.mock("../../src/composables/useMspCliSession", () => ({
    send: vi.fn(async (c) => cliReplies[c] ?? []),
    isMspCliSupported: () => true,
    MIN_FC_VERSION_FOR_MSP_CLI: "4.5.4",
}));
const recorder = vi.hoisted(() => ({ data: { msp: {}, unsupported: {}, cli: {} } }));
// réponse de MSP_STATUS_EX après la récolte des profils (hex), ou null : pas de réponse
let statusAfter = null;
vi.mock("../../src/js/serial", () => ({ serial: { recorder } }));
vi.mock("../../src/js/msp", async () => {
    const MSPCodes = (await import("../../src/js/msp/MSPCodes")).default;
    return {
        default: {
            promise: vi.fn(async (code) => {
                if (code === MSPCodes.MSP_STATUS_EX && statusAfter !== null) {
                    recorder.data.msp[`${code}:`] = statusAfter;
                }
                return {};
            }),
        },
    };
});
vi.mock("../../src/js/tab_switch", () => ({
    switchTab: (tab) => {
        if (opens) {
            useNavigationStore().activeTab = tab;
        }
        return opens;
    },
}));
vi.mock("../../src/components/sidebar/sidebar_items", () => ({
    sidebarItems: [{ tab: "ports", mode: "connected", i18n: "tabPorts" }],
}));
vi.mock("../../src/js/trueglide/offline/store.js", async (orig) => ({
    ...(await orig()),
    addBoard: (...a) => addBoard(...a),
}));

async function run() {
    const done = harvest();
    await vi.advanceTimersByTimeAsync(15000);
    return { result: await done, error: offlineState.error };
}

describe("récolte contrôlée", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        setActivePinia(createPinia());
        // profils inconnus : pas de lecture des autres profils (MSP), hors du sujet de ce test
        Object.assign(useFlightControllerStore().config, { apiVersion: "1.49.0", profile: null });
        useNavigationStore().allowedTabs = ["ports"];
        useNavigationStore().activeTab = "setup";
        opens = true;
        cliReplies["diff all"] = ["# version", "board_name X", "batch end"];
        cliReplies["dump all"] = ["set p_roll = 45"];
        cliReplies.get = ["p_roll = 45", "Allowed range: 0 - 250", "Default value: 45"];
        addBoard.mockClear();
        statusAfter = null;
        // lectures de configuration indispensables (défaut 9), comme après l'ouverture des onglets
        recorder.data.msp = {};
        recorder.data.unsupported = {};
        for (const n of REQUIRED_READS) {
            recorder.data.msp[`${MSPCodes.default[n]}:`] = "00";
        }
    });
    afterEach(() => vi.useRealTimers());

    it("onglet qui ne s'ouvre pas : arrêt, rien n'est gardé", async () => {
        opens = false;
        const { result, error } = await run();
        expect(result).toBeNull();
        expect(error).toMatch(/ports.*ouvert/);
        expect(addBoard).not.toHaveBeenCalled();
    });

    it("« dump all » en erreur : arrêt, rien n'est gardé", async () => {
        cliReplies["dump all"] = ["###ERROR IN dump: busy###"];
        const { result, error } = await run();
        expect(result).toBeNull();
        expect(error).toMatch(/dump all/);
        expect(addBoard).not.toHaveBeenCalled();
    });

    it("tout a répondu : la récolte est gardée", async () => {
        const { error } = await run();
        expect(error).toBe("");
        expect(addBoard).toHaveBeenCalledTimes(1);
    });
    it("profils actifs pas remis après la récolte des profils : arrêt, rien n'est gardé, le message le dit", async () => {
        Object.assign(useFlightControllerStore().config, { profile: 0, rateProfile: 0, numProfiles: 2 });
        // profil PID 1 au lieu de 0 (octet 10)
        statusAfter = "00000000000000000000" + "01" + "00000000";
        const { result, error } = await run();
        expect(result).toBeNull();
        expect(error).toMatch(/profile.*1 au lieu de 0/);
        expect(error).toMatch(/Vérifier les profils/);
        expect(addBoard).not.toHaveBeenCalled();
    });

    it("profils actifs non relus : arrêt aussi", async () => {
        Object.assign(useFlightControllerStore().config, { profile: 0, rateProfile: 0, numProfiles: 2 });
        const { error } = await run();
        expect(error).toMatch(/non relus/);
        expect(addBoard).not.toHaveBeenCalled();
    });

    it("profils actifs remis : la récolte est gardée", async () => {
        Object.assign(useFlightControllerStore().config, { profile: 0, rateProfile: 0, numProfiles: 2 });
        statusAfter = "00".repeat(15);
        const { error } = await run();
        expect(error).toBe("");
        expect(addBoard).toHaveBeenCalledTimes(1);
    });
    it("défaut 5 (29/12) : plages de tous les réglages lues (« get ») et gardées ; absentes : récolte arrêtée", async () => {
        const ok = await run();
        expect(ok.error).toBe("");
        // lue sur la carte (l'enregistreur de la récolte la garde comme « diff all » et « dump all »)
        const { send } = await import("../../src/composables/useMspCliSession");
        expect(send).toHaveBeenCalledWith("get", expect.objectContaining({ timeoutMs: 60000 }));
        addBoard.mockClear();
        cliReplies.get = ["###ERROR IN get: busy###"];
        const { result, error } = await run();
        expect(result).toBeNull();
        expect(error).toMatch(/get/);
        expect(addBoard).not.toHaveBeenCalled();
    });
    it("défaut 9 (29/12) : une lecture de configuration indispensable absente : récolte arrêtée", async () => {
        delete recorder.data.msp[`${MSPCodes.default.MSP_FAILSAFE_CONFIG}:`];
        const { result, error } = await run();
        expect(result).toBeNull();
        expect(error).toMatch(/MSP_FAILSAFE_CONFIG/);
        expect(addBoard).not.toHaveBeenCalled();
        // refusée par la carte (fonction absente) : acceptée
        recorder.data.unsupported[`${MSPCodes.default.MSP_FAILSAFE_CONFIG}:`] = true;
        const ok = await run();
        expect(ok.error).toBe("");
    });
});
