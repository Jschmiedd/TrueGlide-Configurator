// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Essai TG-2612-U2 (15/12/2026) : Ctrl+A dans le CLI sélectionnait aussi le journal ouvert.
import { describe, expect, it } from "vitest";
import { selectAllInside } from "../../src/js/trueglide/select_all";

function page() {
    document.body.innerHTML = '<div id="cli">diff all</div><div id="log">journal</div>';
    return { cli: document.getElementById("cli")!, log: document.getElementById("log")! };
}

function key(init: KeyboardEventInit) {
    return new KeyboardEvent("keydown", { cancelable: true, ...init });
}

describe("Ctrl+A dans une zone de texte", () => {
    it("Ctrl+A dans le CLI : seulement le texte du CLI, pas le journal", () => {
        const { cli } = page();
        const event = key({ key: "a", ctrlKey: true });
        expect(selectAllInside(event, cli)).toBe(true);
        expect(event.defaultPrevented).toBe(true);
        expect(globalThis.getSelection()?.toString()).toBe("diff all");
    });

    it("Cmd+A (Mac) aussi", () => {
        const { log } = page();
        expect(selectAllInside(key({ key: "A", metaKey: true }), log)).toBe(true);
        expect(globalThis.getSelection()?.toString()).toBe("journal");
    });

    it("autres touches : rien n'est changé", () => {
        const { cli } = page();
        for (const init of [{ key: "a" }, { key: "c", ctrlKey: true }, { key: "a", ctrlKey: true, shiftKey: true }]) {
            const event = key(init);
            expect(selectAllInside(event, cli)).toBe(false);
            expect(event.defaultPrevented).toBe(false);
        }
    });
});
