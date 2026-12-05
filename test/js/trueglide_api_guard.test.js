// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Carte à l'API MSP plus récente que ce logiciel (Betaflight 2026.12, API 1.49) : lecture seule (essai TG-2612-E1).
import { describe, expect, it, vi } from "vitest";
import MSPCodes from "../../src/js/msp/MSPCodes.js";
import {
    ALWAYS_ALLOWED,
    NOT_CODES,
    READ_NAMES,
    apiTooNew,
    isBlockedWriteName,
    makeWriteGuard,
} from "../../src/js/trueglide/api_guard.js";

describe("API trop récente : lecture seule", () => {
    it("1.49 est trop récent pour un logiciel qui connaît 1.48 ; 1.48 et 1.47 ne le sont pas", () => {
        expect(apiTooNew("1.49.0", "1.48.0")).toBe(true);
        expect(apiTooNew("1.48.0", "1.48.0")).toBe(false);
        expect(apiTooNew("1.47.0", "1.48.0")).toBe(false);
        expect(apiTooNew("0.0.0x", "1.48.0")).toBe(false);
    });

    it("les écritures sont refusées (ports, réglages, enregistrement), pas les lectures ni le redémarrage", () => {
        const guard = makeWriteGuard(MSPCodes);
        expect(guard(MSPCodes.MSP_SET_CF_SERIAL_CONFIG)).toBe("MSP_SET_CF_SERIAL_CONFIG");
        expect(guard(MSPCodes.MSP_EEPROM_WRITE)).toBe("MSP_EEPROM_WRITE");
        expect(guard(MSPCodes.MSP_SET_PID)).toBe("MSP_SET_PID");
        expect(guard(MSPCodes.MSP_SELECT_SETTING)).toBe("MSP_SELECT_SETTING");
        expect(guard(MSPCodes.MSP_CF_SERIAL_CONFIG)).toBe(null);
        expect(guard(MSPCodes.MSP_STATUS_EX)).toBe(null);
        expect(guard(MSPCodes.MSP_SET_REBOOT)).toBe(null);
    });

    it("connexion : l'horloge et l'interdiction d'armer passent (essai TG-2612-E3, connexion bloquée)", () => {
        const guard = makeWriteGuard(MSPCodes);
        expect(guard(MSPCodes.MSP_SET_RTC)).toBe(null);
        expect(guard(MSPCodes.MSP_ARMING_DISABLE)).toBe(null);
    });

    it("écritures sans « SET » dans le nom : bloquées aussi (audit du 05/12/2026)", () => {
        const guard = makeWriteGuard(MSPCodes);
        for (const name of [
            "MSP_RESET_CONF",
            "MSP2_SEND_DSHOT_COMMAND",
            "MSP_ACC_CALIBRATION",
            "MSP_MAG_CALIBRATION",
            "MSP_DATAFLASH_ERASE",
            "MSP_OSD_CHAR_WRITE",
            "MSP2_BETAFLIGHT_BIND",
        ]) {
            expect(guard(MSPCodes[name])).toBe(name);
        }
    });

    it("chaque code de MSPCodes est classé : lecture, écriture bloquée, redémarrage permis, ou pas un code", () => {
        const unclassified = Object.keys(MSPCodes).filter(
            (name) =>
                !READ_NAMES.includes(name) &&
                !isBlockedWriteName(name) &&
                !ALWAYS_ALLOWED.includes(name) &&
                !NOT_CODES.includes(name),
        );
        expect(unclassified).toEqual([]);
        // aucune lecture déclarée n'est en même temps une écriture
        expect(READ_NAMES.filter(isBlockedWriteName)).toEqual([]);
        // chaque lecture déclarée existe encore
        expect(READ_NAMES.filter((n) => !(n in MSPCodes))).toEqual([]);
    });

    it("MSP : une écriture refusée n'est pas envoyée et l'écran est averti ; une lecture part", async () => {
        vi.resetModules();
        const sent = [];
        vi.doMock("../../src/js/serial.js", () => ({
            serial: { connected: true, send: (data, cb) => (sent.push(data), cb?.({ bytesSent: 1 })) },
        }));
        const { default: MSP } = await import("../../src/js/msp.js");
        const warned = [];
        MSP.writeGuard = makeWriteGuard(MSPCodes);
        MSP.onWriteRefused = (name) => warned.push(name);
        expect(MSP.send_message(MSPCodes.MSP_SET_CF_SERIAL_CONFIG, [1, 2, 3])).toBe(false);
        expect(sent).toHaveLength(0);
        expect(warned).toEqual(["MSP_SET_CF_SERIAL_CONFIG"]);
        await expect(MSP.promise(MSPCodes.MSP_EEPROM_WRITE)).rejects.toThrow(/lecture seule/);
        expect(sent).toHaveLength(0);
        MSP.send_message(MSPCodes.MSP_STATUS_EX, false);
        expect(sent.length).toBeGreaterThan(0);
        // séquence de connexion : MSP_SET_RTC part, son rappel (finishOpen) viendra avec la réponse
        const before = sent.length;
        MSP.send_message(MSPCodes.MSP_SET_RTC, [0, 0, 0, 0, 0, 0], false, () => {});
        expect(sent.length).toBe(before + 1);
        expect(warned).toEqual(["MSP_SET_CF_SERIAL_CONFIG", "MSP_EEPROM_WRITE"]);
        MSP.writeGuard = null;
        MSP.callbacks_cleanup?.();
        vi.doUnmock("../../src/js/serial.js");
    });
});

// Essai TG-2612-E3 (05/12/2026) : connexion d'une carte à l'API 1.49 avec la garde active. Même chaîne que
// serial_backend.js (setArmingEnabled → setRtc → finishOpen) ; la carte répond à chaque requête envoyée.
describe("connexion avec la garde active (API 1.49)", () => {
    it("va jusqu'à finishOpen", { timeout: 60000 }, async () => {
        vi.resetModules();
        const sent = [];
        vi.doMock("../../src/js/serial.js", () => ({
            serial: { connected: true, send: (data, cb) => (sent.push(data), cb?.({ bytesSent: data.byteLength })) },
        }));
        const { default: MSP } = await import("../../src/js/msp.js");
        const { mspHelper } = await import("../../src/js/msp/MSPHelper.js");
        const { default: FC } = await import("../../src/js/fc.js");
        FC.CONFIG.armingDisabled = false;
        MSP.writeGuard = makeWriteGuard(MSPCodes);
        const finishOpen = vi.fn();
        const setRtc = () =>
            MSP.send_message(MSPCodes.MSP_SET_RTC, mspHelper.crunch(MSPCodes.MSP_SET_RTC), false, finishOpen);
        mspHelper.setArmingEnabled(false, false, setRtc);
        // réponse de la carte à chaque requête en attente, dans l'ordre
        for (let i = 0; i < 5 && MSP.callbacks.length > 0; i++) {
            const pending = MSP.callbacks.shift();
            clearTimeout(pending.timer);
            pending.callback?.();
        }
        expect(sent).toHaveLength(2);
        expect(finishOpen).toHaveBeenCalledTimes(1);
        MSP.writeGuard = null;
        vi.doUnmock("../../src/js/serial.js");
    });
});
