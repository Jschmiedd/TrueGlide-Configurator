// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
import { describe, expect, it } from "vitest";
import MSP from "../../src/js/msp";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { FrameReader, encodeCli, encodeResponse, hex } from "../../src/js/trueglide/offline/frames.js";
import { OfflineBoard, Recorder, emptyRecording, key, writeCodes } from "../../src/js/trueglide/offline/board.js";
import { parseBoardFile } from "../../src/js/trueglide/offline/store.js";
import { applyCliSet, applyWrite } from "../../src/js/trueglide/offline/writes.js";
import { harvestTabs } from "../../src/js/trueglide/offline/harvest_tabs.js";

const u8 = (b) => new Uint8Array(b);

describe("TrueGlide offline: frames", () => {
    it("reads the requests the software sends (MSP v1, v2, CLI)", () => {
        const r = new FrameReader("request");
        const v1 = u8(MSP.encode_message_v1(MSPCodes.MSP_PID, [1, 2]));
        const v2 = u8(MSP.encode_message_v2(MSPCodes.MSP2_COMMON_SERIAL_CONFIG, []));
        const cli = u8(MSP.encode_message_cli("get motor_poles"));
        // en morceaux, comme sur un vrai port
        const all = [...v1, ...v2, ...cli];
        const out = [...r.feed(all.slice(0, 3)), ...r.feed(all.slice(3))];
        expect(out).toEqual([
            { type: "msp", version: 1, code: MSPCodes.MSP_PID, payload: u8([1, 2]) },
            { type: "msp", version: 2, code: MSPCodes.MSP2_COMMON_SERIAL_CONFIG, payload: u8([]) },
            { type: "cli", command: "get motor_poles" },
        ]);
    });

    it("writes responses the software's own decoder accepts (v1, jumbo, v2, error, CLI)", () => {
        const big = u8(Array.from({ length: 300 }, (_, i) => i & 0xff));
        const cases = [
            [1, MSPCodes.MSP_PID, u8([9, 8, 7]), false],
            [1, MSPCodes.MSP_BOXNAMES, big, false],
            [2, MSPCodes.MSP2_COMMON_SERIAL_CONFIG, big, false],
            [1, MSPCodes.MSP_GPS_CONFIG, u8([]), true],
        ];
        for (const [version, code, payload, error] of cases) {
            const r = new FrameReader("response");
            expect(r.feed(encodeResponse(version, code, payload, error))).toEqual([
                { type: "msp", version, code, payload, error },
            ]);
        }
        expect(new FrameReader("response").feed(encodeCli(["motor_poles = 14", "Allowed range: 4 - 255"]))).toEqual([
            { type: "cli", lines: ["motor_poles = 14", "Allowed range: 4 - 255"] },
        ]);
        // décodeur du logiciel : même code, même charge, pas d'erreur de contrôle
        const seen = [];
        MSP.clearListeners();
        MSP.listen((m) => seen.push({ code: m.code, n: m.dataView.byteLength, crc: m.crcError, u: m.unsupported }));
        MSP.read({ data: encodeResponse(1, MSPCodes.MSP_BOXNAMES, big) });
        MSP.read({ data: encodeResponse(2, MSPCodes.MSP2_COMMON_SERIAL_CONFIG, u8([1, 2, 3])) });
        MSP.read({ data: encodeResponse(1, MSPCodes.MSP_GPS_CONFIG, u8([]), true) });
        MSP.clearListeners();
        expect(seen).toEqual([
            { code: MSPCodes.MSP_BOXNAMES, n: 300, crc: false, u: 0 },
            { code: MSPCodes.MSP2_COMMON_SERIAL_CONFIG, n: 3, crc: false, u: 0 },
            { code: MSPCodes.MSP_GPS_CONFIG, n: 0, crc: false, u: 1 },
        ]);
    });
});

describe("TrueGlide offline: harvest and offline board", () => {
    function harvested() {
        const rec = new Recorder();
        rec.sent(u8(MSP.encode_message_v1(MSPCodes.MSP_PID, [])));
        rec.received(encodeResponse(1, MSPCodes.MSP_PID, u8([45, 80, 30])));
        rec.sent(u8(MSP.encode_message_v2(MSPCodes.MSP2_GET_TEXT, [1])));
        // comme le firmware : type demandé, longueur, texte
        rec.received(encodeResponse(2, MSPCodes.MSP2_GET_TEXT, u8([1, 3, 65, 66, 67])));
        rec.sent(u8(MSP.encode_message_v1(MSPCodes.MSP_GPS_CONFIG, [])));
        rec.received(encodeResponse(1, MSPCodes.MSP_GPS_CONFIG, u8([]), true));
        rec.sent(u8(MSP.encode_message_cli("get motor_poles")));
        rec.received(encodeCli(["motor_poles = 14"]));
        return rec.data;
    }

    it("keeps each answer with its request", () => {
        const d = harvested();
        expect(d.msp[key(MSPCodes.MSP_PID, "")]).toBe("2d501e");
        expect(d.msp[key(MSPCodes.MSP2_GET_TEXT, "01")]).toBe("0103414243");
        expect(d.unsupported[key(MSPCodes.MSP_GPS_CONFIG, "")]).toBe(true);
        expect(d.cli["get motor_poles"]).toEqual(["motor_poles = 14"]);
    });

    it("answers like the board, keeps writes, never runs live commands", () => {
        // réglages connus de la carte récoltée (dump all) : seul un nom connu est gardé (défaut D1, 04/12/2026)
        const rec = harvested();
        rec.cli["dump all"] = ["set motor_poles = 14"];
        const board = new OfflineBoard(rec, writeCodes(MSPCodes));
        const resp = new FrameReader("response");
        const ask = (bytes) => {
            const { replies, events } = board.handle(u8(bytes));
            return { out: replies.flatMap((x) => resp.feed(x)), events };
        };
        expect(ask(MSP.encode_message_v1(MSPCodes.MSP_PID, [])).out[0].payload).toEqual(u8([45, 80, 30]));
        expect(hex(ask(MSP.encode_message_v2(MSPCodes.MSP2_GET_TEXT, [1])).out[0].payload)).toBe("0103414243");
        expect(ask(MSP.encode_message_v1(MSPCodes.MSP_GPS_CONFIG, [])).out[0].error).toBe(true);
        expect(ask(MSP.encode_message_v1(MSPCodes.MSP_RAW_GPS, [])).out[0].error).toBe(true); // jamais récoltée
        expect(ask(MSP.encode_message_cli("get motor_poles")).out[0].lines).toEqual(["motor_poles = 14"]);
        // écriture : gardée, réponse vide
        const w = ask(MSP.encode_message_v1(MSPCodes.MSP_SET_PID, [50, 80, 30]));
        expect(w.out[0]).toMatchObject({ code: MSPCodes.MSP_SET_PID, error: false });
        // un « set » du CLI après une écriture d'onglet : gardé aussi
        expect(ask(MSP.encode_message_cli("set motor_poles = 12")).out[0].lines[0]).toBe("motor_poles set to 12");
        // immédiates : jamais gardées
        ask(MSP.encode_message_v1(MSPCodes.MSP_SET_MOTOR, [0, 0]));
        expect(ask(MSP.encode_message_v1(MSPCodes.MSP_EEPROM_WRITE, [])).events).toEqual(["save"]);
        expect(ask(MSP.encode_message_v1(MSPCodes.MSP_REBOOT, [0])).events).toEqual(["reboot"]);
        expect(ask(MSP.encode_message_cli("defaults")).out[0].lines[0]).toMatch(/impossible hors ligne/);
        expect(ask(MSP.encode_message_cli("profile 2")).out[0].lines[0]).toMatch(/impossible hors ligne/);
        // fonction absente de la carte récoltée (lecture refusée) : écriture refusée aussi, jamais gardée
        expect(ask(MSP.encode_message_v1(MSPCodes.MSP_SET_GPS_CONFIG, [1, 0, 1, 1])).out[0].error).toBe(true);
        // changement de profil : refusé hors ligne
        expect(ask(MSP.encode_message_v1(MSPCodes.MSP_SELECT_SETTING, [1])).out[0].error).toBe(true);
        // redémarrage après l'enregistrement : rien n'est perdu
        expect(board.rec.writes).toEqual([
            { code: MSPCodes.MSP_SET_PID, payload: "32501e" },
            { cli: "set motor_poles = 12" },
        ]);
    });

    it("board file: own format only", () => {
        expect(parseBoardFile(JSON.stringify(emptyRecording())).format).toBe("trueglide-carte");
        expect(() => parseBoardFile("{")).toThrow(/illisible/);
        expect(() => parseBoardFile('{"format":"trueglide-drone"}')).toThrow(/pas un fichier carte/);
    });

    it("board file: missing parts become empty, wrong types are refused (22/11/2026)", () => {
        const partial = emptyRecording();
        delete partial.unsupported;
        delete partial.cli;
        delete partial.writes;
        const o = parseBoardFile(JSON.stringify(partial));
        expect(o.unsupported).toEqual({});
        expect(o.cli).toEqual({});
        expect(o.writes).toEqual([]);
        const bad = (extra) => () => parseBoardFile(JSON.stringify({ ...emptyRecording(), ...extra }));
        expect(bad({ unsupported: [] })).toThrow(/incomplet/);
        expect(bad({ cli: "x" })).toThrow(/incomplet/);
        expect(bad({ cli: { "get p_roll": "p_roll = 45" } })).toThrow(/incomplet/);
        expect(bad({ simulee: { commandes: "set p_roll = 45" } })).toThrow(/incomplet/);
        expect(bad({ simulee: 3 })).toThrow(/incomplet/);
    });

    it("harvest opens the board tabs, never the ESC, flash or CLI tabs", () => {
        const items = [
            { key: "dashboard", mode: "connected" },
            { key: "esc", mode: "shared" },
            { key: "ports", mode: "connected" },
            { key: "help_connected", tab: "help", mode: "connected" },
            { key: "cli", mode: "cli" },
            { key: "landing", mode: "disconnected" },
        ];
        expect(harvestTabs(items, ["dashboard", "esc", "ports", "help", "cli"]).map((t) => t.tab)).toEqual([
            "dashboard",
            "ports",
        ]);
    });
});

describe("TrueGlide offline: writes read back like the firmware", () => {
    const rec = () => ({
        msp: {
            [key(MSPCodes.MSP_PID, "")]: "2d501e2f5422",
            [key(MSPCodes.MSP_BLACKBOX_CONFIG, "")]: "0100010408000200000000",
            [key(MSPCodes.MSP_SENSOR_ALIGNMENT, "")]: "0000000101000000000000",
            [key(MSPCodes.MSP_MOTOR_CONFIG, "")]: "0000d007e803040e0000",
            [key(MSPCodes.MSP_FEATURE_CONFIG, "")]: "00000000",
            [key(MSPCodes.MSP_RC_DEADBAND, "")]: "00000000",
            [key(MSPCodes.MSP_MODE_RANGES, "")]: "00000000" + "00000000",
            [key(MSPCodes.MSP_MODE_RANGES_EXTRA, "")]: "02" + "000000" + "000000",
            [key(MSPCodes.MSP_RXFAIL_CONFIG, "")]: "00dc05" + "00dc05",
            [key(MSPCodes.MSP2_GET_TEXT, "02")]: "0200",
            [key(MSPCodes.MSP_NAME, "")]: "",
        },
        unsupported: {},
        cli: { "get power_guard": ["power_guard_esc_temp = 0", "Allowed range: 0 - 150", ""] },
        writes: [],
    });
    const w = (r, code, bytes) => applyWrite(r, MSPCodes, code, Uint8Array.from(bytes));

    it("same layout: the read gives back what was written, longer reads keep their extra fields", () => {
        const r = rec();
        expect(w(r, MSPCodes.MSP_SET_RC_DEADBAND, [5, 0, 0, 0])).toBe(true);
        expect(r.msp[key(MSPCodes.MSP_RC_DEADBAND, "")]).toBe("05000000");
        expect(w(r, MSPCodes.MSP_SET_PID, [50, 80, 30, 47, 84, 34, 0, 0, 0, 0, 0, 0])).toBe(true);
        expect(r.msp[key(MSPCodes.MSP_PID, "")]).toBe("32501e2f5422");
        expect(w(r, MSPCodes.MSP_SET_BLACKBOX_CONFIG, [2, 1, 4, 8, 0, 2, 0, 0, 0, 0])).toBe(true);
        expect(r.msp[key(MSPCodes.MSP_BLACKBOX_CONFIG, "")]).toBe("0102010408000200000000");
    });

    it("fields the firmware ignores or computes stay as they were", () => {
        const r = rec();
        // alignement du gyroscope (octets 0-1) ignoré ; masque des gyroscopes et boussole repris
        w(r, MSPCodes.MSP_SET_SENSOR_ALIGNMENT, [3, 3, 2, 1, 0, 0, 0, 0, 0, 0]);
        expect(r.msp[key(MSPCodes.MSP_SENSOR_ALIGNMENT, "")]).toBe("0000020101000000000000");
        // minthrottle ignoré, nombre de moteurs en lecture seule ; pôles et télémétrie repris
        w(r, MSPCodes.MSP_SET_MOTOR_CONFIG, [0x26, 0x04, 0xd0, 0x07, 0xe8, 0x03, 12, 1]);
        expect(r.msp[key(MSPCodes.MSP_MOTOR_CONFIG, "")]).toBe("0000d007e803040c0100");
        // ESC_SENSOR (bit 27) : se voit aussi dans la lecture des moteurs
        w(r, MSPCodes.MSP_SET_FEATURE_CONFIG, [0, 0, 0, 0x08]);
        expect(r.msp[key(MSPCodes.MSP_MOTOR_CONFIG, "")].slice(-2)).toBe("01");
    });

    it("indexed writes (modes, failsafe channels) and names", () => {
        const r = rec();
        w(r, MSPCodes.MSP_SET_MODE_RANGE, [1, 0, 1, 10, 20, 1, 0]);
        expect(r.msp[key(MSPCodes.MSP_MODE_RANGES, "")]).toBe("00000000" + "00010a14");
        expect(r.msp[key(MSPCodes.MSP_MODE_RANGES_EXTRA, "")]).toBe("02000000000100");
        // repli d'une voie : arrondi au pas de 25 du firmware (1510 -> 1500)
        w(r, MSPCodes.MSP_SET_RXFAIL_CONFIG, [1, 2, 0xe6, 0x05]);
        expect(r.msp[key(MSPCodes.MSP_RXFAIL_CONFIG, "")]).toBe("00dc05" + "02dc05");
        w(r, MSPCodes.MSP2_SET_TEXT, [2, 3, 65, 66, 67]);
        expect(r.msp[key(MSPCodes.MSP2_GET_TEXT, "02")]).toBe("0203414243");
        expect(r.msp[key(MSPCodes.MSP_NAME, "")]).toBe("414243");
        expect(w(r, MSPCodes.MSP_SET_VTX_CONFIG, [1, 2])).toBe(false); // jamais récoltée : signalée
    });

    it("voltage and current meters: the meter with the written id is changed (Fable review 2, C4)", () => {
        const r = rec();
        // 2 compteurs de tension (id 10 et 50), 1 compteur de courant (id 10, échelle 400, décalage 0)
        r.msp[key(MSPCodes.MSP_VOLTAGE_METER_CONFIG, "")] = `02${"050a016e0a01"}${"053201000000"}`;
        r.msp[key(MSPCodes.MSP_CURRENT_METER_CONFIG, "")] = `01${"060a01900100"}00`;
        expect(w(r, MSPCodes.MSP_SET_VOLTAGE_METER_CONFIG, [10, 120, 11, 2])).toBe(true);
        expect(r.msp[key(MSPCodes.MSP_VOLTAGE_METER_CONFIG, "")]).toBe("02" + "050a01780b02" + "053201000000");
        expect(w(r, MSPCodes.MSP_SET_CURRENT_METER_CONFIG, [10, 0x2c, 0x01, 0x05, 0x00])).toBe(true);
        expect(r.msp[key(MSPCodes.MSP_CURRENT_METER_CONFIG, "")]).toBe("01" + "060a012c0105" + "00");
        // compteur absent de la lecture : signalé, rien de changé
        expect(w(r, MSPCodes.MSP_SET_CURRENT_METER_CONFIG, [60, 1, 0, 0, 0])).toBe(false);
        expect(r.msp[key(MSPCodes.MSP_CURRENT_METER_CONFIG, "")]).toBe("01" + "060a012c0105" + "00");
    });

    it("a write longer than its read is reported as not read back (Fable review 2, C4)", () => {
        const r = rec();
        expect(w(r, MSPCodes.MSP_SET_RC_DEADBAND, [5, 0, 0, 0, 9, 9])).toBe(false);
        expect(r.msp[key(MSPCodes.MSP_RC_DEADBAND, "")]).toBe("00000000");
    });

    it("CLI set: same lines as the firmware, « Default value » only when changed", () => {
        const r = rec();
        applyCliSet(r, "set power_guard_esc_temp = 95");
        expect(r.cli["get power_guard"]).toEqual([
            "power_guard_esc_temp = 95",
            "Allowed range: 0 - 150",
            "Default value: 0",
            "",
        ]);
        applyCliSet(r, "set power_guard_esc_temp = 0");
        expect(r.cli["get power_guard"]).toEqual(["power_guard_esc_temp = 0", "Allowed range: 0 - 150", ""]);
    });
});
