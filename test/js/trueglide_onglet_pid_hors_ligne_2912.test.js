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
        // chaque demande va à la carte hors ligne ; une réponse en erreur rejette, comme MSP.promise
        promise: vi.fn(async (code, data) => {
            const payload = data === undefined ? new Uint8Array(0) : Uint8Array.from(data);
            const out = link.board.msp({ version: code > 254 ? 2 : 1, code, payload });
            if (out.event) {
                link.events.push(out.event);
            }
            const { FrameReader } = await import("../../src/js/trueglide/offline/frames.js");
            const [m] = new FrameReader("response").feed(out.reply);
            if (m.error) {
                throw new Error(`refusé : ${code}`);
            }
            return { data: m.payload };
        }),
    },
}));

import MSPCodes from "../../src/js/msp/MSPCodes";
import { useFlightControllerStore } from "../../src/stores/fc";
import { OfflineBoard, emptyRecording, key, writeCodes } from "../../src/js/trueglide/offline/board.js";
import { hex } from "../../src/js/trueglide/offline/frames.js";
import { mspHelper } from "../../src/js/msp/MSPHelper";
import { usePidTuningMsp } from "../../src/composables/pidTuning/usePidTuningMsp";

function setup() {
    const fc = useFlightControllerStore();
    Object.assign(fc.config, {
        apiVersion: "1.49.0",
        buildOptions: [],
        pidProfileNames: ["A"],
        rateProfileNames: ["B"],
    });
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

    it("curseur changé : refusé, avec la raison ; jamais gardé", async () => {
        const { fc, rec } = setup();
        fc.tuningSliders.slider_master_multiplier += 10;
        await expect(usePidTuningMsp().writePidTuningConfig()).rejects.toThrow();
        expect(link.events.map((e) => e.refus).join(" ")).toMatch(/curseurs du réglage simplifié changés/);
        expect(rec.writes.map((w) => w.code)).not.toContain(MSPCodes.MSP_SET_SIMPLIFIED_TUNING);
    });

    it("audit de e3b6e37d : curseur changé : rien de cet « Enregistrer » n'est gardé (PID, avancés, rates, filtres retirés)", async () => {
        const { fc, rec } = setup();
        const pidBefore = rec.msp[key(MSPCodes.MSP_PID, "")];
        // un « Enregistrer » accepté avant, pour vérifier qu'il reste
        rec.writes.push({ cli: "set p_roll = 46" });
        fc.pids[0][0] += 3;
        fc.tuningSliders.slider_master_multiplier += 10;
        await expect(usePidTuningMsp().writePidTuningConfig()).rejects.toThrow();
        expect(rec.writes).toEqual([{ cli: "set p_roll = 46" }]);
        // la carte hors ligne relit les PID d'avant
        expect(rec.msp[key(MSPCodes.MSP_PID, "")]).toBe(pidBefore);
        expect(link.events.map((e) => e.refus).join(" ")).toMatch(
            /Rien de cet « Enregistrer » n'est gardé \(4 écriture/,
        );
        // un « Enregistrer » suivant sans changement de curseur passe
        fc.tuningSliders.slider_master_multiplier -= 10;
        link.board.msp({ version: 1, code: MSPCodes.MSP_PID, payload: new Uint8Array(0) });
        await expect(usePidTuningMsp().writePidTuningConfig()).resolves.toBeUndefined();
        expect(rec.writes.map((w) => w.code)).toContain(MSPCodes.MSP_SET_PID);
    });

    it("le texte de « simplified_tuning apply » ne conseille plus les curseurs", () => {
        setup();
        expect(link.board.cli("simplified_tuning apply").join(" ")).not.toMatch(/curseurs/);
    });
});
