// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Carte à l'API MSP plus récente que ce logiciel (connue : 1.49, Betaflight 2026.12) : lecture seule
// (essai TG-2612-E1, repris le 12/12/2026 pour la base 2026.12).
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MSP from "../../src/js/msp";
import { serial } from "../../src/js/serial";
import MspHelper from "../../src/js/msp/MSPHelper";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { MspCancelledError } from "../../src/js/msp/mspErrors";
import { API_VERSION_MAX_SUPPORTED } from "../../src/js/data_storage";
import { useConnectionStore } from "../../src/stores/connection";
import { useFlightControllerStore } from "../../src/stores/fc";
import {
    ALWAYS_ALLOWED,
    NOT_CODES,
    PAYLOAD_WRITE_NAMES,
    READ_NAMES,
    apiTooNew,
    codeNames,
    isBlockedWriteName,
    makeWriteGuard,
} from "../../src/js/trueglide/api_guard";

const text = (s: string) => Array.from(new TextEncoder().encode(s));

describe("API trop récente : lecture seule", () => {
    it("1.50 est trop récent pour ce logiciel (1.49 connue) ; 1.49 et 1.48 ne le sont pas", () => {
        expect(API_VERSION_MAX_SUPPORTED).toBe("1.49.0");
        expect(apiTooNew("1.50.0", API_VERSION_MAX_SUPPORTED)).toBe(true);
        expect(apiTooNew("1.49.0", API_VERSION_MAX_SUPPORTED)).toBe(false);
        expect(apiTooNew("1.48.0", API_VERSION_MAX_SUPPORTED)).toBe(false);
        expect(apiTooNew("0.0.0x", API_VERSION_MAX_SUPPORTED)).toBe(false);
    });

    it("les écritures sont refusées (ports, réglages, enregistrement), pas les lectures ni le redémarrage", () => {
        const guard = makeWriteGuard(MSPCodes);
        expect(guard(MSPCodes.MSP_SET_CF_SERIAL_CONFIG)).toBe("MSP_SET_CF_SERIAL_CONFIG");
        expect(guard(MSPCodes.MSP_EEPROM_WRITE)).toBe("MSP_EEPROM_WRITE");
        expect(guard(MSPCodes.MSP_SET_PID)).toBe("MSP_SET_PID");
        expect(guard(MSPCodes.MSP_SELECT_SETTING)).toBe("MSP_SELECT_SETTING");
        expect(guard(MSPCodes.MSP2_COMMON_SET_SERIAL_CONFIG)).toBe("MSP2_COMMON_SET_SERIAL_CONFIG");
        expect(guard(MSPCodes.MSP_CF_SERIAL_CONFIG)).toBe(null);
        expect(guard(MSPCodes.MSP_STATUS_EX)).toBe(null);
        expect(guard(MSPCodes.MSP_REBOOT)).toBe(null);
    });

    it("connexion : l'horloge et l'interdiction d'armer passent (essai TG-2612-E3, connexion bloquée)", () => {
        const guard = makeWriteGuard(MSPCodes);
        expect(guard(MSPCodes.MSP_SET_RTC)).toBe(null);
        expect(guard(MSPCodes.MSP_SET_ARMING_DISABLED)).toBe(null);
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
            "MSP_DISPLAYPORT",
            "MSP_COPY_PROFILE",
        ] as const) {
            expect(guard(MSPCodes[name])).toBe(name);
        }
    });

    it("codes de 2026.12 qui changent la carte : bloqués (moteurs, radio, passthrough ESC, aile)", () => {
        const guard = makeWriteGuard(MSPCodes);
        for (const name of [
            "MSP_SET_MOTOR",
            "MSP_SET_RAW_RC",
            "MSP_SET_PASSTHROUGH",
            "MSP_SET_WING",
            "MSP_SET_RESET_CURR_PID",
            "MSP_SET_OSD_CANVAS",
        ] as const) {
            expect(guard(MSPCodes[name])).toBe(name);
        }
    });

    it("MSP2_CLI_SETTING : lire un réglage passe, l'écrire (« nom = valeur ») est refusé", () => {
        const guard = makeWriteGuard(MSPCodes);
        expect(guard(MSPCodes.MSP2_CLI_SETTING, text("motor_poles"))).toBe(null);
        expect(guard(MSPCodes.MSP2_CLI_SETTING, text("motor_poles = 12"))).toBe("MSP2_CLI_SETTING");
        expect(guard(MSPCodes.MSP2_CLI_SETTING, new Uint8Array(text("motor_poles=12")))).toBe("MSP2_CLI_SETTING");
        expect(guard(MSPCodes.MSP2_CLI_SETTING_INFO, text("motor_poles"))).toBe(null);
    });

    it("chaque code de MSPCodes est classé : lecture, écriture bloquée, toujours permis, ou pas un code", () => {
        const names = codeNames(MSPCodes);
        // le chemin inverse de l'énumération (numéro → nom) n'est pas compté comme un code
        expect(names).toContain("MSP_API_VERSION");
        expect(names).not.toContain("1");
        const unclassified = names.filter(
            (name) =>
                !READ_NAMES.includes(name) &&
                !isBlockedWriteName(name) &&
                !PAYLOAD_WRITE_NAMES.includes(name) &&
                !ALWAYS_ALLOWED.includes(name) &&
                !NOT_CODES.includes(name),
        );
        expect(unclassified).toEqual([]);
        // aucune lecture déclarée n'est en même temps une écriture
        expect(READ_NAMES.filter(isBlockedWriteName)).toEqual([]);
        // chaque nom déclaré existe encore
        for (const list of [READ_NAMES, ALWAYS_ALLOWED, PAYLOAD_WRITE_NAMES]) {
            expect(list.filter((n) => !names.includes(n))).toEqual([]);
        }
    });
});

function setProtocolConnected(connected: boolean) {
    (serial as unknown as { _protocol: { connected: boolean } | null })._protocol = connected ? { connected } : null;
}

describe("MSP avec la garde", () => {
    let sent: number;

    beforeEach(() => {
        sent = 0;
        vi.useFakeTimers();
        vi.spyOn(serial, "send").mockImplementation(async () => {
            sent++;
            return { bytesSent: 1 };
        });
        setProtocolConnected(true);
        useConnectionStore().virtualMode = false;
        MSP.callbacks = [];
        MSP.parked.clear();
        MSP.writeGuard = makeWriteGuard(MSPCodes);
    });

    afterEach(() => {
        MSP.writeGuard = null;
        MSP.onWriteRefused = null;
        MSP.callbacks_cleanup();
        MSP.parked.clear();
        setProtocolConnected(false);
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it("une écriture refusée n'est pas envoyée et l'écran est averti ; une lecture part", async () => {
        const warned: string[] = [];
        MSP.onWriteRefused = (name) => warned.push(name);
        expect(MSP.send_message(MSPCodes.MSP_SET_CF_SERIAL_CONFIG, [1, 2, 3])).toBe(false);
        expect(sent).toBe(0);
        expect(warned).toEqual(["MSP_SET_CF_SERIAL_CONFIG"]);

        const refusal = MSP.promise(MSPCodes.MSP_EEPROM_WRITE);
        await expect(refusal).rejects.toBeInstanceOf(MspCancelledError);
        await expect(refusal).rejects.toMatchObject({ reason: "api", message: /lecture seule/ });
        expect(sent).toBe(0);

        MSP.send_message(MSPCodes.MSP_STATUS_EX, false);
        expect(sent).toBe(1);
        // séquence de connexion : MSP_SET_RTC part, son rappel (finishOpen) viendra avec la réponse
        MSP.send_message(MSPCodes.MSP_SET_RTC, [0, 0, 0, 0, 0, 0], false, () => {});
        expect(sent).toBe(2);
        expect(warned).toEqual(["MSP_SET_CF_SERIAL_CONFIG", "MSP_EEPROM_WRITE"]);
    });

    // Essai TG-2612-E3 (05/12/2026) : connexion d'une carte à l'API trop récente avec la garde active. Même chaîne
    // que serial_backend (disableArming → setRtc → finishOpen) ; la carte répond à chaque requête envoyée.
    it("la connexion va jusqu'à finishOpen", () => {
        const mspHelper = new MspHelper();
        useFlightControllerStore().config.armingDisabled = false;
        useFlightControllerStore().config.runawayTakeoffPreventionDisabled = false;
        const finishOpen = vi.fn();
        const setRtc = () =>
            MSP.send_message(MSPCodes.MSP_SET_RTC, mspHelper.crunch(MSPCodes.MSP_SET_RTC), false, finishOpen);
        mspHelper.disableArming(setRtc);
        for (let i = 0; i < 5 && MSP.callbacks.length > 0; i++) {
            const pending = MSP.callbacks.shift()!;
            clearTimeout(pending.timer ?? undefined);
            (pending.callback as (() => void) | undefined)?.();
        }
        expect(sent).toBe(2);
        expect(finishOpen).toHaveBeenCalledTimes(1);
    });
});

describe("serial_backend : la garde est posée à la connexion", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../../src/js/serial_backend.ts"), "utf8");

    it("juste après le contrôle de validité de la version, avant API_VERSION_ACCEPTED", () => {
        const valid = src.indexOf("!semver.valid(fcStore.config.apiVersion)");
        const guard = src.indexOf("apiTooNew(fcStore.config.apiVersion, API_VERSION_MAX_SUPPORTED)");
        const accepted = src.indexOf("semver.gte(fcStore.config.apiVersion, API_VERSION_ACCEPTED)");
        expect(valid).toBeGreaterThan(0);
        expect(guard).toBeGreaterThan(valid);
        expect(accepted).toBeGreaterThan(guard);
        // carte connue : garde retirée (une carte trop récente branchée avant ne la laisse pas en place)
        expect(src.slice(guard, accepted)).toContain("MSP.writeGuard = null");
    });

    it("avertissement limité à une fenêtre toutes les 10 s", () => {
        expect(src).toMatch(/Date\.now\(\) - apiWarnedAt > 10000/);
    });
});
