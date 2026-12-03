<template>
    <div class="wiki-btn-wrapper">
        <!-- TrueGlide: opens the built-in wiki (readable offline) in the Help tab, not a web page -->
        <UButton
            id="button-documentation"
            :aria-label="$t('betaflightSupportButton')"
            color="primary"
            variant="solid"
            class="wiki-btn uppercase font-bold tracking-wide whitespace-nowrap"
            @click="openWiki"
        >
            {{ $t("betaflightSupportButton") }}
        </UButton>
    </div>
</template>

<script lang="ts">
import { defineComponent } from "vue";
import { WIKI_INDEX, requestDocsPage } from "@/js/trueglide/docs.js";

// TrueGlide: wiki page shown for a tab's Wiki button (built-in wiki, readable offline). Tabs without a dedicated
// page open the menu page, which describes every tab.
const WIKI_PAGE_BY_TAB: Record<string, string> = {
    firmware_flasher: "wiki/installation.md",
    trueglide: "wiki/menu.md",
    trueglide_tune: "wiki/assistant-reglage.md",
    osd: "wiki/osd-debug.md",
    onboard_logging: "wiki/journaux.md",
    logging: "wiki/journaux.md",
    blackbox: "wiki/journaux.md",
    gps: "wiki/navigation-gps.md",
    flight_plan: "wiki/navigation-gps.md",
};

export function wikiPageForTab(docUrl: string): string {
    if (!docUrl) {
        return WIKI_INDEX;
    }
    const key = docUrl.toLowerCase().replaceAll("-", "_");
    return WIKI_PAGE_BY_TAB[key] ?? "wiki/menu.md";
}

export default defineComponent({
    name: "WikiButton",
    props: {
        /** The tab key (e.g. "pid_tuning") used to pick the built-in wiki page. */
        docUrl: {
            type: String,
            required: true,
        },
    },
    setup(props) {
        function openWiki() {
            requestDocsPage(wikiPageForTab(props.docUrl));
            // imported on demand: tab_switch imports the tab registry, which imports the tabs using this button
            void import("@/js/tab_switch").then(({ switchTab }) => switchTab("help", { mode: "shared" }));
        }
        return { openWiki };
    },
});
</script>

<style lang="less">
.wiki-btn-wrapper {
    float: inline-end;
    margin-top: -45px;

    .wiki-btn {
        padding: 1px 9px;
        font-size: 10px;
        line-height: 17px;
        letter-spacing: 0.03em;
        transition: all ease 0.2s;
    }
}
</style>
