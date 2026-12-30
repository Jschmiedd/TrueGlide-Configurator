// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : défauts trouvés par test/parcours/hors_ligne.cjs sur 3c14625f (onglets Configuration, Capteurs, Boîte noire).
import { describe, expect, it } from "vitest";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { emptyRecording, OfflineBoard, writeCodes } from "../../src/js/trueglide/offline/board.js";
import { applyWrite } from "../../src/js/trueglide/offline/writes.js";
import {
    checkTabReread,
    mspReader,
    planTabWrites,
    readExpected,
    writeAndCheck,
} from "../../src/js/trueglide/offline/tab_reread.js";
import { fromHex, hex } from "../../src/js/trueglide/offline/frames.js";

const C = MSPCodes;

describe("Configuration : nom du drone vide sur la vraie carte", () => {
    const write = { code: C.MSP2_SET_TEXT, payload: "0203414243" }; // nom du drone : ABC
    // vraie carte : MSP_NAME répond vide quand il n'y a pas de nom
    const real = (name = "") => {
        const msp = { [`${C.MSP_NAME}:`]: name, [`${C.MSP2_GET_TEXT}:02`]: `02${hex([name.length / 2])}${name}` };
        return {
            msp,
            read: mspReader({
                promise: async (code, p) => {
                    const v = msp[`${code}:${p ? hex(p) : ""}`];
                    return v === undefined
                        ? { data: new DataView(new ArrayBuffer(0)), unsupported: 1 }
                        : { data: new DataView(fromHex(v).buffer), unsupported: 0 };
                },
            }),
        };
    };
    const planOf = (b) => planTabWrites([write], C, { ...b.msp })[0];

    it("le nom est écrit, relu et contrôlé", async () => {
        const b = real();
        const r = await writeAndCheck(planOf(b), C, b.read, async (w) => {
            applyWrite(b, C, w.code, fromHex(w.payload));
        });
        expect(r.ok).toBe(true);
        expect(b.msp[`${C.MSP_NAME}:`]).toBe("414243");
    });

    it("nom pas pris par la carte : vu", async () => {
        const b = real();
        expect((await writeAndCheck(planOf(b), C, b.read, async () => {})).ok).toBe(false);
    });

    it("une autre lecture vide, ou une lecture refusée, n'est jamais « relue »", async () => {
        const read = mspReader({ promise: async () => ({ data: new DataView(new ArrayBuffer(0)), unsupported: 0 }) });
        expect(await readExpected([`${C.MSP_PID}:`], C, read)).toEqual({});
        expect((await checkTabReread({ [`${C.MSP_PID}:`]: "" }, C, read)).unchecked).toBe(1);
        const refused = mspReader({
            promise: async () => ({ data: new DataView(new ArrayBuffer(0)), unsupported: 1 }),
        });
        expect((await checkTabReread({ [`${C.MSP_NAME}:`]: "" }, C, refused)).unchecked).toBe(1);
    });
});

describe("Boîte noire : le débit est calculé par la carte", () => {
    const K = `${C.MSP_BLACKBOX_CONFIG}:`;
    it("support, fréquence et champs coupés changent ; octets 2 à 5 gardés", () => {
        const rec = { msp: { [K]: "0101010140000000000000" } };
        expect(applyWrite(rec, C, C.MSP_SET_BLACKBOX_CONFIG, fromHex("02000102000301000000"))).toBe(true);
        expect(rec.msp[K]).toBe("0102010140000301000000");
    });

    it("après le redémarrage : débit recalculé accepté, support ou fréquence faux refusés", async () => {
        const want = { [K]: "0102010140000301000000" };
        const check = (v) => checkTabReread(want, C, async () => v);
        expect((await check("0102010808000301000000")).mismatches).toEqual([]);
        expect((await check("0101010808000301000000")).mismatches).toHaveLength(1);
        expect((await check("0102010808000001000000")).mismatches).toHaveLength(1);
    });
});

describe("Capteurs : « Enregistrer » avec l'écran qui lit l'attitude en même temps", () => {
    const make = () => {
        const rec = emptyRecording();
        rec.msp = {
            [`${C.MSP_SENSOR_CONFIG}:`]: "000000",
            [`${C.MSP_BOARD_ALIGNMENT_CONFIG}:`]: "000000000000",
            [`${C.MSP_ACC_TRIM}:`]: "00000000",
        };
        rec.unsupported = { [`${C.MSP_COMPASS_CONFIG}:`]: true };
        return { rec, board: new OfflineBoard(rec, writeCodes(MSPCodes)) };
    };
    const ask = (board, name, payload = "") =>
        board.msp({ type: "msp", version: 1, code: C[name], payload: fromHex(payload) });

    it("carte sans boussole : sa partie est refusée et dite, le reste est gardé et enregistré", () => {
        const { rec, board } = make();
        ask(board, "MSP_SET_SENSOR_CONFIG", "010000");
        ask(board, "MSP_ATTITUDE_QUATERNION");
        ask(board, "MSP_SET_BOARD_ALIGNMENT_CONFIG", "010000000000");
        const compass = ask(board, "MSP_SET_COMPASS_CONFIG", "0000");
        expect(compass.event.refus).toMatch(/n'a pas cette fonction/);
        ask(board, "MSP_SET_ACC_TRIM", "01000000");
        expect(ask(board, "MSP_EEPROM_WRITE").event).toBe("save");
        expect(rec.writes.map((w) => w.code)).toEqual([
            C.MSP_SET_SENSOR_CONFIG,
            C.MSP_SET_BOARD_ALIGNMENT_CONFIG,
            C.MSP_SET_ACC_TRIM,
        ]);
    });

    it("vrai refus au milieu : le reste est gardé, le refus est dit et mis dans « À corriger »", () => {
        const { rec, board } = make();
        ask(board, "MSP_SET_SENSOR_CONFIG", "010000");
        ask(board, "MSP_ATTITUDE_QUATERNION");
        ask(board, "MSP2_SET_MOTOR_OUTPUT_REORDERING", "0401000203");
        expect(ask(board, "MSP_EEPROM_WRITE").event.note).toMatch(/1 à corriger/);
        expect(rec.writes.map((w) => w.code)).toEqual([C.MSP_SET_SENSOR_CONFIG]);
    });
});
