// TrueGlide (essai TG-2612-E2) : la page Ports s'ouvre en tableau, une ligne par port, une colonne par fonction.
import { describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { ref } from "vue";

vi.mock("../../src/js/localization", () => ({ i18n: { getMessage: (key: string) => key } }));
vi.mock("i18next-vue", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("../../src/js/tab_switch", () => ({ switchTab: vi.fn() }));
vi.mock("../../src/composables/ports/usePeripherals", () => ({
    usePeripherals: () => ({
        isLoading: ref(false),
        supported: ref(true),
        serialPorts: ref([
            { identifier: 20, displayName: "USB VCP", inactiveReason: null, claims: [{ name: "msp", active: true }] },
            { identifier: 1, displayName: "UART2", inactiveReason: null, claims: [{ name: "rx", active: true }] },
            { identifier: 3, displayName: "UART4", inactiveReason: null, claims: [{ name: "msp_2", active: true }] },
        ]),
        canNodes: ref([]),
        sensors: ref([]),
        load: vi.fn(),
    }),
}));

import PortsTilesView from "../../src/components/tabs/ports/PortsTilesView.vue";

const stubs = {
    UiBox: { template: "<div class='tile'><slot /></div>" },
    TabLoadingState: true,
    UButton: { props: ["label"], template: "<button>{{ label }}</button>" },
    UIcon: true,
};

describe("TrueGlide : Ports en tableau (affichage)", () => {
    it("tableau par défaut : en-têtes et une ligne par port", async () => {
        const w = mount(PortsTilesView, { global: { stubs, mocks: { $t: (k: string) => k } } });
        await flushPromises();
        const rows = w.findAll("tbody tr").map((r) => r.findAll("td").map((c) => c.text()));
        expect(w.findAll("thead th").map((h) => h.text())).toEqual([
            "trueglidePortsColumnPort",
            "portsClaimMsp",
            "portsClaimRx",
            "portsClaimTelemetry",
        ]);
        expect(rows[0][0]).toBe("USB VCP");
        expect(rows[0][1]).not.toBe("–");
        expect(rows[0][2]).toBe("–");
        expect(rows[1][2]).not.toBe("–");
        expect(rows[2][1]).toBe("2");
        // only the help box at the top: no port tiles in table view
        expect(w.findAll(".tile").length).toBe(1);
    });
    it("« Tuiles » au clic ; tableau de nouveau à la prochaine ouverture", async () => {
        const w = mount(PortsTilesView, { global: { stubs, mocks: { $t: (k: string) => k } } });
        await flushPromises();
        await w
            .findAll("button")
            .find((b) => b.text() === "trueglidePortsViewTiles")!
            .trigger("click");
        expect(w.find("table").exists()).toBe(false);
        expect(w.findAll(".tile").length).toBe(4);
        w.unmount();
        const again = mount(PortsTilesView, { global: { stubs, mocks: { $t: (k: string) => k } } });
        await flushPromises();
        expect(again.find("table").exists()).toBe(true);
    });
});
