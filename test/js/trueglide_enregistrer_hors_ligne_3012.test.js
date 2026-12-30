// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : enregistrer un onglet TrueGlide, Studio ou Réglage sur la carte hors ligne (30/12/2026) : rien n'est
// attendu de la vraie carte.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useConnectionStore } from "../../src/stores/connection";
import { useFlightControllerStore } from "../../src/stores/fc";
import { hasPendingVerification, saveAndVerify, verificationMessage } from "../../src/js/trueglide/write_guard.js";

const saveAndReconnect = vi.hoisted(() => vi.fn());
vi.mock("../../src/composables/useMspCliSession", () => ({
    send: vi.fn(async () => []),
    saveAndReconnect,
    isMspCliSupported: () => true,
    MIN_FC_VERSION_FOR_MSP_CLI: "4.5.4",
}));
// liaison coupée puis pas revenue, comme après « save » sur la carte simulée
vi.mock("../../src/js/connection_state", () => ({
    State: { CONNECTED: "CONNECTED", IDLE: "IDLE", FAILED: "FAILED" },
    getConnectionState: () => ({ state: "IDLE" }),
}));

describe("saveAndVerify sur la carte hors ligne", () => {
    beforeEach(() => {
        localStorage.clear();
        setActivePinia(createPinia());
        useFlightControllerStore().config.uid = [1, 2, 3];
        saveAndReconnect.mockResolvedValue({ ok: true, error: null });
    });
    const save = () => saveAndVerify(["set motor_kv = 1960"], { commands: ["set motor_kv = 2000"], timeoutMs: 100 });
    const pending = () => hasPendingVerification("000000010000000200000003");

    it("aucune relecture en attente au nom de la vraie carte, message « préparé »", async () => {
        // la liaison se coupe pendant « save »
        useConnectionStore().connectedTo = "offline";
        saveAndReconnect.mockImplementation(async () => {
            useConnectionStore().connectedTo = false;
            return { ok: true, error: null };
        });
        const saved = await save();
        expect(saved).toMatchObject({ ok: true, offline: true });
        expect(pending()).toBe(false);
        expect(verificationMessage(saved, "f.txt", (k) => k)).toBe("tfOfflinePreparedOnly");
    });

    it("vraie carte pas revenue : relecture gardée en attente (témoin)", async () => {
        useConnectionStore().connectedTo = "serial_1";
        expect(await save()).toMatchObject({ ok: true, verified: false, pending: true });
        expect(pending()).toBe(true);
    });
});
