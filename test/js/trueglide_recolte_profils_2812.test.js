// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : après la récolte des profils, les profils actifs sont relus sur la carte (28/12/2026).
import { describe, expect, it } from "vitest";
import { restoredProfilesProblem } from "../../src/js/trueglide/offline/profile_harvest.js";

// MSP_STATUS_EX : profil PID à l'octet 10, profil de rates à l'octet 14, puis (TRUEGLIDE) profil batterie
function status({ pid, rate, battery = null }) {
    const b = new Array(15).fill(0);
    b[10] = pid;
    b[14] = rate;
    // octet 15 : 0 octet de modes en plus ; puis 1 + 4 + 1 + 2 + 1 + 1 octets, puis le profil batterie (octet 26)
    b.push(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    if (battery !== null) {
        b.push(battery);
    }
    return b.map((x) => x.toString(16).padStart(2, "0")).join("");
}

describe("profils actifs relus après la récolte des profils", () => {
    it("remis comme avant : pas de problème", () => {
        expect(restoredProfilesProblem(status({ pid: 1, rate: 2 }), { pid: 1, rate: 2 })).toBeNull();
        expect(
            restoredProfilesProblem(status({ pid: 0, rate: 0, battery: 2 }), { pid: 0, rate: 0, battery: 2 }),
        ).toBeNull();
    });
    it("profil PID, rates ou batterie resté sur un autre : problème", () => {
        expect(restoredProfilesProblem(status({ pid: 3, rate: 2 }), { pid: 1, rate: 2 })).toMatch(/profile.*3.*1/);
        expect(restoredProfilesProblem(status({ pid: 1, rate: 0 }), { pid: 1, rate: 2 })).toMatch(/rateprofile/);
        expect(
            restoredProfilesProblem(status({ pid: 0, rate: 0, battery: 1 }), { pid: 0, rate: 0, battery: 2 }),
        ).toMatch(/battery_profile/);
    });
    it("relecture impossible : problème (jamais « OK »)", () => {
        expect(restoredProfilesProblem(undefined, { pid: 1, rate: 2 })).toMatch(/non relus/);
        expect(restoredProfilesProblem("", { pid: 1, rate: 2 })).toMatch(/non relus/);
    });
});
