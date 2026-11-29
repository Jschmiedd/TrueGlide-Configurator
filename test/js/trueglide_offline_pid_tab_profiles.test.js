// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Carte hors ligne : changement de profil dans l'onglet « Réglages de PID » (29/11/2026).
import { describe, expect, it } from "vitest";
import MSPCodes from "../../src/js/msp/MSPCodes.js";
import { OfflineBoard, emptyRecording, key, writeCodes } from "../../src/js/trueglide/offline/board.js";
import { FrameReader, hex } from "../../src/js/trueglide/offline/frames.js";
import { harvestProfiles, profileKeys } from "../../src/js/trueglide/offline/profile_harvest.js";
import { restoreCommands } from "../../src/js/trueglide/offline/profiles.js";
import { forbiddenWrite } from "../../src/js/trueglide/offline/safety.js";

const C = MSPCodes;
const PID_ACTIVE = "2d5000"; // p_roll 45 …
const PID_P2 = "325000"; // p_roll 50 …
const RC_ACTIVE = "07";
const RC_R3 = "09";
const STATUS_EX = "7c0000000000000000000000000600000000";

function recording() {
    const rec = emptyRecording();
    rec.carte = { profil: 0, profilRate: 0 };
    rec.msp[key(C.MSP_PID, "")] = PID_ACTIVE;
    rec.msp[key(C.MSP_RC_TUNING, "")] = RC_ACTIVE;
    rec.msp[key(C.MSP_STATUS_EX, "")] = STATUS_EX;
    rec.msp[key(C.MSP_STATUS, "")] = STATUS_EX.slice(0, 22);
    rec.profils = {
        nb: { pid: 6, rate: 6 },
        pid: { 1: {}, 2: { [key(C.MSP_PID, "")]: PID_P2 }, 3: {}, 4: {}, 5: {} },
        rate: { 1: {}, 2: {}, 3: { [key(C.MSP_RC_TUNING, "")]: RC_R3 }, 4: {}, 5: {} },
    };
    return rec;
}

const board = (rec) => new OfflineBoard(rec, writeCodes(MSPCodes));

// envoie une demande MSP v1 à la carte hors ligne, rend { payload, error }
function ask(b, code, payload = []) {
    const { reply } = b.msp({ version: 1, code, payload: Uint8Array.from(payload) });
    const [m] = new FrameReader("response").feed(reply);
    return { payload: hex(m.payload), error: m.error };
}

describe("Carte hors ligne : profils dans l'onglet Réglages de PID", () => {
    it("choisir le profil PID 2 affiche ses valeurs récoltées, et le garde pour l'envoi", () => {
        const rec = recording();
        const b = board(rec);
        expect(ask(b, C.MSP_PID).payload).toBe(PID_ACTIVE);
        expect(ask(b, C.MSP_SELECT_SETTING, [2]).error).toBe(false);
        expect(ask(b, C.MSP_PID).payload).toBe(PID_P2);
        // l'état de la carte dit « profil 2 » (sinon l'onglet revient tout seul au profil actif)
        expect(ask(b, C.MSP_STATUS_EX).payload.slice(20, 22)).toBe("02");
        expect(ask(b, C.MSP_STATUS).payload.slice(20, 22)).toBe("02");
        expect(rec.writes).toEqual([{ cli: "profile 2" }]);
    });

    it("profil de rates 3 (bit 128), indépendant du profil PID", () => {
        const rec = recording();
        const b = board(rec);
        ask(b, C.MSP_SELECT_SETTING, [3 | 128]);
        expect(ask(b, C.MSP_RC_TUNING).payload).toBe(RC_R3);
        expect(ask(b, C.MSP_PID).payload).toBe(PID_ACTIVE);
        expect(ask(b, C.MSP_STATUS_EX).payload.slice(28, 30)).toBe("03");
        expect(rec.writes).toEqual([{ cli: "rateprofile 3" }]);
    });

    it("une écriture sur le profil 2 change le profil 2, pas le profil actif", () => {
        const rec = recording();
        const b = board(rec);
        ask(b, C.MSP_SELECT_SETTING, [2]);
        expect(ask(b, C.MSP_SET_PID, [55, 0x50, 0]).error).toBe(false);
        expect(ask(b, C.MSP_PID).payload).toBe("375000");
        ask(b, C.MSP_SELECT_SETTING, [0]);
        expect(ask(b, C.MSP_PID).payload).toBe(PID_ACTIVE);
        expect(rec.writes.map((w) => w.cli ?? w.code)).toEqual(["profile 2", C.MSP_SET_PID, "profile 0"]);
        // l'envoi : dans l'ordre, puis retour aux profils actifs ; aucun MSP_SELECT_SETTING (interdit à l'envoi)
        const all = [...rec.writes, ...restoreCommands(rec, rec.writes)];
        expect(forbiddenWrite(all, MSPCodes)).toBeFalsy();
        expect(all.at(-1)).toEqual({ cli: "profile 0" });
    });

    it("refusé : profil inexistant, ou récolte sans les autres profils (ancienne récolte)", () => {
        const rec = recording();
        expect(ask(board(rec), C.MSP_SELECT_SETTING, [6]).error).toBe(true);
        delete rec.profils;
        expect(ask(board(rec), C.MSP_SELECT_SETTING, [2]).error).toBe(true);
        expect(rec.writes).toEqual([]);
    });

    it("copie et remise à zéro d'un profil restent refusées", () => {
        const b = board(recording());
        expect(ask(b, C.MSP_COPY_PROFILE, [0, 0, 1]).error).toBe(true);
        expect(ask(b, C.MSP_SET_RESET_CURR_PID).error).toBe(true);
    });
});

describe("Récolte des profils non actifs", () => {
    it("lit chaque profil puis remet les profils actifs, même après une erreur", async () => {
        const rec = recording();
        const selected = [];
        const io = {
            select: async (v) => selected.push(v),
            read: async (code) => (code === C.MSP_PID ? `pid${selected.at(-1)}` : `rc${selected.at(-1)}`),
        };
        const out = await harvestProfiles({
            msp: rec.msp,
            names: MSPCodes,
            active: { pid: 1, rate: 0 },
            counts: { pid: 3, rate: 2 },
            io,
        });
        expect(Object.keys(out.pid)).toEqual(["0", "2"]);
        expect(out.pid[2][key(C.MSP_PID, "")]).toBe("pid2");
        expect(out.rate[1][key(C.MSP_RC_TUNING, "")]).toBe(`rc${1 | 128}`);
        expect(selected.slice(-2)).toEqual([1, 0 | 128]);

        const after = [];
        const failing = {
            select: async (v) => after.push(v),
            read: async () => {
                throw new Error("coupure");
            },
        };
        await expect(
            harvestProfiles({
                msp: rec.msp,
                names: MSPCodes,
                active: { pid: 1, rate: 2 },
                counts: { pid: 3, rate: 3 },
                io: failing,
            }),
        ).rejects.toThrow("coupure");
        expect(after.slice(-2)).toEqual([1, 2 | 128]);
    });

    it("seules les lectures qui dépendent du profil sont relues", () => {
        const rec = recording();
        rec.msp[key(C.MSP2_GET_TEXT, "03")] = "00";
        rec.msp[key(C.MSP2_GET_TEXT, "02")] = "00";
        expect(profileKeys(rec.msp, MSPCodes, "pid").sort()).toEqual(
            [key(C.MSP_PID, ""), key(C.MSP2_GET_TEXT, "03")].sort(),
        );
        expect(profileKeys(rec.msp, MSPCodes, "rate")).toEqual([key(C.MSP_RC_TUNING, "")]);
    });
});

describe("Audit 3989d1b : PID forts par profil, filtres communs à tous les profils", async () => {
    const { pidMspRisky, riskyChanges } = await import("../../src/js/trueglide/write_guard.js");
    const { shareCommonBytes } = await import("../../src/js/trueglide/offline/profile_harvest.js");
    // sauvegarde de la vraie carte : profil actif P = 45 (défaut), profil 2 P = 100
    const backup = [
        "profile 0",
        "profile 1",
        "profile 2",
        "set p_roll = 100",
        "profile 3",
        "rateprofile 0",
        "profile 0",
    ];

    it("CLI : après « profile 2 », P = 110 est comparé au P du profil 2 (pas d'alerte), P = 200 alerte", () => {
        expect(riskyChanges(["profile 2", "set p_roll = 110"], backup, 0)).toEqual([]);
        expect(riskyChanges(["profile 2", "set p_roll = 200"], backup, 0)).toHaveLength(1);
        // sur le profil actif (45), 110 est un grand écart : alerte
        expect(riskyChanges(["set p_roll = 110"], backup, 0)).toHaveLength(1);
        // profil actif lu dans la sauvegarde quand il n'est pas donné
        expect(riskyChanges(["profile 2", "set p_roll = 110"], backup)).toEqual([]);
    });

    it("onglet PID (MSP_SET_PID) : comparé au profil de l'écriture", () => {
        const pid = (p) => [p, 80, 30, 47, 84, 34, 45, 80, 0];
        expect(pidMspRisky(pid(110), backup, 2)).toEqual([]);
        expect(pidMspRisky(pid(200), backup, 2)).toHaveLength(1);
        expect(pidMspRisky(pid(110), backup, 0)).toHaveLength(1);
    });

    it("filtre gyro changé sur le profil 2 : vu aussi sur le profil actif ; le filtre D-term reste propre au profil", () => {
        const rec = recording();
        const k = key(C.MSP_FILTER_CONFIG, "");
        // octet 0 : filtre gyro (commun) ; octets 1-2 : filtre D-term (profil)
        rec.msp[k] = `64` + `9600${  "00".repeat(46)}`;
        rec.profils.pid[2][k] = `64` + `c800${  "00".repeat(46)}`;
        const b = board(rec);
        ask(b, C.MSP_SELECT_SETTING, [2]);
        const written = `78` + `c800${  "00".repeat(46)}`;
        expect(
            ask(
                b,
                C.MSP_SET_FILTER_CONFIG,
                written.match(/../g).map((x) => parseInt(x, 16)),
            ).error,
        ).toBe(false);
        expect(ask(b, C.MSP_FILTER_CONFIG).payload.slice(0, 6)).toBe("78c800");
        ask(b, C.MSP_SELECT_SETTING, [0]);
        // gyro 0x78 partout, D-term du profil actif inchangé (0x96)
        expect(ask(b, C.MSP_FILTER_CONFIG).payload.slice(0, 6)).toBe("789600");
        // puis une écriture des filtres sur le profil actif ne remet pas l'ancien gyro dans le profil 2
        ask(
            b,
            C.MSP_SET_FILTER_CONFIG,
            (`82` + `9600${  "00".repeat(46)}`).match(/../g).map((x) => parseInt(x, 16)),
        );
        ask(b, C.MSP_SELECT_SETTING, [2]);
        expect(ask(b, C.MSP_FILTER_CONFIG).payload.slice(0, 6)).toBe("82c800");
        expect(typeof shareCommonBytes).toBe("function");
    });
});
