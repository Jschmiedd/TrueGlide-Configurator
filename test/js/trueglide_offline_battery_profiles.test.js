// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Carte hors ligne : profils batterie (onglet « Alimentation et batterie » et CLI), 02/12/2026.
import { describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import MspHelper from "../../src/js/msp/MSPHelper";
import { MspDataView } from "../../src/js/msp/mspBytes";
import { useFlightControllerStore } from "../../src/stores/fc";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { OfflineBoard, emptyRecording, key, writeCodes } from "../../src/js/trueglide/offline/board.js";
import { FrameReader, hex } from "../../src/js/trueglide/offline/frames.js";
import { harvestProfiles, profileKeys } from "../../src/js/trueglide/offline/profile_harvest.js";
import { finalProfiles } from "../../src/js/trueglide/offline/profiles.js";
import { forbiddenWrite } from "../../src/js/trueglide/offline/safety.js";
import { boardIdentity, sameBoard } from "../../src/js/trueglide/offline/identity.js";
import { describePrepared } from "../../src/js/trueglide/offline/describe.js";

const C = MSPCodes;
// min 3,3 V, max 4,3 V, alerte 3,5 V, capacité 1500 mAh, sources 1 et 1, puis les tensions en centièmes
const BATT_ACTIVE = "212b23dc0501014a01ae015e01";
// profil 2 : capacité 650 mAh, min 3,0 V
const BATT_P2 = "1e2b238a0201012c01ae015e01";
const STATE_ACTIVE = "04dc05";
const STATE_P2 = "048a02";
// MSP_STATUS_EX dans l'ordre exact du firmware (src/main/msp/msp.c), avec 1 octet de modes en plus (n = 1) :
// cycle, i2c, capteurs (2 + 2 + 2), modes (4), profil PID 0 (octet 10), charge (2), 6 profils PID, profil de rates 0,
// n = 1 (octet 15), 1 octet de modes, blocages : nombre (1) + drapeaux (4, non nuls), état, température (2),
// 6 profils de rates, 3 profils batterie, profil batterie actif 0 (octet 26 + n = 27)
const STATUS_EX =
    "7d00" +
    "0000" +
    "2300" +
    "00000000" +
    "00" +
    "0500" +
    "06" +
    "00" +
    "01" +
    "00" +
    "1a" +
    "04000000" +
    "00" +
    "2a00" +
    "06" +
    "03" +
    "00";
const BATTERY_BYTE = 27;

function recording() {
    const rec = emptyRecording();
    rec.carte = { profil: 0, profilRate: 0, profilBatterie: 0 };
    rec.msp[key(C.MSP_BATTERY_CONFIG, "")] = BATT_ACTIVE;
    rec.msp[key(C.MSP_BATTERY_STATE, "")] = STATE_ACTIVE;
    rec.msp[key(C.MSP_STATUS_EX, "")] = STATUS_EX;
    rec.cli["dump all"] = [
        "profile 0",
        "rateprofile 0",
        "battery_profile 0",
        "set bat_capacity = 1500",
        "battery_profile 1",
        "set bat_capacity = 0",
        "battery_profile 2",
        "set bat_capacity = 650",
        "battery_profile 0",
    ];
    rec.profils = {
        nb: { pid: 6, rate: 6, battery: 3 },
        pid: {},
        rate: {},
        battery: {
            1: {},
            2: { [key(C.MSP_BATTERY_CONFIG, "")]: BATT_P2, [key(C.MSP_BATTERY_STATE, "")]: STATE_P2 },
        },
    };
    return rec;
}

const board = (rec) => new OfflineBoard(rec, writeCodes(MSPCodes));
const bytes = (h) => h.match(/../g).map((x) => parseInt(x, 16));

// décode une réponse MSP_STATUS_EX avec la vraie lecture de l'appli (MSPHelper.process_data)
function decodeStatusEx(payload, apiVersion = "1.48.0") {
    setActivePinia(createPinia());
    const fcStore = useFlightControllerStore();
    fcStore.config.apiVersion = apiVersion;
    const helper = new MspHelper();
    helper.process_data({
        code: C.MSP_STATUS_EX,
        dataView: new MspDataView(Uint8Array.from(payload).buffer),
        crcError: false,
        unsupported: 0,
        callbacks: [],
    });
    return fcStore.config;
}

function ask(b, code, payload = []) {
    const { reply } = b.msp({ version: 1, code, payload: Uint8Array.from(payload) });
    const [m] = new FrameReader("response").feed(reply);
    return { payload: hex(m.payload), error: m.error };
}

describe("Carte hors ligne : profils batterie", () => {
    it("choisir le profil batterie 2 (bit 64) affiche ses valeurs, et le garde pour l'envoi", () => {
        const rec = recording();
        const b = board(rec);
        expect(ask(b, C.MSP_SELECT_SETTING, [2 | 0x40]).error).toBe(false);
        expect(ask(b, C.MSP_BATTERY_CONFIG).payload).toBe(BATT_P2);
        expect(ask(b, C.MSP_BATTERY_STATE).payload).toBe(STATE_P2);
        // octet 26 + n de MSP_STATUS_EX : profil batterie affiché ; le reste de la réponse est inchangé
        const st = bytes(ask(b, C.MSP_STATUS_EX).payload);
        const expected = bytes(STATUS_EX);
        expected[BATTERY_BYTE] = 2;
        expect(st).toEqual(expected);
        // lue par l'appli (MSPHelper) : profil batterie 2, profils PID et rates 0, blocages d'armement intacts
        const config = decodeStatusEx(st);
        expect(config.batteryProfile).toBe(2);
        expect(config.numberOfBatteryProfiles).toBe(3);
        expect(config.profile).toBe(0);
        expect(config.rateProfile).toBe(0);
        expect(config.armingDisableFlags).toBe(4);
        // TrueGlide 2026.12.1 (API 1.49) : même réponse, même lecture
        const config149 = decodeStatusEx(st, "1.49.0");
        expect(config149.batteryProfile).toBe(2);
        expect(config149.numberOfBatteryProfiles).toBe(3);
        expect(rec.writes).toEqual([{ cli: "battery_profile 2" }]);
    });

    it("une écriture sur le profil batterie 2 ne change pas le profil actif ; les sources de mesure sont communes", () => {
        const rec = recording();
        const b = board(rec);
        ask(b, C.MSP_SELECT_SETTING, [2 | 0x40]);
        // capacité 800 mAh, source de tension 2 (réglage commun)
        const written = "1e2b232003" + "0201" + "2c01ae015e01";
        expect(ask(b, C.MSP_SET_BATTERY_CONFIG, bytes(written)).error).toBe(false);
        expect(ask(b, C.MSP_BATTERY_CONFIG).payload).toBe(written);
        ask(b, C.MSP_SELECT_SETTING, [0 | 0x40]);
        // profil actif : sa capacité (1500) et ses tensions, mais la nouvelle source de tension
        expect(ask(b, C.MSP_BATTERY_CONFIG).payload).toBe("212b23dc05" + "0201" + "4a01ae015e01");
        expect(rec.writes.map((w) => w.cli ?? w.code)).toEqual([
            "battery_profile 2",
            C.MSP_SET_BATTERY_CONFIG,
            "battery_profile 0",
        ]);
        expect(forbiddenWrite(rec.writes, MSPCodes)).toBeFalsy();
        expect(finalProfiles(rec.writes)).toEqual({ battery_profile: 0 });
    });

    it("nom du profil batterie (texte 11) gardé par profil", () => {
        const rec = recording();
        rec.msp[key(C.MSP2_GET_TEXT, "0b")] = "0b00";
        rec.profils.battery[2][key(C.MSP2_GET_TEXT, "0b")] = "0b00";
        const b = board(rec);
        ask(b, C.MSP_SELECT_SETTING, [2 | 0x40]);
        ask(b, C.MSP2_SET_TEXT, [0x0b, 4, ...Buffer.from("LIHV")]);
        expect(ask(b, C.MSP2_GET_TEXT, [0x0b]).payload).toBe(`0b04${Buffer.from("LIHV").toString("hex")}`);
        ask(b, C.MSP_SELECT_SETTING, [0x40]);
        expect(ask(b, C.MSP2_GET_TEXT, [0x0b]).payload).toBe("0b00");
    });

    it("CLI : battery_profile 2 puis get/set vont dans ce profil ; profil 3 refusé", () => {
        const rec = recording();
        const b = board(rec);
        expect(b.cli("battery_profile 2").join("\n")).toContain("profil batterie 2");
        expect(b.cli("get bat_capacity")[0]).toBe("bat_capacity = 650");
        b.cli("set bat_capacity = 900");
        expect(b.cli("get bat_capacity")[0]).toBe("bat_capacity = 900");
        expect(b.cli("battery_profile 3").join("\n")).toContain("profil inexistant (0 à 2)");
        // le profil batterie 2 reste actif à l'envoi (dernier choisi)
        expect(finalProfiles(rec.writes)).toEqual({ battery_profile: 2 });
    });

    it("firmware sans profils batterie (Betaflight) : refusé, rien de gardé", () => {
        const rec = recording();
        rec.carte = { profil: 0, profilRate: 0 };
        rec.cli["dump all"] = ["profile 0", "rateprofile 0"];
        rec.profils.nb.battery = 0;
        const b = board(rec);
        expect(ask(b, C.MSP_SELECT_SETTING, [1 | 0x40]).error).toBe(true);
        expect(b.cli("battery_profile 1").join("\n")).toContain("impossible hors ligne");
        expect(rec.writes).toEqual([]);
    });
});

describe("Récolte et envoi : profils batterie", () => {
    it("récolte : chaque profil batterie lu, puis tous les profils actifs remis", async () => {
        const rec = recording();
        const selected = [];
        const out = await harvestProfiles({
            msp: rec.msp,
            names: MSPCodes,
            active: { pid: 0, rate: 0, battery: 1 },
            counts: { pid: 1, rate: 1, battery: 3 },
            io: { select: async (v) => selected.push(v), read: async () => `b${selected.at(-1)}` },
        });
        expect(Object.keys(out.battery)).toEqual(["0", "2"]);
        expect(out.battery[2][key(C.MSP_BATTERY_CONFIG, "")]).toBe(`b${2 | 0x40}`);
        expect(out.nb.battery).toBe(3);
        expect(selected.slice(-3)).toEqual([0, 0x80, 1 | 0x40]);
        // sans profil batterie actif connu : pas de récolte batterie
        const none = await harvestProfiles({
            msp: rec.msp,
            names: MSPCodes,
            active: { pid: 0, rate: 0, battery: null },
            counts: { pid: 1, rate: 1, battery: 3 },
            io: { select: async () => {}, read: async () => "00" },
        });
        expect(none.nb.battery).toBe(0);
        expect(none.battery).toEqual({});
    });

    it("lectures relues pour un profil batterie", () => {
        const rec = recording();
        rec.msp[key(C.MSP2_GET_TEXT, "0b")] = "0b00";
        expect(profileKeys(rec.msp, MSPCodes, "battery").sort()).toEqual(
            [key(C.MSP_BATTERY_CONFIG, ""), key(C.MSP_BATTERY_STATE, ""), key(C.MSP2_GET_TEXT, "0b")].sort(),
        );
    });

    it("envoi refusé si la vraie carte n'est plus sur le profil batterie de la récolte", () => {
        const config = {
            uid: [1, 2, 3],
            boardName: "X",
            flightControllerIdentifier: "TGLD",
            flightControllerVersion: "1",
            apiVersion: "1.48.0",
            profile: 0,
            rateProfile: 0,
            numberOfBatteryProfiles: 3,
            batteryProfile: 1,
        };
        const prepared = boardIdentity(config);
        expect(prepared.profilBatterie).toBe(1);
        expect(sameBoard(prepared, boardIdentity(config)).ok).toBe(true);
        expect(sameBoard(prepared, boardIdentity({ ...config, batteryProfile: 2 })).reason).toBe("profil");
        // firmware sans profils batterie : pas de contrôle
        expect(boardIdentity({ ...config, numberOfBatteryProfiles: 0 }).profilBatterie).toBe(null);
    });

    it("la question avant l'envoi dit si le profil batterie de la carte change", () => {
        const d = describePrepared(
            { carte: { profil: 0, profilRate: 0, profilBatterie: 0 }, simulee: { commandes: ["battery_profile 2"] } },
            MSPCodes,
        );
        expect(d.profils).toEqual({ pid: null, rates: null, batterie: 3, avant: { pid: 1, rates: 1, batterie: 1 } });
    });
});

describe("Défaut D1 (essai TG-HL-PROFILS, 04/12/2026) : réglage au nom inconnu", async () => {
    const { unknownSettingWrite } = await import("../../src/js/trueglide/offline/profiles.js");

    it("CLI hors ligne : une faute de frappe est refusée et rien n'est gardé ; un vrai réglage est gardé", () => {
        const rec = recording();
        rec.cli["dump all"].push("rateprofile 0", "set roll_rc_rate = 7");
        const b = board(rec);
        expect(b.cli("set roll_rc::rate=9").join("\n")).toContain("réglage inconnu");
        expect(b.cli("set roll_rc_ratee = 9").join("\n")).toContain("réglage inconnu");
        expect(rec.writes).toEqual([]);
        b.cli("set roll_rc_rate = 9");
        expect(rec.writes).toEqual([{ cli: "set roll_rc_rate = 9" }]);
    });

    it("à l'envoi : une écriture au nom inconnu (fichier d'un ancien logiciel) est trouvée", () => {
        const rec = recording();
        const writes = [
            { cli: "battery_profile 2" },
            { cli: "set roll_rc::rate=9" },
            { cli: "set bat_capacity = 900" },
        ];
        expect(unknownSettingWrite(rec, writes)).toEqual({ cli: "set roll_rc::rate=9" });
        expect(unknownSettingWrite(rec, [{ cli: "set bat_capacity = 900" }])).toBe(null);
        // majuscules acceptées par le CLI : pas de refus à tort
        expect(unknownSettingWrite(rec, [{ cli: "set BAT_CAPACITY = 900" }])).toBe(null);
        // sans dump all récolté (récolte incomplète) : tout « set » est refusé, à l'envoi comme dans le CLI
        delete rec.cli["dump all"];
        expect(unknownSettingWrite(rec, [{ cli: "set bat_capacity = 900" }])).toEqual({
            cli: "set bat_capacity = 900",
        });
        expect(unknownSettingWrite(rec, [{ cli: "battery_profile 2" }])).toBe(null);
        expect(board(rec).cli("set bat_capacity = 900").join("\n")).toContain("récolte incomplète");
        expect(rec.writes).toEqual([]);
    });
});
