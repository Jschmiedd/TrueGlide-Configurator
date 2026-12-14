// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Essai TG-2612-H7V1 (12/12/2026) : le message « Carte relue après l'enregistrement… » d'un envoi de la veille était
// encore affiché aux connexions suivantes. La relecture affichée à la connexion s'efface quand la connexion se termine.
import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { nextTick } from "vue";
import TrueGlideOfflineBar from "../../src/components/trueglide/TrueGlideOfflineBar.vue";
import { offlineState } from "../../src/js/trueglide/offline/harvest_state.js";
import { useConnectionStore } from "../../src/stores/connection";

const stubs = { UButton: { template: "<button @click=\"$emit('click')\"><slot /></button>" } };

describe("Bandeau hors ligne : message de relecture", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        Object.assign(offlineState, { running: false, sending: false, preparing: false, done: "", error: "" });
    });

    it("relecture faite à la connexion : effacée à la déconnexion", async () => {
        const connection = useConnectionStore();
        connection.connectionValid = true;
        const w = mount(TrueGlideOfflineBar, { global: { stubs, mocks: { $t: (k) => k } } });
        Object.assign(offlineState, {
            sent: "Carte relue après l'enregistrement : 73 réglage(s)",
            sentReread: true,
            sentOk: true,
        });
        await nextTick();
        expect(w.text()).toContain("Carte relue");
        connection.connectionValid = false;
        await nextTick();
        expect(offlineState.sent).toBe("");
        expect(offlineState.sentReread).toBe(false);
        expect(w.text()).not.toContain("Carte relue");
    });

    it("résultat d'un envoi (avant la relecture) : gardé à la déconnexion qui suit l'envoi", async () => {
        const connection = useConnectionStore();
        connection.connectionValid = true;
        mount(TrueGlideOfflineBar, { global: { stubs, mocks: { $t: (k) => k } } });
        Object.assign(offlineState, {
            sent: "2 changement(s) envoyé(s) et enregistré(s). La carte redémarre.",
            sentReread: false,
        });
        await nextTick();
        connection.connectionValid = false;
        await nextTick();
        expect(offlineState.sent).toContain("envoyé");
    });

    // essai TG-2612-L3 (14/12/2026) : « Carte récoltée : … » revenait après chaque déconnexion
    it("« Carte récoltée » : affiché après la récolte, effacé à la déconnexion qui suit", async () => {
        const connection = useConnectionStore();
        connection.connectionValid = true;
        const w = mount(TrueGlideOfflineBar, { global: { stubs, mocks: { $t: (k) => k } } });
        Object.assign(offlineState, { done: "Drone A", sent: "", sentReread: false });
        await nextTick();
        expect(w.find(".tf-offline-bar").exists()).toBe(true);
        connection.connectionValid = false;
        await nextTick();
        expect(offlineState.done).toBe("");
        expect(w.find(".tf-offline-bar").exists()).toBe(false);
    });

    it("une nouvelle récolte efface l'ancien message", () => {
        const src = readFileSync(resolve(process.cwd(), "src/js/trueglide/offline/harvest.js"), "utf8");
        expect(src).toMatch(/running: true[^}]*sent: ""[^}]*sentReread: false/);
    });
});
