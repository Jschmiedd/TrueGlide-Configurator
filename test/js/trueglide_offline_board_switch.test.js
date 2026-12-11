// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Essai TG-2612-H7V1 (11/12/2026) : après le choix d'une autre carte hors ligne, le bandeau montrait encore la carte
// précédente. Le bandeau relit la carte quand offlineState.version change : le choix doit passer par boardChanged().
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { boardChanged, offlineState } from "../../src/js/trueglide/offline/harvest_state.js";

describe("Carte hors ligne : changement de carte", () => {
    it("boardChanged() change la version relue par le bandeau", () => {
        const before = offlineState.version;
        boardChanged();
        expect(offlineState.version).toBe(before + 1);
    });

    it("le choix d'une carte hors ligne et l'ouverture d'un fichier carte passent par boardChanged()", () => {
        const src = readFileSync(resolve(process.cwd(), "src/components/device-picker/ConnectButton.vue"), "utf8");
        expect(src).toMatch(/setActiveBoard\(b\.index\);\s*(\/\/[^\n]*\n\s*)*boardChanged\(\);/);
        expect(src).not.toContain('dispatchEvent?.(new Event("trueglide-offline-changed"))');
    });
});
