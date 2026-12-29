// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : écritures d'onglet relues après l'enregistrement (audit du protocole hors ligne, 28/12/2026).
import { describe, expect, it, vi } from "vitest";

// ces tests importent useCli ou MSPHelper (gros modules) : plus de temps au premier import (audit A4)
vi.setConfig({ testTimeout: 30000 });
import MSPCodes from "../../src/js/msp/MSPCodes";
import { checkTabReread, prepareTabReread, readKeysOf } from "../../src/js/trueglide/offline/tab_reread.js";
import { hex } from "../../src/js/trueglide/offline/frames.js";

const FS = MSPCodes.MSP_FAILSAFE_CONFIG;
const harvested = { [`${FS}:`]: "0a00e803000000000000" };

describe("relecture des écritures d'onglet", () => {
    it("lecture changée par une écriture : trouvée", () => {
        expect(readKeysOf(MSPCodes.MSP_SET_FAILSAFE_CONFIG, [20, 0], MSPCodes, harvested)).toEqual([`${FS}:`]);
        // MSP_SET_MODE_RANGE (traitement à part) : les deux lectures des modes
        const keys = readKeysOf(MSPCodes.MSP_SET_MODE_RANGE, [0, 1, 0, 10, 20, 0, 0], MSPCodes, {});
        expect(keys).toEqual(
            expect.arrayContaining([`${MSPCodes.MSP_MODE_RANGES}:`, `${MSPCodes.MSP_MODE_RANGES_EXTRA}:`]),
        );
    });

    it("réponse attendue = lecture de la vraie carte avant l'envoi + l'écriture ; tout en place : 0 écart", async () => {
        const real = { [`${FS}:`]: "0b00e903000000000000" };
        const read = async (code, param) => real[`${code}:${param}`] ?? null;
        const writes = [{ code: MSPCodes.MSP_SET_FAILSAFE_CONFIG, payload: hex([20, 0]) }];
        const plan = await prepareTabReread(writes, MSPCodes, harvested, read);
        expect(plan).toMatchObject({ total: 1, unchecked: 0 });
        // seuls les octets écrits changent ; le reste vient de la vraie carte (e9), pas de la récolte (e8)
        expect(plan.expected[`${FS}:`]).toBe("1400e903000000000000");
        real[`${FS}:`] = "1400e903000000000000";
        expect(await checkTabReread(plan.expected, MSPCodes, read)).toEqual({
            checked: 1,
            mismatches: [],
            unchecked: 0,
        });
    });

    it("relu différent : un écart, avec le nom de la lecture et l'octet", async () => {
        const real = { [`${FS}:`]: "0b00e803000000000000" };
        const read = async (code, param) => real[`${code}:${param}`] ?? null;
        const plan = await prepareTabReread(
            [{ code: MSPCodes.MSP_SET_FAILSAFE_CONFIG, payload: hex([20, 0]) }],
            MSPCodes,
            harvested,
            read,
        );
        const r = await checkTabReread(plan.expected, MSPCodes, read);
        expect(r.checked).toBe(1);
        expect(r.mismatches).toEqual(["MSP_FAILSAFE_CONFIG : octet 0 envoyé 20, relu 11"]);
    });

    it("relecture impossible (avant ou après) : « non relue », jamais « OK »", async () => {
        const writes = [{ code: MSPCodes.MSP_SET_FAILSAFE_CONFIG, payload: hex([20, 0]) }];
        const none = await prepareTabReread(writes, MSPCodes, harvested, async () => {
            throw new Error("coupé");
        });
        expect(none).toMatchObject({ total: 1, unchecked: 1, expected: {} });
        const after = await checkTabReread({ [`${FS}:`]: "14" }, MSPCodes, async () => null);
        expect(after).toEqual({ checked: 0, mismatches: [], unchecked: 1 });
    });

    it("changement de profil dans l'envoi : écriture d'un profil (PID) non relue", async () => {
        const read = async () => "00".repeat(30);
        const writes = [{ cli: "profile 1" }, { code: MSPCodes.MSP_SET_PID, payload: hex([50, 60, 20]) }];
        const plan = await prepareTabReread(writes, MSPCodes, { [`${MSPCodes.MSP_PID}:`]: "00".repeat(30) }, read);
        expect(plan).toMatchObject({ total: 1, unchecked: 1, expected: {} });
    });

    it("écriture sans lecture connue : non relue", async () => {
        const names = { ...MSPCodes, MSP_SET_SANS_LECTURE: 9999 };
        const plan = await prepareTabReread([{ code: 9999, payload: "00" }], names, {}, async () => "00");
        expect(plan).toMatchObject({ total: 1, unchecked: 1 });
    });
    it("écriture qui change deux lectures, dont une illisible : non relue", async () => {
        const MR = MSPCodes.MSP_MODE_RANGES;
        const read = async (code) => (code === MR ? "00".repeat(80) : null);
        const plan = await prepareTabReread(
            [{ code: MSPCodes.MSP_SET_MODE_RANGE, payload: hex([0, 1, 0, 10, 20, 0, 0]) }],
            MSPCodes,
            {},
            read,
        );
        expect(plan).toMatchObject({ total: 1, unchecked: 1, expected: {} });
    });
    it("17 : changements d'onglet montrés champ par champ (décodeurs du logiciel), sinon octet par octet", async () => {
        // importés d'abord : à l'import, certains modules choisissent leur propre Pinia
        const { decodeIsolated } = await import("../../src/js/msp/MSPHelper");
        const { describeTabChanges } = await import("../../src/js/trueglide/offline/tab_reread.js");
        const { useFlightControllerStore } = await import("../../src/stores/fc");
        useFlightControllerStore().config.apiVersion = "1.49.0";
        const plan = {
            before: { [`${FS}:`]: "0a00e8030000000000", "9999:": "0102" },
            expected: { [`${FS}:`]: "1400e8030000000000", "9999:": "0103" },
        };
        const lines = describeTabChanges(plan, { ...MSPCodes, MSP_INCONNU: 9999 }, decodeIsolated);
        expect(lines).toEqual([
            "MSP_FAILSAFE_CONFIG : failsafeConfig.failsafe_delay 10 → 20",
            "MSP_INCONNU : octet 1 2 → 3",
        ]);
        // l'état de la carte branchée n'a pas changé
        expect(useFlightControllerStore().failsafeConfig.failsafe_delay).not.toBe(20);
        // lecture pas lue avant l'envoi : rien à montrer (pas de « ? → … »)
        expect(describeTabChanges({ before: {}, expected: { [`${FS}:`]: "14" } }, MSPCodes, decodeIsolated)).toEqual(
            [],
        );
        // décodage selon la version d'API de la carte branchée (motor_kv seulement à partir de 1.49)
        const MC = MSPCodes.MSP_MOTOR_CONFIG;
        const motor = {
            before: { [`${MC}:`]: "0000d007e80304000000b004" },
            expected: { [`${MC}:`]: "0000d007e80304000000b104" },
        };
        expect(describeTabChanges(motor, MSPCodes, decodeIsolated)).toEqual([
            "MSP_MOTOR_CONFIG : motorConfig.motor_kv 1200 → 1201",
        ]);
    });
});
