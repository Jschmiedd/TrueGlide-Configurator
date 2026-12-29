// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : remise automatique de la sauvegarde d'avant l'envoi (défaut 12 du 29/12/2026, conditions a à f).
import { describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30000 });
import { restoreBackup, restoreLines, restoreOffer } from "../../src/js/trueglide/offline/restore_backup.js";
import { forbiddenCommands, isSettingCommand } from "../../src/js/trueglide/cli_safety.js";
import { commandsToSend } from "../../src/js/trueglide/studio_tab.js";
import { forbiddenWrite } from "../../src/js/trueglide/offline/safety.js";
import MSPCodes from "../../src/js/msp/MSPCodes";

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
const backup = (over = {}) => ({
    ok: true,
    lines: DIFF,
    file: "f.txt",
    date: "2026-12-29T10:00:00.000Z",
    identity: ID,
    ...over,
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
    it("même carte : proposée", () => {
        expect(restoreOffer(backup(), { ...ID }).ok).toBe(true);
    });
    it("autre numéro, autre cible, autre firmware, numéro inconnu : non", () => {
        for (const other of [
            { ...ID, uid: "ffffffff00000a000000003f" },
            { ...ID, cible: "STM32F411" },
            { ...ID, nom: "AUTRE" },
            { ...ID, firmware: "BTFL 2026.6.0" },
            { ...ID, uid: "" },
        ]) {
            expect(restoreOffer(backup(), other).ok, JSON.stringify(other)).toBe(false);
        }
        expect(restoreOffer(backup({ identity: { ...ID, uid: "" } }), { ...ID, uid: "" }).ok).toBe(false);
    });
    it("sauvegarde pas contrôlée (échouée, sans date, sans lignes, sans identité) : non", () => {
        for (const b of [
            backup({ ok: false }),
            backup({ date: undefined }),
            backup({ lines: undefined }),
            backup({ identity: undefined }),
            null,
        ]) {
            expect(restoreOffer(b, ID).ok).toBe(false);
        }
    });
});

describe("d, e : remise", () => {
    it("tout passe et la relecture est identique : remise faite ; « defaults nosave » d'abord", async () => {
        const io = boardIo();
        const r = await restoreBackup(backup(), ID, io);
        expect(r).toEqual({ ok: true });
        expect(io.sent[0]).toBe("defaults nosave");
        expect(io.sent).toContain("set p_roll = 50");
        expect(io.sent.join("\n")).not.toMatch(/mcu_id|signature|board_name|manufacturer_id|^save$/m);
        expect(io.save).toHaveBeenCalledTimes(1);
        expect(io.reboot).not.toHaveBeenCalled();
    });
    it("première ligne refusée : arrêt, rien d'autre n'est envoyé, pas de « save », la carte redémarre", async () => {
        const io = boardIo({ refuse: ["set motor_pwm_protocol = DSHOT600"] });
        const r = await restoreBackup(backup(), ID, io);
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
        const r = await restoreBackup(backup(), ID, io);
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
        const r = await restoreBackup(backup(), ID, io);
        expect(r).toMatchObject({ ok: false, reason: "refus" });
        expect(io.save).not.toHaveBeenCalled();
    });
    it("relecture qui diffère d'une seule ligne : « écart » (ne volez pas)", async () => {
        const after = DIFF.map((l) => (l === "set p_roll = 50" ? "set p_roll = 45" : l));
        const r = await restoreBackup(backup(), ID, boardIo({ after }));
        expect(r).toEqual({ ok: false, reason: "ecart", lignes: ["- set p_roll = 50", "+ set p_roll = 45"] });
        const lost = DIFF.filter((l) => !l.startsWith("set acc_calibration"));
        expect((await restoreBackup(backup(), ID, boardIo({ after: lost }))).reason).toBe("ecart");
        const extra = [...DIFF.slice(0, -2), "set motor_poles = 12", "save"];
        expect((await restoreBackup(backup(), ID, boardIo({ after: extra }))).reason).toBe("ecart");
    });
    it("« save » pas confirmé, ou carte pas relue : jamais « remise faite »", async () => {
        expect(
            await restoreBackup(backup(), ID, boardIo({ saved: { ok: false, error: "pas redémarrée" } })),
        ).toMatchObject({ ok: false, reason: "save" });
        expect(await restoreBackup(backup(), ID, boardIo({ saved: { ok: true, verified: false } }))).toMatchObject({
            ok: false,
            reason: "nonRelue",
        });
        expect(await restoreBackup(backup(), ID, boardIo({ after: ["# version"] }))).toMatchObject({
            ok: false,
            reason: "nonRelue",
        });
    });
    it("autre carte : rien n'est envoyé", async () => {
        const io = boardIo();
        const r = await restoreBackup(backup(), { ...ID, uid: "ffffffff00000a000000003f" }, io);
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
