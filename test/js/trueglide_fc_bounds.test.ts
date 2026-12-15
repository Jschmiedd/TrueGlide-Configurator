// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
import { describe, expect, it } from "vitest";
import { MSP_BOUNDS_1_49, clampForBoard, clampsMspWrites, inputRange } from "../../src/js/trueglide/fc_bounds";

describe("bornes MSP de la carte en API 1.49", () => {
    it("ne touche pas aux plages avant l'API 1.49 (la carte ne borne rien)", () => {
        for (const api of ["1.44.0", "1.47.0", "1.48.0"]) {
            expect(clampsMspWrites(api)).toBe(false);
            expect(inputRange(api, "motorPulse", { min: 0, max: 2000 })).toEqual({ min: 0, max: 2000 });
            expect(clampForBoard(api, "dshotBeaconTone", 0)).toBe(0);
        }
    });

    it("version absente ou illisible : rien n'est borné", () => {
        for (const api of [undefined, null, "", "n/a"]) {
            expect(clampsMspWrites(api)).toBe(false);
            expect(inputRange(api, "feedforward", { min: 0, max: 2000 })).toEqual({ min: 0, max: 2000 });
        }
    });

    it.each([
        // nom, plage du logiciel, échelle, plage attendue en 1.49 (relevée dans msp.c du firmware 2026.12.1)
        ["dtermNotch", { min: 1, max: 16000 }, 1, { min: 1, max: 1000 }],
        ["feedforward", { min: 0, max: 2000 }, 1, { min: 0, max: 1000 }],
        ["antiGravityGain", { min: 0.1, max: 30 }, 10, { min: 0.1, max: 25 }],
        ["magDeclination", { min: -180, max: 180 }, 10, { min: -30, max: 30 }],
        ["motorPulse", { min: 0, max: 2000 }, 1, { min: 750, max: 2000 }],
        ["deadband3dLow", { min: 1250, max: 1600 }, 1, { min: 1250, max: 1500 }],
        ["deadband3dHigh", { min: 1400, max: 1750 }, 1, { min: 1500, max: 1750 }],
        ["deadband3dThrottle", { min: 0, max: 100 }, 1, { min: 1, max: 100 }],
        ["virtualCurrentOffset", { min: -32000, max: 32000 }, 1, { min: 0, max: 16000 }],
        ["gpsRescueGroundSpeed", { min: 0, max: 30 }, 100, { min: 2, max: 30 }],
        ["hoverThrottle", { min: 0, max: 1700 }, 1, { min: 2, max: 1700 }],
    ] as const)("%s : plage du logiciel réduite à celle de la carte", (name, ui, scale, expected) => {
        expect(inputRange("1.49.0", name, ui, scale)).toEqual(expected);
        // une carte plus récente borne au moins autant
        expect(inputRange("1.50.0", name, ui, scale)).toEqual(expected);
    });

    it("une saisie ne sort jamais des bornes de la carte, quelle que soit la plage du logiciel", () => {
        for (const [name, fc] of Object.entries(MSP_BOUNDS_1_49)) {
            const r = inputRange("1.49.0", name as keyof typeof MSP_BOUNDS_1_49, { min: -1e9, max: 1e9 });
            expect(r).toEqual(fc);
        }
    });

    it("ramène une valeur comme le firmware (déclinaison en dixièmes : ±30,0°)", () => {
        expect(clampForBoard("1.49.0", "magDeclination", 35.2, 10)).toBe(30);
        expect(clampForBoard("1.49.0", "magDeclination", -41, 10)).toBe(-30);
        expect(clampForBoard("1.49.0", "magDeclination", 2.4, 10)).toBe(2.4);
        expect(clampForBoard("1.49.0", "dshotBeaconTone", 0)).toBe(1);
        expect(clampForBoard("1.48.0", "magDeclination", 35.2, 10)).toBe(35.2);
    });

    it("garde la plage du logiciel quand elle est déjà plus étroite", () => {
        expect(inputRange("1.49.0", "motorPulse", { min: 1000, max: 1100 })).toEqual({ min: 1000, max: 1100 });
    });
});
