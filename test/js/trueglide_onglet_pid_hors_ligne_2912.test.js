// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : relecture de 1057299f : « Enregistrer » de l'onglet Réglages de PID hors ligne (writePidTuningConfig envoie
// toujours MSP_SET_SIMPLIFIED_TUNING). Les tests passent par la vraie suite d'écritures de l'onglet.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30000 });
import { createPinia, setActivePinia } from "pinia";

const link = vi.hoisted(() => ({ board: null, events: [] }));
vi.mock("../../src/js/msp", () => ({
    default: {
        // chaque demande va à la carte hors ligne. Comme le vrai MSP.promise (msp.ts, MSPHelper deliverResponse), une
        // réponse en erreur ne rejette pas : elle revient marquée « non gérée » (unsupported), et l'onglet continue.
        promise: vi.fn(async (code, data) => {
            const payload = data === undefined ? new Uint8Array(0) : Uint8Array.from(data);
            const out = link.board.msp({ version: code > 254 ? 2 : 1, code, payload });
            if (out.event) {
                link.events.push(out.event);
            }
            const { FrameReader } = await import("../../src/js/trueglide/offline/frames.js");
            const [m] = new FrameReader("response").feed(out.reply);
            return { command: code, data: m.payload, unsupported: m.error ? 1 : 0 };
        }),
    },
}));

import MSPCodes from "../../src/js/msp/MSPCodes";
import { useFlightControllerStore } from "../../src/stores/fc";
import { useConnectionStore } from "../../src/stores/connection";
import { OfflineBoard, emptyRecording, key, writeCodes } from "../../src/js/trueglide/offline/board.js";
import { hex } from "../../src/js/trueglide/offline/frames.js";
import { mspHelper } from "../../src/js/msp/MSPHelper";
import { usePidTuningMsp } from "../../src/composables/pidTuning/usePidTuningMsp";

function setup() {
    // connecté à la carte hors ligne (la règle stricte ne vaut que là)
    useConnectionStore().connectedTo = "offline";
    const fc = useFlightControllerStore();
    Object.assign(fc.config, {
        apiVersion: "1.49.0",
        buildOptions: [],
        pidProfileNames: ["A"],
        rateProfileNames: ["B"],
    });
    for (const axe of fc.pids) {
        axe.fill(45);
    }
    const rec = emptyRecording();
    rec.carte = { profil: 0, profilRate: 0 };
    // lectures récoltées = ce que l'onglet enverra sans changement
    const read = (setName, readName) => {
        rec.msp[key(MSPCodes[readName], "")] = hex(Uint8Array.from(mspHelper.crunch(MSPCodes[setName])));
    };
    read("MSP_SET_PID", "MSP_PID");
    read("MSP_SET_PID_ADVANCED", "MSP_PID_ADVANCED");
    read("MSP_SET_RC_TUNING", "MSP_RC_TUNING");
    read("MSP_SET_FILTER_CONFIG", "MSP_FILTER_CONFIG");
    read("MSP_SET_SIMPLIFIED_TUNING", "MSP_SIMPLIFIED_TUNING");
    link.board = new OfflineBoard(rec, writeCodes(MSPCodes));
    link.events = [];
    return { fc, rec };
}

describe("onglet Réglages de PID hors ligne : « Enregistrer »", () => {
    beforeEach(() => setActivePinia(createPinia()));

    it("P roulis +1, curseurs inchangés : enregistré sans refus ; P gardé, curseurs pas gardés, noms des profils écrits", async () => {
        const { fc, rec } = setup();
        fc.pids[0][0] += 1;
        await expect(usePidTuningMsp().writePidTuningConfig()).resolves.toBeUndefined();
        expect(link.events).toEqual([]);
        const codes = rec.writes.map((w) => w.code);
        expect(codes).toContain(MSPCodes.MSP_SET_PID);
        expect(codes).not.toContain(MSPCodes.MSP_SET_SIMPLIFIED_TUNING);
        // noms des profils PID et rates : écrits après les curseurs
        expect(codes.filter((c) => c === MSPCodes.MSP2_SET_TEXT)).toHaveLength(2);
    });

    // récolte sans « dump all » : la table ne peut pas être contrôlée, la carte hors ligne ne sait pas recalculer les PID
    it("curseur changé, calcul impossible : refusé avec la raison, le reste gardé, le curseur dans « À corriger »", async () => {
        const { fc, rec } = setup();
        fc.pids[0][0] += 3;
        fc.tuningSliders.slider_master_multiplier += 10;
        await expect(usePidTuningMsp().writePidTuningConfig()).resolves.toBeUndefined();
        expect(link.events.map((e) => e.refus).join(" ")).toMatch(/curseurs du réglage simplifié changés/);
        const codes = rec.writes.map((w) => w.code);
        expect(codes).toContain(MSPCodes.MSP_SET_PID);
        expect(codes).not.toContain(MSPCodes.MSP_SET_SIMPLIFIED_TUNING);
        const saved = link.board.msp({ version: 1, code: MSPCodes.MSP_EEPROM_WRITE, payload: new Uint8Array(0) });
        expect(saved.event.note).toMatch(/1 à corriger/);
        expect(rec.aCorriger).toMatchObject([
            {
                reglage: "simplified_master_multiplier",
                valeur: String(fc.tuningSliders.slider_master_multiplier),
            },
        ]);
        // curseur remis, « Enregistrer » de nouveau : la ligne disparaît
        fc.tuningSliders.slider_master_multiplier -= 10;
        await usePidTuningMsp().writePidTuningConfig();
        link.board.msp({ version: 1, code: MSPCodes.MSP_EEPROM_WRITE, payload: new Uint8Array(0) });
        expect(rec.aCorriger).toBeUndefined();
    });

    it("relecture de 337994c8 (1) : mode des curseurs remis à 0 par l'onglet : gardé comme « set … = OFF », pas de refus", async () => {
        const { fc, rec } = setup();
        // récolte : curseurs PID et filtre gyro en marche
        const readKey = key(MSPCodes.MSP_SIMPLIFIED_TUNING, "");
        const harvested = [...Uint8Array.from(Buffer.from(rec.msp[readKey], "hex"))];
        harvested[0] = 2;
        harvested[35] = 1;
        rec.msp[readKey] = Buffer.from(harvested).toString("hex");
        rec.cli["dump all"] = ["set simplified_pids_mode = RPY", "set simplified_gyro_filter = ON", "set p_roll = 45"];
        rec.cli.get = [
            "simplified_pids_mode = RPY",
            "Allowed values: OFF, RP, RPY",
            "simplified_gyro_filter = ON",
            "Allowed values: OFF, ON",
        ];
        // l'onglet les remet à 0 (validateTuningSliders : PID et filtres faits à la main)
        fc.tuningSliders.slider_pids_mode = 0;
        fc.tuningSliders.slider_gyro_filter = 0;
        fc.pids[0][0] += 1;
        await expect(usePidTuningMsp().writePidTuningConfig()).resolves.toBeUndefined();
        expect(link.events).toEqual([]);
        const clis = rec.writes.filter((w) => w.cli !== undefined).map((w) => w.cli);
        expect(clis).toEqual(["set simplified_pids_mode = OFF", "set simplified_gyro_filter = OFF"]);
        expect(rec.writes.map((w) => w.code)).toContain(MSPCodes.MSP_SET_PID);
        expect(rec.writes.map((w) => w.code)).not.toContain(MSPCodes.MSP_SET_SIMPLIFIED_TUNING);
        // 2e « Enregistrer » : rien de plus, pas de doublon
        link.board.msp({ version: 1, code: MSPCodes.MSP_PID, payload: new Uint8Array(0) });
        await expect(usePidTuningMsp().writePidTuningConfig()).resolves.toBeUndefined();
        expect(rec.writes.filter((w) => w.cli !== undefined)).toHaveLength(2);
        // un curseur remis en marche (mode non nul changé) : refusé
        link.board.msp({ version: 1, code: MSPCodes.MSP_PID, payload: new Uint8Array(0) });
        fc.tuningSliders.slider_pids_mode = 1;
        await usePidTuningMsp().writePidTuningConfig();
        expect(link.events.at(-1).refus).toMatch(/curseurs du réglage simplifié changés/);
    });

    it("relecture de 305daaab : mode du filtre D remis à 0 : gardé comme « set simplified_dterm_filter = OFF »", async () => {
        const { fc, rec } = setup();
        const readKey = key(MSPCodes.MSP_SIMPLIFIED_TUNING, "");
        const harvested = [...Uint8Array.from(Buffer.from(rec.msp[readKey], "hex"))];
        harvested[17] = 1;
        rec.msp[readKey] = Buffer.from(harvested).toString("hex");
        rec.cli["dump all"] = ["set simplified_dterm_filter = ON"];
        rec.cli.get = ["simplified_dterm_filter = ON", "Allowed values: OFF, ON"];
        fc.tuningSliders.slider_dterm_filter = 0;
        await expect(usePidTuningMsp().writePidTuningConfig()).resolves.toBeUndefined();
        expect(link.events).toEqual([]);
        expect(rec.writes.filter((w) => w.cli !== undefined).map((w) => w.cli)).toEqual([
            "set simplified_dterm_filter = OFF",
        ]);
        expect(Buffer.from(rec.msp[readKey], "hex")[17]).toBe(0);
    });

    it("audit de 5266f631 (D2) : carte récoltée avec ses profils : le mode remis à 0 change la lecture du profil affiché", async () => {
        const { rec } = setup();
        const { profileResponse } = await import("../../src/js/trueglide/offline/profile_harvest.js");
        const readKey = key(MSPCodes.MSP_SIMPLIFIED_TUNING, "");
        const shown = [...Uint8Array.from(Buffer.from(rec.msp[readKey], "hex"))];
        shown[0] = 2;
        // profil PID 1 affiché (récolte ancienne : réponses par profil)
        rec.profils = {
            nb: { pid: 3, rate: 1 },
            pid: { 1: { [readKey]: Buffer.from(shown).toString("hex") }, 2: {} },
            rate: {},
        };
        rec.writes.push({ cli: "profile 1" });
        rec.cli["dump all"] = ["profile 1", "set simplified_pids_mode = RPY"];
        rec.cli.get = ["simplified_pids_mode = RPY", "Allowed values: OFF, RP, RPY"];
        const send = (bytes) =>
            link.board.msp({ version: 1, code: MSPCodes.MSP_SET_SIMPLIFIED_TUNING, payload: Uint8Array.from(bytes) });
        const off = [...shown];
        off[0] = 0;
        expect(send(off).event).toBeUndefined();
        expect(rec.writes.map((w) => w.cli)).toContain("set simplified_pids_mode = OFF");
        expect(Buffer.from(profileResponse(rec, MSPCodes, readKey), "hex")[0]).toBe(0);
        // remis en marche ensuite : changement, refusé (avant : jugé inchangé, la ligne « = OFF » restait)
        link.board.msp({ version: 1, code: MSPCodes.MSP_PID, payload: new Uint8Array(0) });
        expect(send(shown).event?.refus).toMatch(/curseurs du réglage simplifié changés/);
    });

    it("audit de e7fd3009 (E1) : sur une vraie carte, une écriture « non gérée » (fonction absente du firmware) ne fait pas échouer l'« Enregistrer »", async () => {
        const { fc } = setup();
        useConnectionStore().connectedTo = "/dev/ttyACM0";
        // firmware sans les curseurs : MSP_SET_SIMPLIFIED_TUNING répond « non gérée »
        fc.tuningSliders.slider_master_multiplier += 10;
        await expect(usePidTuningMsp().writePidTuningConfig()).resolves.toBeUndefined();
    });

    it("audit de 6c2baf81 (a) : firmware sans réglage simplifié (lecture « non gérée ») : « Enregistrer » accepté, rien de gardé pour les curseurs", async () => {
        const { fc, rec } = setup();
        const readKey = key(MSPCodes.MSP_SIMPLIFIED_TUNING, "");
        delete rec.msp[readKey];
        rec.unsupported[readKey] = true;
        fc.pids[0][0] += 1;
        await expect(usePidTuningMsp().writePidTuningConfig()).resolves.toBeUndefined();
        expect(link.events).toEqual([]);
        const codes = rec.writes.map((w) => w.code);
        expect(codes).toContain(MSPCodes.MSP_SET_PID);
        expect(codes).not.toContain(MSPCodes.MSP_SET_SIMPLIFIED_TUNING);
        expect(codes.filter((c) => c === MSPCodes.MSP2_SET_TEXT)).toHaveLength(2);
        // l'enregistrement qui suit n'est pas refusé
        const eeprom = link.board.msp({ version: 1, code: MSPCodes.MSP_EEPROM_WRITE, payload: new Uint8Array(0) });
        expect(eeprom.reply[2]).not.toBe(0x21);
    });

    it("audit de 6c2baf81 (b) : lecture des curseurs absente de la récolte : refus avec la vraie raison", async () => {
        const { fc, rec } = setup();
        delete rec.msp[key(MSPCodes.MSP_SIMPLIFIED_TUNING, "")];
        fc.pids[0][0] += 1;
        await usePidTuningMsp().writePidTuningConfig();
        const reasons = link.events.map((e) => e.refus).join(" ");
        expect(reasons).toMatch(/réglage simplifié non récolté : récoltez de nouveau la carte/);
        expect(reasons).not.toMatch(/curseurs du réglage simplifié changés/);
        expect(rec.writes.map((w) => w.code)).toContain(MSPCodes.MSP_SET_PID);
    });

    it("le texte de « simplified_tuning apply » ne conseille plus les curseurs", () => {
        setup();
        expect(link.board.cli("simplified_tuning apply").join(" ")).not.toMatch(/curseurs/);
    });
});
