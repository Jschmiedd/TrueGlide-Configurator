// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : défauts relevés le 29/12/2026 sur e30f3552 (auditeur et DÉVELOPPEMENT), un bloc par défaut.
import { describe, expect, it, vi } from "vitest";

// certains tests importent write_guard (gros module) : plus de temps au premier import
vi.setConfig({ testTimeout: 30000 });
import MSPCodes from "../../src/js/msp/MSPCodes";
import { forbiddenWrite } from "../../src/js/trueglide/offline/safety.js";
import { isSettingCommand } from "../../src/js/trueglide/cli_safety.js";

describe("13 : étalonnages et compteurs de vol jamais gardés ni envoyés", () => {
    const lines = [
        "set acc_calibration = 10,20,30,1",
        "set mag_calibration = 1,2,3",
        "set gyro_calibration_duration = 125",
        "set stats_total_flights = 999",
        "SET Stats_Total_Time_S = 1",
    ];
    it("refusés comme commande de réglage (CLI hors ligne, Studio)", () => {
        for (const l of lines) {
            expect(isSettingCommand(l), l).toBe(false);
        }
        expect(isSettingCommand("set p_roll = 50")).toBe(true);
    });
    it("refusés dans les changements préparés (fichier carte, envoi)", () => {
        for (const l of lines) {
            expect(forbiddenWrite([{ cli: "set p_roll = 50" }, { cli: l }], MSPCodes), l).toEqual({ cli: l });
        }
    });
    it("tapés dans le CLI hors ligne : rien n'est gardé", async () => {
        const { OfflineBoard, writeCodes } = await import("../../src/js/trueglide/offline/board.js");
        const rec = {
            carte: {},
            msp: {},
            unsupported: {},
            cli: { "dump all": ["set acc_calibration = 0,0,0,0", "set p_roll = 45"] },
            writes: [],
        };
        const board = new OfflineBoard(rec, writeCodes(MSPCodes));
        expect(board.cli("set acc_calibration = 10,20,30,1").join(" ")).toMatch(/refusée/);
        expect(rec.writes).toEqual([]);
    });
});

describe("3 : relecture en attente par carte, écritures d'onglet comprises", () => {
    const memoire = () => {
        const m = new Map();
        return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
    };
    const backup = ["board_name X", "set p_roll = 45"];
    it("une relecture par carte : la 2e carte n'efface pas la 1re", async () => {
        const { runPendingVerification, savePendingVerification } =
            await import("../../src/js/trueglide/write_guard.js");
        const storage = memoire();
        savePendingVerification(
            { uid: "AAA", commands: ["set p_roll = 50"], backupLines: backup, file: "a.txt" },
            storage,
        );
        savePendingVerification(
            { uid: "BBB", commands: ["set p_roll = 60"], backupLines: backup, file: "b.txt" },
            storage,
        );
        const sendFn = async (c) => (c === "diff all" ? ["board_name X", "set p_roll = 50"] : ["p_roll = 50"]);
        const a = await runPendingVerification("AAA", { sendFn, storage });
        expect(a).toMatchObject({ verified: true, mismatches: [], file: "a.txt" });
        const b = await runPendingVerification("BBB", { sendFn, storage });
        expect(b).toMatchObject({ verified: true, file: "b.txt" });
        expect(b.mismatches).toHaveLength(1);
    });
    it("relecture impossible : gardée en attente pour la connexion suivante", async () => {
        const { runPendingVerification, savePendingVerification } =
            await import("../../src/js/trueglide/write_guard.js");
        const storage = memoire();
        savePendingVerification(
            { uid: "AAA", commands: ["set p_roll = 50"], backupLines: backup, file: "a.txt" },
            storage,
        );
        expect(await runPendingVerification("AAA", { sendFn: async () => [], storage })).toMatchObject({
            verified: false,
        });
        const ok = async (c) => (c === "diff all" ? ["board_name X", "set p_roll = 50"] : ["p_roll = 50"]);
        expect(await runPendingVerification("AAA", { sendFn: ok, storage })).toMatchObject({ verified: true });
    });
    it("écriture d'onglet en attente : relue par MSP, un écart est signalé", async () => {
        const { runPendingVerification, savePendingVerification } =
            await import("../../src/js/trueglide/write_guard.js");
        const storage = memoire();
        const key = `${MSPCodes.MSP_FAILSAFE_CONFIG}:`;
        savePendingVerification(
            { uid: "AAA", commands: [], backupLines: backup, file: "a.txt", tabExpected: { [key]: "1400" } },
            storage,
        );
        const r = await runPendingVerification("AAA", {
            sendFn: async () => ["board_name X", "set p_roll = 45"],
            readFn: async () => "0a00",
            storage,
        });
        expect(r.checked).toBe(1);
        expect(r.mismatches).toEqual(["MSP_FAILSAFE_CONFIG : octet 0 envoyé 20, relu 10"]);
    });
});

describe("4 : carte remise à zéro repérée sans seuil ; réglage de profil relu dans « dump all »", () => {
    it("petite sauvegarde : carte revenue aux réglages d'usine = perdue ; changement envoyé = pas perdue", async () => {
        const { looksLost } = await import("../../src/js/trueglide/write_guard.js");
        const backup = ["board_name X", "set p_roll = 45", "set craft_name = MINI"];
        // revenue aux réglages d'usine : plus aucun réglage d'avant
        expect(looksLost(backup, ["board_name X", "batch end"], ["set p_roll = 50"])).toBe(true);
        // seul le réglage envoyé a changé
        expect(
            looksLost(backup, ["board_name X", "set p_roll = 50", "set craft_name = MINI"], ["set p_roll = 50"]),
        ).toBe(false);
        // réglage changé par une écriture d'onglet (failsafe) : pas une perte
        const withFs = [...backup, "set failsafe_delay = 15"];
        expect(
            looksLost(
                withFs,
                ["board_name X", "set craft_name = MINI", "set p_roll = 45"],
                [],
                ["^set\\s+failsafe_\\w+\\s*="],
            ),
        ).toBe(false);
    });
    it("« set » de profil revenu à sa valeur d'usine : contrôlé dans « dump all », plus « non relu »", async () => {
        const { verifySent } = await import("../../src/js/trueglide/write_guard.js");
        const commands = ["profile 1", "set p_roll = 45"];
        const diff = ["board_name X", "profile 1"];
        const dump = ["profile 0", "set p_roll = 50", "profile 1", "set p_roll = 45"];
        const ok = await verifySent(commands, diff, async () => [], dump);
        expect(ok).toMatchObject({ checked: 1, mismatches: [], unchecked: 0, profiles: 1 });
        const bad = await verifySent(commands, diff, async () => [], ["profile 1", "set p_roll = 40"]);
        expect(bad.mismatches).toEqual(["p_roll (profile 1) : envoyé 45, relu 40"]);
        const none = await verifySent(commands, diff, async () => [], null);
        expect(none.unchecked).toBe(1);
    });
});

describe("6 : commandes sans réponse précise relues dans leur liste", () => {
    const listing = {
        serial: ["serial 0 64 115200 57600 0 115200", "serial 1 0 115200 57600 0 115200"],
        mmix: ["mmix 0  1.000 -1.000  1.000 -1.000"],
        resource: ["resource BEEPER 1 C15", "resource MOTOR 1 B00"],
        beeper: ["Disabled: GYRO_CALIBRATED ON_USB"],
        mixer: ["Mixer: QUADX"],
    };
    const sendFn = async (c) => listing[c] ?? [];
    it("ligne présente telle quelle : acceptée (nombres comparés en valeur)", async () => {
        const { listingRefused } = await import("../../src/js/trueglide/studio_tab.js");
        expect(await listingRefused("serial 0 64 115200 57600 0 115200", sendFn)).toBeNull();
        expect(await listingRefused("mmix 0 1 -1 1 -1", sendFn)).toBeNull();
        expect(await listingRefused("resource MOTOR 1 B00", sendFn)).toBeNull();
        expect(await listingRefused("resource MOTOR 2 none", sendFn)).toBeNull();
        expect(await listingRefused("beeper -GYRO_CALIBRATED", sendFn)).toBeNull();
        expect(await listingRefused("beeper RX_LOST", sendFn)).toBeNull();
        expect(await listingRefused("mixer QUADX", sendFn)).toBeNull();
        expect(await listingRefused("set p_roll = 50", sendFn)).toBeNull();
    });
    it("ligne absente ou différente, ou commande sans contrôle connu : refusée", async () => {
        const { listingRefused } = await import("../../src/js/trueglide/studio_tab.js");
        expect(await listingRefused("serial 0 1 115200 57600 0 115200", sendFn)).toMatch(/pas en place/);
        expect(await listingRefused("resource MOTOR 1 none", sendFn)).toMatch(/pas en place/);
        expect(await listingRefused("beeper GYRO_CALIBRATED", sendFn)).toMatch(/pas en place/);
        expect(await listingRefused("mixer HEX6X", sendFn)).toMatch(/pas en place/);
        expect(await listingRefused("simplified_tuning apply", sendFn)).toMatch(/pas de contrôle connu/);
        expect(await listingRefused("rxfail 0 h", sendFn)).toMatch(/pas en place/);
    });
});

describe("1 et 11 : textes justes", () => {
    it.each(["fr", "en"])(
        "%s : carte trop récente = CLI en lecture seule aussi ; save non confirmé = rien d'enregistré",
        async (lang) => {
            const { readFileSync } = await import("node:fs");
            const t = JSON.parse(readFileSync(`locales/${lang}/messages.json`, "utf8"));
            expect(t.tfApiTooNew.message).not.toMatch(/reste actif|stays active|à vos risques|at your own risk/i);
            expect(t.tfApiTooNew.message).toMatch(/CLI/);
            expect(t.tfOfflineSendSaveFailed.message).toMatch(/Rien n'a été enregistré|Nothing was saved/);
        },
    );
});
