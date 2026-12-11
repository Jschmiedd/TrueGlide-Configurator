import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { boardChanged, offlineState } from "../../src/js/trueglide/offline/harvest_state.js";

// TrueGlide (11/12/2026) : changer de carte hors ligne (liste des ports ou « Ouvrir un fichier carte… ») doit changer
// offlineState.version, suivi par le bandeau du haut (TrueGlideOfflineBar.vue) ; l'événement seul ne suffisait pas.
describe("hors ligne : changement de carte, le bandeau suit", () => {
    it("boardChanged change la version et envoie l'événement", () => {
        let events = 0;
        const on = () => events++;
        globalThis.addEventListener?.("trueglide-offline-changed", on);
        const before = offlineState.version;
        boardChanged();
        expect(offlineState.version).toBe(before + 1);
        if (globalThis.addEventListener) {
            expect(events).toBe(1);
            globalThis.removeEventListener("trueglide-offline-changed", on);
        }
    });
    it("ConnectButton appelle boardChanged après setActiveBoard et après addBoard", () => {
        const src = readFileSync(
            path.resolve(__dirname, "../../src/components/device-picker/ConnectButton.vue"),
            "utf8",
        );
        expect(src).toMatch(/setActiveBoard\(b\.index\);\s*\n(\s*\/\/[^\n]*\n)?\s*boardChanged\(\);/);
        expect(src).toMatch(/addBoard\(parseBoardFile\([^\n]*\);\s*\n(\s*\/\/[^\n]*\n)?\s*boardChanged\(\);/);
        expect(src).not.toMatch(/dispatchEvent\?\.\(new Event\("trueglide-offline-changed"\)\)/);
    });
});
