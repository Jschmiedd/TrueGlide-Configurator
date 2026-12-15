// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Carte au firmware plus récent que le logiciel : les onglets sont en lecture seule, mais la carte hors ligne passe
// par le CLI. Ni récolte ni envoi ne doivent passer (15/12/2026).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useFlightControllerStore } from "../../src/stores/fc";

const cliSend = vi.fn(async () => []);
const backupBeforeWrite = vi.fn(async () => ({ ok: true, file: "f.txt", lines: [] }));

vi.mock("../../src/composables/useMspCliSession", () => ({
    send: (...a) => cliSend(...a),
    isConnectionClosedError: () => false,
    isMspCliSupported: () => true,
    MIN_FC_VERSION_FOR_MSP_CLI: "4.5.4",
}));
vi.mock("../../src/js/trueglide/write_guard.js", async (orig) => ({
    ...(await orig()),
    backupBeforeWrite: (...a) => backupBeforeWrite(...a),
}));
vi.mock("../../src/js/trueglide/offline/store.js", async (orig) => ({
    ...(await orig()),
    findBoardIndex: () => 0,
    setActiveBoard: () => {},
    loadBoard: () => ({
        carte: { uid: "u", firmware: "TGLD 2027.6.0", api: "1.50.0", profil: 0, profilRate: 0 },
        writes: [{ cli: "set p_roll = 50" }],
        cli: { "diff all": [] },
    }),
}));
vi.mock("../../src/js/serial", () => ({ serial: { recorder: { data: { msp: {}, unsupported: {} } } } }));
vi.mock("../../src/js/tab_switch", () => ({ switchTab: vi.fn() }));

describe("carte hors ligne : firmware plus récent que le logiciel", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        cliSend.mockClear();
        backupBeforeWrite.mockClear();
    });

    it("l'envoi est refusé avant toute sauvegarde ou commande", async () => {
        // le module importé installe son propre magasin : la carte est décrite après l'import
        const { sendPrepared } = await import("../../src/js/trueglide/offline/send.js");
        Object.assign(useFlightControllerStore().config, { apiVersion: "1.50.0", uid: "u" });
        const r = await sendPrepared({ force: true, risksOk: true });
        expect(r).toMatchObject({ ok: false, reason: "api", reply: "1.50.0" });
        expect(backupBeforeWrite).not.toHaveBeenCalled();
        expect(cliSend).not.toHaveBeenCalled();
    });

    it("la récolte est refusée, sans aucune commande", async () => {
        const { harvest } = await import("../../src/js/trueglide/offline/harvest.js");
        const { offlineState } = await import("../../src/js/trueglide/offline/harvest_state.js");
        Object.assign(useFlightControllerStore().config, { apiVersion: "1.50.0" });
        expect(await harvest()).toBeNull();
        expect(offlineState.error).toMatch(/plus récent que ce logiciel/);
        expect(cliSend).not.toHaveBeenCalled();
    });
});
