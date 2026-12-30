// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Essai TG-2612-L4 (15/12/2026) : « set rx_uart = » tapé sans valeur dans le CLI hors ligne était gardé comme
// changement préparé (« Changements préparés hors ligne : 1 »). Valeur vide ou hors de ce que la carte annonce : refusé.
import { describe, expect, it } from "vitest";
import { OfflineBoard, invalidSetValue } from "../../src/js/trueglide/offline/board.js";

const recording = () => ({
    cli: {
        "dump all": ["set rx_uart = UART1", "set motor_poles = 14", "set craft_name = A"],
        "get rx_uart": ["rx_uart = UART1", "Allowed values: NONE, UART1, UART2, UART6", ""],
        "get motor_poles": ["motor_poles = 14", "Allowed range: 4 - 255", ""],
    },
    writes: [],
});
const board = (rec) => new OfflineBoard(rec, { writes: new Set(), live: new Set(), names: {} });

describe("CLI hors ligne : valeur d'un « set »", () => {
    it("valeur vide : refusée, rien de gardé", () => {
        const rec = recording();
        const r = board(rec).cli("set rx_uart =");
        expect(r[0]).toMatch(/valeur manquante, refusé/);
        expect(rec.writes).toEqual([]);
        expect(board(rec).cli("set rx_uart = ")[0]).toMatch(/valeur manquante/);
    });
    it("hors de la liste annoncée : refusée ; dans la liste (casse libre) : gardée", () => {
        const rec = recording();
        const b = board(rec);
        expect(b.cli("set rx_uart = UART9")[0]).toMatch(/valeur non permise \(permises : NONE, UART1, UART2, UART6\)/);
        expect(rec.writes).toEqual([]);
        // le firmware écrit la valeur de sa liste (audit de d3ccc4b3, D14)
        expect(b.cli("set rx_uart = uart6")).toEqual(["rx_uart set to UART6"]);
        expect(rec.writes).toEqual([{ cli: "set rx_uart = uart6" }]);
    });
    it("plage annoncée : hors plage ou pas un nombre refusé ; dans la plage gardé", () => {
        const rec = recording();
        const b = board(rec);
        expect(b.cli("set motor_poles = 2")[0]).toMatch(/hors plage \(4 à 255\)/);
        expect(b.cli("set motor_poles = abc")[0]).toMatch(/hors plage/);
        expect(rec.writes).toEqual([]);
        expect(b.cli("set motor_poles = 12")).toEqual(["motor_poles set to 12"]);
    });
    it("rien d'annoncé pour ce réglage : accepté comme avant", () => {
        expect(invalidSetValue(recording(), "set craft_name = B")).toBeNull();
        expect(invalidSetValue(recording(), "set craft_name =")).toBe("valeur manquante");
    });
});
