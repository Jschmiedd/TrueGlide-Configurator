// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : contre-audit de 0829b0a1, F1 (le CLI hors ligne prépare des réglages) et F2 (texte brut du CLI vers la carte
// simulée).
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30000 });
import { createPinia, setActivePinia } from "pinia";
import MSP from "../../src/js/msp";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { makeOfflineActionGuard } from "../../src/js/trueglide/api_guard";
import OfflineBoardSerial from "../../src/js/protocols/OfflineBoardSerial.js";
import { OfflineBoard, emptyRecording, writeCodes } from "../../src/js/trueglide/offline/board.js";
import { FrameReader, encodeCli, encodeResponse } from "../../src/js/trueglide/offline/frames.js";
import { useCli } from "../../src/composables/useCli";

const wire = vi.hoisted(() => ({ sent: [] }));
vi.mock("../../src/js/serial", () => ({
    serial: {
        connected: true,
        send: vi.fn(async (data, callback) => {
            wire.sent.push(new TextDecoder().decode(new Uint8Array(data)));
            callback?.({ bytesSent: data.byteLength });
            return { bytesSent: data.byteLength };
        }),
    },
}));

describe("F1 : garde des actions hors ligne : le CLI reste permis", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        wire.sent.length = 0;
        // la garde comme la pose la connexion (dans d7e57348 : writeGuard)
        const slot = "offlineActionGuard" in MSP ? "offlineActionGuard" : "writeGuard";
        MSP.writeGuard = null;
        MSP[slot] = makeOfflineActionGuard(MSPCodes);
        return () => {
            MSP[slot] = null;
        };
    });

    it("CLI par MSP (presets, onglets TrueGlide) : « set » envoyé", () => {
        const callback = vi.fn();
        MSP.send_cli_command("set motor_poles = 14", callback);
        expect(callback).not.toHaveBeenCalled();
        expect(wire.sent.join("")).toContain("set motor_poles = 14");
    });

    it("onglet CLI : « set » envoyé", async () => {
        useCli().sendLine("set motor_poles = 14");
        await vi.waitFor(() => expect(wire.sent.join("")).toContain("set motor_poles = 14"));
    });

    it("les actions, elles, restent bloquées", () => {
        expect(MSP.send_message(MSPCodes.MSP_ACC_CALIBRATION, false, false)).toBe(false);
        expect(MSP.send_message(MSPCodes.MSP_DATAFLASH_ERASE, false, false)).toBe(false);
        expect(wire.sent).toEqual([]);
    });
});

describe("F2 : carte simulée : texte brut du CLI jugé ligne par ligne", () => {
    let port;
    let toFirmware;
    let shown;
    beforeEach(() => {
        port = new OfflineBoardSerial();
        toFirmware = "";
        shown = "";
        port.carte = { envoyer: (o) => (toFirmware += String.fromCharCode(...o)), arreter: vi.fn() };
        port.reader = new FrameReader("request");
        port.addEventListener("receive", (e) => (shown += String.fromCharCode(...e.detail)));
    });
    const type = async (...parts) => {
        for (const p of parts) {
            await port.send(typeof p === "string" ? new TextEncoder().encode(p) : p);
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
    };

    for (const [title, parts] of [
        ["simple", ["#", "defaults\n"]],
        ["finie par retour chariot", ["#", "defaults\r"]],
        ["coupée en plusieurs envois", ["#", "def", "aul", "ts", "\n"]],
        ["plusieurs lignes dans un envoi", ["#", "get p_roll\ndefaults\nsave\n"]],
        ["majuscules et espaces devant", ["#", "   DEFAULTS nosave\n"]],
        ["entrée du CLI et ligne dans le même envoi", ["#defaults\n"]],
        ["complétée par Tab", ["#", "def\t", "\n"]],
        ["complétée par « ? »", ["#", "def?\n"]],
        [
            "octets ignorés par le firmware au milieu",
            ["#", Uint8Array.from([100, 101, 102, 0, 200, 97, 117, 108, 116, 115, 10])],
        ],
        ["corrigée par retour arrière", ["#", "defx\x7faults\n"]],
        ["sans être entré dans le CLI", ["defaults\n"]],
        ["moteur", ["#", "motor 0 2000\n"]],
        ["ordre des moteurs", ["#", "set motor_output_reordering = 1,0,2,3\n"]],
    ]) {
        it(`ligne interdite, ${title} : jamais au firmware simulé`, async () => {
            await type(...parts);
            expect(toFirmware).not.toMatch(/def|motor/i);
        });
    }

    it("raison dite ; les lignes permises autour passent, dans l'ordre", async () => {
        await type("#", "set p_roll = 50\ndefaults\nget p_roll\n");
        expect(toFirmware).toBe("#set p_roll = 50\nget p_roll\n");
        expect(shown).toMatch(/^defaults\r\n###ERROR defaults : refusée sur la carte simulée[^\n]*\r\n# $/);
    });

    it("après Tab, le logiciel renvoie la ligne entière : elle passe une seule fois", async () => {
        await type("#", "set p_r\t", "set p_roll = 50\n");
        expect(toFirmware).toBe("#set p_roll = 50\n");
    });

    it("octets hors trame (« R » : bootloader) jetés ; MSP passe avant et après le CLI", async () => {
        const msp = encodeResponse(1, MSPCodes.MSP_PID, new Uint8Array(0));
        msp[2] = 0x3c;
        const frame = String.fromCharCode(...msp);
        await type("R", msp);
        expect(toFirmware).toBe(frame);
        await type("#", "exit\r", msp);
        expect(toFirmware).toBe(`${frame}#exit\r${frame}`);
    });

    it("trame CLI interdite et trame permise dans le même envoi : seule la permise passe", async () => {
        const ok = encodeCli(["get p_roll"]);
        await type(Uint8Array.from([...encodeCli(["defaults"]), ...ok]));
        expect(toFirmware).toBe(String.fromCharCode(...ok));
        expect(shown).toMatch(/###ERROR defaults/);
    });

    it("trame CLI qui cache une 2e ligne : refusée", async () => {
        await type(encodeCli(["get p_roll\ndefaults"]));
        expect(toFirmware).toBe("");
    });
});

describe("carte récoltée : Tab dans l'onglet CLI", () => {
    it("le début de ligne ne se colle pas devant la ligne entière", () => {
        const rec = emptyRecording();
        rec.cli["dump all"] = ["set p_roll = 45"];
        const b = new OfflineBoard(rec, writeCodes(MSPCodes));
        b.handle(new TextEncoder().encode("#set p_r\tset p_roll = 50\n"));
        expect(rec.writes).toEqual([{ cli: "set p_roll = 50" }]);
    });
});
