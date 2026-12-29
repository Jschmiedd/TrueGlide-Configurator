// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : audit de 1aec7018. Une écriture refusée par la carte (réponse « non gérée », que MSP.promise ne rejette
// pas) ne doit jamais finir en « enregistré » : l'enregistrement (EEPROM) échoue, l'onglet reste « non enregistré ».
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30000 });
import { createPinia, setActivePinia } from "pinia";

const fake = vi.hoisted(() => ({ unsupported: 0, reboot: vi.fn(), log: vi.fn() }));
vi.mock("../../src/js/msp", () => ({
    default: {
        promise: vi.fn(async (code) => ({ command: code, data: null, length: 0, unsupported: fake.unsupported })),
    },
}));
vi.mock("../../src/js/serial_backend", () => ({ reinitializeConnection: (...a) => fake.reboot(...a) }));
vi.mock("../../src/js/tab_adapters", () => ({ tabSwitchCleanup: (cb) => cb() }));
vi.mock("../../src/js/gui_log", () => ({ gui_log: (...a) => fake.log(...a) }));

import { useReboot } from "../../src/composables/useReboot";
import { useFlightControllerStore } from "../../src/stores/fc";

describe("enregistrement refusé par la carte", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        useFlightControllerStore().config.armingDisabled = true;
        fake.unsupported = 0;
        fake.reboot.mockClear();
        fake.log.mockClear();
    });

    it("saveToEeprom : refusé = échec, jamais « enregistré » ; accepté = enregistré", async () => {
        const { saveToEeprom } = useReboot();
        fake.unsupported = 1;
        await expect(saveToEeprom()).rejects.toThrow(/refusé/);
        expect(fake.log).not.toHaveBeenCalled();
        fake.unsupported = 0;
        await expect(saveToEeprom()).resolves.toBeUndefined();
        expect(fake.log).toHaveBeenCalledTimes(1);
    });

    it("« Enregistrer et redémarrer » : refusé = pas de redémarrage, échec", async () => {
        const { saveAndReboot } = useReboot();
        fake.unsupported = 1;
        await expect(saveAndReboot()).rejects.toThrow(/refusé/);
        expect(fake.reboot).not.toHaveBeenCalled();
        fake.unsupported = 0;
        await expect(saveAndReboot()).resolves.toBeUndefined();
        expect(fake.reboot).toHaveBeenCalledTimes(1);
    });

    it("carte hors ligne : après une écriture refusée, l'enregistrement suivant est refusé (tous les onglets), puis tout repart", async () => {
        const MSPCodes = (await import("../../src/js/msp/MSPCodes")).default;
        const { OfflineBoard, emptyRecording, writeCodes } = await import("../../src/js/trueglide/offline/board.js");
        const rec = emptyRecording();
        const b = new OfflineBoard(rec, writeCodes(MSPCodes));
        const eeprom = () => b.msp({ version: 1, code: MSPCodes.MSP_EEPROM_WRITE, payload: new Uint8Array(0) });
        // MSP_SELECT_SETTING sans profils récoltés : refusé
        const refused = b.msp({ version: 1, code: MSPCodes.MSP_SELECT_SETTING, payload: Uint8Array.from([2]) });
        expect(refused.reply[2]).toBe(0x21);
        const first = eeprom();
        expect(first.reply[2]).toBe(0x21);
        expect(first.event?.refus).toMatch(/enregistrement refusé/);
        // enregistrement suivant, sans nouveau refus : accepté
        expect(eeprom().reply[2]).not.toBe(0x21);
    });

    it("onglet Réglages de PID : rien n'est marqué enregistré si une écriture ou l'enregistrement échoue", async () => {
        const { readFileSync } = await import("node:fs");
        const tab = readFileSync("src/components/tabs/PidTuningTab.vue", "utf8");
        const start = tab.indexOf("function save()");
        const save = tab.slice(start, tab.indexOf("registerTabSave(() => save())", start));
        const write = save.indexOf("await writePidTuningConfig()");
        const eeprom = save.indexOf("await saveToEeprom()");
        const clean = save.indexOf("markEditsClean(pending)");
        expect(write).toBeGreaterThan(0);
        expect(eeprom).toBeGreaterThan(write);
        expect(clean).toBeGreaterThan(eeprom);
        // writePidTuningConfig rejette sur une réponse « non gérée » (trueglide_onglet_pid_hors_ligne_2912) : la suite
        // (saveToEeprom, markEditsClean) ne s'exécute pas
        const msp = readFileSync("src/composables/pidTuning/usePidTuningMsp.ts", "utf8");
        expect(msp).toMatch(/if \(response\?\.unsupported\) \{\s*throw new Error/);
    });
});
