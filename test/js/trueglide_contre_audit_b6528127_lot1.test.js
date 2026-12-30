// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : contre-audit de b6528127, lot 1 (D1, D4, D7). Chaque test échoue sur b6528127.
import { describe, expect, it } from "vitest";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { OfflineBoard, emptyRecording, key, writeCodes } from "../../src/js/trueglide/offline/board.js";
import { FrameReader, hex } from "../../src/js/trueglide/offline/frames.js";
import { riskyChanges } from "../../src/js/trueglide/write_guard.js";

const C = MSPCodes;

function recording() {
    const rec = emptyRecording();
    rec.carte = { profil: 0, profilRate: 0 };
    rec.msp[key(C.MSP_PID, "")] = "2d5000";
    rec.msp[key(C.MSP_RC_TUNING, "")] = "07";
    rec.msp[key(C.MSP_STATUS_EX, "")] = "7c0000000000000000000000000600000000";
    rec.profils = { nb: { pid: 4, rate: 4 }, pid: { 1: {}, 2: {}, 3: {} }, rate: { 1: {}, 2: {}, 3: {} } };
    rec.cli["dump all"] = ["set p_roll = 45"];
    return rec;
}

function ask(b, code, payload = []) {
    const { reply, event } = b.msp({ version: 1, code, payload: Uint8Array.from(payload) });
    const [m] = new FrameReader("response").feed(reply);
    return { payload: hex(m.payload), error: m.error, event };
}

describe("D1 : réglages à risque sous leur vrai nom (dump all TRUEGLIDE)", () => {
    const cases = [
        ["motor_idle", "550", "700"],
        ["motor_pwm_rate", "480", "8000"],
        ["motor_output_limit", "100", "80"],
        ["dshot_bidir", "ON", "OFF"],
        ["gyro_1_sensor_align", "CW0", "CW90"],
        ["gyro_1_align_yaw", "0", "900"],
        ["gyro_offset_yaw", "0", "450"],
        ["align_mag", "DEFAULT", "CW180"],
        ["mag_align_roll", "0", "1800"],
    ];
    for (const [name, before, after] of cases) {
        it(`« set ${name} » est dans la question des risques, avec sa valeur d'avant`, () => {
            expect(riskyChanges([`set ${name} = ${after}`], [`set ${name} = ${before}`])).toEqual([
                { command: `set ${name} = ${after}`, before: `set ${name} = ${before}` },
            ]);
        });
    }
});

// Décision du 30/12/2026 : ce qui est accepté reste, ce qui est refusé va dans « À corriger »
describe("D4 : un refus est dit, et n'enlève pas le reste", () => {
    it("écriture acceptée puis remise à zéro de profil refusée : le reste est gardé, le refus est dans la liste", () => {
        const rec = recording();
        const b = new OfflineBoard(rec, writeCodes(MSPCodes));
        expect(ask(b, C.MSP_SET_PID, [50, 0x50, 0]).error).toBe(false);
        const refused = ask(b, C.MSP_SET_RESET_CURR_PID);
        expect(refused.error).toBe(true);
        expect(refused.event?.refus).toMatch(/remise à zéro d'un profil/);
        const saved = ask(b, C.MSP_EEPROM_WRITE);
        expect(saved.error).toBe(false);
        expect(saved.event.note).toMatch(/1 réglage\(s\) gardé\(s\), 1 à corriger/);
        expect(rec.writes.map((w) => w.code)).toEqual([C.MSP_SET_PID]);
        expect(rec.aCorriger).toMatchObject([{ reglage: "MSP_SET_RESET_CURR_PID" }]);
    });

    it("rien d'accepté : l'enregistrement est refusé aussi, avec la raison", () => {
        const rec = recording();
        const b = new OfflineBoard(rec, writeCodes(MSPCodes));
        expect(ask(b, C.MSP_SET_RESET_CURR_PID).error).toBe(true);
        const saved = ask(b, C.MSP_EEPROM_WRITE);
        expect(saved.error).toBe(true);
        expect(saved.event.refus).toMatch(/enregistrement refusé : rien n'a été gardé/);
        expect(rec.writes).toEqual([]);
    });

    it("changer de profil reste possible juste après un « Enregistrer » refusé, et n'est pas retiré", () => {
        const rec = recording();
        const b = new OfflineBoard(rec, writeCodes(MSPCodes));
        expect(ask(b, C.MSP_SET_RESET_CURR_PID).error).toBe(true);
        expect(ask(b, C.MSP_SELECT_SETTING, [1]).error).toBe(false);
        expect(rec.writes).toEqual([{ cli: "profile 1" }]);
    });
});

describe("D7 : commande que l'envoi ne peut pas contrôler : refusée dès la préparation", () => {
    for (const command of ["name MONDRONE", "osd_profile 2", "waypoint 0 1 2 3"]) {
        it(`« ${command} » : refusée, rien n'est gardé`, () => {
            const rec = recording();
            const b = new OfflineBoard(rec, writeCodes(MSPCodes));
            expect(b.cli(command).join("\n")).toMatch(/refusée hors ligne/);
            expect(rec.writes).toEqual([]);
        });
    }

    it("une commande contrôlable (serial, set) reste gardée", () => {
        const rec = recording();
        const b = new OfflineBoard(rec, writeCodes(MSPCodes));
        b.cli("serial 0 64 115200 57600 0 115200");
        b.cli("set p_roll = 50");
        expect(rec.writes).toEqual([{ cli: "serial 0 64 115200 57600 0 115200" }, { cli: "set p_roll = 50" }]);
    });
});
