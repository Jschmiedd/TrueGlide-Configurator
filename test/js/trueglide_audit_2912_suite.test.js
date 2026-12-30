// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : audit du 29/12/2026 du lot f0737408..310f2f79 (points 2 à 11). Chaque test échoue sur 310f2f79.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30000 });
import { createPinia, setActivePinia } from "pinia";
import { useFlightControllerStore } from "../../src/stores/fc";

const saveResult = vi.hoisted(() => ({ value: { ok: true, error: null } }));
const cli = vi.hoisted(() => ({ replies: {} }));
vi.mock("../../src/composables/useMspCliSession", () => ({
    send: vi.fn(async (c) => cli.replies[c] ?? []),
    saveAndReconnect: vi.fn(async () => saveResult.value),
    isConnectionClosedError: () => false,
    isMspCliSupported: () => true,
    MIN_FC_VERSION_FOR_MSP_CLI: "4.5.4",
}));
const connection = vi.hoisted(() => ({ state: "CONNECTED" }));
vi.mock("../../src/js/connection_state", () => ({
    State: { CONNECTED: "CONNECTED", IDLE: "IDLE", FAILED: "FAILED" },
    getConnectionState: () => ({ state: connection.state }),
}));

describe("point 2 (défaut 11) : « save » refusé ou incertain", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        Object.assign(useFlightControllerStore().config, { uid: [1, 2, 3] });
        localStorage.clear();
        connection.state = "CONNECTED";
    });

    it("refusé par la carte (mot d'erreur) : pas incertain, pas de relecture en attente", async () => {
        const { saveAndVerify } = await import("../../src/js/trueglide/write_guard.js");
        saveResult.value = { ok: false, error: new Error("###ERROR IN save: NOT ALLOWED###") };
        const r = await saveAndVerify(["set p_roll = 45"], { commands: ["set p_roll = 50"], file: "f.txt" });
        expect(r).toMatchObject({ ok: false, reason: "save", uncertain: false });
        expect(localStorage.getItem("trueglide-relecture-en-attente") ?? "{}").not.toMatch(/p_roll/);
    });

    it("pas de réponse à temps : incertain, relecture gardée pour la prochaine connexion", async () => {
        const { saveAndVerify, runPendingVerification } = await import("../../src/js/trueglide/write_guard.js");
        saveResult.value = { ok: false, error: new Error("Timed out after 5000ms") };
        const r = await saveAndVerify(["set p_roll = 45"], { commands: ["set p_roll = 50"], file: "f.txt" });
        expect(r).toMatchObject({ ok: false, reason: "save", uncertain: true });
        const uid = "000000010000000200000003";
        const reread = await runPendingVerification(uid, { sendFn: async () => [] });
        expect(reread).not.toBeNull();
    });

    it("liaison qui ne se coupe pas après « save » : incertain aussi", async () => {
        const { saveAndVerify } = await import("../../src/js/trueglide/write_guard.js");
        saveResult.value = { ok: true, error: null };
        vi.useFakeTimers();
        try {
            const p = saveAndVerify(["set p_roll = 45"], { commands: ["set p_roll = 50"], file: "f.txt" });
            await vi.advanceTimersByTimeAsync(9000);
            expect(await p).toMatchObject({ ok: false, reason: "save", uncertain: true });
        } finally {
            vi.useRealTimers();
        }
    });

    it("les messages : refus = « rien n'a été enregistré » ; incertain = « ne volez pas », jamais « gardé ses réglages »", async () => {
        const fr = (await import("../../locales/fr/messages.json")).default;
        expect(fr.tfOfflineSendSaveUncertain.message).toMatch(/peut-être enregistré/);
        expect(fr.tfOfflineSendSaveUncertain.message).toMatch(/Ne volez pas/);
        expect(fr.tfOfflineSendSaveUncertain.message).not.toMatch(/gardé ses réglages/);
        expect(fr.tfSaveUncertain.message).toMatch(/Ne volez pas/);
    });
});

describe("point 3 (défaut 10) : PID de l'onglet PID avancé, valeurs par défaut de la carte, simplified_tuning", () => {
    it("MSP_SET_PID_ADVANCED : F et D max, PID par PID, avec leur valeur d'avant", async () => {
        const { pidAdvancedMspRisky } = await import("../../src/js/trueglide/write_guard.js");
        const bytes = new Array(60).fill(0);
        const put16 = (i, v) => {
            bytes[i] = v & 0xff;
            bytes[i + 1] = v >> 8;
        };
        put16(32, 130);
        put16(34, 125);
        put16(36, 120);
        bytes[39] = 40;
        bytes[40] = 50;
        bytes[41] = 0;
        const backup = ["# master", "profile 0", "set f_roll = 120"];
        expect(pidAdvancedMspRisky(bytes, backup, 0)).toEqual([
            { command: "set f_roll = 130 (onglet PID)", before: "set f_roll = 120" },
            { command: "set d_max_pitch = 50 (onglet PID)", before: "set d_max_pitch = 46 (valeur par défaut)" },
        ]);
        // F sur 2 octets : 300 (au-delà d'un octet) bien lu
        put16(32, 300);
        expect(pidAdvancedMspRisky(bytes, backup, 0)[0].command).toBe("set f_roll = 300 (onglet PID)");
    });
    it("le texte de la question liste aussi F (f_roll…) pour l'écriture d'onglet PID avancé", async () => {
        const { tabWriteBefore } = await import("../../src/js/trueglide/write_guard.js");
        expect(tabWriteBefore("MSP_SET_PID_ADVANCED", ["set f_roll = 90"])).toMatch(/f_roll = 90/);
    });
    it("PID absent de la sauvegarde : comparé au « dump all » de la carte, pas au défaut écrit dans le logiciel", async () => {
        const { riskyChanges } = await import("../../src/js/trueglide/write_guard.js");
        const dump = ["profile 0", "set p_pitch = 52", "profile 1", "set p_pitch = 60", "profile 0"];
        expect(riskyChanges(["set p_pitch = 52"], ["# master"], 0, dump)).toEqual([]);
        expect(riskyChanges(["set p_pitch = 47"], ["# master"], 0, dump)).toEqual([
            { command: "set p_pitch = 47", before: "set p_pitch = 52 (valeur par défaut, lue sur la carte)" },
        ]);
        expect(riskyChanges(["profile 1", "set p_pitch = 60"], ["# master"], 0, dump)).toEqual([]);
    });
    it("« simplified_tuning » refusé hors ligne (carte hors ligne et fichier carte)", async () => {
        const { forbiddenWrite } = await import("../../src/js/trueglide/offline/safety.js");
        const MSPCodes = (await import("../../src/js/msp/MSPCodes")).default;
        expect(forbiddenWrite([{ cli: "simplified_tuning apply" }], MSPCodes)).toEqual({
            cli: "simplified_tuning apply",
        });
        const { OfflineBoard, emptyRecording } = await import("../../src/js/trueglide/offline/board.js");
        const rec = emptyRecording();
        rec.cli["dump all"] = ["set p_roll = 45"];
        const b = new OfflineBoard(rec, MSPCodes);
        expect(b.cli("simplified_tuning apply").join(" ")).toMatch(/refusée hors ligne/);
        expect(rec.writes).toEqual([]);
    });
});

describe("point 6 (défaut 9) : lecture indispensable refusée par la carte", () => {
    it("« non gérée » : manquante, la récolte s'arrête ; lue : présente", async () => {
        const { missingHarvestReads, REQUIRED_READS } = await import("../../src/js/trueglide/offline/harvest.js");
        const MSPCodes = (await import("../../src/js/msp/MSPCodes")).default;
        const data = { msp: {}, unsupported: {} };
        for (const n of REQUIRED_READS) {
            data.msp[`${MSPCodes[n]}:`] = "00";
        }
        expect(missingHarvestReads(data, MSPCodes)).toEqual([]);
        delete data.msp[`${MSPCodes.MSP_PID}:`];
        data.unsupported[`${MSPCodes.MSP_PID}:`] = true;
        expect(missingHarvestReads(data, MSPCodes)).toEqual(["MSP_PID"]);
        // réponse gardée mais aussi marquée refusée : refusée
        data.msp[`${MSPCodes.MSP_PID}:`] = "00";
        expect(missingHarvestReads(data, MSPCodes)).toEqual(["MSP_PID"]);
    });
});

describe("point 7 (défaut 6) : osd_profile pas contrôlé", () => {
    it("refusé faute de contrôle connu de la réponse, même sans mot d'erreur", async () => {
        const { cliRefused, listingRefused } = await import("../../src/js/trueglide/studio_tab.js");
        const refused =
            cliRefused(["osd_profile 2"], "osd_profile 2") ?? (await listingRefused("osd_profile 2", async () => []));
        expect(refused).toBeTruthy();
        // profile reste contrôlé par sa réponse
        expect(cliRefused(["profile 1"], "profile 1")).toBeNull();
        expect(await listingRefused("profile 1", async () => [])).toBeNull();
    });
});

describe("point 8 (défaut 2) : relecture en attente gardée jusqu'à une relecture complète", () => {
    const uid = "0000000a0000000b0000000c";
    const diff = ["# version", "# master", "set p_roll = 50", "set i_roll = 80", "set d_roll = 30"];
    it("contrôle interrompu (lecture « get » coupée) : gardée ; complet : effacée", async () => {
        const { savePendingVerification, runPendingVerification } =
            await import("../../src/js/trueglide/write_guard.js");
        localStorage.clear();
        savePendingVerification({ uid, commands: ["set p_roll = 50"], backupLines: diff, file: "f.txt" });
        const cut = await runPendingVerification(uid, {
            sendFn: async (c) => {
                if (c === "diff all") {
                    return diff;
                }
                throw new Error("liaison coupée");
            },
        });
        // pas relue en entier (contrôle coupé) : jamais « tout est relu »
        expect(cut.verified === false || cut.unchecked > 0).toBe(true);
        const again = await runPendingVerification(uid, {
            sendFn: async (c) => (c === "diff all" ? diff : c === "get p_roll" ? ["p_roll = 50"] : []),
        });
        expect(again).toMatchObject({ verified: true });
        expect(await runPendingVerification(uid, { sendFn: async () => diff })).toBeNull();
    });
    it("relecture incomplète (écriture d'onglet pas relue) : gardée", async () => {
        const { savePendingVerification, runPendingVerification } =
            await import("../../src/js/trueglide/write_guard.js");
        localStorage.clear();
        savePendingVerification({
            uid,
            commands: [],
            backupLines: diff,
            file: "f.txt",
            tabExpected: { "112:": "0102" },
        });
        const r = await runPendingVerification(uid, { sendFn: async () => diff, readFn: async () => null });
        expect(r.verified).toBe(true);
        expect(r.unchecked).toBeGreaterThan(0);
        expect(
            await runPendingVerification(uid, { sendFn: async () => diff, readFn: async () => null }),
        ).not.toBeNull();
    });
});

describe("point 9 (défaut 8) : écriture d'onglet de profil et changement de profil, dans le même envoi (comme carte branchée)", () => {
    async function setup() {
        const MSPCodes = (await import("../../src/js/msp/MSPCodes")).default;
        const { OfflineBoard, emptyRecording, key, writeCodes } =
            await import("../../src/js/trueglide/offline/board.js");
        const { FrameReader } = await import("../../src/js/trueglide/offline/frames.js");
        const rec = emptyRecording();
        rec.carte = { profil: 0, profilRate: 0 };
        rec.msp[key(MSPCodes.MSP_PID, "")] = "2d5014";
        rec.cli["dump all"] = ["profile 0", "set p_roll = 45", "profile 1", "set p_roll = 45"];
        rec.cli["get profile"] = ["profile = 0", "Allowed range: 0 - 3"];
        const b = new OfflineBoard(rec, writeCodes(MSPCodes));
        const ask = (code, payload) => {
            const out = b.msp({ version: 1, code, payload: Uint8Array.from(payload) });
            const [m] = new FrameReader("response").feed(out.reply);
            return { error: m.error, event: out.event };
        };
        return { MSPCodes, rec, b, ask };
    }
    it("PID écrits par l'onglet après « profile 1 » : gardés, dans ce profil", async () => {
        const { MSPCodes, rec, b, ask } = await setup();
        b.cli("profile 1");
        expect(ask(MSPCodes.MSP_SET_PID, [50, 80, 20]).error).toBe(false);
        expect(rec.writes).toEqual([{ cli: "profile 1" }, { code: MSPCodes.MSP_SET_PID, payload: "325014" }]);
    });
    it("changement de profil (CLI) après des PID écrits par l'onglet : gardé, dans l'ordre", async () => {
        const { MSPCodes, rec, b, ask } = await setup();
        expect(ask(MSPCodes.MSP_SET_PID, [50, 80, 20]).error).toBe(false);
        expect(b.cli("profile 1")[0]).toBe("# profile 1");
        expect(rec.writes.map((w) => w.cli ?? w.code)).toEqual([MSPCodes.MSP_SET_PID, "profile 1"]);
    });
});

describe("point 10 (D8) : changements ESC préparés d'anciennes fiches sans fcUid", () => {
    it("comptés comme « inconnus » (accord à part), jamais oubliés", async () => {
        const { escLegacyPendingCount } = await import("../../src/js/trueglide/offline/esc_link.js");
        const memory = (v) => ({ getItem: () => JSON.stringify(v) });
        const prepared = {
            escs: [
                { index: 0, settings: {} },
                { index: 1, settings: {} },
            ],
        };
        expect(
            escLegacyPendingCount(
                memory([{ uid: "025a003f", prepared }, { uid: "x", fcUid: "f", prepared }, { uid: "y" }]),
            ),
        ).toBe(2);
        expect(escLegacyPendingCount(memory([{ uid: "x", fcUid: "f", prepared }]))).toBe(0);
        expect(escLegacyPendingCount({ getItem: () => "{pas du json" })).toBe(0);
        const fr = (await import("../../locales/fr/messages.json")).default;
        expect(fr.tfOfflineEscLegacyConfirm.message).toMatch(/Envoyer quand même/);
    });
});

describe("relecture de ed035187 : curseurs du réglage simplifié", () => {
    it("MSP_SET_SIMPLIFIED_TUNING : refusé sans les PID de la récolte ; permis à l'envoi", async () => {
        const MSPCodes = (await import("../../src/js/msp/MSPCodes")).default;
        const { OfflineBoard, emptyRecording, writeCodes } = await import("../../src/js/trueglide/offline/board.js");
        const { FrameReader } = await import("../../src/js/trueglide/offline/frames.js");
        const { forbiddenWrite } = await import("../../src/js/trueglide/offline/safety.js");
        const rec = emptyRecording();
        rec.msp[`${MSPCodes.MSP_SIMPLIFIED_TUNING}:`] = "00".repeat(53);
        const b = new OfflineBoard(rec, writeCodes(MSPCodes));
        // un curseur changé (multiplicateur général, octet 1)
        const changed = new Uint8Array(53);
        changed[1] = 120;
        const out = b.msp({ version: 1, code: MSPCodes.MSP_SET_SIMPLIFIED_TUNING, payload: changed });
        const [m] = new FrameReader("response").feed(out.reply);
        // récolte sans les PID : les curseurs ne peuvent pas être calculés, rien n'est gardé
        expect(m.error).toBe(true);
        expect(rec.writes).toEqual([]);
        // lot final (30/12) : avec une récolte complète, les curseurs sont gardés (trueglide_accord_cli_onglets) et partent
        const garde = { code: MSPCodes.MSP_SET_SIMPLIFIED_TUNING, payload: "00" };
        expect(forbiddenWrite([garde], MSPCodes)).toBeNull();
    });
});

describe("relecture de ed035187 : défaut 9, chaque lecture d'onglet a sa réponse", () => {
    it("lecture demandée sans réponse ni refus : signalée ; réponse ou refus : non ; écritures ignorées", async () => {
        const MSPCodes = (await import("../../src/js/msp/MSPCodes")).default;
        const { Recorder } = await import("../../src/js/trueglide/offline/board.js");
        const { encodeResponse } = await import("../../src/js/trueglide/offline/frames.js");
        // demande MSP v1 : « $M< », taille, code, données, somme XOR
        const encodeRequest = (_v, code, payload) => {
            let x = payload.length ^ code;
            for (const o of payload) {
                x ^= o;
            }
            return Uint8Array.from([0x24, 0x4d, 0x3c, payload.length, code, ...payload, x]);
        };
        const { unansweredReads } = await import("../../src/js/trueglide/offline/harvest.js");
        const r = new Recorder();
        const ask = (code, payload = []) => r.sent(encodeRequest(1, code, Uint8Array.from(payload)));
        const answer = (code, payload = [1], error = false) =>
            r.received(encodeResponse(1, code, Uint8Array.from(payload), error));
        ask(MSPCodes.MSP_GPS_CONFIG);
        ask(MSPCodes.MSP_VTX_CONFIG);
        ask(MSPCodes.MSP_LED_COLORS);
        ask(MSPCodes.MSP_SET_PID, [1, 2, 3]);
        answer(MSPCodes.MSP_VTX_CONFIG);
        answer(MSPCodes.MSP_LED_COLORS, [], true);
        expect(unansweredReads(r, MSPCodes)).toEqual(["MSP_GPS_CONFIG"]);
        answer(MSPCodes.MSP_GPS_CONFIG);
        expect(unansweredReads(r, MSPCodes)).toEqual([]);
    });
});
