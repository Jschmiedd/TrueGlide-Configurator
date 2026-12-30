// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : audit du lot 4 du contre-audit de b6528127 (P1, P2). Chaque test échoue sur f18c5459.
import { describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30000 });
import fs from "node:fs";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { dumpDelta } from "../../src/js/trueglide/offline/delta.js";
import { FrameReader, encodeCli, encodeResponse } from "../../src/js/trueglide/offline/frames.js";

describe("P1 : ordre des moteurs jamais préparé sur la carte simulée non plus", () => {
    it("changé sur la carte simulée : jamais dans les commandes à envoyer", () => {
        const real = "set motor_output_reordering = 0,1,2,3,4,5,6,7\nset p_roll = 45";
        const sim = "set motor_output_reordering = 1,0,2,3,4,5,6,7\nset p_roll = 50";
        const commands = dumpDelta(real, sim);
        expect(commands).toContain("set p_roll = 50");
        expect(commands.some((c) => /motor_output_reordering/.test(c))).toBe(false);
    });

    it("« set motor_output_reordering = … » tapé au CLI : refusé avec la raison, jamais passé au firmware simulé", async () => {
        const { default: OfflineBoardSerial } = await import("../../src/js/protocols/OfflineBoardSerial.js");
        const port = new OfflineBoardSerial();
        port.carte = { envoyer: vi.fn(), arreter: vi.fn() };
        port.reader = new FrameReader("request");
        const replies = [];
        port.addEventListener("receive", (e) => replies.push(e.detail));
        await port.send(encodeCli(["set motor_output_reordering = 1,0,2,3,4,5,6,7"]));
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(port.carte.envoyer).not.toHaveBeenCalled();
        const [m] = new FrameReader("response").feed(replies[0]);
        expect(m.lines.join("\n")).toMatch(/^###ERROR[\s\S]*ordre des moteurs : jamais préparé hors ligne/);
    });

    it("MSP2_SET_MOTOR_OUTPUT_REORDERING sur la carte simulée : refusé, jamais passé au firmware simulé", async () => {
        const { default: OfflineBoardSerial } = await import("../../src/js/protocols/OfflineBoardSerial.js");
        const port = new OfflineBoardSerial();
        port.carte = { envoyer: vi.fn(), arreter: vi.fn() };
        port.reader = new FrameReader("request");
        const replies = [];
        port.addEventListener("receive", (e) => replies.push(e.detail));
        const request = encodeResponse(2, MSPCodes.MSP2_SET_MOTOR_OUTPUT_REORDERING, Uint8Array.from([4, 1, 0, 2, 3]));
        request[2] = 0x3c; // « < » : demande du logiciel
        await port.send(request);
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(port.carte.envoyer).not.toHaveBeenCalled();
        const [m] = new FrameReader("response").feed(replies[0]);
        expect(m.error).toBe(true);
    });
});

describe("P2 : relecture en attente faite, carte hors ligne pas mise à jour : dit à l'écran", () => {
    it("settlePendingSendDetails rend la raison ; settlePendingSend reste false", async () => {
        vi.resetModules();
        const rec = { carte: { uid: "u" }, writes: [{ cli: "set p_roll = 50" }], enAttenteRelecture: true };
        vi.doMock("../../src/js/trueglide/offline/store.js", async (orig) => ({
            ...(await orig()),
            findBoardIndex: () => 0,
            setActiveBoard: () => true,
            loadBoard: () => structuredClone(rec),
            saveBoard: () => {
                throw new Error("Cartes hors ligne non enregistrées (mémoire du navigateur pleine ?) : QuotaExceeded");
            },
        }));
        vi.doMock("../../src/js/serial", () => ({ serial: { recorder: { data: { msp: {}, unsupported: {} } } } }));
        vi.doMock("../../src/js/tab_switch", () => ({ switchTab: vi.fn() }));
        const send = await import("../../src/js/trueglide/offline/send.js");
        const ok = { verified: true, lost: false, mismatches: [], unchecked: 0 };
        const r = send.settlePendingSendDetails("u", ok);
        expect(r.settled).toBe(false);
        expect(r.storageError).toMatch(/mémoire du navigateur pleine/);
        expect(send.settlePendingSend("u", ok)).toBe(false);
    });

    it("boîte hors ligne : la raison est ajoutée au bandeau de la relecture", () => {
        const src = fs.readFileSync(`${process.cwd()}/src/components/trueglide/TrueGlideOfflineBox.vue`, "utf8");
        expect(src).toMatch(/const settle = settlePendingSendDetails\(uid, r\);/);
        expect(src).toMatch(
            /const text = settle\.storageError\s*\? `\$\{verificationMessage\(r, r\.file, msg\)\} \$\{msg\("tfOfflineSendStorageError"/,
        );
    });
});
