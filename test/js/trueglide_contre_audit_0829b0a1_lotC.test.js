// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : contre-audit de 0829b0a1, suite : E2 (deux drones), E6 (attente sans relecture prévue), E10 (carte
// simulée après un envoi depuis la récolte).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30000 });
import { createPinia, setActivePinia } from "pinia";
import { useFlightControllerStore } from "../../src/stores/fc";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { emptyRecording } from "../../src/js/trueglide/offline/board.js";

const UID = "000000010000000200000003";
const recording = (extra = {}) => {
    const rec = emptyRecording();
    rec.carte = { uid: UID, nom: "CARTE", profil: 0, profilRate: 0 };
    rec.cli["dump all"] = ["set p_roll = 45", "set i_roll = 80"];
    rec.cli["diff all"] = ["set p_roll = 45"];
    return Object.assign(rec, extra);
};

beforeEach(() => {
    vi.resetModules();
    vi.doUnmock("../../src/js/trueglide/write_guard.js");
    localStorage.clear();
    sessionStorage.clear();
    setActivePinia(createPinia());
    vi.doMock("../../src/js/serial_backend", () => ({ reinitializeConnection: () => {} }));
    vi.doMock("../../src/js/serial", () => ({ serial: { recorder: { data: { msp: {}, unsupported: {} } } } }));
    vi.doMock("../../src/js/tab_switch", () => ({ switchTab: vi.fn() }));
});

// une panne de mémoire simulée ne déborde pas sur le test suivant, même après un échec
afterEach(() => vi.restoreAllMocks());

describe("E2 : une marque par carte", () => {
    it("coupure sur A, envoi réussi sur B : A redémarre à sa connexion, B non", async () => {
        const cb = await import("../../src/js/trueglide/clean_boot");
        cb.markSendStarted("aaaa");
        cb.markSendEnded({ keep: true });
        cb.markSendStarted("bbbb");
        cb.markSendEnded();
        const reboot = vi.fn();
        expect(cb.rebootAfterInterruptedSend(reboot, { uid: "bbbb" })).toBe(false);
        expect(cb.rebootAfterInterruptedSend(reboot, { uid: "aaaa" })).toBe(true);
        expect(cb.rebootAfterInterruptedSend(reboot, { uid: "aaaa" })).toBe(false);
        expect(reboot).toHaveBeenCalledTimes(1);
    });

    it("coupures sur A et sur B : chacune redémarre une fois", async () => {
        const cb = await import("../../src/js/trueglide/clean_boot");
        for (const uid of ["aaaa", "bbbb"]) {
            cb.markSendStarted(uid);
            cb.markSendEnded({ keep: true });
        }
        const reboot = vi.fn();
        expect(cb.rebootAfterInterruptedSend(reboot, { uid: "bbbb" })).toBe(true);
        expect(cb.rebootAfterInterruptedSend(reboot, { uid: "aaaa" })).toBe(true);
    });
});

describe("E6 : attente d'une relecture qui n'est plus prévue", () => {
    async function kept(extra) {
        const store = await import("../../src/js/trueglide/offline/store.js");
        store.addBoard(recording({ writes: [{ cli: "set p_roll = 50" }], enAttenteRelecture: true, ...extra }));
        return { store, send: await import("../../src/js/trueglide/offline/send.js") };
    }

    it("attente levée à la connexion, changements gardés", async () => {
        const { store, send } = await kept();
        expect(send.releaseLostReread(UID)).toEqual({ released: true, storageError: null });
        expect(store.loadBoard()).toMatchObject({
            writes: [{ cli: "set p_roll = 50" }],
            enAttenteRelecture: false,
        });
    });

    it("mémoire pleine : raison rendue, rien n'est effacé ; débloqué dès que la mémoire revient", async () => {
        const { store, send } = await kept();
        const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
            throw new Error("QuotaExceeded");
        });
        const ok = { verified: true, lost: false, mismatches: [], unchecked: 0 };
        expect(send.settlePendingSendDetails(UID, ok).storageError).toMatch(/QuotaExceeded/);
        expect(send.releaseLostReread(UID).storageError).toMatch(/QuotaExceeded/);
        full.mockRestore();
        expect(store.loadBoard().writes).toHaveLength(1);
        expect(send.releaseLostReread(UID).released).toBe(true);
    });

    it("relecture encore prévue, ou envoi en cours : l'attente reste", async () => {
        const { store, send } = await kept();
        const cb = await import("../../src/js/trueglide/clean_boot");
        cb.markSendStarted(UID);
        expect(send.releaseLostReread(UID).released).toBe(false);
        cb.markSendEnded();
        localStorage.setItem("trueglide-relecture-en-attente", JSON.stringify({ [UID]: { uid: UID } }));
        expect(send.releaseLostReread(UID).released).toBe(false);
        expect(store.loadBoard().enAttenteRelecture).toBe(true);
    });

    it("fichier carte : attente pas reprise, changements gardés", async () => {
        const { store } = await kept();
        const o = store.parseBoardFile(JSON.stringify(store.loadBoard()), MSPCodes);
        expect(o.enAttenteRelecture).toBeUndefined();
        expect(o.writes).toEqual([{ cli: "set p_roll = 50" }]);
    });

    it("écran, à la connexion de la carte : le message est montré et l'attente levée", async () => {
        const { store } = await kept();
        const openInfo = vi.fn();
        vi.doMock("../../src/composables/useDialog", () => ({ useDialog: () => ({ openInfo }) }));
        vi.doMock("../../src/js/localization", () => ({ i18n: { getMessage: (k) => k } }));
        const { mount, flushPromises } = await import("@vue/test-utils");
        const { useConnectionStore: conn } = await import("../../src/stores/connection");
        const { useFlightControllerStore: fc } = await import("../../src/stores/fc");
        const pinia = createPinia();
        setActivePinia(pinia);
        const { setActivePinia: fresh } = await import("pinia");
        fresh(pinia);
        Object.assign(conn(), { connectionValid: true, connectedTo: "serial_0" });
        fc().config.uid = [1, 2, 3];
        const { default: Box } = await import("../../src/components/trueglide/TrueGlideOfflineBox.vue");
        const w = mount(Box, {
            global: { plugins: [pinia], mocks: { $t: (k) => k }, stubs: { UiBox: true, UButton: true } },
        });
        await flushPromises();
        await vi.waitFor(() => expect(openInfo).toHaveBeenCalledWith("tfOfflineTitle", "tfOfflineRereadLost"));
        expect(store.loadBoard().enAttenteRelecture).toBe(false);
        w.unmount();
    });
});

describe("E10 : carte simulée après un envoi depuis la carte récoltée", () => {
    async function openAfter(rec) {
        vi.resetModules(); // le transport a pu être chargé avant ces remplacements
        const logs = [];
        const demarrer = vi.fn(async () => {});
        vi.doMock("../../src/js/gui_log", () => ({ gui_log: (t) => logs.push(t) }));
        vi.doMock("../../src/js/trueglide/offline/simulation.js", async (orig) => ({
            ...(await orig()),
            cartesSimulees: async () => ({}),
            simulationPour: () => ({ nom: "CARTE" }),
            preparer: async () => ({ eeprom: new Uint8Array(4), base: "" }),
            CarteSimulee: class extends EventTarget {
                demarrer = demarrer;
                arreter() {}
            },
        }));
        const store = await import("../../src/js/trueglide/offline/store.js");
        store.addBoard(rec);
        const { default: Port } = await import("../../src/js/protocols/OfflineBoardSerial.js");
        const port = new Port();
        await port.connect();
        const opened = demarrer.mock.calls.length > 0;
        await port.disconnect();
        return { opened, logs: logs.join("\n") };
    }

    async function send(board) {
        vi.doMock("../../src/composables/useMspCliSession", () => ({
            send: async (c) => {
                if (c === "status") {
                    return ["System Uptime: 0 seconds"];
                }
                const m = c.match(/^set\s+(\w+)\s*=\s*(.*)$/i);
                return m ? [`${m[1]} set to ${m[2]}`] : [];
            },
            isConnectionClosedError: () => false,
            isMspCliSupported: () => true,
            MIN_FC_VERSION_FOR_MSP_CLI: "4.5.4",
        }));
        vi.doMock("../../src/js/trueglide/write_guard.js", async (orig) => ({
            ...(await orig()),
            backupBeforeWrite: async () => ({ ok: true, file: "f.txt", lines: ["set p_roll = 45"] }),
            saveAndVerify: async () => ({ ok: true, verified: true, lost: false, mismatches: [], after: [] }),
        }));
        vi.doMock("../../src/js/trueglide/offline/identity.js", async (orig) => ({
            ...(await orig()),
            sameBoard: () => ({ ok: true }),
        }));
        const store = await import("../../src/js/trueglide/offline/store.js");
        store.addBoard(board);
        const cb = await import("../../src/js/trueglide/clean_boot");
        cb.requestCleanReboot(() => {});
        cb.connectionOpened();
        const { sendPrepared } = await import("../../src/js/trueglide/offline/send.js");
        const { useFlightControllerStore: fc } = await import("../../src/stores/fc");
        for (const f of [fc, useFlightControllerStore]) {
            Object.assign(f().config, { apiVersion: "1.49.0", uid: [1, 2, 3] });
        }
        const r = await sendPrepared({ force: true, risksOk: true });
        return { r, rec: store.loadBoard() };
    }

    it("envoi réussi depuis la récolte : la carte simulée ne s'ouvre plus, raison dite", async () => {
        const { r, rec } = await send(recording({ writes: [{ cli: "set p_roll = 50" }] }));
        expect(r.ok).toBe(true);
        expect(rec.writes).toEqual([]);
        const { opened, logs } = await openAfter(rec);
        expect(opened).toBe(false);
        expect(logs).toMatch(/Refaites une récolte/);
    });

    it("carte gardée par une version d'avant (envoyée, sans mémoire simulée) : pas ouverte non plus", async () => {
        expect((await openAfter(recording({ envoye: "2026-12-29T10:00:00.000Z" }))).opened).toBe(false);
    });

    it("envoi depuis la carte simulée, ou récolte jamais envoyée : elle s'ouvre (témoin)", async () => {
        const simulee = { eeprom: "AAAA", base: "", commandes: [] };
        expect((await openAfter(recording({ envoye: "2026-12-29T10:00:00.000Z", simulee }))).opened).toBe(true);
    });
});
