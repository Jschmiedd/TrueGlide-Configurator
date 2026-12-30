// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : contre-audit de 0829b0a1, lot A (E1, E2, E3, E9). Chaque test échoue sur 0829b0a1.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30000 });
import { createPinia, setActivePinia } from "pinia";
import { useFlightControllerStore } from "../../src/stores/fc";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { OfflineBoard, emptyRecording, writeCodes } from "../../src/js/trueglide/offline/board.js";

const MARK = "trueglide-envoi-en-cours";

// envoi avec les modules de la carte simulés ; cli(c) répond à chaque commande ; rend sendPrepared et les commandes vues
async function sendSetup({ cli, saved = { ok: true, verified: true, lost: false, mismatches: [], after: [] }, board }) {
    vi.resetModules();
    const seen = [];
    vi.doMock("../../src/composables/useMspCliSession", () => ({
        send: async (c) => {
            if (c === "status") {
                return ["System Uptime: 0 seconds"];
            }
            seen.push(c);
            return cli(c);
        },
        isConnectionClosedError: (e) => /closed/i.test(String(e?.message ?? e)),
        isMspCliSupported: () => true,
        MIN_FC_VERSION_FOR_MSP_CLI: "4.5.4",
    }));
    vi.doMock("../../src/js/trueglide/write_guard.js", async (orig) => ({
        ...(await orig()),
        backupBeforeWrite: async () => ({ ok: true, file: "f.txt", lines: ["set p_roll = 45"] }),
        saveAndVerify: async () => saved,
    }));
    vi.doMock("../../src/js/trueglide/offline/store.js", async (orig) => ({
        ...(await orig()),
        findBoardIndex: () => 0,
        setActiveBoard: () => true,
        loadBoard: () => board(),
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
    Object.assign(useFlightControllerStore().config, { apiVersion: "1.49.0", uid: [1, 2, 3] });
    return { sendPrepared, seen };
}

const makeBoard = (extra = {}) => ({
    id: "carte-a",
    rev: 3,
    carte: { uid: "000000010000000200000003", profil: 0, profilRate: 0 },
    writes: [{ cli: "set p_roll = 50" }, { cli: "set i_roll = 90" }],
    cli: { "diff all": ["set p_roll = 45"], "dump all": ["set p_roll = 45", "set i_roll = 80"] },
    ...extra,
});

describe("E1 : la marque « envoi coupé » reste tant que l'envoi n'a pas fini proprement", () => {
    beforeEach(() => {
        localStorage.clear();
        setActivePinia(createPinia());
    });

    it("liaison coupée après le 1er « set » : marque gardée, la carte sera redémarrée à sa connexion", async () => {
        const { sendPrepared } = await sendSetup({
            board: () => makeBoard(),
            cli: (c) => {
                if (c === "set i_roll = 90") {
                    throw new Error("connection closed");
                }
                const m = c.match(/^set\s+(\w+)\s*=\s*(.*)$/i);
                return m ? [`${m[1]} set to ${m[2]}`] : [];
            },
        });
        const r = await sendPrepared({ force: true, risksOk: true });
        expect(r.ok).toBe(false);
        const cb = await import("../../src/js/trueglide/clean_boot");
        expect(cb.interruptedSendPending({ uid: "000000010000000200000003" })).toBe(true);
    });

    it("envoi réussi : marque retirée", async () => {
        const { sendPrepared } = await sendSetup({
            board: () => makeBoard(),
            cli: (c) => {
                const m = c.match(/^set\s+(\w+)\s*=\s*(.*)$/i);
                return m ? [`${m[1]} set to ${m[2]}`] : [];
            },
        });
        const r = await sendPrepared({ force: true, risksOk: true });
        expect(r.ok).toBe(true);
        expect(localStorage.getItem(MARK)).toBeNull();
    });
});

describe("E2 : marque consommée seulement par la carte de l'envoi, jamais hors ligne", () => {
    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
        vi.resetModules();
    });

    it("envoi coupé : la carte hors ligne et un autre drone ne la prennent pas ; la bonne carte oui", async () => {
        const cb = await import("../../src/js/trueglide/clean_boot");
        cb.markSendStarted("aaaa");
        cb.markSendEnded({ keep: true });
        const reboot = vi.fn();
        expect(cb.rebootAfterInterruptedSend(reboot, { uid: "aaaa", offline: true })).toBe(false);
        expect(cb.rebootAfterInterruptedSend(reboot, { uid: "bbbb" })).toBe(false);
        expect(reboot).not.toHaveBeenCalled();
        expect(cb.rebootAfterInterruptedSend(reboot, { uid: "aaaa" })).toBe(true);
        expect(reboot).toHaveBeenCalledTimes(1);
    });

    it("passerelle ESC (carte inconnue) : chaque vraie carte redémarre une fois, jamais la carte hors ligne", async () => {
        const esc = await import("../../src/js/trueglide/esc_tab.js");
        sessionStorage.setItem("trueglide-passerelle-esc", "[]");
        const reboot = vi.fn();
        expect(esc.rebootAfterEscPassthrough(reboot, { uid: "aaaa", offline: true })).toBe(false);
        for (const uid of ["bbbb", "aaaa"]) {
            expect(esc.rebootAfterEscPassthrough(reboot, { uid })).toBe(true);
            expect(esc.rebootAfterEscPassthrough(reboot, { uid })).toBe(false);
        }
        expect(reboot).toHaveBeenCalledTimes(2);
    });
});

describe("E3 : carte hors ligne changée entre la question et l'envoi : rien n'est envoyé", () => {
    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
        setActivePinia(createPinia());
    });

    it("version (rev) différente de celle montrée : refus, aucune commande envoyée", async () => {
        const { sendPrepared, seen } = await sendSetup({
            board: () => makeBoard({ rev: 4, writes: [{ cli: "set p_roll = 50" }, { cli: "set i_roll = 95" }] }),
            cli: () => [],
        });
        const r = await sendPrepared({ force: true, risksOk: true, seen: { id: "carte-a", rev: 3 } });
        expect(r).toMatchObject({ ok: false, reason: "changeeAilleurs" });
        expect(seen).toEqual([]);
    });
});

describe("E9 : commande du CLI au nom d'une propriété d'objet", () => {
    for (const c of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
        it(`« ${c} » : réponse texte, pas d'exception`, () => {
            const b = new OfflineBoard(emptyRecording(), writeCodes(MSPCodes));
            const reply = b.cli(c);
            expect(Array.isArray(reply)).toBe(true);
            expect(reply.every((l) => typeof l === "string")).toBe(true);
        });
    }
});
