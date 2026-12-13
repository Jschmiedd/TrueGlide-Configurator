// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
    MAX_BOARDS,
    addBoard,
    boardLabel,
    findBoardIndex,
    listBoards,
    loadBoard,
    placeFor,
    removeBoard,
    saveBoard,
    setActiveBoard,
    storedBytes,
} from "../../src/js/trueglide/offline/store.js";

function memory() {
    const m = new Map();
    return {
        getItem: (k) => (m.has(k) ? m.get(k) : null),
        setItem: (k, v) => m.set(k, String(v)),
        removeItem: (k) => m.delete(k),
    };
}
const rec = (uid, drone, extra = {}) => ({
    format: "trueglide-carte",
    version: 1,
    date: "2026-11-02T10:00:00.000Z",
    carte: { nom: "SPEEDYBEEF405MINI", uid, drone },
    msp: {},
    writes: [],
    ...extra,
});

describe("Cartes hors ligne : jusqu'à 6 dans le navigateur", () => {
    it("garde 6 cartes, la dernière ajoutée devient active", () => {
        const s = memory();
        expect(MAX_BOARDS).toBe(6);
        addBoard(rec("a", "DRONE1"), s);
        addBoard(rec("b", "Drone B"), s);
        addBoard(rec("c", "Drone C"), s);
        addBoard(rec("d", "Drone D"), s);
        addBoard(rec("e", "Drone E"), s);
        addBoard(rec("f", "Drone F"), s);
        expect(listBoards(s).map((b) => b.rec.carte.drone)).toEqual([
            "DRONE1",
            "Drone B",
            "Drone C",
            "Drone D",
            "Drone E",
            "Drone F",
        ]);
        expect(loadBoard(s).carte.drone).toBe("Drone F");
    });

    it("une nouvelle récolte du même drone remplace sa carte (changements préparés compris)", () => {
        const s = memory();
        addBoard(rec("a", "DRONE1", { writes: [{ code: 1, payload: "00" }] }), s);
        addBoard(rec("b", "Drone B"), s);
        expect(placeFor("a", s)).toBe(0);
        addBoard(rec("a", "DRONE1"), s);
        expect(listBoards(s)).toHaveLength(2);
        expect(listBoards(s)[0].rec.writes).toEqual([]);
        expect(loadBoard(s).carte.uid).toBe("a");
    });

    it("refuse une 7e carte, et accepte après une suppression", () => {
        const s = memory();
        ["a", "b", "c", "d", "e", "f"].forEach((u) => addBoard(rec(u, u), s));
        expect(placeFor("g", s)).toBe(-1);
        expect(() => addBoard(rec("g", "g"), s)).toThrow(/6 cartes/);
        removeBoard(1, s);
        expect(addBoard(rec("g", "g"), s)).toBe(1);
        expect(listBoards(s).map((b) => b.rec.carte.uid)).toEqual(["a", "g", "c", "d", "e", "f"]);
    });

    it("la carte active reçoit les écritures ; les autres ne changent pas", () => {
        const s = memory();
        addBoard(rec("a", "DRONE1"), s);
        addBoard(rec("b", "Drone B"), s);
        setActiveBoard(0, s);
        const active = loadBoard(s);
        active.writes.push({ code: 2, payload: "01" });
        saveBoard(active, s);
        expect(listBoards(s)[0].rec.writes).toHaveLength(1);
        expect(listBoards(s)[1].rec.writes).toHaveLength(0);
        expect(findBoardIndex("b", s)).toBe(1);
        expect(findBoardIndex("zz", s)).toBe(-1);
    });

    it("reprend l'ancienne carte unique gardée avant cette version", () => {
        const s = memory();
        s.setItem("trueglide-carte-hors-ligne", JSON.stringify(rec("a", "DRONE1")));
        expect(loadBoard(s).carte.uid).toBe("a");
        addBoard(rec("b", "Drone B"), s);
        expect(listBoards(s)).toHaveLength(2);
        expect(s.getItem("trueglide-carte-hors-ligne")).toBe(null);
    });

    it("nom affiché : nom du drone puis carte ; sinon le nom lu dans la récolte", () => {
        expect(boardLabel(rec("a", "DRONE1"))).toBe("DRONE1 (SPEEDYBEEF405MINI)");
        // MSP2_GET_TEXT type 2 : « 02, longueur, texte »
        const old = rec("a", undefined, { msp: { "12294:02": "020644524f4e4531" } });
        expect(boardLabel(old)).toBe("DRONE1 (SPEEDYBEEF405MINI)");
        expect(boardLabel(rec("a", ""))).toBe("SPEEDYBEEF405MINI");
    });
});

describe("TrueGlide (13/12/2026) : place prise par les cartes hors ligne", () => {
    it("storedBytes : 2 octets par caractère gardé, 0 sans carte", () => {
        const mem = new Map();
        const storage = {
            getItem: (k) => mem.get(k) ?? null,
            setItem: (k, v) => mem.set(k, String(v)),
            removeItem: (k) => mem.delete(k),
        };
        expect(storedBytes(storage)).toBe(0);
        mem.set("trueglide-cartes-hors-ligne", "x".repeat(1000));
        expect(storedBytes(storage)).toBe(2000);
        expect(
            storedBytes({
                getItem: () => {
                    throw new Error("bloqué");
                },
            }),
        ).toBe(0);
    });
});
