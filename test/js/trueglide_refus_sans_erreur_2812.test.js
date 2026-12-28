// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : refus de la carte sans « ###ERROR » (src/main/cli/cli.c), reconnus par la réponse attendue (28/12/2026).
import { describe, expect, it } from "vitest";
import { cliRefused } from "../../src/js/trueglide/studio_tab.js";

describe("réponse attendue de la carte", () => {
    it("profile / rateprofile / battery_profile : « profile N » exigé", () => {
        expect(cliRefused(["profile 1"], "profile 1")).toBeNull();
        expect(cliRefused(["rateprofile 2"], "rateprofile 2")).toBeNull();
        expect(cliRefused(["battery_profile 0"], "battery_profile 0")).toBeNull();
        expect(cliRefused([], "profile 1")).toMatch(/confirmation/);
        expect(cliRefused(["profile 0"], "profile 1")).toMatch(/confirmation/);
    });
    it("feature : « Unavailable » est un refus ; Enabled / AlreadyEnabled / Disabled / AlreadyDisabled acceptés", () => {
        expect(cliRefused(["Enabled AIRMODE"], "feature AIRMODE")).toBeNull();
        expect(cliRefused(["AlreadyEnabled AIRMODE"], "feature AIRMODE")).toBeNull();
        expect(cliRefused(["Disabled AIRMODE"], "feature -AIRMODE")).toBeNull();
        expect(cliRefused(["AlreadyDisabled AIRMODE"], "feature -AIRMODE")).toBeNull();
        expect(cliRefused(["Unavailable OSD"], "feature OSD")).toMatch(/absente/);
        expect(cliRefused(["Enabled AIRMODE"], "feature -AIRMODE")).toMatch(/confirmation/);
        expect(cliRefused([], "feature GPS")).toMatch(/confirmation/);
    });
    it("aux : la carte doit répondre la ligne envoyée (sinon elle l'a effacée)", () => {
        expect(cliRefused(["aux 0 0 0 1700 2100 0 0"], "aux 0 0 0 1700 2100 0 0")).toBeNull();
        expect(cliRefused(["aux 0 0 0 900 900 0 0"], "aux 0 0 0 1700 2100 0 99")).toMatch(/effacée/);
        expect(cliRefused([], "aux 0 0 0 1700 2100 0 0")).toMatch(/effacée/);
    });
    it("map : « map ORDRE » exigé", () => {
        expect(cliRefused(["map TAER1234"], "map TAER1234")).toBeNull();
        expect(cliRefused(["map AETR1234"], "map TAER1234")).toMatch(/confirmation/);
    });
    it("autres commandes : seulement les erreurs (relues après l'enregistrement)", () => {
        expect(cliRefused([], "serial 0 1 115200 57600 0 115200")).toBeNull();
        expect(cliRefused(["###ERROR IN serial: PARSING FAILED###"], "serial 0 x")).toMatch(/ERROR/);
    });
});
