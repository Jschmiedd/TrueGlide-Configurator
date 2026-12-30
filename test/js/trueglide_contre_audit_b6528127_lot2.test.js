// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : contre-audit de b6528127, lot 2 (D2 plusieurs onglets, D3 envoi coupé). Chaque test échoue sur 45896337.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30000 });
import { createPinia, setActivePinia } from "pinia";
import { useFlightControllerStore } from "../../src/stores/fc";
import { FORMAT } from "../../src/js/trueglide/offline/board.js";

const logs = vi.hoisted(() => []);
vi.mock("../../src/js/gui_log", () => ({ gui_log: (m) => logs.push(m) }));
vi.mock("../../src/js/trueglide/offline/simulation.js", async (orig) => ({
    ...(await orig()),
    cartesSimulees: async () => [],
}));

const KEY = "trueglide-cartes-hors-ligne";
const rec = (uid, writes = []) => ({ format: FORMAT, carte: { uid, nom: uid }, msp: {}, cli: {}, writes });
const stored = () => JSON.parse(localStorage.getItem(KEY));

describe("D2 : chaque onglet écrit SA carte hors ligne", () => {
    beforeEach(() => localStorage.clear());

    it("onglet 1 sur A, onglet 2 rend B active, onglet 1 enregistre : A est mise à jour, B n'est pas touchée", async () => {
        const store = await import("../../src/js/trueglide/offline/store.js");
        store.addBoard(rec("B", [{ cli: "set p_roll = 60" }]));
        store.addBoard(rec("A"));
        const ouverte = store.loadBoard(); // onglet 1 : carte A
        expect(ouverte.carte.uid).toBe("A");
        store.setActiveBoard(store.findBoardIndex("B")); // onglet 2
        ouverte.writes.push({ cli: "set p_roll = 50" });
        store.saveBoard(ouverte);
        const slots = stored().slots.filter(Boolean);
        expect(slots.find((r) => r.carte.uid === "A").writes).toEqual([{ cli: "set p_roll = 50" }]);
        expect(slots.find((r) => r.carte.uid === "B").writes).toEqual([{ cli: "set p_roll = 60" }]);
    });

    it("deux onglets sur la même carte : le second enregistrement est refusé, celui du premier reste", async () => {
        const store = await import("../../src/js/trueglide/offline/store.js");
        store.addBoard(rec("A"));
        const onglet1 = store.loadBoard();
        const onglet2 = store.loadBoard();
        onglet2.writes.push({ cli: "set i_roll = 90" });
        store.saveBoard(onglet2);
        onglet1.writes.push({ cli: "set p_roll = 50" });
        expect(() => store.saveBoard(onglet1)).toThrow(/autre onglet/);
        expect(store.loadBoard().writes).toEqual([{ cli: "set i_roll = 90" }]);
    });

    it("carte remplacée par une nouvelle récolte du même drone dans un autre onglet : l'ancienne ne l'écrase pas", async () => {
        const store = await import("../../src/js/trueglide/offline/store.js");
        store.addBoard(rec("A", [{ cli: "set p_roll = 50" }]));
        const ancienne = store.loadBoard();
        store.addBoard(rec("A")); // autre onglet : nouvelle récolte
        ancienne.writes.push({ cli: "set i_roll = 90" });
        expect(() => store.saveBoard(ancienne)).toThrow(/autre onglet/);
        expect(store.loadBoard().writes).toEqual([]);
    });

    it("carte hors ligne ouverte, changée dans un autre onglet (événement storage) : fermée, raison dite", async () => {
        const store = await import("../../src/js/trueglide/offline/store.js");
        store.addBoard(rec("A"));
        const { default: OfflineBoardSerial } = await import("../../src/js/protocols/OfflineBoardSerial.js");
        const port = new OfflineBoardSerial();
        expect(await port.connect()).toBe(true);
        const closed = new Promise((resolve) => {
            port.addEventListener("disconnect", resolve);
            setTimeout(resolve, 2000);
        });
        // autre onglet : une écriture préparée sur la même carte
        const autre = store.loadBoard();
        autre.writes.push({ cli: "set i_roll = 90" });
        store.saveBoard(autre);
        logs.length = 0;
        globalThis.dispatchEvent(new StorageEvent("storage", { key: KEY }));
        await closed;
        expect(port.connected).toBe(false);
        expect(logs.join("\n")).toMatch(/autre onglet/);
    });
});

describe("D3 : envoi coupé (page rechargée, onglet fermé, navigateur planté)", () => {
    beforeEach(() => {
        localStorage.clear();
        vi.resetModules();
    });

    it("marque gardée après un rechargement : à la connexion suivante, la carte redémarre sans enregistrer, une fois", async () => {
        const avant = await import("../../src/js/trueglide/clean_boot");
        avant.markSendStarted();
        vi.resetModules(); // page rechargée : modules neufs, le navigateur garde la marque
        const apres = await import("../../src/js/trueglide/clean_boot");
        const reboot = vi.fn();
        expect(apres.rebootAfterInterruptedSend(reboot)).toBe(true);
        expect(reboot).toHaveBeenCalledTimes(1);
        expect(apres.rebootAfterInterruptedSend(reboot)).toBe(false);
        expect(reboot).toHaveBeenCalledTimes(1);
        avant.markSendEnded(); // retire la garde de l'ancienne page (même fenêtre jsdom)
    });

    it("pendant l'envoi, quitter la page demande confirmation ; après, plus de question ni de marque", async () => {
        const cb = await import("../../src/js/trueglide/clean_boot");
        cb.markSendStarted();
        const pendant = new Event("beforeunload", { cancelable: true });
        globalThis.dispatchEvent(pendant);
        expect(pendant.defaultPrevented).toBe(true);
        cb.markSendEnded();
        const apres = new Event("beforeunload", { cancelable: true });
        globalThis.dispatchEvent(apres);
        expect(apres.defaultPrevented).toBe(false);
        expect(cb.rebootAfterInterruptedSend(vi.fn())).toBe(false);
    });

    it("la connexion à la carte (finishOpen) redémarre la carte d'abord si un envoi a été coupé", async () => {
        const fs = await import("node:fs");
        const src = fs.readFileSync(`${process.cwd()}/src/js/serial_backend.ts`, "utf8");
        const body = src.slice(src.indexOf("function finishOpen()"));
        const hook = body.indexOf("rebootAfterInterruptedSend(() => reinitializeConnection(), connecting)");
        expect(hook).toBeGreaterThan(0);
        expect(hook).toBeLessThan(body.indexOf("connectionStore.connectionValid = true"));
    });
});

describe("D3 : marque posée pendant les écritures d'un envoi, retirée à sa fin", () => {
    const seen = [];
    beforeEach(() => {
        localStorage.clear();
        seen.length = 0;
        setActivePinia(createPinia());
    });

    it("présente à chaque écriture ; après un refus, elle reste (contre-audit de 0829b0a1, E1)", async () => {
        vi.doMock("../../src/composables/useMspCliSession", () => ({
            send: async (c) => {
                if (c === "status") {
                    return ["System Uptime: 0 seconds"];
                }
                seen.push(localStorage.getItem("trueglide-envoi-en-cours"));
                return ["###ERROR IN set: INVALID VALUE###"];
            },
            isConnectionClosedError: () => false,
            isMspCliSupported: () => true,
            MIN_FC_VERSION_FOR_MSP_CLI: "4.5.4",
        }));
        vi.doMock("../../src/js/trueglide/write_guard.js", async (orig) => ({
            ...(await orig()),
            backupBeforeWrite: async () => ({ ok: true, file: "f.txt", lines: ["set p_roll = 45"] }),
        }));
        const board = {
            carte: { uid: "u", profil: 0, profilRate: 0 },
            writes: [{ cli: "set p_roll = 50" }],
            cli: { "diff all": ["set p_roll = 45"], "dump all": ["set p_roll = 45"] },
        };
        vi.doMock("../../src/js/trueglide/offline/store.js", async (orig) => ({
            ...(await orig()),
            findBoardIndex: () => 0,
            setActiveBoard: () => {},
            loadBoard: () => board,
            saveBoard: () => {},
        }));
        vi.doMock("../../src/js/trueglide/offline/identity.js", async (orig) => ({
            ...(await orig()),
            sameBoard: () => ({ ok: true }),
        }));
        vi.doMock("../../src/js/serial_backend", () => ({ reinitializeConnection: () => {} }));
        vi.doMock("../../src/js/serial", () => ({ serial: { recorder: { data: { msp: {}, unsupported: {} } } } }));
        vi.doMock("../../src/js/tab_switch", () => ({ switchTab: vi.fn() }));
        const { connectionOpened, requestCleanReboot } = await import("../../src/js/trueglide/clean_boot");
        requestCleanReboot(() => {});
        connectionOpened();
        const { sendPrepared } = await import("../../src/js/trueglide/offline/send.js");
        Object.assign(useFlightControllerStore().config, { apiVersion: "1.49.0" });
        const r = await sendPrepared({ force: true, risksOk: true });
        expect(r).toMatchObject({ ok: false, reason: "refus" });
        expect(seen.length).toBeGreaterThan(0);
        expect(seen.every(Boolean)).toBe(true);
        expect(localStorage.getItem("trueglide-envoi-en-cours")).not.toBeNull();
    });
});
