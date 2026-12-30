// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Carte hors ligne : réglage de chaque profil PID / rates par le CLI (29/11/2026).
import { describe, expect, it } from "vitest";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { OfflineBoard, emptyRecording, writeCodes } from "../../src/js/trueglide/offline/board.js";
import { finalProfiles } from "../../src/js/trueglide/offline/profiles.js";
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
        b.cli("profile 1");
        expect(b.cli("get p_roll")[0]).toBe("p_roll = 45");
        b.cli("set p_roll = 47");
        expect(b.cli("get p_roll")[0]).toBe("p_roll = 47");
        b.cli("profile 3");
        expect(b.cli("get p_roll")[0]).toBe("p_roll = 55");
        // la récolte elle-même n'est jamais modifiée
        expect(rec.cli["get p_roll"][0]).toBe("p_roll = 45");
    });

    it("un réglage général reste un réglage général après un changement de profil", () => {
        const rec = recording();
        const b = board(rec);
        b.cli("profile 3");
        b.cli("set craft_name = DRONE1");
        expect(b.cli("get craft_name")[0]).toBe("craft_name = DRONE1");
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

    // essai SEQURE H743 V1 (08/12/2026) : un diff all collé finit par ses profils actifs ; ils doivent le rester
    it("à l'envoi, le dernier profil choisi de chaque sorte reste actif, comme dans le CLI de la carte", () => {
        const rec = recording();
        const b = board(rec);
        b.cli("profile 3");
        b.cli("set p_roll = 55");
        b.cli("rateprofile 0");
        b.cli("set roll_rc_rate = 150");
        b.cli("profile 2");
        expect(b.cli("profile 2").join("\n")).toContain("le dernier profil choisi reste actif");
        expect(finalProfiles(rec.writes)).toEqual({ profile: 2, rateprofile: 0 });
        // rien n'est ajouté à la fin de l'envoi
        expect(rec.writes.at(-1)).toEqual({ cli: "profile 2" });
        expect(finalProfiles([])).toEqual({});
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

describe("Carte hors ligne : dump all dans l'ordre réel du firmware (simulateur TRUEGLIDE)", async () => {
    const { readFileSync } = await import("node:fs");
    const path = await import("node:path");
    const dump = readFileSync(path.resolve(__dirname, "fixtures/trueglide_sitl_dump_all.txt"), "utf8").split("\n");
    const { profileSections } = await import("../../src/js/trueglide/offline/profiles.js");

    const realRecording = () => {
        const rec = emptyRecording();
        rec.carte = { profil: 0, profilRate: 0 };
        rec.cli["dump all"] = [...dump];
        rec.cli["get vbat_min_cell_voltage"] = ["vbat_min_cell_voltage = 330"];
        rec.cli["get p_roll"] = ["p_roll = 45"];
        return rec;
    };

    // 02/12/2026 : les profils batterie sont gérés hors ligne (leur propre section, ni PID ni rates)
    it("les réglages des profils batterie vont dans leur profil batterie, ni PID ni rates", () => {
        const { scope, values } = profileSections(realRecording());
        expect(scope.vbat_min_cell_voltage).toBe("battery_profile");
        expect(scope.bat_capacity).toBe("battery_profile");
        expect(scope.p_roll).toBe("profile");
        expect(scope.roll_rc_rate).toBe("rateprofile");
        expect(Object.keys(values).filter((k) => k.startsWith("profile "))).toHaveLength(6);
        expect(values["rateprofile 5"].vbat_min_cell_voltage).toBeUndefined();
    });

    it("après « rateprofile 2 » (pas l'actif), un réglage batterie modifie bien ce que lit l'onglet", () => {
        const rec = realRecording();
        const b = board(rec);
        b.cli("rateprofile 2");
        b.cli("set vbat_min_cell_voltage = 340");
        expect(b.cli("get vbat_min_cell_voltage")[0]).toBe("vbat_min_cell_voltage = 340");
    });

    it("profil 5 réglé hors ligne, relu après l'envoi dans la section « profile 5 » du dump réel", async () => {
        const rec = realRecording();
        const b = board(rec);
        b.cli("profile 5");
        b.cli("set p_roll = 77");
        const commands = rec.writes.map((w) => w.cli);
        expect(commands).toEqual(["profile 5", "set p_roll = 77"]);
        // le firmware écrit « p_roll = 77 » dans la section profile 5 du diff relu
        const at = dump.indexOf("profile 5");
        const after = dump.map((l, i) =>
            i > at && l.startsWith("set p_roll = ") && i < dump.indexOf("profile 0", at) ? "set p_roll = 77" : l,
        );
        expect(await verifySent(commands, after, async () => [])).toMatchObject({
            checked: 1,
            mismatches: [],
            unchecked: 0,
        });
    });
});

// essai SEQURE H743 V1 (08/12/2026) : diff all collé dans l'onglet CLI hors ligne
describe("CLI hors ligne : texte collé", () => {
    const type = (b, text) => {
        const out = b.handle(new TextEncoder().encode(text)).replies;
        return out.map((r) => Array.from(r, (o) => String.fromCharCode(o)).join("")).join("");
    };

    it("commentaires renvoyés tels quels (écho, sans message), lignes vides ignorées ; rien de gardé", () => {
        const rec = recording();
        const b = board(rec);
        type(b, "#");
        expect(type(b, "# ports : récepteur ELRS sur UART1\n")).toBe("# ports : récepteur ELRS sur UART1\r\n# ");
        expect(type(b, "\n")).toBe("\r\n# ");
        expect(b.cli("# nom")).toEqual(["# nom"]);
        expect(rec.writes).toEqual([]);
    });

    // 09/12/2026 : « Building AutoComplete Cache ... Failed! » quand le repère n'était plus renvoyé
    it("le repère de l'autocomplétion (« # 0.123… ») revient dans la réponse", () => {
        const b = board(recording());
        type(b, "#");
        expect(type(b, "# 0.4242\n")).toContain("# 0.4242");
    });

    // essai TG-2612-L3 (14/12/2026) : « get rx_uart » tapé n'était pas réaffiché (« # # » puis la réponse)
    it("la ligne tapée est réaffichée après l'invite, comme l'écho de la vraie carte, une seule fois", () => {
        const rec = recording();
        const b = board(rec);
        type(b, "#");
        const get = type(b, "get zz_inconnu\n");
        expect(get.startsWith("get zz_inconnu\r\n")).toBe(true);
        expect(get.endsWith("\r\n# ")).toBe(true);
        // comme la vraie carte : écho, puis « nom set to valeur » (contre-audit de b6528127, D14)
        expect(type(b, "set craft_name = Drone\n")).toBe("set craft_name = Drone\r\ncraft_name set to Drone\r\n# ");
        expect(rec.writes).toEqual([{ cli: "set craft_name = Drone" }]);
        expect(type(b, "save\n").startsWith("save\r\n# saving : ")).toBe(true);
    });

    it("accents lus en UTF-8 (« é » ne devient plus « Ã© »)", () => {
        const b = board(recording());
        type(b, "#");
        const reply = type(b, "bonjour été\n");
        expect(reply).toContain("bonjour été");
        expect(reply).not.toContain("Ã");
    });

    it("« profile » seul : le profil actif après l'envoi, et celui de la récolte", () => {
        const rec = recording();
        const b = board(rec);
        b.cli("profile 2");
        b.cli("rateprofile 0");
        expect(b.cli("profile")).toEqual([
            "# profile 2",
            "# (carte hors ligne : actif après l'envoi ; à la récolte : 1)",
        ]);
        expect(b.cli("rateprofile")[0]).toBe("# rateprofile 0");
        expect(rec.writes.map((w) => w.cli)).toEqual(["profile 2", "rateprofile 0"]);
    });

    it("commande de lecture sans réponse récoltée : une seule ligne", () => {
        expect(board(recording()).cli("mixer list")).toEqual([
            "# mixer list : pas de réponse récoltée (carte hors ligne)",
        ]);
    });

    it("« profile » seul : profil de la récolte inconnu écrit « inconnu »", () => {
        const rec = recording();
        const b = board(rec);
        rec.writes.push({ cli: "battery_profile 1" });
        expect(b.cli("battery_profile")).toEqual([
            "# battery_profile 1",
            "# (carte hors ligne : actif après l'envoi ; à la récolte : inconnu)",
        ]);
    });
});
