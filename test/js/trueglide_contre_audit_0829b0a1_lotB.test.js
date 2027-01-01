// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : contre-audit de 0829b0a1, lot B (E5, E6, E7, E8).
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30000 });
import { createPinia, setActivePinia } from "pinia";
import { useFlightControllerStore } from "../../src/stores/fc";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { OfflineBoard, emptyRecording, key, writeCodes } from "../../src/js/trueglide/offline/board.js";
import { FrameReader } from "../../src/js/trueglide/offline/frames.js";
import { forbiddenWrite } from "../../src/js/trueglide/offline/safety.js";
import { parseBoardFile } from "../../src/js/trueglide/offline/store.js";

const C = MSPCodes;
const UID = "000000010000000200000003";

function recording(extra = {}) {
    const rec = emptyRecording();
    rec.carte = { uid: UID, nom: "CARTE", profil: 0, profilRate: 0 };
    rec.msp[key(C.MSP_PID, "")] = "2d501e";
    rec.cli["dump all"] = ["set p_roll = 45", "set i_roll = 80"];
    rec.cli["diff all"] = ["set p_roll = 45"];
    return Object.assign(rec, extra);
}

function ask(b, code, payload = []) {
    const { reply, event } = b.msp({ version: 1, code, payload: Uint8Array.from(payload) });
    const [m] = new FrameReader("response").feed(reply);
    return { error: m.error, refus: event?.refus };
}

describe("E5 : ordre des moteurs refusé au fichier carte et à l'envoi", () => {
    const cli = { cli: "set motor_output_reordering = 1,0,2,3,4,5,6,7" };
    const msp = { code: C.MSP2_SET_MOTOR_OUTPUT_REORDERING, payload: "0401000203" };

    it("contrôle d'envoi : CLI et MSP interdits", () => {
        expect(forbiddenWrite([{ cli: "set p_roll = 50" }, cli], MSPCodes)).toEqual(cli);
        expect(forbiddenWrite([msp], MSPCodes)).toEqual(msp);
    });

    it("fichier carte : refusé, aussi dans les commandes de la carte simulée", () => {
        for (const extra of [{ writes: [cli] }, { writes: [msp] }, { simulee: { commandes: [cli.cli] } }]) {
            expect(() => parseBoardFile(JSON.stringify(recording(extra)), MSPCodes)).toThrow(/refusé/);
        }
    });
});

describe("E6 : rien de nouveau n'est préparé tant qu'un envoi attend sa relecture", () => {
    it("onglet, CLI et changement de profil refusés, raison dite, l'envoi en attente reste seul", () => {
        const sent = [{ cli: "set p_roll = 50" }];
        const rec = recording({ writes: structuredClone(sent), enAttenteRelecture: true });
        const b = new OfflineBoard(rec, writeCodes(MSPCodes));
        const why = /attend d'être relu/;
        expect(b.cli("set i_roll = 90")[0]).toMatch(why);
        expect(b.cli("profile 1")[0]).toMatch(why);
        for (const r of [ask(b, C.MSP_SET_PID, [50, 80, 30]), ask(b, C.MSP_SELECT_SETTING, [1])]) {
            expect(r.error).toBe(true);
            expect(r.refus).toMatch(why);
        }
        expect(rec.writes).toEqual(sent);
    });
});

describe("E7 : carte simulée et carte récoltée ne se mélangent pas", () => {
    let demarrer;
    let logs;
    beforeEach(() => {
        vi.resetModules();
        localStorage.clear();
        logs = [];
        demarrer = vi.fn(async () => {});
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
    });

    async function open(extra) {
        const store = await import("../../src/js/trueglide/offline/store.js");
        store.addBoard(recording(extra));
        const { default: Port } = await import("../../src/js/protocols/OfflineBoardSerial.js");
        const port = new Port();
        await port.connect();
        return { port, store };
    }

    it("écritures déjà préparées sur la carte récoltée : pas de carte simulée, raison dite", async () => {
        const { port, store } = await open({ writes: [{ cli: "set p_roll = 50" }] });
        expect(demarrer).not.toHaveBeenCalled();
        expect(port.board).not.toBeNull();
        expect(logs.join("\n")).toMatch(/déjà préparés sur la carte récoltée/);
        expect(store.loadBoard().writes).toEqual([{ cli: "set p_roll = 50" }]);
        await port.disconnect();
    });

    it("envoi en attente de relecture : pas de carte simulée non plus", async () => {
        const { port } = await open({ enAttenteRelecture: true });
        expect(demarrer).not.toHaveBeenCalled();
        expect(logs.join("\n")).toMatch(/attend d'être relu/);
        await port.disconnect();
    });

    it("rien de préparé : la carte simulée s'ouvre (témoin)", async () => {
        const { port } = await open({});
        expect(demarrer).toHaveBeenCalledTimes(1);
        await port.disconnect();
    });

    it("carte simulée qui ne démarre pas : ses changements restent, rien d'autre n'est préparé", async () => {
        demarrer.mockRejectedValue(new Error("panne"));
        const { port, store } = await open({ simulee: { eeprom: "AAAA", base: "", commandes: ["set p_roll = 50"] } });
        expect(store.loadBoard().simulee.commandes).toEqual(["set p_roll = 50"]);
        expect(port.board.cli("set i_roll = 90")[0]).toMatch(/déjà préparés sur la carte simulée/);
        expect(port.board.rec.writes).toEqual([]);
        await port.disconnect();
    });
});

describe("E7 et E8 : contrôles de l'envoi", () => {
    async function sendWith(board, backupLines) {
        vi.resetModules();
        setActivePinia(createPinia());
        localStorage.clear();
        const sent = [];
        vi.doMock("../../src/composables/useMspCliSession", () => ({
            send: async (c) => {
                if (c === "status") {
                    return ["System Uptime: 0 seconds"];
                }
                sent.push(c);
                return [];
            },
            isConnectionClosedError: () => false,
            isMspCliSupported: () => true,
            MIN_FC_VERSION_FOR_MSP_CLI: "4.5.4",
        }));
        vi.doMock("../../src/js/trueglide/write_guard.js", async (orig) => ({
            ...(await orig()),
            backupBeforeWrite: async () => ({ ok: true, file: "f.txt", lines: backupLines }),
        }));
        vi.doMock("../../src/js/trueglide/offline/store.js", async (orig) => ({
            ...(await orig()),
            findBoardIndex: () => 0,
            setActiveBoard: () => true,
            loadBoard: () => board,
            saveBoard: () => {},
        }));
        vi.doMock("../../src/js/trueglide/offline/identity.js", async (orig) => ({
            ...(await orig()),
            sameBoard: () => ({ ok: true }),
        }));
        vi.doMock("../../src/js/serial_backend", () => ({ reinitializeConnection: () => {} }));
        vi.doMock("../../src/js/serial", () => ({ serial: { recorder: { data: { msp: {}, unsupported: {} } } } }));
        vi.doMock("../../src/js/tab_switch", () => ({ switchTab: vi.fn() }));
        const { connectionOpened, requestCleanReboot } = await import("../../src/js/trueglide/clean_boot");
        requestCleanReboot(() => {});
        connectionOpened();
        const { sendPrepared } = await import("../../src/js/trueglide/offline/send.js");
        Object.assign(useFlightControllerStore().config, { apiVersion: "1.49.0", uid: [1, 2, 3] });
        return { r: await sendPrepared({ risksOk: true }), sent };
    }

    it("liste de la carte simulée pas à jour et pas recalculable : arrêt, l'ancienne liste n'est pas envoyée", async () => {
        const board = recording({ simulee: { eeprom: "AAAA", commandes: ["set p_roll = 50"], listePerimee: true } });
        const { r, sent } = await sendWith(board, ["set p_roll = 45"]);
        expect(r).toEqual({ ok: false, reason: "listePerimee" });
        expect(sent).toEqual([]);
    });

    it("page fermée pendant l'enregistrement : arrêt, dit, les commandes d'avant ne partent pas seules", async () => {
        const simulee = { eeprom: "AAAA", commandes: ["set p_roll = 50"], enregistrementEnCours: true };
        const { r, sent } = await sendWith(recording({ simulee }), ["set p_roll = 45"]);
        expect(r).toEqual({ ok: false, reason: "enregistrementPerdu" });
        expect(sent).toEqual([]);
    });

    it("E7 : changements sur les deux cartes à la fois : refus, rien n'est envoyé", async () => {
        const board = recording({
            writes: [{ cli: "set i_roll = 90" }],
            simulee: { commandes: ["set p_roll = 50"] },
        });
        const { r, sent } = await sendWith(board, ["set p_roll = 45"]);
        expect(r).toEqual({ ok: false, reason: "deuxCartes" });
        expect(sent).toEqual([]);
    });

    it("E8 : profil remis par défaut, même ligne dans un autre profil : carte vue comme changée", async () => {
        const board = recording({ writes: [{ cli: "set i_roll = 90" }] });
        board.cli["diff all"] = ["profile 0", "set p_roll = 50", "profile 1", "set p_roll = 50"];
        const { r, sent } = await sendWith(board, ["profile 0", "profile 1", "set p_roll = 50"]);
        expect(r).toMatchObject({ ok: false, reason: "changee", count: 1, mesures: false });
        expect(sent).toEqual([]);
    });

    // essai sur une vraie carte du 01/01/2027 : accéléromètre étalonné après la récolte
    it("étalonnage et un réglage changés : seul le réglage est dans la liste remplacée, l'étalonnage est compté à part", async () => {
        const board = recording({ writes: [{ cli: "set i_roll = 90" }] });
        board.cli["diff all"] = ["set acc_calibration = 1,2,3,1", "set p_roll = 50"];
        const { r } = await sendWith(board, ["set acc_calibration = 5,6,7,1", "set p_roll = 51"]);
        expect(r).toMatchObject({ reason: "changee", count: 2, mesures: false, mesurees: 2 });
        expect(r.lignes.join()).toMatch(/p_roll = 51.*p_roll = 50/);
        expect(r.lignes.join()).not.toMatch(/calibration/);
    });

    it.each([
        ["étalonnage seul", ["set acc_calibration = 5,6,7,1", "set p_roll = 50"], true],
        [
            "étalonnages et statistiques",
            ["set mag_calibration = 1,2,3", "set stats_total_flights = 4", "set p_roll = 50"],
            true,
        ],
        ["étalonnage et un réglage", ["set acc_calibration = 5,6,7,1", "set p_roll = 51"], false],
        ["durée d'étalonnage du gyro (un réglage)", ["set gyro_calib_duration = 200", "set p_roll = 50"], false],
    ])("carte changée depuis la récolte, %s : question posée, rien n'est envoyé", async (_, lignes, mesures) => {
        const board = recording({ writes: [{ cli: "set i_roll = 90" }] });
        board.cli["diff all"] = ["set acc_calibration = 1,2,3,1", "set p_roll = 50"];
        const { r, sent } = await sendWith(board, lignes);
        expect(r).toMatchObject({ ok: false, reason: "changee", mesures });
        expect(sent).toEqual([]);
    });
});
