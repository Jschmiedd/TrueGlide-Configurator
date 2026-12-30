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
import { useMspCliSession } from "../../src/composables/useMspCliSession";
import { cliRefused } from "../../src/js/trueglide/studio_tab.js";

const wire = vi.hoisted(() => ({ sent: [], port: null }));
vi.mock("../../src/js/serial", () => ({
    serial: {
        connected: true,
        send: vi.fn(async (data, callback) => {
            wire.sent.push(new TextDecoder().decode(new Uint8Array(data)));
            await wire.port?.send(data);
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
        // « exit » : firmware simulé relancé, liaison gardée ; la demande suivante attend la relance (4ba9f86f, G13)
        let relance;
        port.carte.demarrer = vi.fn(() => new Promise((r) => (relance = r)));
        await type("#", "exit\r", msp);
        expect(toFirmware).toBe(`${frame}#`);
        relance();
        await vi.waitFor(() => expect(toFirmware).toBe(`${frame}#${frame}`));
        expect(shown).toMatch(/Leaving CLI mode/);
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

// du logiciel à la carte hors ligne : vrai msp.ts, vrai transport ; seul le firmware simulé est remplacé
describe("F1 et F2 : chemin complet du pilote, sur les deux cartes hors ligne", () => {
    let done;
    const received = [];
    const boards = {
        "carte récoltée": (port) => {
            const rec = emptyRecording();
            rec.cli["dump all"] = ["set p_roll = 45", "set i_roll = 80", "set motor_poles = 14"];
            port.board = new OfflineBoard(rec, writeCodes(MSPCodes));
            port.garder = () => true;
            done = () => rec.writes.map((w) => w.cli);
        },
        "carte simulée": (port) => {
            const reader = new FrameReader("request");
            let raw = null;
            port.reader = new FrameReader("request");
            port.carte = {
                arreter() {},
                envoyer(octets) {
                    for (const o of octets) {
                        if (raw === null && o === 0x23 && reader.state === "idle") {
                            raw = "";
                        } else if (raw === null) {
                            for (const m of reader.feed([o])) {
                                received.push(m.command);
                                const set = m.command.match(/^set (\w+) = (.*)$/);
                                const reply = encodeCli([set ? `${set[1]} set to ${set[2]}` : "", ""]);
                                port.dispatchEvent(new CustomEvent("receive", { detail: reply }));
                            }
                        } else if (o === 10) {
                            received.push(raw);
                            raw = "";
                        } else {
                            raw += String.fromCharCode(o);
                        }
                    }
                },
            };
            done = () => received.filter((c) => c.startsWith("set "));
        },
    };

    for (const [name, open] of Object.entries(boards)) {
        describe(name, () => {
            beforeEach(() => {
                setActivePinia(createPinia());
                received.length = 0;
                MSP.disconnect_cleanup(); // file du CLI vide (commande sans réponse d'un test d'avant)
                const slot = "offlineActionGuard" in MSP ? "offlineActionGuard" : "writeGuard";
                MSP[slot] = makeOfflineActionGuard(MSPCodes);
                wire.port = new OfflineBoardSerial();
                wire.port.addEventListener("receive", (e) => MSP.read({ data: e.detail }));
                open(wire.port);
                return () => {
                    MSP[slot] = null;
                    wire.port = null;
                };
            });

            it("preset : réglages pris, « defaults » signalé en erreur et jamais exécuté", async () => {
                const r = await useMspCliSession().runBatch(["# preset", "set p_roll = 50", "defaults nosave"]);
                expect(r.errors.map((e) => e.command)).toEqual(["defaults nosave"]);
                expect(r.errors[0].errors[0]).toMatch(/^###ERROR/);
                expect(done()).toEqual(["set p_roll = 50"]);
                expect(received).not.toContain("defaults nosave");
            });

            it("onglet TrueGlide : la réponse est acceptée par son contrôle", async () => {
                const command = "set motor_poles = 12";
                expect(cliRefused(await useMspCliSession().send(command), command)).toBeNull();
                expect(done()).toEqual([command]);
            });

            it("onglet CLI : ligne tapée, Tab, puis plusieurs lignes collées", async () => {
                const cli = useCli();
                await wire.port.send(new TextEncoder().encode("#"));
                cli.sendLine("set p_roll = 51");
                await wire.port.send(new TextEncoder().encode("set i_r\t"));
                for (const l of ["set i_roll = 91", "defaults", "set motor_poles = 12"]) {
                    cli.sendLine(l);
                }
                await vi.waitFor(() =>
                    expect(done()).toEqual(["set p_roll = 51", "set i_roll = 91", "set motor_poles = 12"]),
                );
                expect(received).not.toContain("defaults");
            });
        });
    }
});

describe("carte récoltée : onglet CLI", () => {
    it("quitter l'onglet CLI (« exit » + CR) : la carte répond de nouveau aux onglets", () => {
        const rec = emptyRecording();
        rec.msp[`${MSPCodes.MSP_PID}:`] = "2d501e";
        const b = new OfflineBoard(rec, writeCodes(MSPCodes));
        const ask = encodeResponse(1, MSPCodes.MSP_PID, new Uint8Array(0));
        ask[2] = 0x3c;
        b.handle(new TextEncoder().encode("#exit\r"));
        const { replies } = b.handle(ask);
        expect(new FrameReader("response").feed(replies[0])[0].payload).toEqual(Uint8Array.from([0x2d, 0x50, 0x1e]));
    });

    it("ligne finie par CR LF : exécutée une fois", () => {
        const rec = emptyRecording();
        rec.cli["dump all"] = ["set p_roll = 45"];
        const b = new OfflineBoard(rec, writeCodes(MSPCodes));
        const { replies } = b.handle(new TextEncoder().encode("#set p_roll = 50\r\n"));
        expect(rec.writes).toEqual([{ cli: "set p_roll = 50" }]);
        expect(replies).toHaveLength(2);
    });

    it("le début de ligne ne se colle pas devant la ligne entière", () => {
        const rec = emptyRecording();
        rec.cli["dump all"] = ["set p_roll = 45"];
        const b = new OfflineBoard(rec, writeCodes(MSPCodes));
        b.handle(new TextEncoder().encode("#set p_r\tset p_roll = 50\n"));
        expect(rec.writes).toEqual([{ cli: "set p_roll = 50" }]);
    });
});
