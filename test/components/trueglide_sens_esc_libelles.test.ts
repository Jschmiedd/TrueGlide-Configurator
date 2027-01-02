// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : libellés « Normal » et « Inversé » du sens des moteurs : ils suivent l'appui, et la langue.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import i18next from "i18next";
import EscDshotDirectionDialog from "../../src/components/dialogs/EscDshotDirectionDialog.vue";

const pilote = vi.hoisted(() => ({ appels: [] as string[] }));
vi.mock("../../src/composables/motors/escDshotDirection/EscDshotDirectionMotorDriver", () => ({
    default: class {
        constructor() {
            return new Proxy(this, {
                get: (_, nom) => (nom === "then" ? undefined : () => void pilote.appels.push(String(nom))),
            });
        }
    },
}));

const P = "escDshotDirectionDialog-";
const TEXTES = { CommandNormal: "normal", CommandReverse: "reverse", ReleaseToStop: "release" };
let avant: string;
let w: VueWrapper;
const boutons = () => w.findAll(`#${P}CommandsWrapper button`);
const libelles = () => boutons().map((b) => b.text());

beforeEach(async () => {
    avant = i18next.language;
    for (const [cle, texte] of Object.entries(TEXTES)) {
        i18next.addResource("en", "messages", P + cle, `en ${texte}`);
        i18next.addResource("fr", "messages", P + cle, `fr ${texte}`);
    }
    await i18next.changeLanguage("en");
    pilote.appels.length = 0;
    setActivePinia(createPinia());
    HTMLDialogElement.prototype.showModal = function () {
        this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close = function () {
        this.removeAttribute("open");
    };
    w = mount(EscDshotDirectionDialog, {
        props: { motorConfig: { escProtocolIsDshot: true, numberOfMotors: 4, motorStopValue: 1000 } as never },
        attachTo: document.body,
    });
    Object.assign((w.vm.$ as unknown as { setupState: object }).setupState, {
        showMainContent: true,
        showSecondAction: true,
        selectedMotor: 0,
    });
    await w.vm.$nextTick();
});
afterEach(async () => {
    w.unmount();
    await i18next.changeLanguage(avant);
});

describe("libellés du sens des moteurs", () => {
    it.each([
        [0, ["en release", "en reverse"]],
        [1, ["en normal", "en release"]],
    ])("bouton %i : appui puis relâche", async (i, pendant) => {
        expect(libelles()).toEqual(["en normal", "en reverse"]);
        await boutons()[i].trigger("mousedown");
        expect(libelles()).toEqual(pendant);
        expect(pilote.appels).toEqual(["setEscSpinDirection", "spinMotor"]);
        await boutons()[i].trigger("mouseup");
        expect(libelles()).toEqual(["en normal", "en reverse"]);
        expect(pilote.appels).toEqual(["setEscSpinDirection", "spinMotor", "stopAllMotors"]);
    });

    it("langue changée sans recharger la page", async () => {
        await i18next.changeLanguage("fr");
        await w.vm.$nextTick();
        expect(libelles()).toEqual(["fr normal", "fr reverse"]);
        expect(pilote.appels).toEqual([]);
    });
});
