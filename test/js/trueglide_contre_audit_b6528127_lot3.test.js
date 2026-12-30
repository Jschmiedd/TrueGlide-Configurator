// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : contre-audit de b6528127, lot 3 (D5, D6, D12, D17, D19). Chaque test échoue sur 287444ae.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { OfflineBoard, emptyRecording, key, writeCodes } from "../../src/js/trueglide/offline/board.js";
import { FrameReader, hex } from "../../src/js/trueglide/offline/frames.js";

const C = MSPCodes;

function recording() {
    const rec = emptyRecording();
    rec.carte = { profil: 0, profilRate: 0 };
    rec.msp[key(C.MSP_STATUS_EX, "")] = "7c0000000000000000000000000600000000";
    return rec;
}

function ask(b, code, payload = []) {
    const { reply, event } = b.msp({ version: 1, code, payload: Uint8Array.from(payload) });
    const [m] = new FrameReader("response").feed(reply);
    return { payload: hex(m.payload), error: m.error, event };
}

const text = (s) => [...Buffer.from(s)].map((x) => x.toString(16).padStart(2, "0")).join("");

describe("D5 : lecture pas récoltée avec ces paramètres : « non gérée », jamais la réponse d'un autre paramètre", () => {
    it("MSP2_GET_TEXT nom du pilote (type 1) pas récolté : pas le nom du drone (type 2)", () => {
        const rec = recording();
        rec.msp[key(C.MSP2_GET_TEXT, "02")] = `0205${text("DRONE")}`;
        const b = new OfflineBoard(rec, writeCodes(MSPCodes));
        expect(ask(b, C.MSP2_GET_TEXT, [2]).payload).toBe(`0205${text("DRONE")}`);
        expect(ask(b, C.MSP2_GET_TEXT, [1]).error).toBe(true);
    });

    it("lecture refusée à la récolte avec ce paramètre : refusée, même si un autre paramètre a une réponse", () => {
        const rec = recording();
        rec.msp[key(C.MSP_VTXTABLE_BAND, "01")] = "01";
        rec.unsupported[key(C.MSP_VTXTABLE_BAND, "03")] = true;
        const b = new OfflineBoard(rec, writeCodes(MSPCodes));
        expect(ask(b, C.MSP_VTXTABLE_BAND, [3]).error).toBe(true);
        expect(ask(b, C.MSP_VTXTABLE_BAND, [2]).error).toBe(true);
    });
});

describe("D6 / D12 : écritures indexées pas modélisées : refusées dès la préparation, onglet nommé", () => {
    const cases = [
        ["MSP_SET_OSD_CONFIG", [0xff, 1, 0, 0], /onglet OSD/],
        ["MSP_SET_LED_STRIP_CONFIG", [0, 0, 0, 0, 0], /onglet LED/],
        ["MSP_SET_LED_STRIP_MODECOLOR", [0, 0, 1], /onglet LED/],
        ["MSP2_SET_LED_STRIP_CONFIG_VALUES", [1, 2, 3], /onglet LED/],
        ["MSP_SET_VTXTABLE_BAND", [1, 1, 65, 0, 0, 0], /table VTX/],
        ["MSP_SET_VTXTABLE_POWERLEVEL", [1, 25, 0], /table VTX/],
        ["MSP_SET_SERVO_CONFIGURATION", [0, 0xe8, 0x03, 0xd0, 0x07, 0xdc, 0x05, 100], /onglet Servos/],
        ["MSP_SET_SERVO_MIX_RULE", [0, 0, 0, 100, 0, 0, 100, 0], /onglet Servos/],
    ];
    for (const [name, payload, reason] of cases) {
        it(`${name} : refusée, raison dite, rien gardé`, () => {
            const rec = recording();
            rec.msp[key(C.MSP_OSD_CONFIG, "")] = "0100000000";
            rec.msp[key(C.MSP_LED_STRIP_CONFIG, "")] = "0000000000";
            rec.msp[key(C.MSP_SERVO_CONFIGURATIONS, "")] = "e803d007dc0564";
            const b = new OfflineBoard(rec, writeCodes(MSPCodes));
            const r = ask(b, C[name], payload);
            expect(r.error).toBe(true);
            expect(r.event?.refus).toMatch(reason);
            expect(r.event?.refus).toMatch(/pas pris en charge hors ligne/);
            expect(rec.writes).toEqual([]);
        });
    }

    it("D12 : servos en aperçu direct (sans « Enregistrer ») : rien n'est gardé pour l'envoi", () => {
        const rec = recording();
        rec.msp[key(C.MSP_SERVO_CONFIGURATIONS, "")] = "e803d007dc0564";
        const b = new OfflineBoard(rec, writeCodes(MSPCodes));
        for (let i = 0; i < 3; i++) {
            ask(b, C.MSP_SET_SERVO_CONFIGURATION, [0, 0xe8, 0x03, 0xd0, 0x07, 0xdc + i, 0x05, 100]);
        }
        expect(rec.writes).toEqual([]);
    });

    it("texte « pas relisible » de l'envoi : ne dit plus que le changement touche aux moteurs ou au failsafe", () => {
        for (const lang of ["en", "fr"]) {
            const m = JSON.parse(fs.readFileSync(`${process.cwd()}/locales/${lang}/messages.json`, "utf8"));
            expect(m.tfOfflineSendNoReread.message).not.toMatch(/failsafe/i);
        }
    });
});

describe("D17 : plages d'ajustement avant l'API 1.48 (6 octets par plage)", () => {
    it("écriture de la plage 1 (demande de 7 octets) : la 2e plage de la lecture change, pas le milieu de la 1re", () => {
        const rec = recording();
        // 2 plages de 6 octets : slot, aux, début, fin, fonction, aux de l'interrupteur
        rec.msp[key(C.MSP_ADJUSTMENT_RANGES, "")] = "000102030405" + "000000000000";
        const b = new OfflineBoard(rec, writeCodes(MSPCodes));
        expect(ask(b, C.MSP_SET_ADJUSTMENT_RANGE, [1, 0, 2, 4, 30, 7, 1]).error).toBe(false);
        expect(ask(b, C.MSP_ADJUSTMENT_RANGES).payload).toBe("000102030405" + "0002041e0701");
    });

    it("API 1.48 et plus (demande de 11 octets) : toujours 10 octets par plage", () => {
        const rec = recording();
        rec.msp[key(C.MSP_ADJUSTMENT_RANGES, "")] = "00".repeat(20);
        const b = new OfflineBoard(rec, writeCodes(MSPCodes));
        ask(b, C.MSP_SET_ADJUSTMENT_RANGE, [1, 0, 2, 4, 30, 7, 1, 0x10, 0, 0x20, 0]);
        expect(ask(b, C.MSP_ADJUSTMENT_RANGES).payload).toBe(`${"00".repeat(10)  }0002041e070110002000`);
    });
});

describe("D19 : refus hors ligne toujours avec une raison", () => {
    const cases = [
        ["MSP_RESET_CONF", /usine/],
        ["MSP2_BETAFLIGHT_BIND", /appairage/],
        ["MSP_OSD_CHAR_WRITE", /police OSD/],
        ["MSP_COPY_PROFILE", /copie ou remise à zéro/],
        ["MSP_SET_RESET_CURR_PID", /copie ou remise à zéro/],
    ];
    for (const [name, reason] of cases) {
        it(`${name} : refusé, raison dite`, () => {
            const b = new OfflineBoard(recording(), writeCodes(MSPCodes));
            const r = ask(b, C[name], [0, 0, 1]);
            expect(r.error).toBe(true);
            expect(r.event?.refus).toMatch(reason);
        });
    }
});
