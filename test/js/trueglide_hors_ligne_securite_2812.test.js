// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : défauts du mode hors ligne relevés le 28/12/2026 (DÉVELOPPEMENT et auditeur), un bloc par défaut.
import { describe, it, expect } from "vitest";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { allowedWriteCodes, FORBIDDEN_CODE_NUMBERS } from "../../src/js/trueglide/offline/safety.js";

describe("10 : commande DShot, copie de profil et remise à zéro des PID refusées par leur numéro", () => {
    it("12291, 183 et 219 restent refusés même sous un autre nom", () => {
        const renamed = {
            MSP_SET_DSHOT_NOUVEAU_NOM: 12291,
            MSP_SET_COPIE_NOUVEAU_NOM: 183,
            MSP_SET_REMISE_NOUVEAU_NOM: 219,
        };
        const allowed = allowedWriteCodes(renamed);
        for (const code of [12291, 183, 219]) {
            expect(FORBIDDEN_CODE_NUMBERS.has(code)).toBe(true);
            expect(allowed.has(code)).toBe(false);
        }
    });
    it("ce sont bien les numéros de MSPCodes", () => {
        expect(MSPCodes.MSP2_SEND_DSHOT_COMMAND).toBe(12291);
        expect(MSPCodes.MSP_COPY_PROFILE).toBe(183);
        expect(MSPCodes.MSP_SET_RESET_CURR_PID).toBe(219);
    });
});

describe("8 : un « set » n'est accepté que si la carte confirme « … set to … »", () => {
    it("réponse vide ou inattendue : refusé", async () => {
        const { cliRefused } = await import("../../src/js/trueglide/studio_tab.js");
        expect(cliRefused([], "set motor_poles = 14")).not.toBeNull();
        expect(cliRefused(["quelque chose d'autre"], "set motor_poles = 14")).not.toBeNull();
        expect(cliRefused(["gyro_lpf1_static_hz set to 250"], "set motor_poles = 14")).not.toBeNull();
    });
    it("confirmation de ce réglage : accepté (majuscules et espaces comme la carte les écrit)", async () => {
        const { cliRefused } = await import("../../src/js/trueglide/studio_tab.js");
        expect(cliRefused(["set motor_poles = 14", "motor_poles set to 14"], "set motor_poles = 14")).toBeNull();
        expect(cliRefused(["MOTOR_POLES set to 14"], "SET motor_poles=14")).toBeNull();
    });
    it("message d'erreur de la carte : toujours refusé", async () => {
        const { cliRefused } = await import("../../src/js/trueglide/studio_tab.js");
        expect(cliRefused(["###ERROR IN set: INVALID VALUE###"], "set motor_poles = 999")).toMatch(/ERROR/);
    });
});

describe("3 : « set nom » sans « = » est une lecture, pas un changement préparé", () => {
    it("la carte hors ligne répond la valeur récoltée et ne garde rien pour l'envoi", async () => {
        const { OfflineBoard, writeCodes } = await import("../../src/js/trueglide/offline/board.js");
        const rec = {
            carte: {},
            msp: {},
            unsupported: {},
            cli: { "dump all": ["set p_roll = 45", "set motor_poles = 14"], "get p_roll": ["p_roll = 45"] },
            writes: [],
        };
        const board = new OfflineBoard(rec, writeCodes(MSPCodes));
        expect(board.cli("set p_roll")).toEqual(["p_roll = 45"]);
        // pas de réponse « get » récoltée : message, et toujours rien de gardé
        expect(board.cli("set motor_poles")).not.toEqual(["# set motor_poles"]);
        expect(rec.writes).toEqual([]);
    });
    it("« set nom valeur » sans « = » : refusé hors ligne, rien n'est gardé", async () => {
        const { OfflineBoard, writeCodes } = await import("../../src/js/trueglide/offline/board.js");
        const rec = { carte: {}, msp: {}, unsupported: {}, cli: { "dump all": ["set p_roll = 45"] }, writes: [] };
        const board = new OfflineBoard(rec, writeCodes(MSPCodes));
        expect(board.cli("set p_roll 50").join(" ")).toMatch(/=.*refusé/);
        expect(rec.writes).toEqual([]);
    });
});

describe("4 : réglage écrit par son nom (MSP2_CLI_SETTING, onglet DroneCAN) hors ligne", () => {
    async function setup() {
        const { OfflineBoard, writeCodes } = await import("../../src/js/trueglide/offline/board.js");
        const { FrameReader } = await import("../../src/js/trueglide/offline/frames.js");
        const rec = {
            carte: {},
            msp: {},
            unsupported: {},
            cli: { "dump all": ["set dronecan_node_id = 0", "set motor_poles = 14"] },
            writes: [],
        };
        const board = new OfflineBoard(rec, writeCodes(MSPCodes));
        const write = (text) => {
            const { reply } = board.msp({
                version: 2,
                code: MSPCodes.MSP2_CLI_SETTING,
                payload: new TextEncoder().encode(text),
            });
            return new FrameReader("response").feed(reply)[0];
        };
        return { rec, write };
    }
    it("réglage connu : gardé pour l'envoi comme « set nom = valeur », écho de la valeur", async () => {
        const { rec, write } = await setup();
        const answer = write("dronecan_node_id = 5");
        expect(answer.error).toBeFalsy();
        expect(new TextDecoder().decode(answer.payload)).toBe("dronecan_node_id = 5");
        expect(rec.writes).toEqual([{ cli: "set dronecan_node_id = 5" }]);
    });
    it("valeur vide : refusée, rien n'est gardé", async () => {
        const { rec, write } = await setup();
        expect(write("dronecan_node_id = ").error).toBeTruthy();
        expect(rec.writes).toEqual([]);
    });
    it("relue après l'écriture : la valeur gardée, pas celle de la récolte", async () => {
        const { write } = await setup();
        write("dronecan_node_id = 5");
        const answer = write("dronecan_node_id");
        expect(answer.error).toBeFalsy();
        expect(new TextDecoder().decode(answer.payload)).toBe("dronecan_node_id = 5");
    });
    it("réglage inconnu de la carte : refusé, rien n'est gardé", async () => {
        const { rec, write } = await setup();
        expect(write("nom_inconnu = 5").error).toBeTruthy();
        expect(rec.writes).toEqual([]);
    });
});

describe("5 : le protocole du récepteur est un changement à risque", () => {
    it("« set serialrx_provider » et l'onglet Récepteur (MSP_SET_RX_CONFIG) demandent une confirmation à part", async () => {
        const { riskyChanges, RISKY_MSP_NAMES } = await import("../../src/js/trueglide/write_guard.js");
        const risky = riskyChanges(["set serialrx_provider = SBUS"], ["set serialrx_provider = CRSF"]);
        expect(risky).toEqual([{ command: "set serialrx_provider = SBUS", before: "set serialrx_provider = CRSF" }]);
        expect(RISKY_MSP_NAMES).toContain("MSP_SET_RX_CONFIG");
    });
});

describe("5 : valeur d'avant pour un changement à risque fait dans un onglet", () => {
    it("les lignes de la sauvegarde qui correspondent à l'onglet sont montrées", async () => {
        const { tabWriteBefore } = await import("../../src/js/trueglide/write_guard.js");
        const backup = [
            "set failsafe_procedure = DROP",
            "set failsafe_delay = 15",
            "set motor_poles = 14",
            "set serialrx_provider = CRSF",
        ];
        expect(tabWriteBefore("MSP_SET_FAILSAFE_CONFIG", backup)).toBe(
            "set failsafe_procedure = DROP ; set failsafe_delay = 15",
        );
        expect(tabWriteBefore("MSP_SET_RX_CONFIG", backup)).toBe("set serialrx_provider = CRSF");
    });
    it("rien trouvé dans la sauvegarde : « comparer avec la sauvegarde », jamais « valeur par défaut »", async () => {
        const { tabWriteBefore } = await import("../../src/js/trueglide/write_guard.js");
        expect(tabWriteBefore("MSP_SET_ACC_TRIM", ["set motor_poles = 14"])).toBe("onglet");
    });
    it("réglage d'un profil PID : seulement les lignes de ce profil", async () => {
        const { tabWriteBefore } = await import("../../src/js/trueglide/write_guard.js");
        const backup = [
            "profile 0",
            "set feedforward_jitter_factor = 7",
            "profile 1",
            "set feedforward_jitter_factor = 9",
            "rateprofile 0",
        ];
        expect(tabWriteBefore("MSP_SET_PID_ADVANCED", backup, 1)).toBe("set feedforward_jitter_factor = 9");
        expect(tabWriteBefore("MSP_SET_PID_ADVANCED", backup, 0)).toBe("set feedforward_jitter_factor = 7");
    });
    it("chaque code à risque a sa règle", async () => {
        const { RISKY_MSP_NAMES, TAB_WRITE_SETTINGS } = await import("../../src/js/trueglide/write_guard.js");
        for (const name of RISKY_MSP_NAMES) {
            expect(TAB_WRITE_SETTINGS[name], name).toBeInstanceOf(RegExp);
        }
    });
});

describe("1 : récolte arrêtée si un onglet ou le CLI n'a pas répondu", () => {
    it("diff all / dump all : erreur, réponse vide ou sans « set » refusées", async () => {
        const { cliHarvestProblem } = await import("../../src/js/trueglide/offline/harvest.js");
        expect(cliHarvestProblem("diff all", [])).toMatch(/vide/);
        expect(cliHarvestProblem("diff all", undefined)).toMatch(/vide/);
        expect(cliHarvestProblem("dump all", ["# dump all", "board_name FOXEERF722V4"])).toMatch(/vide/);
        expect(cliHarvestProblem("diff all", ["set p_roll = 45", "###ERROR IN diff: busy###"])).toMatch(/ERROR/);
        expect(cliHarvestProblem("diff all", ["# diff all", "set p_roll = 45"])).toBeNull();
        // carte aux réglages d'usine : « diff all » sans aucun « set », mais complet
        expect(cliHarvestProblem("diff all", ["# version", "board_name FOXEERF722V4", "batch end"])).toBeNull();
        // « get » sans nom : au moins une plage ou une liste (défaut 5, 29/12)
        expect(cliHarvestProblem("get", ["p_roll = 45"])).toMatch(/vide/);
        expect(cliHarvestProblem("get", ["p_roll = 45", "Allowed range: 0 - 250"])).toBeNull();
    });
    it("onglet pas ouvert ou pas calmé au bout du temps : refusé", async () => {
        const { tabHarvestProblem } = await import("../../src/js/trueglide/offline/harvest.js");
        expect(tabHarvestProblem("ports", { opened: false, quiet: true })).toMatch(/ports.*ouvert/);
        expect(tabHarvestProblem("ports", { opened: true, quiet: false })).toMatch(/ports.*fini/);
        expect(tabHarvestProblem("ports", { opened: true, quiet: true })).toBeNull();
    });
});

describe("2 : ouvrir un fichier carte du même drone dit combien de changements préparés seraient perdus", () => {
    function memory() {
        const m = new Map();
        return {
            getItem: (k) => (m.has(k) ? m.get(k) : null),
            setItem: (k, v) => m.set(k, String(v)),
            removeItem: (k) => m.delete(k),
        };
    }
    it("même drone avec écritures ou carte simulée : leur nombre ; autre drone ou rien de préparé : 0", async () => {
        const { FORMAT } = await import("../../src/js/trueglide/offline/board.js");
        const { addBoard } = await import("../../src/js/trueglide/offline/store.js");
        const { pendingReplacedBy } = await import("../../src/js/trueglide/offline/nombre.js");
        const storage = memory();
        const board = (uid, extra = {}) => ({ format: FORMAT, carte: { uid }, writes: [], ...extra });
        addBoard(board("A", { writes: [{ cli: "set p_roll = 50" }, { cli: "set p_pitch = 50" }] }), storage);
        addBoard(board("B", { simulee: { commandes: ["set p_roll = 50"] } }), storage);
        addBoard(board("C"), storage);
        expect(pendingReplacedBy(board("A"), storage)).toBe(2);
        expect(pendingReplacedBy(board("B"), storage)).toBe(1);
        expect(pendingReplacedBy(board("C"), storage)).toBe(0);
        expect(pendingReplacedBy(board("D"), storage)).toBe(0);
        expect(pendingReplacedBy(board(undefined), storage)).toBe(0);
    });
});
