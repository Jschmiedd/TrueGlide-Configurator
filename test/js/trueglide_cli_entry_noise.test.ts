// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Essai TG-2612-L2 (13/12/2026) : à l'entrée dans le CLI, des restes d'octets MSP (« #&>µ ») s'affichaient avant le
// message d'accueil. Rien n'est affiché avant « Entering CLI ».
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useCli } from "../../src/composables/useCli";
import CliAutoComplete from "../../src/js/CliAutoComplete";
import { useAppInfoStore } from "../../src/stores/appInfo";
import { useConnectionStore } from "../../src/stores/connection";

const BANNER = "\r\nEntering CLI Mode, type 'exit' to reboot, or 'help'\r\n\r\n# ";

function makeCli() {
    const cli = useCli();
    cli.windowWrapperRef.value = document.createElement("div");
    cli.cliWindowRef.value = document.createElement("div");
    return cli;
}

const shown = (cli: ReturnType<typeof makeCli>) => cli.windowWrapperRef.value?.textContent ?? "";

describe("TrueGlide : entrée dans le CLI sans caractères parasites", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        const connectionStore = useConnectionStore();
        connectionStore.cliActive = true;
        connectionStore.cliValid = false;
        CliAutoComplete.builder.state = "reset";
        useAppInfoStore().operatingSystem = "Linux";
        vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
            // affichage immédiat ; 0 : aucun affichage en attente, l'écriture suivante s'affiche aussi
            cb(0);
            return 0;
        });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        useConnectionStore().cliValid = false;
        CliAutoComplete.builder.state = "reset";
    });

    it.each([
        ["en une fois", [`#&>µ${BANNER}`]],
        ["restes puis accueil", ["#&>µ\r\n", BANNER]],
        ["un octet à la fois", `#&>µ${BANNER}`.split("")],
    ])("restes d'octets avant l'accueil (%s) : non affichés, CLI valide", (_label, chunks) => {
        const cli = makeCli();
        for (const c of chunks) {
            cli.read(new TextEncoder().encode(c));
        }
        expect(useConnectionStore().cliValid).toBe(true);
        expect(shown(cli)).toContain("Entering CLI Mode");
        expect(shown(cli)).not.toContain("#&>");
        expect(shown(cli).indexOf("Entering CLI Mode")).toBe(0);
    });

    it("accueil normal : affiché comme avant", () => {
        const cli = makeCli();
        cli.read(new TextEncoder().encode(BANNER));
        expect(useConnectionStore().cliValid).toBe(true);
        expect(shown(cli)).toContain("Entering CLI Mode, type 'exit' to reboot, or 'help'");
    });

    it("sans message d'accueil : tout est affiché quand l'invite arrive", () => {
        const cli = makeCli();
        cli.read(new TextEncoder().encode("\r\nautre texte CLI\r\n\r\n# "));
        expect(shown(cli)).toContain("autre texte CLI");
    });
});

describe("TrueGlide : entrée dans le CLI, texte gardé limité", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        const connectionStore = useConnectionStore();
        connectionStore.cliActive = true;
        connectionStore.cliValid = false;
        CliAutoComplete.builder.state = "reset";
        useAppInfoStore().operatingSystem = "Linux";
        vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
            cb(0);
            return 0;
        });
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        useConnectionStore().cliValid = false;
    });

    it("ni accueil ni invite : le texte reçu s'affiche après 2 s (rien n'est caché sans fin)", () => {
        const cli = makeCli();
        cli.read(new TextEncoder().encode("\r\nréponse inattendue"));
        expect(shown(cli)).toBe("");
        vi.advanceTimersByTime(2000);
        expect(shown(cli)).toContain("inattendue");
    });

    it("plus de 512 caractères sans accueil : tout est affiché tout de suite", () => {
        const cli = makeCli();
        cli.read(new TextEncoder().encode(`\r\n${"x".repeat(600)}`));
        expect(shown(cli).length).toBeGreaterThan(512);
    });

    it("accueil arrivé avant 2 s : le délai n'affiche pas les restes ensuite", () => {
        const cli = makeCli();
        cli.read(new TextEncoder().encode("#&>\r\n"));
        cli.read(new TextEncoder().encode(BANNER));
        vi.advanceTimersByTime(3000);
        expect(shown(cli)).not.toContain("#&>");
        expect(shown(cli).startsWith("Entering CLI Mode")).toBe(true);
    });
});
