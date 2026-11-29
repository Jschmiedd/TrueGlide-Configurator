// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Carte hors ligne : réglage de chaque profil PID / rates par le CLI (29/11/2026).
import { describe, expect, it } from "vitest";
import MSPCodes from "../../src/js/msp/MSPCodes.js";
import { OfflineBoard, emptyRecording, writeCodes } from "../../src/js/trueglide/offline/board.js";
import { restoreCommands } from "../../src/js/trueglide/offline/profiles.js";
import { verifySent } from "../../src/js/trueglide/write_guard.js";

function recording({ withProfiles = true } = {}) {
    const rec = emptyRecording();
    if (withProfiles) {
        rec.carte = { profil: 1, profilRate: 2 };
    }
    rec.cli["dump all"] = [
        "set craft_name = BLACK",
        "profile 0",
        "set p_roll = 40",
        "profile 1",
        "set p_roll = 45",
        "profile 2",
        "set p_roll = 46",
        "profile 3",
        "set p_roll = 48",
        "rateprofile 0",
        "set roll_rc_rate = 170",
        "rateprofile 1",
        "set roll_rc_rate = 175",
        "rateprofile 2",
        "set roll_rc_rate = 180",
        "profile 1",
        "rateprofile 2",
    ];
    // ce que les onglets lisent : le profil actif (1)
    rec.cli["get p_roll"] = ["p_roll = 45", "Allowed range: 0 - 250"];
    rec.cli["get craft_name"] = ["craft_name = BLACK"];
    return rec;
}

const board = (rec) => new OfflineBoard(rec, writeCodes(MSPCodes));

describe("Carte hors ligne : réglages de chaque profil", () => {
    it("« profile 3 » est gardé pour l'envoi et les « set » suivants vont dans ce profil", () => {
        const rec = recording();
        const b = board(rec);
        expect(b.cli("profile 3")[0]).toBe("# profile 3");
        expect(b.cli("get p_roll")[0]).toBe("p_roll = 48");
        b.cli("set p_roll = 55");
        expect(b.cli("get p_roll")[0]).toBe("p_roll = 55");
        expect(rec.writes.map((w) => w.cli)).toEqual(["profile 3", "set p_roll = 55"]);
    });

    it("les onglets (profil actif) ne montrent pas une valeur écrite dans un autre profil", () => {
        const rec = recording();
        const b = board(rec);
        b.cli("profile 3");
        b.cli("set p_roll = 55");
        expect(rec.cli["get p_roll"][0]).toBe("p_roll = 45");
        b.cli("profile 1");
        expect(b.cli("get p_roll")[0]).toBe("p_roll = 45");
        b.cli("set p_roll = 47");
        expect(rec.cli["get p_roll"][0]).toBe("p_roll = 47");
    });

    it("un réglage général reste un réglage général après un changement de profil", () => {
        const rec = recording();
        const b = board(rec);
        b.cli("profile 3");
        b.cli("set craft_name = HORNET");
        expect(rec.cli["get craft_name"][0]).toBe("craft_name = HORNET");
    });

    it("refuse un profil inexistant, et tout changement si la récolte ne donne pas les profils actifs", () => {
        const rec = recording();
        expect(board(rec).cli("profile 9")[0]).toMatch(/inexistant/);
        expect(board(rec).cli("profile 4")[0]).toMatch(/inexistant \(0 à 3\)/);
        expect(rec.writes).toEqual([]);
        const old = recording({ withProfiles: false });
        old.cli["dump all"] = old.cli["dump all"].filter((l) => !/^(profile|rateprofile) \d$/.test(l));
        expect(board(old).cli("profile 3")[0]).toMatch(/impossible hors ligne/);
        expect(old.writes).toEqual([]);
    });

    it("l'envoi remet la carte sur ses profils actifs à la fin", () => {
        const rec = recording();
        const b = board(rec);
        b.cli("profile 3");
        b.cli("set p_roll = 55");
        b.cli("rateprofile 0");
        b.cli("set roll_rc_rate = 150");
        expect(restoreCommands(rec, rec.writes).map((w) => w.cli)).toEqual(["profile 1", "rateprofile 2"]);
        expect(restoreCommands(recording(), [])).toEqual([]);
    });

    it("la relecture après l'envoi retrouve le réglage dans la section de son profil", async () => {
        const commands = ["profile 3", "set p_roll = 55", "profile 1"];
        const after = ["profile 1", "set p_roll = 45", "profile 3", "set p_roll = 55"];
        const r = await verifySent(commands, after, async () => []);
        expect(r).toMatchObject({ checked: 1, mismatches: [], unchecked: 0 });
        const wrongProfile = ["profile 1", "set p_roll = 55"];
        expect(await verifySent(commands, wrongProfile, async () => [])).toMatchObject({ checked: 0, unchecked: 1 });
    });

    it("autant de profils que la carte en a (6 si le firmware en a 6)", () => {
        const rec = recording();
        rec.cli["dump all"].push("profile 4", "set p_roll = 50", "profile 5", "set p_roll = 52", "profile 1");
        const b = board(rec);
        expect(b.cli("profile 5")[0]).toBe("# profile 5");
        expect(b.cli("get p_roll")[0]).toBe("p_roll = 52");
        expect(b.cli("profile 6")[0]).toMatch(/inexistant \(0 à 5\)/);
    });
});
