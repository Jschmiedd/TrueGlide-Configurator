// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : contrôle indépendant de 4ba9f86f : G2, G6, G8, G10, G11, G12, G13. Les écrans sont essayés par
// test/parcours/hors_ligne.cjs.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30000 });
import { createPinia, setActivePinia } from "pinia";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { emptyRecording } from "../../src/js/trueglide/offline/board.js";
import * as escLink from "../../src/js/trueglide/offline/esc_link.js";
import { applyWrite } from "../../src/js/trueglide/offline/writes.js";
import { riskyChanges } from "../../src/js/trueglide/write_guard.js";

const C = MSPCodes;
const UID = "000000010000000200000003";

beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
    localStorage.clear();
    setActivePinia(createPinia());
});

describe("G2 : les ESC ne sont demandés que si un réglage lié change vraiment", () => {
    // réponses de la vraie carte ; fonctions : OSD (bit 18) ; protocole : octet 3 ; DShot bidirectionnel : octet 8
    const live = {
        [C.MSP_FEATURE_CONFIG]: "00000400",
        [C.MSP_ADVANCED_CONFIG]: "01010006e0012c0200",
        [C.MSP_MOTOR_CONFIG]: "2e04d007e803040e0000",
        [C.MSP_MIXER_CONFIG]: "0300",
    };
    const linked = (writes, read = async (code) => live[code] ?? null) =>
        escLink.changesEscLinked(writes, MSPCodes, read, applyWrite);
    const w = (name, payload) => ({ code: C[name], payload });

    it("page renvoyée telle quelle, ou autre fonction changée : non", async () => {
        expect(await linked([w("MSP_SET_FEATURE_CONFIG", "00000400")])).toBe(false);
        expect(await linked([w("MSP_SET_FEATURE_CONFIG", "80000400")])).toBe(false); // GPS
        expect(await linked([w("MSP_SET_ADVANCED_CONFIG", "01010006e001580200")])).toBe(false); // ralenti moteur
        expect(await linked([w("MSP_SET_MOTOR_CONFIG", "2e04d007e8030c00")])).toBe(false); // pôles
        expect(await linked([w("MSP_SET_FAILSAFE_CONFIG", "00")])).toBe(false);
    });

    it("3D, protocole, DShot bidirectionnel ou mélangeur changé : oui", async () => {
        expect(await linked([w("MSP_SET_FEATURE_CONFIG", "00100400")])).toBe(true);
        expect(await linked([w("MSP_SET_ADVANCED_CONFIG", "01010007e0012c0200")])).toBe(true);
        expect(await linked([w("MSP_SET_MOTOR_CONFIG", "2e04d007e8030e01")])).toBe(true);
        expect(await linked([w("MSP_SET_MIXER_CONFIG", "0301")])).toBe(true);
        expect(await linked([{ cli: "set dshot_bidir = ON" }])).toBe(true);
    });

    it("carte illisible : oui (prudent)", async () => {
        const same = [w("MSP_SET_FEATURE_CONFIG", "00000400")];
        expect(await linked(same, async () => null)).toBe(true);
        expect(
            await linked(same, async () => {
                throw new Error("délai");
            }),
        ).toBe(true);
    });
});

describe("G11 : valeur d'avant d'un PID remis par défaut depuis la récolte", () => {
    it("réglé à 60 à la récolte, par défaut (45) maintenant, envoi de 60 : la question est posée", async () => {
        const { defaultLines } = await import("../../src/js/trueglide/offline/send.js");
        const dump = ["profile 0", "set p_roll = 60", "set i_roll = 80", "profile 1", "set p_roll = 47"];
        const diff = ["profile 0", "set p_roll = 60", "profile 1"];
        const kept = defaultLines(dump, diff);
        expect(kept).toEqual(["profile 0", "set i_roll = 80", "profile 1", "set p_roll = 47"]);
        expect(riskyChanges(["set p_roll = 60"], ["profile 0"], 0, kept)).toHaveLength(1);
        expect(defaultLines(dump, undefined)).toBeNull();
    });
});

describe("G8 et G6 : « save » et sauvegarde", () => {
    async function guard({ connectedTo, replies }) {
        vi.doMock("../../src/js/connection_state", () => ({
            State: { CONNECTED: "CONNECTED", IDLE: "IDLE", FAILED: "FAILED" },
            getConnectionState: vi
                .fn()
                .mockReturnValueOnce({ state: "REBOOTING" })
                .mockReturnValue({ state: "CONNECTED" }),
        }));
        vi.doMock("../../src/composables/useMspCliSession", async () => ({
            send: async (c) => replies[c] ?? [],
            saveAndReconnect: async () => ({ ok: true, error: null }),
            isMspCliSupported: () => true,
            MIN_FC_VERSION_FOR_MSP_CLI: "4.5.4",
        }));
        const { useConnectionStore } = await import("../../src/stores/connection");
        const { useFlightControllerStore } = await import("../../src/stores/fc");
        const pinia = (await import("pinia")).createPinia();
        (await import("pinia")).setActivePinia(pinia);
        useConnectionStore().connectedTo = connectedTo;
        useFlightControllerStore().config.uid = [1, 2, 3];
        return import("../../src/js/trueglide/write_guard.js");
    }
    const diff = ["# version", "batch start", "set p_roll = 50", "batch end"];

    it("G8 : la carte n'a pas redémarré (en marche depuis 900 s) : enregistrement pas confirmé", async () => {
        const g = await guard({
            connectedTo: "serial_1",
            replies: { status: ["System Uptime: 900 seconds"], "diff all": diff },
        });
        expect(await g.saveAndVerify(diff, { commands: ["set p_roll = 50"] })).toMatchObject({
            ok: false,
            uncertain: true,
        });
    });

    it("G8 : « save » refusé par la carte : erreur", async () => {
        const send_cli_command = vi.fn((c, cb) => cb(["###ERROR IN save: refus###"]));
        vi.doMock("../../src/js/msp", () => ({ default: { send_cli_command } }));
        vi.doMock("../../src/js/serial_backend", () => ({
            scheduleRebootReconnect: vi.fn(),
            cancelRebootReconnect: vi.fn(),
        }));
        vi.doUnmock("../../src/composables/useMspCliSession");
        const { saveAndReconnect } = await import("../../src/composables/useMspCliSession");
        const r = await saveAndReconnect();
        expect(r.ok).toBe(false);
        expect(String(r.error)).toMatch(/refus/);
    });

    it("G6 : carte hors ligne : pas de fichier, rien parmi les sauvegardes de la vraie carte", async () => {
        const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
        const g = await guard({ connectedTo: "offline", replies: { "diff all": diff } });
        const backup = await g.backupBeforeWrite("X");
        expect(backup).toMatchObject({ ok: true, offline: true });
        expect(g.keptBackups()).toEqual([]);
        expect(g.isBoardBackup(backup)).toBe(false);
        expect(click).not.toHaveBeenCalled();
    });
});

describe("G10 : profil envoyé depuis la carte simulée", () => {
    it("après la relecture, le profil de la carte hors ligne suit ; carte récoltée : inchangé", async () => {
        vi.doUnmock("../../src/js/trueglide/write_guard.js");
        vi.doUnmock("../../src/composables/useMspCliSession");
        vi.doMock("../../src/js/serial", () => ({ serial: { recorder: null } }));
        const store = await import("../../src/js/trueglide/offline/store.js");
        const { settlePendingSend } = await import("../../src/js/trueglide/offline/send.js");
        const ok = { verified: true, lost: false, mismatches: [], unchecked: 0 };
        for (const [extra, expected] of [
            [{ simulee: { commandes: ["profile 1", "rateprofile 2"] } }, [1, 2]],
            [{ writes: [{ cli: "profile 1" }] }, [0, 0]],
        ]) {
            const rec = Object.assign(emptyRecording(), { enAttenteRelecture: true }, extra);
            rec.carte = { uid: UID, nom: "X", profil: 0, profilRate: 0 };
            store.addBoard(rec);
            expect(settlePendingSend(UID, ok)).toBe(true);
            const { profil, profilRate } = store.loadBoard().carte;
            expect([profil, profilRate]).toEqual(expected);
        }
    });
});

describe("G12 et G13 : carte simulée", () => {
    async function open() {
        const logs = [];
        vi.doMock("../../src/js/gui_log", () => ({ gui_log: (t) => logs.push(t) }));
        vi.doMock("../../src/js/trueglide/offline/simulation.js", async (orig) => ({
            ...(await orig()),
            commandesPreparees: async () => {
                throw new Error("panne");
            },
        }));
        const store = await import("../../src/js/trueglide/offline/store.js");
        const rec = Object.assign(emptyRecording(), { simulee: { eeprom: "AAAA", base: "", commandes: [] } });
        rec.carte = { uid: UID, nom: "X" };
        store.addBoard(rec);
        const { default: Port } = await import("../../src/js/protocols/OfflineBoardSerial.js");
        const { FrameReader } = await import("../../src/js/trueglide/offline/frames.js");
        const port = new Port();
        const kept = store.loadBoard();
        Object.assign(port, { boardId: kept.id, rev: kept.rev, reader: new FrameReader("request") });
        port.connectionId = "offline";
        port.carte = { envoyer: vi.fn(), arreter: vi.fn(), demarrer: vi.fn(async () => {}) };
        return { port, logs };
    }

    it("G12 : liste à envoyer pas recalculée : dit à l'écran", async () => {
        const { port, logs } = await open();
        await port.memoireEnregistree(new Uint8Array(4), {}, null);
        expect(logs.join()).toMatch(/liste à envoyer n'a pas pu être mise à jour \(panne\)/);
    });

    it("G13 : quitter le CLI sans « save » : dit, firmware relancé avec sa mémoire, liaison gardée", async () => {
        const { port, logs } = await open();
        const closed = vi.fn();
        port.addEventListener("disconnect", closed);
        await port.send(new TextEncoder().encode("#set p_roll = 50\nexit\r"));
        await vi.waitFor(() => expect(port.carte.demarrer).toHaveBeenCalledTimes(1));
        await new Promise((r) => setTimeout(r, 100));
        expect(logs.join()).toMatch(/1 commande\(s\) tapée\(s\) dans le CLI sans « save » : oubliées/);
        expect(closed).not.toHaveBeenCalled();
        expect(port.connectionId).toBe("offline");
    });
});
