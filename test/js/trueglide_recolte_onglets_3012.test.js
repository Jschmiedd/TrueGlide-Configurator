// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : récolte de tous les onglets (30/12/2026, H1 et H2, trouvés par test/parcours/hors_ligne.cjs).
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { sidebarItems } from "../../src/components/sidebar/sidebar_items";
import { harvestTabs } from "../../src/js/trueglide/offline/harvest_tabs.js";
import { settle } from "../../src/js/trueglide/offline/harvest.js";

const read = (f) => fs.readFileSync(path.join(process.cwd(), f), "utf8");

describe("H1 : chaque onglet récolté s'annonce sous sa clé (sinon la récolte le croit fermé et s'arrête)", () => {
    const registry = read("src/js/vue_tab_registry.ts");
    const all = sidebarItems.map((i) => i.tab ?? i.key);
    const tabs = harvestTabs(sidebarItems, all).map((t) => t.tab);

    it("la liste n'est pas vide et contient l'onglet LED", () => {
        expect(tabs.length).toBeGreaterThan(20);
        expect(tabs).toContain("led_strip");
    });

    for (const tab of tabs) {
        it(tab, () => {
            const component = registry.match(new RegExp(`^\\s*${tab}: (\\w+),`, "m"))?.[1];
            const file = registry.match(
                new RegExp(`import ${component} from "\\.\\./(components/tabs/\\w+\\.vue)"`),
            )?.[1];
            expect(read(`src/${file}`).match(/\stab-name="([^"]+)"/)?.[1]).toBe(tab);
        });
    }
});

describe("H2 : un onglet n'est calme que si la carte a répondu", () => {
    // horloge et pause simulées : chaque tour avance le temps de la valeur donnée (100 ms, ou plus si la page se fige)
    async function run({ ticks, answered = () => true, count = () => 1, maxMs = 30000 }) {
        let now = 0;
        let tick = 0;
        const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
        const pause = async () => {
            now += ticks[tick++] ?? 100;
        };
        const result = await settle({ pause, busy: () => !answered(now), count: () => count(now), maxMs });
        clock.mockRestore();
        return { result, now };
    }

    it("page figée 2 s, puis réponse de la carte : la récolte attend la réponse", async () => {
        const { result, now } = await run({ ticks: [100, 2200], count: (t) => (t >= 2500 ? 2 : 1) });
        expect(result).toBe(true);
        expect(now).toBeGreaterThan(2500 + 1000);
    });

    it("lecture sans réponse : jamais calme", async () => {
        expect((await run({ ticks: [], answered: () => false, maxMs: 5000 })).result).toBe(false);
    });

    it("onglet calme : fini en moins de 2 s", async () => {
        const { result, now } = await run({ ticks: [] });
        expect(result).toBe(true);
        expect(now).toBeLessThan(2000);
    });
});
