// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : relecture de dcd797ad (DÉVELOPPEMENT) : un refus resté noté bloquait l'« Enregistrer » suivant ;
// l'onglet Autotune disait « appliqués et sauvegardés » après un enregistrement refusé.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30000 });
import { createPinia, setActivePinia } from "pinia";

const fake = vi.hoisted(() => ({ unsupported: new Set(), log: vi.fn() }));
vi.mock("../../src/js/msp", () => ({
    default: {
        promise: vi.fn(async (code) => ({
            command: code,
            data: null,
            length: 0,
            unsupported: fake.unsupported.has(code) ? 1 : 0,
        })),
    },
}));
vi.mock("../../src/js/gui_log", () => ({ gui_log: (...a) => fake.log(...a) }));
vi.mock("../../src/js/localization", () => ({ i18n: { getMessage: (k) => k } }));
vi.mock("../../src/composables/useTuningSliders", async () => {
    const { useFlightControllerStore } = await import("../../src/stores/fc");
    return {
        validateTuningSliders: vi.fn(async () => {
            const fc = useFlightControllerStore();
            fc.tuningSliders.slider_pids_valid = 1;
            fc.tuningSliders.slider_dterm_valid = 1;
        }),
    };
});

import MSPCodes from "../../src/js/msp/MSPCodes";
import { OfflineBoard, emptyRecording, writeCodes } from "../../src/js/trueglide/offline/board.js";

describe("relecture de dcd797ad", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        fake.unsupported.clear();
        fake.log.mockClear();
    });

    it("1 : un refus d'un « Enregistrer » arrêté ne bloque pas l'« Enregistrer » suivant (plus de 2 s après)", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-30T10:00:00Z"));
        const rec = emptyRecording();
        rec.msp[`${MSPCodes.MSP_FEATURE_CONFIG}:`] = "00000000";
        const b = new OfflineBoard(rec, writeCodes(MSPCodes));
        const send = (code, payload = []) => b.msp({ version: 1, code, payload: Uint8Array.from(payload) });
        // 1er « Enregistrer » : refusé (profil sans réponses récoltées), l'onglet s'arrête sans enregistrer
        expect(send(MSPCodes.MSP_SELECT_SETTING, [2]).reply[2]).toBe(0x21);
        // l'onglet relit (lecture), puis, 3 s plus tard, 2e « Enregistrer » correct, dans un autre onglet
        send(MSPCodes.MSP_FEATURE_CONFIG);
        vi.setSystemTime(new Date("2026-12-30T10:00:03Z"));
        expect(send(MSPCodes.MSP_SET_FEATURE_CONFIG, [1, 0, 0, 0]).reply[2]).not.toBe(0x21);
        const eeprom = send(MSPCodes.MSP_EEPROM_WRITE);
        expect(eeprom.reply[2]).not.toBe(0x21);
        expect(eeprom.event?.refus).toBeUndefined();
        expect(rec.writes.map((w) => w.code)).toEqual([MSPCodes.MSP_SET_FEATURE_CONFIG]);
        vi.useRealTimers();
    });

    it("audit de 53f8b736 : refus → lecture → écriture → enregistrement en moins de 2 s = refusé ; après 3 s = accepté", () => {
        vi.useFakeTimers();
        try {
            const rec = emptyRecording();
            rec.msp[`${MSPCodes.MSP_FEATURE_CONFIG}:`] = "00000000";
            const b = new OfflineBoard(rec, writeCodes(MSPCodes));
            const send = (code, payload = []) => b.msp({ version: 1, code, payload: Uint8Array.from(payload) });
            vi.setSystemTime(new Date("2026-12-30T10:00:00Z"));
            expect(send(MSPCodes.MSP_SELECT_SETTING, [2]).reply[2]).toBe(0x21);
            send(MSPCodes.MSP_FEATURE_CONFIG);
            send(MSPCodes.MSP_SET_FEATURE_CONFIG, [1, 0, 0, 0]);
            vi.setSystemTime(new Date("2026-12-30T10:00:01Z"));
            expect(send(MSPCodes.MSP_EEPROM_WRITE).reply[2]).toBe(0x21);
            // même suite, mais l'enregistrement arrive 3 s après le refus
            vi.setSystemTime(new Date("2026-12-30T10:00:10Z"));
            expect(send(MSPCodes.MSP_SELECT_SETTING, [2]).reply[2]).toBe(0x21);
            send(MSPCodes.MSP_FEATURE_CONFIG);
            send(MSPCodes.MSP_SET_FEATURE_CONFIG, [1, 0, 0, 0]);
            vi.setSystemTime(new Date("2026-12-30T10:00:13Z"));
            expect(send(MSPCodes.MSP_EEPROM_WRITE).reply[2]).not.toBe(0x21);
        } finally {
            vi.useRealTimers();
        }
    });

    it("1 : dans le même « Enregistrer », un refus refuse toujours l'enregistrement", () => {
        const rec = emptyRecording();
        const b = new OfflineBoard(rec, writeCodes(MSPCodes));
        const send = (code, payload = []) => b.msp({ version: 1, code, payload: Uint8Array.from(payload) });
        expect(send(MSPCodes.MSP_SELECT_SETTING, [2]).reply[2]).toBe(0x21);
        expect(send(MSPCodes.MSP_EEPROM_WRITE).reply[2]).toBe(0x21);
    });

    it("2 : Autotune « Appliquer » : enregistrement refusé = échec et message, jamais « appliqués et sauvegardés »", async () => {
        const { useAutotune } = await import("../../src/composables/useAutotune");
        fake.unsupported.add(MSPCodes.MSP_EEPROM_WRITE);
        await expect(useAutotune().applyGains({ slider_master_multiplier: 110 })).rejects.toThrow("tfEepromRefused");
        expect(fake.log.mock.calls).toEqual([["tfEepromRefused"]]);
        fake.unsupported.clear();
        fake.log.mockClear();
        await expect(useAutotune().applyGains({ slider_master_multiplier: 110 })).resolves.toBeUndefined();
        expect(fake.log).not.toHaveBeenCalled();
    });
});
