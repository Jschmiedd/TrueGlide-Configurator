// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : lot II (29/12/2026) : la carte et les ESC du même drone vont ensemble.
import { describe, expect, it } from "vitest";
import {
    escCoherenceProblems,
    escSummary,
    readEscDrone,
    readFcMotorState,
    touchesEscLinked,
} from "../../src/js/trueglide/offline/esc_link.js";
import MSPCodes from "../../src/js/msp/MSPCodes";

const NOW = Date.parse("2026-12-29T10:00:00Z");
function memory(value) {
    const m = new Map([["trueglide-esc-drones", typeof value === "string" ? value : JSON.stringify(value)]]);
    return { getItem: (k) => (m.has(k) ? m.get(k) : null) };
}
const esc = (index, firmwareName, settings = {}) => ({
    index,
    firmwareName,
    settings: { MOTOR_DIRECTION: 1, ...settings },
});
const drone = (over = {}) => ({
    uid: "0ancienne-forme",
    fcUid: "u1",
    date: "2026-12-28T10:00:00Z",
    board: "B",
    backup: { date: "2026-12-28T10:00:00Z", escs: [0, 1, 2, 3].map((i) => esc(i, "Bluejay")) },
    prepared: null,
    ...over,
});

describe("numéro unique au format de la carte (audit D8)", () => {
    it("chaque mot sur 8 chiffres hexadécimaux (fcUid de TrueGlide ESC Configurator v45)", async () => {
        const { escUidOf } = await import("../../src/js/trueglide/offline/esc_link.js");
        expect(escUidOf([0x0025, 0x0a00, 0x3f])).toBe("0000002500000a000000003f");
        expect(escUidOf([])).toBe("");
        expect(escUidOf(undefined)).toBe("");
    });
});

describe("lecture stricte des ESC du drone (données qui ne peuvent que refuser ou avertir)", () => {
    it("lecture valide : les ESC, la date, jamais le numéro unique", () => {
        const r = readEscDrone("u1", memory([drone()]), NOW);
        expect(r.escs).toHaveLength(4);
        expect(r.date).toBe("2026-12-28T10:00:00Z");
        expect(JSON.stringify(r)).not.toContain("u1");
    });
    it("illisible, autre drone, sans ESC, ESC mal formé, trop vieille ou dans le futur : inconnus", () => {
        expect(readEscDrone("u1", memory("{pas du json"), NOW)).toBeNull();
        expect(readEscDrone("u2", memory([drone()]), NOW)).toBeNull();
        expect(
            readEscDrone("u1", memory([drone({ backup: { date: "2026-12-28T10:00:00Z", escs: [] } })]), NOW),
        ).toBeNull();
        expect(
            readEscDrone(
                "u1",
                memory([drone({ backup: { date: "2026-12-28T10:00:00Z", escs: [{ index: 0 }] } })]),
                NOW,
            ),
        ).toBeNull();
        expect(
            readEscDrone("u1", memory([drone({ backup: { ...drone().backup, date: "2026-10-01T00:00:00Z" } })]), NOW),
        ).toBeNull();
        expect(
            readEscDrone("u1", memory([drone({ backup: { ...drone().backup, date: "2027-06-01T00:00:00Z" } })]), NOW),
        ).toBeNull();
        expect(readEscDrone("", memory([drone()]), NOW)).toBeNull();
    });
    it("ESC flashés ou écrits après la lecture : inconnus", () => {
        expect(readEscDrone("u1", memory([drone({ escChangedAt: "2026-12-28T12:00:00Z" })]), NOW)).toBeNull();
        expect(readEscDrone("u1", memory([drone({ escChangedAt: "2026-12-27T12:00:00Z" })]), NOW)).not.toBeNull();
    });
    it("changements ESC préparés : comptés", () => {
        const r = readEscDrone("u1", memory([drone({ prepared: { escs: [{ index: 0 }, { index: 1 }] } })]), NOW);
        expect(r.prepared).toBe(2);
    });
});

describe("règles d'accord carte / ESC", () => {
    const fc = (over = {}) => ({
        yawReversed: false,
        yawReversedBefore: false,
        dshotBidir: false,
        protocol: "DSHOT600",
        feature3d: false,
        mixer: "QUADX",
        ...over,
    });
    const escs = (fw = "Bluejay", settings = {}) => ({ escs: [0, 1, 2, 3].map((i) => esc(i, fw, settings)) });
    it("tout va ensemble : aucun problème", () => {
        expect(escCoherenceProblems(fc({ dshotBidir: true }), escs())).toEqual([]);
    });
    it("DShot bidirectionnel avec des ESC BLHeli_S d'origine : refus", () => {
        expect(escCoherenceProblems(fc({ dshotBidir: true }), escs("BLHeli_S")).join()).toMatch(/BLHeli_S/);
    });
    it("3D de la carte sans ESC bidirectionnels, et l'inverse : refus", () => {
        expect(escCoherenceProblems(fc({ feature3d: true }), escs()).join()).toMatch(/3D/);
        expect(escCoherenceProblems(fc(), escs("Bluejay", { MOTOR_DIRECTION: 3 })).join()).toMatch(/bidirectionnel/);
        expect(escCoherenceProblems(fc({ feature3d: true }), escs("Bluejay", { MOTOR_DIRECTION: 4 }))).toEqual([]);
        expect(escCoherenceProblems(fc({ feature3d: true }), escs("AM32", { BIDIRECTIONAL_MODE: 1 }))).toEqual([]);
    });
    it("protocole non DShot avec Bluejay, ou DShot bidirectionnel sans DShot : refus", () => {
        expect(escCoherenceProblems(fc({ protocol: "ONESHOT125" }), escs()).join()).toMatch(/Bluejay/);
        expect(escCoherenceProblems(fc({ protocol: "MULTISHOT", dshotBidir: true }), escs("AM32")).join()).toMatch(
            /DSHOT/,
        );
    });
    it("mélangeur et nombre d'ESC différents : refus", () => {
        expect(escCoherenceProblems(fc({ mixer: "HEX6X" }), escs()).join()).toMatch(/6 moteurs/);
    });
    it("yaw_motors_reversed changé par l'envoi : refus (le sens des ESC se règle au banc)", () => {
        expect(escCoherenceProblems(fc({ yawReversed: true }), escs()).join()).toMatch(/banc/);
    });
});

describe("relecture de la carte et envoi concerné", () => {
    it("état relu par le CLI de la carte (et null si une réponse manque)", async () => {
        const replies = {
            "get yaw_motors_reversed": ["yaw_motors_reversed = OFF"],
            "get dshot_bidir": ["dshot_bidir = ON", "Allowed values: OFF, ON"],
            "get motor_pwm_protocol": ["motor_pwm_protocol = DSHOT600"],
            feature: ["Enabled: RX_SERIAL TELEMETRY 3D", "Available: GPS"],
            mixer: ["Mixer: QUADX"],
        };
        const state = await readFcMotorState(async (c) => replies[c] ?? [], ["set yaw_motors_reversed = ON"]);
        expect(state).toEqual({
            yawReversed: false,
            yawReversedBefore: true,
            dshotBidir: true,
            protocol: "DSHOT600",
            feature3d: true,
            mixer: "QUADX",
        });
        expect(await readFcMotorState(async (c) => (c === "mixer" ? [] : (replies[c] ?? [])), [])).toBeNull();
    });
    it("seuls les réglages liés aux ESC déclenchent le contrôle", () => {
        expect(touchesEscLinked([{ cli: "set dshot_bidir = ON" }], MSPCodes)).toBe(true);
        expect(touchesEscLinked([{ cli: "feature 3D" }], MSPCodes)).toBe(true);
        expect(touchesEscLinked([{ code: MSPCodes.MSP_SET_MOTOR_CONFIG, payload: "" }], MSPCodes)).toBe(true);
        expect(
            touchesEscLinked([{ cli: "set p_roll = 50" }, { code: MSPCodes.MSP_SET_FAILSAFE_CONFIG }], MSPCodes),
        ).toBe(false);
    });
    it("ligne de la question : ESC connus ou inconnus, sans numéro unique", () => {
        const msg = (k, a = []) => `${k} ${a.join(" | ")}`;
        expect(escSummary(null, msg)).toBe("tfOfflineEscUnknown ");
        const line = escSummary({ date: "2026-12-28T10:00:00Z", escs: [esc(0, "Bluejay"), esc(1, "AM32")] }, msg);
        expect(line).toMatch(/tfOfflineEscSummary .* \| 2 \| Bluejay, AM32/);
    });
});
