// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
import { describe, expect, it } from "vitest";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { describePrepared } from "../../src/js/trueglide/offline/describe.js";

describe("question avant l'envoi des changements préparés", () => {
    it("carte simulée : les lignes de la liste, profil inchangé (essai du 02/11)", () => {
        const rec = {
            carte: { profil: 3, profilRate: 3 },
            simulee: {
                base: [
                    "profile 3",
                    "set p_roll = 45",
                    "set simplified_pids_mode = RPY",
                    "rateprofile 3",
                    "set roll_srate = 67",
                    "profile 3",
                ].join("\n"),
                commandes: [
                    "profile 3",
                    "set p_roll = 66",
                    "set simplified_pids_mode = OFF",
                    "rateprofile 3",
                    "set roll_srate = 55",
                ],
            },
        };
        const d = describePrepared(rec);
        expect(d.lignes).toEqual([
            "profile 3 p_roll : 45 → 66",
            "profile 3 simplified_pids_mode : RPY → OFF",
            "rateprofile 3 roll_srate : 67 → 55",
        ]);
        expect(d.profils).toBeNull();
    });

    it("carte simulée : profil choisi hors ligne signalé (numéroté comme dans le logiciel)", () => {
        const rec = {
            carte: { profil: 3, profilRate: 3 },
            simulee: { commandes: ["rateprofile 0", "set roll_srate = 55"] },
        };
        expect(describePrepared(rec).profils).toMatchObject({
            pid: null,
            rates: 1,
            batterie: null,
            avant: { pid: 4, rates: 4 },
        });
    });

    it("réglage d'un autre profil puis retour au profil actif : pas d'alerte", () => {
        const rec = {
            carte: { profil: 3, profilRate: 3 },
            simulee: { commandes: ["profile 0", "set p_roll = 50", "profile 3"] },
        };
        expect(describePrepared(rec).profils).toBeNull();
    });

    it("carte qui rejoue la récolte : les écritures par leur nom", () => {
        const rec = {
            carte: { profil: 0 },
            writes: [
                { code: MSPCodes.MSP_SET_PID, payload: "" },
                { code: MSPCodes.MSP_EEPROM_WRITE, payload: "" },
                { cli: "set x = 1" },
            ],
        };
        expect(describePrepared(rec).lignes).toEqual(["MSP_SET_PID", "MSP_EEPROM_WRITE", "set x = 1"]);
    });

    // essai SEQURE H743 V1 (08/12/2026) : diff all collé hors ligne, profils actifs choisis à la fin
    it("carte qui rejoue la récolte : profils choisis à la fin du diff all annoncés", () => {
        const rec = {
            carte: { profil: 0, profilRate: 0, profilBatterie: 0 },
            writes: [
                { cli: "profile 0" },
                { cli: "set p_roll = 40" },
                { cli: "rateprofile 1" },
                { cli: "profile 2" },
                { cli: "rateprofile 3" },
                { cli: "battery_profile 0" },
            ],
        };
        expect(describePrepared(rec).profils).toEqual({
            pid: 3,
            rates: 4,
            batterie: null,
            avant: { pid: 1, rates: 1, batterie: 1 },
        });
    });

    it("liste longue coupée, avec le nombre restant", () => {
        const rec = { simulee: { commandes: Array.from({ length: 45 }, (_, i) => `set a${i} = 1`) } };
        const d = describePrepared(rec);
        expect(d.lignes).toHaveLength(40);
        expect(d.reste).toBe(5);
    });
});
