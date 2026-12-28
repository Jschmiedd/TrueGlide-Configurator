// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : écritures d'onglet relues après l'enregistrement (audit du protocole hors ligne, 28/12/2026).
import { describe, expect, it } from "vitest";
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
});
