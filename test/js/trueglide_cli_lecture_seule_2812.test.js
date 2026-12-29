// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : carte au firmware plus récent que ce logiciel : le CLI aussi est en lecture seule (28/12/2026).
import { afterEach, describe, expect, it, vi } from "vitest";

// ces tests importent useCli ou MSPHelper (gros modules) : plus de temps au premier import (audit A4)
vi.setConfig({ testTimeout: 30000 });
import { cliWriteRefused } from "../../src/js/trueglide/api_guard";

vi.mock("../../src/js/localization", () => ({ i18n: { getMessage: (k, a) => `${k} ${a?.join(" ") ?? ""}` } }));
vi.mock("../../src/js/serial", () => ({ serial: { send: vi.fn(async () => ({ bytesSent: 1 })) } }));

describe("lignes du CLI sur une carte trop récente", () => {
    it("lectures, listes, exit, bl et dfu : permises", () => {
        for (const line of [
            "get p_roll",
            "diff all",
            "dump all",
            "status",
            "version",
            "help",
            "# note",
            "",
            "exit",
            "bl",
            "dfu",
            "resource",
            "serial",
            "feature",
            "aux",
            "map",
            "profile",
            "rateprofile",
        ]) {
            expect(cliWriteRefused(line), line).toBe(false);
        }
    });
    it("tout ce qui écrit : refusé", () => {
        for (const line of [
            "set p_roll = 50",
            "save",
            "defaults",
            "defaults nosave",
            "feature -AIRMODE",
            "aux 0 0 0 900 1100 0 0",
            "map TAER1234",
            "serial 0 1 115200 57600 0 115200",
            "resource MOTOR 1 A01",
            "profile 1",
            "rateprofile 2",
            "motor 0 1500",
            "flash_erase",
            "mixer QUADX",
            "batch start",
            "set",
        ]) {
            expect(cliWriteRefused(line), line).toBe(true);
        }
    });
});

describe("MSP.send_cli_command", () => {
    afterEach(async () => {
        const MSP = (await import("../../src/js/msp")).default;
        MSP.writeGuard = null;
        MSP.onWriteRefused = null;
    });
    it("garde active : une commande qui écrit n'est pas envoyée, erreur rendue ; une lecture part", async () => {
        const MSP = (await import("../../src/js/msp")).default;
        const { serial } = await import("../../src/js/serial");
        MSP.writeGuard = () => null;
        MSP.onWriteRefused = vi.fn();
        const callback = vi.fn();
        MSP.send_cli_command("set p_roll = 50", callback);
        expect(callback).toHaveBeenCalledWith([], expect.any(Error));
        expect(MSP.onWriteRefused).toHaveBeenCalled();
        expect(serial.send).not.toHaveBeenCalled();
        MSP.send_cli_command("get p_roll", vi.fn());
        expect(serial.send).toHaveBeenCalledTimes(1);
    });
});

describe("onglet CLI (useCli.sendLine)", () => {
    it("garde active : ligne qui écrit non envoyée, message dans le CLI ; lecture envoyée", async () => {
        const { createPinia, setActivePinia } = await import("pinia");
        setActivePinia(createPinia());
        const MSP = (await import("../../src/js/msp")).default;
        const { serial } = await import("../../src/js/serial");
        const { useCli } = await import("../../src/composables/useCli");
        serial.send.mockClear();
        MSP.writeGuard = () => null;
        const cli = useCli();
        cli.windowWrapperRef.value = document.createElement("div");
        cli.cliWindowRef.value = document.createElement("div");
        const done = vi.fn();
        cli.sendLine("save", done);
        expect(serial.send).not.toHaveBeenCalled();
        expect(done).toHaveBeenCalledWith({ bytesSent: 0 });
        await new Promise((r) => requestAnimationFrame(r));
        expect(cli.windowWrapperRef.value.textContent).toContain("tfCliReadOnlyTooNew save");
        cli.sendLine("diff all");
        expect(serial.send).toHaveBeenCalledTimes(1);
    });
});

describe("audit 28/12 : contournements de la lecture seule", () => {
    it("N2 : retour chariot, tabulation, caractère de contrôle dans la ligne : refusé", () => {
        expect(cliWriteRefused("get\rset p_roll = 1")).toBe(true);
        expect(cliWriteRefused("get p_roll\tset")).toBe(true);
        expect(cliWriteRefused("diff\u0000")).toBe(true);
        // fin de ligne seule : permis
        expect(cliWriteRefused("get p_roll\r\n")).toBe(false);
    });
    it("N2 : « show » / « list » seulement là où le firmware les connaît", () => {
        for (const line of [
            "aux list",
            "adjrange show",
            "profile list",
            "rateprofile show",
            "map list",
            "serial show",
        ]) {
            expect(cliWriteRefused(line), line).toBe(true);
        }
        for (const line of [
            "feature list",
            "beeper list",
            "mixer list",
            "dma show",
            "timer show",
            "timer list",
            "resource show",
        ]) {
            expect(cliWriteRefused(line), line).toBe(false);
        }
    });
    it("N1 : Tab (complétion du firmware) n'envoie rien ; Entrée ensuite n'exécute rien qui écrive", async () => {
        const { createPinia, setActivePinia } = await import("pinia");
        setActivePinia(createPinia());
        const MSP = (await import("../../src/js/msp")).default;
        const { serial } = await import("../../src/js/serial");
        const { useCli } = await import("../../src/composables/useCli");
        serial.send.mockClear();
        MSP.writeGuard = () => null;
        const cli = useCli();
        cli.windowWrapperRef.value = document.createElement("div");
        cli.cliWindowRef.value = document.createElement("div");
        cli.state.commandInput = "set p_roll = 123";
        cli.handleCommandKeyDown(new KeyboardEvent("keydown", { key: "Tab" }));
        expect(serial.send).not.toHaveBeenCalled();
        cli.state.commandInput = "save";
        cli.handleCommandKeyDown(new KeyboardEvent("keydown", { key: "Enter" }));
        await new Promise((r) => setTimeout(r, 50));
        const sent = serial.send.mock.calls.map((c) => new TextDecoder().decode(c[0]));
        expect(sent.some((t) => /save|set/.test(t))).toBe(false);
        MSP.writeGuard = null;
    });
});

describe("audit 29/12 (A1) : un caractère hors ASCII ne cache jamais une 2e commande", () => {
    it("« Ċ » (U+010A, tronqué en saut de ligne) : refusé, rien n'est envoyé, même hors lecture seule", async () => {
        const MSP = (await import("../../src/js/msp")).default;
        const { serial } = await import("../../src/js/serial");
        serial.send.mockClear();
        MSP.writeGuard = null;
        // file des commandes vide (un test plus haut laisse une commande sans réponse)
        MSP.cli_in_flight = null;
        MSP.cli_queue.length = 0;
        const callback = vi.fn();
        MSP.send_cli_command("get p_roll\u010aset p_roll = 77", callback);
        expect(callback).toHaveBeenCalledWith([], expect.any(Error));
        expect(serial.send).not.toHaveBeenCalled();
        expect(() => MSP.encode_message_cli("get\u010asave")).toThrow();
        expect(cliWriteRefused("get\u010asave")).toBe(true);
        expect(cliWriteRefused("get p_roll é")).toBe(true);
        // ASCII imprimable : envoyé
        MSP.send_cli_command("get p_roll", vi.fn());
        expect(serial.send).toHaveBeenCalledTimes(1);
        const bytes = new Uint8Array(MSP.encode_message_cli("get p_roll"));
        expect([...bytes].filter((b) => b === 0x0a)).toHaveLength(1);
    });
});
