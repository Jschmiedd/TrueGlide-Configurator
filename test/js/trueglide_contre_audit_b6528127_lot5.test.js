// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : contre-audit de b6528127, défauts ajoutés (D14, D15, D16, D20). Chaque test échoue sur f18c5459.
import { describe, expect, it } from "vitest";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { OfflineBoard, emptyRecording, key, writeCodes } from "../../src/js/trueglide/offline/board.js";
import { FrameReader, hex } from "../../src/js/trueglide/offline/frames.js";
import { cliRefused } from "../../src/js/trueglide/studio_tab.js";
import { applyWrite } from "../../src/js/trueglide/offline/writes.js";

const C = MSPCodes;

function recording() {
    const rec = emptyRecording();
    rec.carte = { profil: 0, profilRate: 0 };
    rec.cli["dump all"] = ["set p_roll = 45", "set motor_poles = 14", "set craft_name = -"];
    return rec;
}
const board = (rec) => new OfflineBoard(rec, writeCodes(MSPCodes));

function ask(b, code, payload = []) {
    const { reply, event } = b.msp({ version: 1, code, payload: Uint8Array.from(payload) });
    const [m] = new FrameReader("response").feed(reply);
    return { payload: hex(m.payload), error: m.error, event };
}

describe("D14 : réponse de la carte hors ligne comme celle du firmware", () => {
    it("« set nom = v » gardé : « nom set to v », que cliRefused accepte", () => {
        const b = board(recording());
        const reply = b.cli("set p_roll = 50");
        expect(reply).toEqual(["p_roll set to 50"]);
        expect(cliRefused(reply, "set p_roll = 50")).toBeNull();
    });

    it("feature et aux gardés : réponses acceptées par les mêmes contrôles", () => {
        const b = board(recording());
        expect(cliRefused(b.cli("feature -AIRMODE"), "feature -AIRMODE")).toBeNull();
        expect(cliRefused(b.cli("aux 0 0 0 1700 2100 0 0"), "aux 0 0 0 1700 2100 0 0")).toBeNull();
    });
});

describe("D15 : « waypoint list » est une lecture", () => {
    it("pas de réponse récoltée, rien n'est gardé", () => {
        const rec = recording();
        expect(board(rec).cli("waypoint list")[0]).toMatch(/pas de réponse récoltée/);
        expect(rec.writes).toEqual([]);
    });
});

describe("D16 : ligne refusée hors ligne signalée comme une erreur du firmware (presets, Studio)", () => {
    for (const command of ["defaults", "motor 0 1500", "set zz_inconnu = 1", "name X", "set motor_poles 12"]) {
        it(`« ${command} » : réponse « ###ERROR … »`, () => {
            const rec = recording();
            const reply = board(rec).cli(command);
            expect(reply[0]).toMatch(/^###ERROR/);
            expect(cliRefused(reply, command)).toMatch(/^###ERROR/);
            expect(rec.writes).toEqual([]);
        });
    }

    it("profil inexistant : « ###ERROR » aussi", () => {
        const rec = recording();
        rec.carte = { profil: 0, profilRate: 0 };
        expect(board(rec).cli("profile 9")[0]).toMatch(/^###ERROR/);
    });
});

describe("D20 : écritures du chemin générique (même ordre que la lecture)", () => {
    it("MSP_SET_VTX_CONFIG (ordre différent de MSP_VTX_CONFIG) : gardée, et lue dans l'ordre de la lecture", () => {
        const rec = recording();
        rec.msp[key(C.MSP_VTX_CONFIG, "")] = "03010203000f160100000000000000";
        const b = board(rec);
        const r = ask(b, C.MSP_SET_VTX_CONFIG, [0x9a, 0x16, 2, 0, 0, 0, 0, 1, 3, 0x9a, 0x16, 5, 8, 5, 0]);
        expect(r.error).toBe(false);
        expect(rec.writes).toHaveLength(1);
        // type, bande 1, canal 3, puissance 2, fréquence, 5 bandes de 8 canaux, 5 puissances
        expect(ask(b, C.MSP_VTX_CONFIG).payload).toBe("03010302009a160100000000050805");
    });

    it("MSP_SET_RX_CONFIG : les anciens octets ignorés (12, 13, 23, 24, 28) gardent la valeur lue", () => {
        const rec = { msp: { [key(C.MSP_RX_CONFIG, "")]: "ab".repeat(39) } };
        const payload = Uint8Array.from({ length: 39 }, () => 0);
        expect(applyWrite(rec, MSPCodes, C.MSP_SET_RX_CONFIG, payload)).toBe(true);
        const g = rec.msp[key(C.MSP_RX_CONFIG, "")].match(/../g);
        for (const i of [12, 13, 23, 24, 28]) {
            expect(g[i]).toBe("ab");
        }
        expect(g[0]).toBe("00");
        expect(g[25]).toBe("00");
    });

    it("MSP_SET_RC_TUNING : octets 5, 8, 9 gardés ; MSP_SET_PID_ADVANCED : octet 9 gardé", () => {
        const rec = {
            msp: { [key(C.MSP_RC_TUNING, "")]: "11".repeat(24), [key(C.MSP_PID_ADVANCED, "")]: "22".repeat(58) },
        };
        applyWrite(
            rec,
            MSPCodes,
            C.MSP_SET_RC_TUNING,
            Uint8Array.from({ length: 24 }, () => 0),
        );
        applyWrite(
            rec,
            MSPCodes,
            C.MSP_SET_PID_ADVANCED,
            Uint8Array.from({ length: 58 }, () => 0x64),
        );
        const rc = rec.msp[key(C.MSP_RC_TUNING, "")].match(/../g);
        expect([rc[5], rc[8], rc[9], rc[4], rc[6]]).toEqual(["11", "11", "11", "00", "00"]);
        const pa = rec.msp[key(C.MSP_PID_ADVANCED, "")].match(/../g);
        expect([pa[9], pa[8], pa[23]]).toEqual(["22", "64", "64"]);
    });

    it("MSP2_COMMON_SET_SERIAL_CONFIG : seulement si la lecture a 9 octets par port", () => {
        const ok = { msp: { [key(C.MSP2_COMMON_SERIAL_CONFIG, "")]: `01${"00".repeat(9)}` } };
        expect(
            applyWrite(ok, MSPCodes, C.MSP2_COMMON_SET_SERIAL_CONFIG, Uint8Array.from([1, 20, 1, 0, 0, 0, 5, 4, 0, 0])),
        ).toBe(true);
        expect(ok.msp[key(C.MSP2_COMMON_SERIAL_CONFIG, "")]).toBe("01140100000005040000");
        const other = { msp: { [key(C.MSP2_COMMON_SERIAL_CONFIG, "")]: `01${"00".repeat(11)}` } };
        expect(
            applyWrite(
                other,
                MSPCodes,
                C.MSP2_COMMON_SET_SERIAL_CONFIG,
                Uint8Array.from([1, 20, 1, 0, 0, 0, 5, 4, 0, 0]),
            ),
        ).toBe(false);
        expect(other.msp[key(C.MSP2_COMMON_SERIAL_CONFIG, "")]).toBe(`01${"00".repeat(11)}`);
    });
});
