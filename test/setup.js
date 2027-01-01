import { JSDOM } from "jsdom";
import { expect, vi } from "vitest";
import i18next from "i18next";
import { MspCancelledError } from "../src/js/msp/mspErrors";
import fr from "../locales/fr/messages.json";

// TrueGlide : textes du mode hors ligne (tfHl…) en français ; les autres clés sont rendues telles quelles
if (/[\\/]trueglide[^\\/]*$/i.test(expect.getState().testPath ?? "")) {
    const textes = Object.entries(fr).filter(([cle]) => cle.startsWith("tfHl"));
    i18next.init({
        lng: "fr",
        ns: ["messages"],
        defaultNS: ["messages"],
        showSupportNotice: false,
        initAsync: false,
        resources: {
            fr: {
                messages: Object.fromEntries(textes.map(([c, v]) => [c, v.message.replaceAll(/\$([1-9])/g, "{{$1}}")])),
            },
        },
    });
}

globalThis.addEventListener?.("unhandledrejection", (event) => {
    if (event.reason instanceof MspCancelledError) {
        event.preventDefault();
    }
});

const { window } = new JSDOM("");

Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(), // deprecated
        removeListener: vi.fn(), // deprecated
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
    })),
});

if (globalThis.HTMLDialogElement && !globalThis.HTMLDialogElement.prototype.showModal) {
    globalThis.HTMLDialogElement.prototype.showModal = function showModal() {
        this.open = true;
    };
}

if (globalThis.HTMLDialogElement && !globalThis.HTMLDialogElement.prototype.close) {
    globalThis.HTMLDialogElement.prototype.close = function close() {
        this.open = false;
        this.dispatchEvent(new Event("close"));
    };
}
