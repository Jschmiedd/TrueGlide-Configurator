// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : remise automatique de la sauvegarde d'avant l'envoi (défaut 12 du 29/12/2026, conditions a à f).
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30000 });
import {
    offerRestore,
    restoreBackup,
    restoreLines,
    restoreOffer,
    restoreWanted,
} from "../../src/js/trueglide/offline/restore_backup.js";
import { forbiddenCommands, isSettingCommand } from "../../src/js/trueglide/cli_safety.js";
import { commandsToSend } from "../../src/js/trueglide/studio_tab.js";
import { forbiddenWrite } from "../../src/js/trueglide/offline/safety.js";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { createPinia, setActivePinia } from "pinia";
import { useFlightControllerStore } from "../../src/stores/fc";
import { backupBeforeWrite, boardBackupFor, keptBackups } from "../../src/js/trueglide/write_guard.js";

// la sauvegarde est lue sur la carte (« diff all ») par backupBeforeWrite, comme à l'envoi
const board = vi.hoisted(() => ({ diff: [] }));
vi.mock("../../src/composables/useMspCliSession", () => ({
    send: vi.fn(async (c) => (c === "diff all" ? board.diff : [])),
    saveAndReconnect: vi.fn(),
    isConnectionClosedError: () => false,
    isMspCliSupported: () => true,
    MIN_FC_VERSION_FOR_MSP_CLI: "4.5.4",
}));

const ID = {
    uid: "0000002500000a000000003f",
    nom: "SPEEDYBEEF405MINI",
    cible: "STM32F405",
    firmware: "BTFL 2026.12.0",
};
const DIFF = [
    "# version",
    "# Betaflight / STM32F405 (S405) 2026.12.0",
    "# start the command batch",
    "batch start",
    "# reset configuration to default settings",
    "defaults nosave",
    "board_name SPEEDYBEEF405MINI",
    "manufacturer_id SPBE",
    "mcu_id 000000000000",
    "signature ",
    "# feature",
    "feature GPS",
    "# aux",
    "aux 0 0 0 1700 2100 0 0",
    "# master",
    "set acc_calibration = 12,-3,40,1",
    "set motor_pwm_protocol = DSHOT600",
    "profile 0",
    "set p_roll = 50",
    "# restore original profile selection",
    "profile 0",
    "# save configuration",
    "save",
];
// sauvegarde lue sur la carte, puis les champs changés pour le test (même objet : il reste « lu sur la carte »)
const backup = async (over = {}) => Object.assign(await backupBeforeWrite("essai"), over);

beforeEach(() => {
    setActivePinia(createPinia());
    Object.assign(useFlightControllerStore().config, {
        uid: [0x25, 0xa00, 0x3f],
        boardName: "SPEEDYBEEF405MINI",
        targetName: "STM32F405",
        flightControllerIdentifier: "BTFL",
        flightControllerVersion: "2026.12.0",
    });
    board.diff = DIFF;
    globalThis.URL.createObjectURL ??= () => "blob:essai";
    globalThis.URL.revokeObjectURL ??= () => {};
});

// carte simulée : confirme comme le firmware ; refuse les lignes de « refuse »
function boardIo({ refuse = [], after = DIFF, saved = { ok: true, verified: true } } = {}) {
    const sent = [];
    const io = {
        sent,
        reboot: vi.fn(),
        send: vi.fn(async (c) => {
            sent.push(c);
            if (refuse.includes(c)) {
                return ["###ERROR IN set: INVALID VALUE###"];
            }
            if (c === "defaults nosave") {
                return ["# resetting to defaults"];
            }
            const set = c.match(/^set\s+(\w+)\s*=\s*(.*)$/);
            if (set) {
                return [`${set[1]} set to ${set[2]}`];
            }
            const feature = c.match(/^feature\s+(\S+)$/);
            if (feature) {
                return [`Enabled ${feature[1]}`];
            }
            if (c === "aux") {
                return ["aux 0 0 0 1700 2100 0 0"];
            }
            return [c];
        }),
        save: vi.fn(async () => ({ ...saved, after })),
    };
    return io;
}

describe("b : lignes renvoyées, liste fermée", () => {
    it("jamais l'identité de la carte, ni lot, défauts ou enregistrement ; les réglages, dans l'ordre", () => {
        const r = restoreLines(DIFF);
        expect(r.ok).toBe(true);
        expect(r.lines).toEqual([
            "feature GPS",
            "aux 0 0 0 1700 2100 0 0",
            "set acc_calibration = 12,-3,40,1",
            "set motor_pwm_protocol = DSHOT600",
            "profile 0",
            "set p_roll = 50",
            "profile 0",
        ]);
        expect(r.lines.join("\n")).not.toMatch(/mcu_id|signature|board_name|manufacturer_id|defaults|save|batch/);
    });
    it("une seule ligne hors liste : rien n'est proposé", () => {
        for (const bad of [
            "motor 0 2000",
            "bl",
            "dfu",
            "serialpassthrough 0 115200",
            "set p_roll = 50\nmotor 0 2000",
            "set name = Ċ",
            "profile x",
            "set acc_calibration = 12,-3,40,1;motor",
            "set stats_total_flights = beaucoup",
        ]) {
            const r = restoreLines([...DIFF.slice(0, -2), bad, "save"]);
            expect(r.ok, bad).toBe(false);
        }
    });
    it("sauvegarde illisible ou vide : rien", () => {
        expect(restoreLines([]).ok).toBe(false);
        expect(restoreLines(["# version", "batch start", "batch end"]).ok).toBe(false);
    });
});

describe("a : seulement la sauvegarde contrôlée de cet envoi, sur la même carte", () => {
    it("même carte : proposée", async () => {
        expect(restoreOffer(await backup(), { ...ID }).ok).toBe(true);
    });
    it("autre numéro, autre cible, autre firmware, numéro inconnu : non", async () => {
        for (const other of [
            { ...ID, uid: "ffffffff00000a000000003f" },
            { ...ID, cible: "STM32F411" },
            { ...ID, nom: "AUTRE" },
            { ...ID, firmware: "BTFL 2026.6.0" },
            { ...ID, uid: "" },
        ]) {
            expect(restoreOffer(await backup(), other).ok, JSON.stringify(other)).toBe(false);
        }
        expect(restoreOffer(await backup({ identity: { ...ID, uid: "" } }), { ...ID, uid: "" }).ok).toBe(false);
    });
    it("sauvegarde pas contrôlée (échouée, sans date, sans lignes, sans identité) : non", async () => {
        for (const b of [
            await backup({ ok: false }),
            await backup({ date: undefined }),
            await backup({ lines: undefined }),
            await backup({ identity: undefined }),
            null,
        ]) {
            expect(restoreOffer(b, ID).ok).toBe(false);
        }
    });
});

describe("d, e : remise", () => {
    it("tout passe et la relecture est identique : remise faite ; « defaults nosave » d'abord", async () => {
        const io = boardIo();
        const r = await restoreBackup(await backup(), ID, io);
        expect(r).toEqual({ ok: true });
        expect(io.sent[0]).toBe("defaults nosave");
        expect(io.sent).toContain("set p_roll = 50");
        expect(io.sent.join("\n")).not.toMatch(/mcu_id|signature|board_name|manufacturer_id|^save$/m);
        expect(io.save).toHaveBeenCalledTimes(1);
        expect(io.reboot).not.toHaveBeenCalled();
    });
    it("première ligne refusée : arrêt, rien d'autre n'est envoyé, pas de « save », la carte redémarre", async () => {
        const io = boardIo({ refuse: ["set motor_pwm_protocol = DSHOT600"] });
        const r = await restoreBackup(await backup(), ID, io);
        expect(r).toMatchObject({ ok: false, reason: "refus", line: "set motor_pwm_protocol = DSHOT600" });
        expect(io.sent.at(-1)).toBe("set motor_pwm_protocol = DSHOT600");
        expect(io.save).not.toHaveBeenCalled();
        expect(io.reboot).toHaveBeenCalledTimes(1);
    });
    it("« defaults nosave » sans confirmation de la carte : arrêt, aucune ligne envoyée", async () => {
        const io = boardIo();
        io.send.mockImplementationOnce(async (c) => {
            io.sent.push(c);
            return [];
        });
        const r = await restoreBackup(await backup(), ID, io);
        expect(r).toMatchObject({ ok: false, reason: "refus", line: "defaults nosave" });
        expect(io.sent).toEqual(["defaults nosave"]);
        expect(io.reboot).toHaveBeenCalledTimes(1);
    });
    it("liaison coupée pendant la remise : arrêt", async () => {
        const io = boardIo();
        io.send.mockImplementation(async (c) => {
            if (c.startsWith("aux")) {
                throw new Error("liaison coupée");
            }
            return c === "defaults nosave" ? ["# resetting to defaults"] : [`Enabled GPS`];
        });
        const r = await restoreBackup(await backup(), ID, io);
        expect(r).toMatchObject({ ok: false, reason: "coupure", line: "aux 0 0 0 1700 2100 0 0" });
        expect(io.save).not.toHaveBeenCalled();
    });
    it("relecture qui diffère d'une seule ligne : « écart » (ne volez pas)", async () => {
        const after = DIFF.map((l) => (l === "set p_roll = 50" ? "set p_roll = 45" : l));
        const r = await restoreBackup(await backup(), ID, boardIo({ after }));
        expect(r).toEqual({
            ok: false,
            reason: "ecart",
            lignes: ["- profile 0 | set p_roll = 50", "+ profile 0 | set p_roll = 45"],
        });
        const lost = DIFF.filter((l) => !l.startsWith("set acc_calibration"));
        expect((await restoreBackup(await backup(), ID, boardIo({ after: lost }))).reason).toBe("ecart");
        const extra = [...DIFF.slice(0, -2), "set motor_poles = 12", "save"];
        expect((await restoreBackup(await backup(), ID, boardIo({ after: extra }))).reason).toBe("ecart");
    });
    it("« save » pas confirmé, ou carte pas relue : jamais « remise faite »", async () => {
        expect(
            await restoreBackup(await backup(), ID, boardIo({ saved: { ok: false, error: "pas redémarrée" } })),
        ).toMatchObject({ ok: false, reason: "save" });
        expect(
            await restoreBackup(await backup(), ID, boardIo({ saved: { ok: true, verified: false } })),
        ).toMatchObject({
            ok: false,
            reason: "nonRelue",
        });
        expect(await restoreBackup(await backup(), ID, boardIo({ after: ["# version"] }))).toMatchObject({
            ok: false,
            reason: "nonRelue",
        });
    });
    it("autre carte : rien n'est envoyé", async () => {
        const io = boardIo();
        const r = await restoreBackup(await backup(), { ...ID, uid: "ffffffff00000a000000003f" }, io);
        expect(r).toMatchObject({ ok: false, reason: "impossible" });
        expect(io.sent).toEqual([]);
    });
});

describe("f : « defaults nosave » refusé partout ailleurs", () => {
    it("envoi hors ligne, Studio, liste de commandes : refusé", () => {
        for (const c of ["defaults nosave", "defaults", "defaults show", "save"]) {
            expect(isSettingCommand(c), c).toBe(false);
            expect(forbiddenCommands([c])).toEqual([c]);
            expect(forbiddenWrite([{ cli: c }], MSPCodes), c).toBeTruthy();
        }
        const studio = commandsToSend("set p_roll = 50\ndefaults nosave");
        expect(JSON.stringify(studio)).not.toMatch(/"defaults nosave"/);
    });
});

describe("audit du 29/12 : points 4 et 5", () => {
    it("4 : même réglage, mais dans un autre profil, ou autre profil choisi à la fin : écart", async () => {
        const swapped = DIFF.map((l, i) => (l === "profile 0" && i === DIFF.indexOf("profile 0") ? "profile 1" : l));
        const r = await restoreBackup(await backup(), ID, boardIo({ after: swapped }));
        expect(r.reason).toBe("ecart");
        expect(r.lignes.join("\n")).toMatch(/profile 1 \| set p_roll = 50/);
        const otherSelection = DIFF.map((l, i) => (i === DIFF.lastIndexOf("profile 0") ? "profile 2" : l));
        expect((await restoreBackup(await backup(), ID, boardIo({ after: otherSelection }))).reason).toBe("ecart");
    });
    it("5 : « save » échoué pendant la remise : la carte redémarre ; incertain sauf refus net", async () => {
        const io = boardIo({ saved: { ok: false, uncertain: true, error: "Timed out" } });
        expect(await restoreBackup(await backup(), ID, io)).toMatchObject({
            ok: false,
            reason: "save",
            uncertain: true,
        });
        expect(io.reboot).toHaveBeenCalledTimes(1);
        const refused = boardIo({ saved: { ok: false, uncertain: false, error: "###ERROR###" } });
        expect(await restoreBackup(await backup(), ID, refused)).toMatchObject({ reason: "save", uncertain: false });
        expect(refused.reboot).toHaveBeenCalledTimes(1);
    });
    it("5 : liaison perdue après « defaults nosave » : « coupure », le message dit de débrancher batterie et USB", async () => {
        const io = boardIo();
        io.send.mockImplementation(async (c) => {
            if (c === "defaults nosave") {
                return ["# resetting to defaults"];
            }
            throw new Error("liaison perdue");
        });
        expect(await restoreBackup(await backup(), ID, io)).toMatchObject({ ok: false, reason: "coupure" });
        const fr = (await import("../../locales/fr/messages.json")).default;
        expect(fr.tfOfflineRestoreCut.message).toMatch(/réglages d'usine en mémoire/);
        expect(fr.tfOfflineRestoreCut.message).toMatch(/Débranchez la batterie et l'USB/);
        expect(fr.tfOfflineRestoreCut.message).not.toMatch(/la carte redémarre/);
    });
});

describe("défaut 12 b (audit du 29/12) : étalonnages seulement depuis une sauvegarde lue sur la carte", () => {
    it("même contenu, mais pas lu par l'envoi (fichier carte, copie du navigateur, écritures hors ligne) : refusé", async () => {
        const real = await backup();
        expect(restoreOffer(real, ID).ok).toBe(true);
        // copie à l'identique (fichier, JSON) : refusée
        expect(restoreOffer({ ...real }, ID).ok).toBe(false);
        expect(restoreOffer(JSON.parse(JSON.stringify(real)), ID).ok).toBe(false);
        // copie gardée dans le navigateur
        const kept = keptBackups()[0];
        expect(kept.lines).toEqual(DIFF);
        expect(restoreOffer({ ...kept, ok: true, identity: ID }, ID).ok).toBe(false);
        // lignes d'un fichier carte ou des écritures hors ligne
        const forged = {
            ok: true,
            lines: [...DIFF.slice(0, -2), "set acc_calibration = 1,2,3,4", "save"],
            file: "x",
            date: real.date,
            identity: ID,
        };
        expect(restoreOffer(forged, ID).ok).toBe(false);
        const io = boardIo();
        expect((await restoreBackup(forged, ID, io)).ok).toBe(false);
        expect(io.sent).toEqual([]);
    });
});

describe("écran de remise (audit du 29/12)", () => {
    const msg = (k, a = []) => `${k} ${a.join(" | ")}`;
    it("proposé seulement après un envoi enregistré perdu ou avec écarts", async () => {
        for (const r of [
            { ok: true, lost: false, mismatches: [] },
            { ok: false, reason: "refus" },
            { ok: false, reason: "save", uncertain: true },
            { ok: true, verified: false, lost: false },
        ]) {
            expect(restoreWanted(r), JSON.stringify(r)).toBe(false);
            const ask = vi.fn(async () => true);
            const restore = vi.fn();
            expect(await offerRestore(r, await backup(), { ask, msg, connected: () => ID, restore })).toEqual({
                offered: false,
            });
            expect(ask).not.toHaveBeenCalled();
            expect(restore).not.toHaveBeenCalled();
        }
        expect(restoreWanted({ ok: true, lost: true })).toBe(true);
        expect(restoreWanted({ ok: true, mismatches: ["p_roll"] })).toBe(true);
    });
    it("question à part avec la date et « Hélices retirées » ; Annuler : rien n'est remis", async () => {
        const b = await backup();
        const ask = vi.fn(async () => false);
        const restore = vi.fn();
        const r = await offerRestore({ ok: true, lost: true }, b, { ask, msg, connected: () => ID, restore });
        expect(r).toEqual({ offered: true, accepted: false });
        expect(ask).toHaveBeenCalledTimes(1);
        expect(ask.mock.calls[0][0]).toContain(new Date(b.date).toLocaleString());
        expect(restore).not.toHaveBeenCalled();
        const fr = (await import("../../locales/fr/messages.json")).default;
        expect(fr.tfOfflineRestoreAsk.message).toMatch(/Hélices retirées/);
        const yes = await offerRestore({ ok: true, mismatches: ["x"] }, b, {
            ask: async () => true,
            msg,
            connected: () => ID,
            restore: async () => ({ ok: true }),
        });
        expect(yes).toEqual({ offered: true, accepted: true, result: { ok: true } });
    });
    it("la boîte pose la question par askConfirm (fenêtre du logiciel : « Annuler » a le focus, Échap = non)", async () => {
        const { readFileSync } = await import("node:fs");
        const box = readFileSync("src/components/trueglide/TrueGlideOfflineBox.vue", "utf8");
        expect(box).toMatch(/offerRestore\(sendResult, backup, \{\s*ask: askConfirm/);
        const dialog = readFileSync("src/components/dialogs/TrueGlideConfirmDialog.vue", "utf8");
        expect(dialog).toMatch(/autofocus|focus/);
    });
});

describe("audit du protocole ed035187 : relecture faite à une connexion suivante", () => {
    it("la sauvegarde de l'envoi, gardée en mémoire du logiciel, est retrouvée par carte et fichier ; la remise est proposée", async () => {
        const b = await backup();
        expect(boardBackupFor(ID.uid, b.file)).toBe(b);
        expect(boardBackupFor(ID.uid, "autre.txt")).toBeNull();
        expect(boardBackupFor("ffffffff00000a000000003f", b.file)).toBeNull();
        // résultat d'une relecture en attente (runPendingVerification) : perdue ou écarts
        const later = { verified: true, lost: false, mismatches: ["p_roll : envoyé 50, relu 45"], file: b.file };
        const ask = vi.fn(async () => false);
        const r = await offerRestore({ ...later, ok: later.verified }, boardBackupFor(ID.uid, later.file), {
            ask,
            msg: (k) => k,
            connected: () => ID,
            restore: vi.fn(),
        });
        expect(r).toEqual({ offered: true, accepted: false });
        expect(ask).toHaveBeenCalledTimes(1);
        // page rechargée : plus de sauvegarde en mémoire : pas de remise, la raison est dite
        const none = await offerRestore({ ...later, ok: true }, null, { ask, msg: (k) => k, connected: () => ID });
        expect(none.offered).toBe(false);
        expect(none.impossible).toBeTruthy();
    });
    it("la boîte propose aussi la remise après la relecture faite à la connexion", async () => {
        const { readFileSync } = await import("node:fs");
        const box = readFileSync("src/components/trueglide/TrueGlideOfflineBox.vue", "utf8");
        const mounted = box.slice(box.indexOf("onMounted(async () => {"), box.indexOf("const backups = computed"));
        expect(mounted).toMatch(/proposeRestore\(\{ \.\.\.r, ok: r\.verified \}, boardBackupFor\(uid, r\.file\)\)/);
    });
});
