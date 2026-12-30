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
const rawSend = vi.hoisted(() => vi.fn());
vi.mock("../../src/js/serial", () => ({ serial: { recorder, send: rawSend } }));
vi.mock("../../src/js/msp", async () => {
    return {
        default: {
            promise: vi.fn(async () => ({})),
            send_message: vi.fn(),
            send_cli_command: vi.fn(),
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
        Object.assign(useFlightControllerStore().config, { apiVersion: "1.49.0", profile: null });
        useNavigationStore().allowedTabs = ["ports"];
        useNavigationStore().activeTab = "setup";
        opens = true;
        cliReplies["diff all"] = ["# version", "board_name X", "batch end"];
        cliReplies["dump all"] = ["set p_roll = 45"];
        cliReplies.get = ["p_roll = 45", "Allowed range: 0 - 250", "Default value: 45"];
        addBoard.mockClear();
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
    it("défaut 8 (29/12) : aucun changement de profil sur la carte pendant la récolte", async () => {
        Object.assign(useFlightControllerStore().config, {
            profile: 1,
            rateProfile: 2,
            numProfiles: 4,
            numberOfBatteryProfiles: 3,
            batteryProfile: 1,
        });
        cliReplies["dump all"] = ["profile 0", "set p_roll = 45", "profile 1", "set p_roll = 50", "rateprofile 0"];
        const { send } = await import("../../src/composables/useMspCliSession");
        const MSP = (await import("../../src/js/msp")).default;
        vi.mocked(send).mockClear();
        vi.mocked(MSP.promise).mockClear();
        vi.mocked(MSP.send_message).mockClear();
        vi.mocked(MSP.send_cli_command).mockClear();
        rawSend.mockClear();
        const { result, error } = await run();
        expect(error).toBe("");
        expect(addBoard).toHaveBeenCalledTimes(1);
        const codes = vi.mocked(MSP.promise).mock.calls.map((c) => c[0]);
        expect(codes).not.toContain(MSPCodes.default.MSP_SELECT_SETTING);
        expect(codes).not.toContain(MSPCodes.default.MSP_COPY_PROFILE);
        // toutes les voies (audit du 29/12) : MSP.promise, MSP.send_message, CLI par MSP, liaison brute
        const sent = vi.mocked(MSP.send_message).mock.calls.map((c) => c[0]);
        expect(sent).not.toContain(MSPCodes.default.MSP_SELECT_SETTING);
        expect(sent).not.toContain(MSPCodes.default.MSP_COPY_PROFILE);
        const mspCli = vi.mocked(MSP.send_cli_command).mock.calls.map((c) => String(c[0]).trim());
        expect(mspCli.filter((c) => /^(profile|rateprofile|battery_profile)\b/i.test(c))).toEqual([]);
        expect(rawSend).not.toHaveBeenCalled();
        const commands = vi.mocked(send).mock.calls.map((c) => String(c[0]).trim());
        expect(commands.filter((c) => /^(profile|rateprofile|battery_profile)\b/i.test(c))).toEqual([]);
        // les réglages de tous les profils sont dans le « dump all » gardé ; pas de réponses d'autres profils
        expect(result.profils).toBeUndefined();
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
    it("relecture de ed035187 : une lecture d'onglet restée sans réponse arrête la récolte", async () => {
        // l'onglet demande MSP_GPS_CONFIG pendant son ouverture ; la carte ne répond jamais
        recorder.requested = new Set();
        recorder.answered = new Set();
        const ask = () => recorder.requested.add(`${MSPCodes.default.MSP_GPS_CONFIG}:`);
        useNavigationStore().activeTab = "setup";
        const done = harvest();
        await vi.advanceTimersByTimeAsync(50);
        ask();
        await vi.advanceTimersByTimeAsync(35000); // limite d'un onglet : 30 s (H2)
        expect(await done).toBeNull();
        expect(offlineState.error).toMatch(/sans réponse de la carte : MSP_GPS_CONFIG/);
        expect(addBoard).not.toHaveBeenCalled();
        // demande vue mais répondue cette fois : la récolte est gardée
        const again = harvest();
        await vi.advanceTimersByTimeAsync(50);
        ask();
        recorder.data.msp[`${MSPCodes.default.MSP_GPS_CONFIG}:`] = "00";
        await vi.advanceTimersByTimeAsync(15000);
        await again;
        const ok = { error: offlineState.error };
        expect(ok.error).toBe("");
        delete recorder.requested;
        delete recorder.answered;
    });

    it("défaut 9 (29/12) : une lecture de configuration indispensable absente : récolte arrêtée", async () => {
        delete recorder.data.msp[`${MSPCodes.default.MSP_FAILSAFE_CONFIG}:`];
        const { result, error } = await run();
        expect(result).toBeNull();
        expect(error).toMatch(/MSP_FAILSAFE_CONFIG/);
        expect(addBoard).not.toHaveBeenCalled();
        // audit du 29/12 (point 6) : refusée par la carte (« non gérée ») : manquante aussi, récolte arrêtée
        recorder.data.unsupported[`${MSPCodes.default.MSP_FAILSAFE_CONFIG}:`] = true;
        const refused = await run();
        expect(refused.result).toBeNull();
        expect(refused.error).toMatch(/MSP_FAILSAFE_CONFIG/);
    });
});
