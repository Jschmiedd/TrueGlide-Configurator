// TrueGlide (audit indépendant du 07/11/2026) : rxfail et PID dans la question « réglages à risque ».
import { describe, expect, it } from "vitest";
import { riskyChanges, pidChanged, RISKY_MSP_NAMES } from "../../src/js/trueglide/write_guard.js";

const avant = ["# master", "set p_roll = 58", "set d_roll = 52", "set i_yaw = 90", "rxfail 3 h"];

describe("réglages à risque : rxfail et PID", () => {
    it("rxfail déclenche la question, avec la ligne d'avant", () => {
        expect(riskyChanges(["rxfail 3 s 1500"], avant)).toEqual([
            { command: "rxfail 3 s 1500", before: "rxfail 3 h" },
        ]);
    });
    it("un PID fortement changé la déclenche, avec la valeur d'avant", () => {
        expect(riskyChanges(["set p_roll = 200"], avant)).toEqual([
            { command: "set p_roll = 200", before: "set p_roll = 58" },
        ]);
        expect(riskyChanges(["set d_roll = 20"], avant)).toHaveLength(1); // -62 %
    });
    it("défaut 10 (29/12) : un petit écart la déclenche aussi, avec la valeur d'avant ; même valeur : rien", () => {
        expect(riskyChanges(["set p_roll = 62", "set d_roll = 48", "set i_yaw = 100"], avant)).toEqual([
            { command: "set p_roll = 62", before: "set p_roll = 58" },
            { command: "set d_roll = 48", before: "set d_roll = 52" },
            { command: "set i_yaw = 100", before: "set i_yaw = 90" },
        ]);
        expect(riskyChanges(["set p_roll = 59"], avant)).toEqual([
            { command: "set p_roll = 59", before: "set p_roll = 58" },
        ]);
        expect(riskyChanges(["set p_roll = 58"], avant)).toEqual([]);
    });
    it("PID sans ligne d'avant : comparé à sa valeur par défaut", () => {
        expect(riskyChanges(["set f_roll = 120"], avant)).toEqual([]);
        expect(riskyChanges(["set f_roll = 121"], avant)).toEqual([
            { command: "set f_roll = 121", before: "set f_roll = 120 (valeur par défaut)" },
        ]);
    });
    it("règle", () => {
        expect(pidChanged(58, 58)).toBe(false);
        expect(pidChanged(58, 59)).toBe(true);
        expect(pidChanged(58, 87)).toBe(true);
        expect(pidChanged(NaN, 40)).toBe(true);
        expect(pidChanged(58, NaN)).toBe(false);
    });
    it("curseurs du réglage simplifié (MSP_SET_SIMPLIFIED_TUNING) : écriture à risque", () => {
        expect(RISKY_MSP_NAMES).toContain("MSP_SET_SIMPLIFIED_TUNING");
    });
    it("rxfail par un onglet (MSP_SET_RXFAIL_CONFIG) compte comme écriture à risque", () => {
        expect(RISKY_MSP_NAMES).toContain("MSP_SET_RXFAIL_CONFIG");
    });
});

describe("onglet PID (MSP_SET_PID, carte hors ligne)", () => {
    it("P de roulis passé de 58 à 200 : question ; chaque petit écart aussi ; mêmes valeurs : rien", async () => {
        const { pidMspRisky } = await import("../../src/js/trueglide/write_guard.js");
        const backup = ["set p_roll = 58", "set i_roll = 85", "set d_roll = 52", "set p_pitch = 58"];
        const octets = [200, 85, 52, 60, 85, 34, 55, 90, 0];
        expect(pidMspRisky(octets, backup)).toEqual([
            { command: "set p_roll = 200 (onglet PID)", before: "set p_roll = 58" },
            { command: "set p_pitch = 60 (onglet PID)", before: "set p_pitch = 58" },
            { command: "set i_pitch = 85 (onglet PID)", before: "set i_pitch = 84 (valeur par défaut)" },
            { command: "set p_yaw = 55 (onglet PID)", before: "set p_yaw = 45 (valeur par défaut)" },
            { command: "set i_yaw = 90 (onglet PID)", before: "set i_yaw = 80 (valeur par défaut)" },
        ]);
        expect(pidMspRisky([58, 85, 52, 58, 84, 34, 45, 80, 0], backup)).toEqual([]);
        expect(pidMspRisky([60, 85, 52, 58, 84, 34, 45, 80, 0], backup)).toEqual([
            { command: "set p_roll = 60 (onglet PID)", before: "set p_roll = 58" },
        ]);
    });
});

describe("PID resté à sa valeur par défaut (absent du diff all) : comparé au défaut du firmware", () => {
    it("p_pitch par défaut (47) passé à 140 : question, avec la valeur par défaut", () => {
        expect(riskyChanges(["set p_pitch = 140"], ["# master"])).toEqual([
            { command: "set p_pitch = 140", before: "set p_pitch = 47 (valeur par défaut)" },
        ]);
    });
    it("p_pitch par défaut passé à 52 (réglage fin) : question aussi (défaut 10) ; resté à 47 : rien", () => {
        expect(riskyChanges(["set p_pitch = 52"], ["# master"])).toEqual([
            { command: "set p_pitch = 52", before: "set p_pitch = 47 (valeur par défaut)" },
        ]);
        expect(riskyChanges(["set p_pitch = 47"], ["# master"])).toEqual([]);
    });
    it("d_yaw par défaut (0) passé à 60 : question", () => {
        expect(riskyChanges(["set d_yaw = 60"], ["# master"])).toHaveLength(1);
    });
    it("onglet PID : P de tangage par défaut passé à 140 : question", async () => {
        const { pidMspRisky } = await import("../../src/js/trueglide/write_guard.js");
        expect(pidMspRisky([45, 80, 30, 140, 84, 34, 45, 80, 0], ["# master"])).toEqual([
            { command: "set p_pitch = 140 (onglet PID)", before: "set p_pitch = 47 (valeur par défaut)" },
        ]);
    });
});
