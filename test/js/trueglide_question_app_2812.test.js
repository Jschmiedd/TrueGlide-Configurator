// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : questions dans l'application à la place de confirm() (audit du protocole hors ligne, 28/12/2026).
import { beforeEach, describe, expect, it, vi } from "vitest";

// ces tests importent useCli ou MSPHelper (gros modules) : plus de temps au premier import (audit A4)
vi.setConfig({ testTimeout: 30000 });
import { createPinia, setActivePinia } from "pinia";
import { useDialogStore } from "../../src/stores/dialog";
import { askConfirm, tellUser } from "../../src/js/trueglide/ask";

describe("askConfirm", () => {
    beforeEach(() => setActivePinia(createPinia()));

    it("ouvre la fenêtre du logiciel avec le texte ; « oui » seulement par le bouton d'accord", async () => {
        const answer = askConfirm("Envoyer 2 changements ?");
        await new Promise((r) => setTimeout(r, 0));
        const store = useDialogStore();
        expect(store.activeDialog?.type).toBe("TrueGlideConfirmDialog");
        expect(store.activeDialog?.props.text).toBe("Envoyer 2 changements ?");
        store.activeDialog.listeners.yes();
        expect(await answer).toBe(true);
        expect(store.activeDialog).toBeNull();
    });

    it("Annuler, Échap ou clic à côté (événement « no ») : false", async () => {
        const answer = askConfirm("Envoyer ?");
        await new Promise((r) => setTimeout(r, 0));
        useDialogStore().activeDialog.listeners.no();
        expect(await answer).toBe(false);
    });

    it("deux questions : la 2e attend la réponse à la 1re", async () => {
        const first = askConfirm("A ?");
        const second = askConfirm("B ?");
        await new Promise((r) => setTimeout(r, 0));
        const store = useDialogStore();
        expect(store.activeDialog.props.text).toBe("A ?");
        store.activeDialog.listeners.no();
        expect(await first).toBe(false);
        await new Promise((r) => setTimeout(r, 0));
        expect(store.activeDialog.props.text).toBe("B ?");
        store.activeDialog.listeners.yes();
        expect(await second).toBe(true);
    });

    it("message seul : un bouton, fenêtre fermée ensuite", async () => {
        const done = tellUser("Relecture : 1 écart");
        await new Promise((r) => setTimeout(r, 0));
        const store = useDialogStore();
        expect(store.activeDialog.props.info).toBe(true);
        store.activeDialog.listeners.yes();
        await done;
        expect(store.activeDialog).toBeNull();
    });
});

describe("TrueGlideConfirmDialog", () => {
    async function open(props) {
        const { mount } = await import("@vue/test-utils");
        const { nextTick } = await import("vue");
        const { default: Dialog } = await import("../../src/components/dialogs/TrueGlideConfirmDialog.vue");
        const wrapper = mount(Dialog, {
            props,
            attachTo: document.body,
            global: { mocks: { $t: (k) => k } },
        });
        wrapper.vm.show();
        for (let i = 0; i < 5; i++) {
            await nextTick();
            await new Promise((r) => setTimeout(r, 0));
        }
        return wrapper;
    }
    const buttons = () => [...document.body.querySelectorAll("button")];

    it("texte affiché tel quel (pas de HTML), « Annuler » a le focus", async () => {
        const w = await open({ text: "<b>set p_roll = 50</b>" });
        expect(document.body.textContent).toContain("<b>set p_roll = 50</b>");
        expect(document.body.querySelector("b")).toBeNull();
        expect(document.activeElement?.textContent?.trim()).toBe("cancel");
        w.unmount();
    });

    it("Échap : « no », jamais « yes »", async () => {
        const w = await open({ text: "Envoyer ?" });
        document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        for (let i = 0; i < 3; i++) {
            await new Promise((r) => setTimeout(r, 0));
        }
        expect(w.emitted("no")).toBeTruthy();
        expect(w.emitted("yes")).toBeFalsy();
        w.unmount();
    });

    it("bouton d'accord : « yes »", async () => {
        const w = await open({ text: "Envoyer ?" });
        buttons()
            .find((b) => b.textContent.trim() === "tfConfirmYes")
            .click();
        expect(w.emitted("yes")).toBeTruthy();
        w.unmount();
    });
});

describe("askConfirm : fenêtre remplacée", () => {
    it("une autre fenêtre prend la place : réponse « non », l'autre fenêtre reste, la question suivante s'affiche", async () => {
        const { pinia } = await import("../../src/js/pinia_instance");
        const store = useDialogStore(pinia);
        const first = askConfirm("Envoyer ?");
        await new Promise((r) => setTimeout(r, 0));
        expect(store.activeDialog?.type).toBe("TrueGlideConfirmDialog");
        store.open("InformationDialog", { title: "Connexion perdue" });
        expect(await first).toBe(false);
        expect(store.activeDialog?.type).toBe("InformationDialog");
        store.close();
        const second = askConfirm("Encore ?");
        await new Promise((r) => setTimeout(r, 0));
        expect(store.activeDialog?.props.text).toBe("Encore ?");
        store.activeDialog.listeners.yes();
        expect(await second).toBe(true);
    });
    it("fenêtre fermée sans réponse : « non »", async () => {
        const { pinia } = await import("../../src/js/pinia_instance");
        const store = useDialogStore(pinia);
        const answer = askConfirm("Envoyer ?");
        await new Promise((r) => setTimeout(r, 0));
        store.close();
        expect(await answer).toBe(false);
    });
});

describe("askConfirm : une autre fenêtre déjà ouverte (audit N4)", () => {
    it("la question attend qu'elle soit fermée, sans la faire disparaître", async () => {
        const { pinia } = await import("../../src/js/pinia_instance");
        const store = useDialogStore(pinia);
        let closedBy = null;
        store.open("InformationDialog", { title: "Connexion" }, { confirm: () => (closedBy = "bouton") });
        const answer = askConfirm("Envoyer ?");
        await new Promise((r) => setTimeout(r, 0));
        // l'autre fenêtre est toujours là, avec ses boutons
        expect(store.activeDialog?.type).toBe("InformationDialog");
        store.activeDialog.listeners.confirm();
        expect(closedBy).toBe("bouton");
        store.close();
        await new Promise((r) => setTimeout(r, 0));
        expect(store.activeDialog?.type).toBe("TrueGlideConfirmDialog");
        store.activeDialog.listeners.yes();
        expect(await answer).toBe(true);
    });
});

describe("askConfirm : audit 29/12 (A2, A3)", () => {
    it("A2 : fenêtre fermée puis une autre ouverte dans le même geste : la question attend encore, sans la remplacer", async () => {
        const { pinia } = await import("../../src/js/pinia_instance");
        const store = useDialogStore(pinia);
        store.open("InformationDialog", { title: "1" });
        const answer = askConfirm("Envoyer ?");
        await new Promise((r) => setTimeout(r, 0));
        store.close();
        store.open("InformationDialog", { title: "2" });
        await new Promise((r) => setTimeout(r, 0));
        expect(store.activeDialog?.props.title).toBe("2");
        store.close();
        await new Promise((r) => setTimeout(r, 0));
        expect(store.activeDialog?.type).toBe("TrueGlideConfirmDialog");
        store.activeDialog.listeners.no();
        expect(await answer).toBe(false);
    });
    it("A3 : une autre fenêtre restée ouverte : au bout de 60 s, réponse « non » (l'envoi ne reste pas bloqué)", async () => {
        vi.useFakeTimers();
        try {
            const { pinia } = await import("../../src/js/pinia_instance");
            const store = useDialogStore(pinia);
            store.open("WaitDialog", {});
            const answer = askConfirm("Envoyer ?");
            await vi.advanceTimersByTimeAsync(59000);
            expect(store.activeDialog?.type).toBe("WaitDialog");
            await vi.advanceTimersByTimeAsync(2000);
            expect(await answer).toBe(false);
            expect(store.activeDialog?.type).toBe("WaitDialog");
            store.close();
        } finally {
            vi.useRealTimers();
        }
    });
});
