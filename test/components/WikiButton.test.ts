/*
 * This file is part of Betaflight.
 *
 * Betaflight is free software. You can redistribute this software
 * and/or modify this software under the terms of the GNU General
 * Public License as published by the Free Software Foundation,
 * either version 3 of the License, or (at your option) any later
 * version.
 *
 * Betaflight is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 *
 * See the GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public
 * License along with this software.
 *
 * If not, see <http://www.gnu.org/licenses/>.
 */

import { describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";

// TrueGlide: the Wiki button opens the built-in wiki (readable offline) in the Help tab instead of betaflight.com.
const { switchTab } = vi.hoisted(() => ({ switchTab: vi.fn() }));
vi.mock("@/js/tab_switch", () => ({ switchTab }));

import WikiButton, { wikiPageForTab } from "../../src/components/elements/WikiButton.vue";
import { DOCS_LANGUAGES, WIKI_INDEX, getPage, takeRequestedDocsPage } from "../../src/js/trueglide/docs.js";

async function clickFor(docUrl: string) {
    const wrapper = mount(WikiButton, {
        props: { docUrl },
        global: {
            mocks: { $t: (key: string) => key },
            stubs: { UButton: { template: "<button @click=\"$emit('click')\"><slot /></button>" } },
        },
    });
    await wrapper.find("button").trigger("click");
    // the tab switch is imported on demand
    await vi.waitFor(() => expect(switchTab).toHaveBeenCalled());
    return takeRequestedDocsPage();
}

describe("WikiButton", () => {
    it.each([
        ["setup", "wiki/menu.md"],
        ["pid_tuning", "wiki/menu.md"],
        ["led_strip", "wiki/menu.md"],
        ["onboard_logging", "wiki/journaux.md"],
        ["firmware_flasher", "wiki/installation.md"],
        ["auxiliary", "wiki/menu.md"],
        ["osd", "wiki/osd-debug.md"],
        ["gps", "wiki/navigation-gps.md"],
    ])("opens the built-in wiki page of the %s tab in the Help tab", async (tabKey, page) => {
        switchTab.mockClear();

        expect(await clickFor(tabKey)).toBe(page);
        expect(switchTab).toHaveBeenCalledWith("help", { mode: "shared" });
    });

    it("accepts a key written with dashes", () => {
        expect(wikiPageForTab("firmware-flasher")).toBe("wiki/installation.md");
    });

    it("opens the wiki index when no tab is given", () => {
        expect(wikiPageForTab("")).toBe(WIKI_INDEX);
    });

    it("only points to pages that exist in every wiki language", () => {
        const keys = ["setup", "firmware_flasher", "trueglide", "trueglide_tune", "osd", "onboard_logging", "gps"];
        for (const lang of DOCS_LANGUAGES) {
            for (const key of keys) {
                expect(getPage(lang, wikiPageForTab(key)), `${lang}/${key}`).not.toBeNull();
            }
            expect(getPage(lang, WIKI_INDEX)).not.toBeNull();
        }
    });
});
