// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : envoi des changements préparés hors ligne, défauts relevés le 28/12/2026 (3, 6, 7 et 9).
import { beforeEach, describe, expect, it, vi } from "vitest";

// ces tests importent useCli ou MSPHelper (gros modules) : plus de temps au premier import (audit A4)
vi.setConfig({ testTimeout: 30000 });
import { createPinia, setActivePinia } from "pinia";
import { useFlightControllerStore } from "../../src/stores/fc";

// réponses de la carte, par commande ; une commande absente reçoit la confirmation « nom set to valeur »
const replies = {};
const cliSend = vi.fn(async (command) => {
    if (command in replies) {
        return replies[command];
    }
    // carte juste redémarrée (preuve du redémarrage avant l'envoi, audit du 29/12)
    if (command === "status") {
        return ["System Uptime: 0 seconds, Current Time: 2026-12-29T10:00:00.000+00:00"];
    }
    const m = command.match(/^set\s+(\w+)\s*=\s*(.*)$/i);
    return m ? [`${m[1]} set to ${m[2]}`] : [];
});
const backupBeforeWrite = vi.fn(async () => ({ ok: true, file: "f.txt", lines: ["set p_roll = 45"] }));
const saveAndVerify = vi.fn();
const reinitializeConnection = vi.fn();
const saveBoard = vi.fn();
let board;

vi.mock("../../src/composables/useMspCliSession", () => ({
    send: (...a) => cliSend(...a),
    isConnectionClosedError: () => false,
    isMspCliSupported: () => true,
    MIN_FC_VERSION_FOR_MSP_CLI: "4.5.4",
}));
vi.mock("../../src/js/trueglide/write_guard.js", async (orig) => ({
    ...(await orig()),
    backupBeforeWrite: (...a) => backupBeforeWrite(...a),
    saveAndVerify: (...a) => saveAndVerify(...a),
}));
vi.mock("../../src/js/trueglide/offline/store.js", async (orig) => ({
    ...(await orig()),
    findBoardIndex: () => 0,
    setActiveBoard: () => {},
    loadBoard: () => board,
    saveBoard: (...a) => saveBoard(...a),
}));
vi.mock("../../src/js/trueglide/offline/identity.js", async (orig) => ({
    ...(await orig()),
    sameBoard: () => ({ ok: true }),
}));
vi.mock("../../src/js/serial_backend", () => ({ reinitializeConnection: (...a) => reinitializeConnection(...a) }));
vi.mock("../../src/js/serial", () => ({ serial: { recorder: { data: { msp: {}, unsupported: {} } } } }));
vi.mock("../../src/js/tab_switch", () => ({ switchTab: vi.fn() }));

// commandes envoyées à la carte, sans la lecture « status » (preuve du redémarrage)
const sentCommands = () => cliSend.mock.calls.map((c) => c[0]).filter((c) => c !== "status");

// carte redémarrée sans enregistrer juste avant l'envoi (audit D5), comme le fait la boîte hors ligne
async function cleanBoot() {
    const { connectionOpened, requestCleanReboot } = await import("../../src/js/trueglide/clean_boot");
    requestCleanReboot(() => {});
    connectionOpened();
}

function makeBoard(writes) {
    return {
        carte: { uid: "u", profil: 0, profilRate: 0 },
        writes,
        cli: {
            "diff all": ["set p_roll = 45"],
            "dump all": ["set p_roll = 45", "set i_roll = 80", "set motor_poles = 14"],
            "get p_roll": ["p_roll = 45", "Allowed range: 0 - 250"],
        },
    };
}

async function sendNow() {
    const { sendPrepared } = await import("../../src/js/trueglide/offline/send.js");
    Object.assign(useFlightControllerStore().config, { apiVersion: "1.49.0" });
    await cleanBoot();
    return sendPrepared({ force: true, risksOk: true });
}

describe("envoi des changements préparés", () => {
    beforeEach(async () => {
        setActivePinia(createPinia());
        await cleanBoot();
        for (const k of Object.keys(replies)) {
            delete replies[k];
        }
        for (const f of [cliSend, backupBeforeWrite, saveAndVerify, reinitializeConnection, saveBoard]) {
            f.mockClear();
        }
    });

    it("9 : refus à la 1re commande : rien d'autre n'est envoyé, pas de « save », la carte redémarre sans enregistrer", async () => {
        board = makeBoard([{ cli: "set p_roll = 50" }, { cli: "set i_roll = 90" }]);
        replies["set p_roll = 50"] = ["###ERROR IN set: INVALID VALUE###"];
        const r = await sendNow();
        expect(r).toMatchObject({ ok: false, reason: "refus", index: 0 });
        expect(sentCommands()).toHaveLength(1);
        expect(saveAndVerify).not.toHaveBeenCalled();
        expect(reinitializeConnection).toHaveBeenCalledTimes(1);
        // la ligne refusée passe dans « À corriger », l'autre reste préparée
        expect(board.writes).toEqual([{ cli: "set i_roll = 90" }]);
        expect(board.aCorriger).toMatchObject([{ reglage: "p_roll", valeur: "50" }]);
        expect(r.aside).toBe(true);
    });

    // même texte dans deux profils : seule la ligne refusée est mise de côté (audit de a0f32903, R1 et R2)
    const DEUX = ["profile 1", "set p_roll = 60", "set i_roll = 61", "profile 0", "set i_roll = 62"];
    const DUMP = ["profile 0", "set p_roll = 45", "set i_roll = 80", "profile 1", "set p_roll = 45", "set i_roll = 80"];
    it.each(["récoltée", "simulée"])(
        "carte %s : ligne refusée dans le profil 1, le reste garde ses profils",
        async (carte) => {
            board = makeBoard(carte === "récoltée" ? DEUX.map((cli) => ({ cli })) : []);
            board.cli["dump all"] = [...DUMP, "profile 0"];
            if (carte === "simulée") {
                board.simulee = { eeprom: "AAAA", base: board.cli["dump all"].join("\n"), commandes: DEUX };
            }
            Object.assign(replies, { "profile 0": ["profile 0"], "profile 1": ["profile 1"] });
            replies["set p_roll = 60"] = ["###ERROR IN set: INVALID VALUE###"];
            const r = await sendNow();
            expect(r).toMatchObject({ ok: false, reason: "refus", index: 1, aside: true });
            const { commandesSimulees } = await import("../../src/js/trueglide/offline/store.js");
            const reste = carte === "simulée" ? commandesSimulees(board) : board.writes.map((w) => w.cli);
            expect(reste).toEqual(DEUX.filter((c) => c !== "set p_roll = 60"));
            expect(board.aCorriger).toMatchObject([{ reglage: "p_roll (profile 1)", valeur: "60" }]);
        },
    );

    it("« profile N » refusé : rien n'est mis de côté, les réglages ne changent pas de profil", async () => {
        board = makeBoard(DEUX.map((cli) => ({ cli })));
        board.cli["dump all"] = [...DUMP, "profile 0"];
        replies["profile 1"] = ["###ERROR IN profile: INVALID###"];
        const r = await sendNow();
        expect(r).toMatchObject({ ok: false, reason: "refus", index: 0, aside: false });
        expect(board.writes.map((w) => w.cli)).toEqual(DEUX);
        expect(board.aCorriger).toBeUndefined();
    });

    it("9 : refus sans mot d'erreur (pas de confirmation « set to ») : même arrêt", async () => {
        board = makeBoard([{ cli: "set p_roll = 50" }, { cli: "set i_roll = 90" }]);
        replies["set p_roll = 50"] = [];
        const r = await sendNow();
        expect(r).toMatchObject({ ok: false, reason: "refus", index: 0 });
        expect(saveAndVerify).not.toHaveBeenCalled();
        expect(reinitializeConnection).toHaveBeenCalledTimes(1);
    });

    it("7 : « save » échoué : la carte redémarre sans enregistrer (rien ne reste actif en mémoire vive)", async () => {
        board = makeBoard([{ cli: "set p_roll = 50" }]);
        saveAndVerify.mockResolvedValue({ ok: false, reason: "save", error: "la carte n'a pas redémarré" });
        const r = await sendNow();
        expect(r).toMatchObject({ ok: false, reason: "save" });
        expect(reinitializeConnection).toHaveBeenCalledTimes(1);
        expect(saveBoard).not.toHaveBeenCalled();
    });

    it("audit du 29/12 (2) : « save » sans réponse : « incertain », changements gardés, relecture en attente", async () => {
        board = makeBoard([{ cli: "set p_roll = 50" }]);
        saveAndVerify.mockResolvedValue({ ok: false, reason: "save", uncertain: true, error: "Timed out" });
        const r = await sendNow();
        expect(r).toMatchObject({ ok: false, reason: "saveIncertain" });
        expect(saveBoard).toHaveBeenCalledTimes(1);
        expect(saveBoard.mock.calls[0][0]).toMatchObject({ enAttenteRelecture: true });
        expect(saveBoard.mock.calls[0][0].writes).toEqual([{ cli: "set p_roll = 50" }]);
        // refus net : « save », rien n'est marqué en attente
        saveBoard.mockClear();
        board = makeBoard([{ cli: "set p_roll = 50" }]);
        saveAndVerify.mockResolvedValue({ ok: false, reason: "save", uncertain: false, error: "###ERROR###" });
        expect(await sendNow()).toMatchObject({ ok: false, reason: "save" });
        expect(saveBoard).not.toHaveBeenCalled();
    });

    it("6 : relecture avec un écart : les changements préparés sont gardés pour un nouvel envoi", async () => {
        board = makeBoard([{ cli: "set p_roll = 50" }]);
        saveAndVerify.mockResolvedValue({
            ok: true,
            verified: true,
            lost: false,
            after: ["set p_roll = 45"],
            checked: 1,
            mismatches: ["p_roll : 45 au lieu de 50"],
            unchecked: 0,
        });
        await sendNow();
        expect(saveBoard).toHaveBeenCalledTimes(1);
        expect(saveBoard.mock.calls[0][0].writes).toEqual([{ cli: "set p_roll = 50" }]);
    });

    it("6 : configuration perdue à la relecture : les changements préparés sont gardés", async () => {
        board = makeBoard([{ cli: "set p_roll = 50" }]);
        saveAndVerify.mockResolvedValue({ ok: true, verified: true, lost: true, after: [] });
        const r = await sendNow();
        expect(saveBoard.mock.calls[0][0].writes).toEqual([{ cli: "set p_roll = 50" }]);
        // le résultat dit combien restent préparés (l'écran le dit au pilote)
        expect(r.kept).toBe(1);
    });

    it("6 : relecture sans écart : les changements préparés sont effacés (déjà en place)", async () => {
        board = makeBoard([{ cli: "set p_roll = 50" }]);
        saveAndVerify.mockResolvedValue({
            ok: true,
            verified: true,
            lost: false,
            after: ["set p_roll = 50"],
            checked: 1,
            mismatches: [],
            unchecked: 0,
        });
        await sendNow();
        expect(saveBoard.mock.calls[0][0].writes).toEqual([]);
    });

    it("D5 : sans redémarrage juste avant, refus avant toute sauvegarde ou commande ; un envoi utilise le redémarrage", async () => {
        const { sendPrepared } = await import("../../src/js/trueglide/offline/send.js");
        const clean = await import("../../src/js/trueglide/clean_boot");
        Object.assign(useFlightControllerStore().config, { apiVersion: "1.49.0" });
        board = makeBoard([{ cli: "set p_roll = 50" }]);
        saveAndVerify.mockResolvedValue({
            ok: true,
            verified: true,
            lost: false,
            after: [],
            checked: 1,
            mismatches: [],
            unchecked: 0,
        });
        // connexion ordinaire (sans redémarrage demandé avant l'envoi)
        clean.connectionOpened();
        expect(await sendPrepared({ force: true, risksOk: true })).toMatchObject({ ok: false, reason: "redemarrage" });
        expect(backupBeforeWrite).not.toHaveBeenCalled();
        expect(sentCommands()).toEqual([]);
        // redémarrage demandé, puis reconnexion : l'envoi passe
        clean.requestCleanReboot(() => {});
        clean.connectionOpened();
        const r = await sendPrepared({ force: true, risksOk: true });
        expect(r.reason).not.toBe("redemarrage");
        expect(cliSend).toHaveBeenCalledWith("set p_roll = 50");
        // le même redémarrage ne sert pas deux fois
        cliSend.mockClear();
        expect(await sendPrepared({ force: true, risksOk: true })).toMatchObject({ ok: false, reason: "redemarrage" });
        expect(sentCommands()).toEqual([]);
    });

    it("3 : valeur hors de la plage donnée par la carte : refusée à l'envoi, avant toute sauvegarde ou commande", async () => {
        board = makeBoard([{ cli: "set p_roll = 999" }]);
        const r = await sendNow();
        expect(r).toMatchObject({ ok: false, reason: "valeur" });
        expect(backupBeforeWrite).not.toHaveBeenCalled();
        expect(sentCommands()).toEqual([]);
    });

    it("3 : « set nom valeur » sans « = » : refusé à l'envoi, rien n'est envoyé", async () => {
        board = makeBoard([{ cli: "set p_roll 50" }]);
        const r = await sendNow();
        expect(r).toMatchObject({ ok: false, reason: "valeur" });
        expect(sentCommands()).toEqual([]);
    });

    it("3 : « set nom » sans « = » : refusé à l'envoi", async () => {
        board = makeBoard([{ cli: "set p_roll" }]);
        const r = await sendNow();
        expect(r).toMatchObject({ ok: false, reason: "valeur" });
        expect(sentCommands()).toEqual([]);
    });
    it("5 : écriture à risque d'un onglet : la question montre la valeur d'avant tirée de la sauvegarde", async () => {
        const MSPCodes = (await import("../../src/js/msp/MSPCodes")).default;
        board = makeBoard([{ code: MSPCodes.MSP_SET_FAILSAFE_CONFIG, payload: "00" }]);
        backupBeforeWrite.mockResolvedValueOnce({
            ok: true,
            file: "f.txt",
            lines: ["set p_roll = 45", "set failsafe_procedure = DROP"],
        });
        const { sendPrepared } = await import("../../src/js/trueglide/offline/send.js");
        Object.assign(useFlightControllerStore().config, { apiVersion: "1.49.0" });
        const r = await sendPrepared({ force: true, risksOk: false });
        expect(r).toMatchObject({ ok: false, reason: "risque" });
        expect(r.risky).toContainEqual({ command: "MSP_SET_FAILSAFE_CONFIG", before: "set failsafe_procedure = DROP" });
        expect(sentCommands()).toEqual([]);
    });
    // fausse carte : MSP_BLACKBOX_CONFIG lu ; MSP_SET_BLACKBOX_CONFIG l'écrit en mémoire vive si takes, à partir de
    // l'octet 1 (même règle que la carte hors ligne)
    async function tabBoard({ takes = true } = {}) {
        const MSPCodes = (await import("../../src/js/msp/MSPCodes")).default;
        const MSP = (await import("../../src/js/msp")).default;
        const BB = MSPCodes.MSP_BLACKBOX_CONFIG;
        const real = { bytes: Uint8Array.from([1, 1, 1, 1, 1, 0, 0]) };
        const spy = vi.spyOn(MSP, "promise").mockImplementation(async (code, data) => {
            if (code === BB) {
                return { data: new DataView(Uint8Array.from(real.bytes).buffer) };
            }
            if (code === MSPCodes.MSP_SET_BLACKBOX_CONFIG && takes) {
                real.bytes.set(Uint8Array.from(data), 1);
            }
            return {};
        });
        board = makeBoard([{ code: MSPCodes.MSP_SET_BLACKBOX_CONFIG, payload: "02" }]);
        board.msp = { [`${BB}:`]: "01010101010000" };
        return { MSPCodes, real, spy };
    }

    it("12 : écriture d'onglet relue différente après l'enregistrement : écart signalé, changements gardés", async () => {
        const { MSPCodes, real, spy } = await tabBoard();
        try {
            // après « save » et le redémarrage, la carte a l'ancienne valeur
            saveAndVerify.mockImplementation(async () => {
                real.bytes = Uint8Array.from([1, 1, 1, 1, 1, 0, 0]);
                return {
                    ok: true,
                    verified: true,
                    lost: false,
                    after: ["set p_roll = 45"],
                    checked: 0,
                    mismatches: [],
                    unchecked: 0,
                };
            });
            const r = await sendNow();
            expect(r.ok).toBe(true);
            expect(r.mismatches).toEqual(["MSP_BLACKBOX_CONFIG : octet 1 envoyé 2, relu 1"]);
            expect(saveBoard.mock.calls[0][0].writes).toEqual([
                { code: MSPCodes.MSP_SET_BLACKBOX_CONFIG, payload: "02" },
            ]);
        } finally {
            spy.mockRestore();
            saveAndVerify.mockReset();
        }
    });

    it("12 : écriture d'onglet en place après l'enregistrement : comptée contrôlée", async () => {
        const { spy } = await tabBoard();
        try {
            saveAndVerify.mockResolvedValue({
                ok: true,
                verified: true,
                lost: false,
                after: ["set p_roll = 45"],
                checked: 0,
                mismatches: [],
                unchecked: 0,
            });
            const r = await sendNow();
            expect(r).toMatchObject({ ok: true, checked: 1, mismatches: [], unchecked: 0 });
        } finally {
            spy.mockRestore();
        }
    });

    it("12 : valeur pas prise en mémoire vive : arrêt AVANT « save », redémarrage sans enregistrer", async () => {
        const { spy } = await tabBoard({ takes: false });
        try {
            const r = await sendNow();
            expect(r).toMatchObject({ ok: false, reason: "refus" });
            expect(r.reply).toMatch(/pas prise telle quelle|tfOfflineReplyNotTaken/);
            expect(saveAndVerify).not.toHaveBeenCalled();
            expect(reinitializeConnection).toHaveBeenCalledTimes(1);
            expect(board.aCorriger).toHaveLength(1);
        } finally {
            spy.mockRestore();
        }
    });

    it("12 : carte pas reconnectée après l'enregistrement : écriture d'onglet comptée « non relue »", async () => {
        const { spy } = await tabBoard();
        try {
            saveAndVerify.mockResolvedValue({ ok: true, verified: false, lost: false, pending: true });
            const r = await sendNow();
            expect(r.unchecked).toBe(1);
            expect(r.checked).toBe(0);
        } finally {
            spy.mockRestore();
        }
    });

    it("17 : aperçu des écritures d'onglet, champ par champ, avant → après", async () => {
        const { spy } = await tabBoard();
        try {
            const { previewTabChanges } = await import("../../src/js/trueglide/offline/send.js");
            const lines = await previewTabChanges();
            expect(lines.length).toBeGreaterThan(0);
            expect(lines.join("\n")).toMatch(/MSP_BLACKBOX_CONFIG : \S+ 1 → 2/);
        } finally {
            spy.mockRestore();
        }
    });
    it("D : contrôles sans sauvegarde ni commande (checkBeforeSend) : refus avant la question", async () => {
        const { checkBeforeSend } = await import("../../src/js/trueglide/offline/send.js");
        Object.assign(useFlightControllerStore().config, { apiVersion: "1.49.0" });
        board = makeBoard([{ cli: "set p_roll = 999" }]);
        expect(await checkBeforeSend()).toMatchObject({ ok: false, reason: "valeur" });
        board = makeBoard([{ cli: "set p_roll = 50" }]);
        expect(await checkBeforeSend()).toMatchObject({ ok: true });
        expect(backupBeforeWrite).not.toHaveBeenCalled();
        expect(sentCommands()).toEqual([]);
    });

    it("écriture d'onglet à risque que la carte ne peut pas relire : refusée, rien n'est écrit", async () => {
        const MSPCodes = (await import("../../src/js/msp/MSPCodes")).default;
        const MSP = (await import("../../src/js/msp")).default;
        // lecture MSP_FAILSAFE_CONFIG impossible sur la vraie carte
        const spy = vi.spyOn(MSP, "promise").mockImplementation(async () => ({}));
        try {
            board = makeBoard([{ code: MSPCodes.MSP_SET_FAILSAFE_CONFIG, payload: "1400" }]);
            const r = await sendNow();
            expect(r).toMatchObject({ ok: false, reason: "refus" });
            expect(r.reply).toMatch(/n'a pas pu la relire|tfOfflineReplyRiskyUnread/);
            expect(reinitializeConnection).toHaveBeenCalledTimes(1);
            expect(spy.mock.calls.some((c) => c[0] === MSPCodes.MSP_SET_FAILSAFE_CONFIG)).toBe(false);
            expect(saveAndVerify).not.toHaveBeenCalled();
        } finally {
            spy.mockRestore();
        }
    });
    it("N5 : une commande CLI de l'envoi qui change la même lecture ne donne pas de faux écart", async () => {
        const { real, spy } = await tabBoard();
        // « set blackbox_device » change l'octet 1 de MSP_BLACKBOX_CONFIG, après l'écriture d'onglet
        const MSPCodes = (await import("../../src/js/msp/MSPCodes")).default;
        board = makeBoard([{ code: MSPCodes.MSP_SET_BLACKBOX_CONFIG, payload: "02" }, { cli: "set p_roll = 50" }]);
        board.msp = { [`${MSPCodes.MSP_BLACKBOX_CONFIG}:`]: "01010101010000" };
        const base = cliSend.getMockImplementation();
        let first = true;
        cliSend.mockImplementation(async (c) => {
            if (first && c.startsWith("set ")) {
                first = false;
                real.bytes[1] = 3;
                return [`${c.match(/set (\w+)/)[1]} set to 50`];
            }
            return base(c);
        });
        try {
            saveAndVerify.mockResolvedValue({
                ok: true,
                verified: true,
                lost: false,
                after: ["set p_roll = 50"],
                checked: 1,
                mismatches: [],
                unchecked: 0,
            });
            const r = await sendNow();
            expect(r).toMatchObject({ ok: true, mismatches: [] });
        } finally {
            spy.mockRestore();
            cliSend.mockImplementation(base);
        }
    });

    it("changement de profil et PID avancés dans le même envoi : accepté (relu à l'écriture, puis après « save »)", async () => {
        const MSPCodes = (await import("../../src/js/msp/MSPCodes")).default;
        const { checkBeforeSend } = await import("../../src/js/trueglide/offline/send.js");
        Object.assign(useFlightControllerStore().config, { apiVersion: "1.49.0" });
        board = makeBoard([{ cli: "profile 1" }, { code: MSPCodes.MSP_SET_PID_ADVANCED, payload: "0000" }]);
        board.cli["dump all"].push("profile 1");
        board.msp = { [`${MSPCodes.MSP_PID_ADVANCED}:`]: "0000" };
        expect(await checkBeforeSend()).toMatchObject({ ok: true });
        expect(backupBeforeWrite).not.toHaveBeenCalled();
    });

    it("17 : aperçu incomplet (lecture impossible) : marqué, pour que la question le dise", async () => {
        const MSPCodes = (await import("../../src/js/msp/MSPCodes")).default;
        const MSP = (await import("../../src/js/msp")).default;
        const spy = vi.spyOn(MSP, "promise").mockImplementation(async () => ({}));
        try {
            board = makeBoard([{ code: MSPCodes.MSP_SET_BLACKBOX_CONFIG, payload: "02" }]);
            board.msp = { [`${MSPCodes.MSP_BLACKBOX_CONFIG}:`]: "01010101010000" };
            const { previewTabChanges } = await import("../../src/js/trueglide/offline/send.js");
            const lines = await previewTabChanges();
            expect(lines.incomplete).toBe(true);
        } finally {
            spy.mockRestore();
        }
    });
    describe("lot II (29/12) : carte et ESC du même drone", () => {
        const escDrone = (fw) => ({
            uid: "u",
            date: new Date().toISOString(),
            board: "B",
            backup: {
                date: new Date().toISOString(),
                escs: [0, 1, 2, 3].map((index) => ({ index, firmwareName: fw, settings: { MOTOR_DIRECTION: 1 } })),
            },
        });
        const boardReplies = (bidir) => {
            replies["get yaw_motors_reversed"] = ["yaw_motors_reversed = OFF"];
            replies["get dshot_bidir"] = [`dshot_bidir = ${bidir}`];
            replies["get motor_pwm_protocol"] = ["motor_pwm_protocol = DSHOT600"];
            replies.feature = ["Enabled: RX_SERIAL"];
            replies.mixer = ["Mixer: QUADX"];
        };
        beforeEach(() => {
            localStorage.clear();
            sessionStorage.clear();
            Object.assign(useFlightControllerStore().config, { uid: [0x0025, 0x0a00, 0x3f] });
        });

        it("dshot_bidir à ON avec des ESC BLHeli_S d'origine : refus après relecture de la carte, rien n'est enregistré", async () => {
            const { escUidOf } = await import("../../src/js/trueglide/offline/esc_link.js");
            const uid = escUidOf(useFlightControllerStore().config.uid);
            localStorage.setItem("trueglide-esc-drones", JSON.stringify([{ ...escDrone("BLHeli_S"), fcUid: uid }]));
            board = makeBoard([{ cli: "set dshot_bidir = ON" }]);
            board.cli["dump all"].push("set dshot_bidir = OFF");
            boardReplies("ON");
            const r = await sendNow();
            expect(r).toMatchObject({ ok: false, reason: "escDesaccord" });
            expect(r.reply).toMatch(/BLHeli_S/);
            // relu sur la carte elle-même
            expect(cliSend).toHaveBeenCalledWith("get dshot_bidir");
            expect(saveAndVerify).not.toHaveBeenCalled();
            expect(reinitializeConnection).toHaveBeenCalledTimes(1);
            expect(saveBoard).not.toHaveBeenCalled();
        });

        it("même envoi avec des ESC Bluejay : accord, enregistré", async () => {
            const { escUidOf } = await import("../../src/js/trueglide/offline/esc_link.js");
            const uid = escUidOf(useFlightControllerStore().config.uid);
            localStorage.setItem("trueglide-esc-drones", JSON.stringify([{ ...escDrone("Bluejay"), fcUid: uid }]));
            board = makeBoard([{ cli: "set dshot_bidir = ON" }]);
            board.cli["dump all"].push("set dshot_bidir = OFF");
            boardReplies("ON");
            saveAndVerify.mockResolvedValue({
                ok: true,
                verified: true,
                lost: false,
                after: [],
                checked: 1,
                mismatches: [],
                unchecked: 0,
            });
            const r = await sendNow();
            expect(r.ok).toBe(true);
            expect(saveAndVerify).toHaveBeenCalledTimes(1);
        });

        it("carte relue différente du plan : c'est la carte relue qui compte (audit du lot II)", async () => {
            const { escUidOf } = await import("../../src/js/trueglide/offline/esc_link.js");
            const uid = escUidOf(useFlightControllerStore().config.uid);
            localStorage.setItem("trueglide-esc-drones", JSON.stringify([{ ...escDrone("BLHeli_S"), fcUid: uid }]));
            saveAndVerify.mockResolvedValue({
                ok: true,
                verified: true,
                lost: false,
                after: [],
                checked: 1,
                mismatches: [],
                unchecked: 0,
            });
            // le plan met dshot_bidir à OFF (accord avec des BLHeli_S) ; la carte relue le garde à ON
            board = makeBoard([{ cli: "set dshot_bidir = OFF" }]);
            board.cli["dump all"].push("set dshot_bidir = ON");
            boardReplies("ON");
            const r = await sendNow();
            expect(r).toMatchObject({ ok: false, reason: "escDesaccord" });
            expect(r.reply).toMatch(/BLHeli_S/);
            expect(saveAndVerify).not.toHaveBeenCalled();
            expect(reinitializeConnection).toHaveBeenCalledTimes(1);
            // le plan ne touche pas au mélangeur (QUADX à la récolte, 4 ESC lus) ; la carte relue dit TRI
            reinitializeConnection.mockClear();
            localStorage.setItem("trueglide-esc-drones", JSON.stringify([{ ...escDrone("Bluejay"), fcUid: uid }]));
            board = makeBoard([{ cli: "set dshot_bidir = OFF" }]);
            board.cli["dump all"].push("set dshot_bidir = OFF");
            boardReplies("OFF");
            replies.mixer = ["Mixer: TRI"];
            const r2 = await sendNow();
            expect(r2).toMatchObject({ ok: false, reason: "escDesaccord" });
            expect(r2.reply).toMatch(/TRI : 3 moteurs, mais 4 ESC/);
            expect(reinitializeConnection).toHaveBeenCalledTimes(1);
            expect(saveAndVerify).not.toHaveBeenCalled();
        });

        it("jamais le numéro unique, ni un morceau, dans les réponses ou les questions (audit du lot II)", async () => {
            const { escUidOf, escSummary } = await import("../../src/js/trueglide/offline/esc_link.js");
            const { escContext } = await import("../../src/js/trueglide/offline/send.js");
            const uid = escUidOf(useFlightControllerStore().config.uid);
            localStorage.setItem("trueglide-esc-drones", JSON.stringify([{ ...escDrone("BLHeli_S"), fcUid: uid }]));
            board = makeBoard([{ cli: "set dshot_bidir = ON" }]);
            board.cli["dump all"].push("set dshot_bidir = OFF");
            boardReplies("ON");
            const r = await sendNow();
            const ctx = escContext();
            const msg = (key, args = []) => `${key} ${args.join(" ")}`;
            const shown = JSON.stringify([r, ctx, escSummary(ctx.escDrone, msg)]);
            const words = useFlightControllerStore().config.uid.map((w) => w.toString(16).padStart(8, "0"));
            for (const part of [uid, ...words, uid.slice(-12), uid.slice(0, 12)]) {
                expect(shown).not.toContain(part);
            }
        });

        it("réglage lié aux ESC sans lecture des ESC connue : refus avant la sauvegarde", async () => {
            board = makeBoard([{ cli: "set dshot_bidir = ON" }]);
            board.cli["dump all"].push("set dshot_bidir = OFF");
            const r = await sendNow();
            expect(r).toMatchObject({ ok: false, reason: "escInconnus" });
            expect(backupBeforeWrite).not.toHaveBeenCalled();
        });

        it("réglage sans lien avec les ESC : aucun contrôle ESC", async () => {
            board = makeBoard([{ cli: "set p_roll = 50" }]);
            saveAndVerify.mockResolvedValue({
                ok: true,
                verified: true,
                lost: false,
                after: [],
                checked: 1,
                mismatches: [],
                unchecked: 0,
            });
            const r = await sendNow();
            expect(r.ok).toBe(true);
            expect(cliSend).not.toHaveBeenCalledWith("get dshot_bidir");
        });

        it("C4 : passerelle ESC utilisée et carte pas encore redémarrée : refus ; au redémarrage, la carte redémarre puis est relue", async () => {
            const escTab = await import("../../src/js/trueglide/esc_tab.js");
            const frame = { contentWindow: { postMessage: vi.fn() } };
            escTab.attachEscFrame(frame);
            globalThis.dispatchEvent(
                new MessageEvent("message", {
                    origin: escTab.ESC_TAB_ORIGIN,
                    data: { source: "trueglide-esc", event: "connected" },
                }),
            );
            expect(escTab.escPassthroughPending()).toBe(true);
            board = makeBoard([{ cli: "set p_roll = 50" }]);
            expect(await sendNow()).toMatchObject({ ok: false, reason: "esc" });
            escTab.detachEscFrame();
            expect(await sendNow()).toMatchObject({ ok: false, reason: "esc" });
            // connexion suivante : la carte redémarre (sans enregistrer), une seule fois
            const reboot = vi.fn();
            expect(escTab.rebootAfterEscPassthrough(reboot)).toBe(true);
            expect(reboot).toHaveBeenCalledTimes(1);
            expect(escTab.rebootAfterEscPassthrough(reboot)).toBe(false);
            // relue (sauvegarde diff all) avant toute écriture
            saveAndVerify.mockResolvedValue({
                ok: true,
                verified: true,
                lost: false,
                after: [],
                checked: 1,
                mismatches: [],
                unchecked: 0,
            });
            const r = await sendNow();
            expect(r.ok).toBe(true);
            const firstWrite = cliSend.mock.calls.findIndex((c) => c[0] !== "status");
            expect(backupBeforeWrite.mock.invocationCallOrder[0]).toBeLessThan(
                cliSend.mock.invocationCallOrder[firstWrite],
            );
        });
    });
    it("défaut 7 (29/12) : écriture d'onglet sans risque que la carte ne peut pas relire : refusée aussi, rien n'est écrit", async () => {
        const MSPCodes = (await import("../../src/js/msp/MSPCodes")).default;
        const MSP = (await import("../../src/js/msp")).default;
        const spy = vi.spyOn(MSP, "promise").mockImplementation(async () => ({}));
        try {
            board = makeBoard([{ code: MSPCodes.MSP_SET_BLACKBOX_CONFIG, payload: "02" }]);
            board.msp = { [`${MSPCodes.MSP_BLACKBOX_CONFIG}:`]: "01010101010000" };
            const r = await sendNow();
            expect(r).toMatchObject({ ok: false, reason: "refus" });
            expect(spy.mock.calls.some((c) => c[0] === MSPCodes.MSP_SET_BLACKBOX_CONFIG)).toBe(false);
            expect(saveAndVerify).not.toHaveBeenCalled();
        } finally {
            spy.mockRestore();
        }
    });
    it("défaut 2 (29/12) : enregistré mais pas relu : changements gardés ; relus en place plus tard : effacés", async () => {
        board = makeBoard([{ cli: "set p_roll = 50" }]);
        saveAndVerify.mockResolvedValue({ ok: true, verified: false, lost: false, pending: true });
        const r = await sendNow();
        expect(r.ok).toBe(true);
        const kept = saveBoard.mock.calls.at(-1)[0];
        expect(kept.writes).toEqual([{ cli: "set p_roll = 50" }]);
        expect(kept.enAttenteRelecture).toBe(true);
        // relecture à la connexion suivante
        const { settlePendingSend } = await import("../../src/js/trueglide/offline/send.js");
        // écart : changements gardés, relecture finie ; incomplète : rien ne change (contre-audit de 0829b0a1, E6)
        board = structuredClone(kept);
        expect(settlePendingSend("u", { verified: true, lost: false, mismatches: ["p_roll"], unchecked: 0 })).toBe(
            false,
        );
        expect(saveBoard.mock.calls.at(-1)[0]).toMatchObject({
            writes: [{ cli: "set p_roll = 50" }],
            enAttenteRelecture: false,
        });
        board = structuredClone(kept);
        expect(settlePendingSend("u", { verified: true, lost: false, mismatches: [], unchecked: 1 })).toBe(false);
        expect(board.enAttenteRelecture).toBe(true);
        board = structuredClone(kept);
        expect(settlePendingSend("u", { verified: true, lost: false, mismatches: [], unchecked: 0 })).toBe(true);
        expect(saveBoard.mock.calls.at(-1)[0].writes).toEqual([]);
    });
});
