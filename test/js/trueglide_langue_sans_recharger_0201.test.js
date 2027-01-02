// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : langue changée sans recharger la page : un texte déjà calculé (computed) suit la langue.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { computed, nextTick, ref, watch } from "vue";
import i18next from "i18next";
import { i18n } from "../../src/js/localization";

let avant;
beforeEach(async () => {
    avant = i18next.language;
    i18next.addResource("en", "messages", "essaiLangue", "Select a port {{1}}");
    i18next.addResource("fr", "messages", "essaiLangue", "Choisir un port {{1}}");
    await i18next.changeLanguage("en");
});
afterEach(() => i18next.changeLanguage(avant));

describe("texte calculé et changement de langue", () => {
    it("un computed déjà lu donne le texte de la nouvelle langue, dans les deux sens", async () => {
        const numero = ref(1);
        const libelle = computed(() => i18n.getMessage("essaiLangue", [numero.value]));
        expect(libelle.value).toBe("Select a port 1");
        await i18next.changeLanguage("fr");
        expect(libelle.value).toBe("Choisir un port 1");
        numero.value = 2;
        expect(libelle.value).toBe("Choisir un port 2");
        await i18next.changeLanguage("en");
        expect(libelle.value).toBe("Select a port 2");
    });

    it("sans changement de langue, rien n'est recalculé", async () => {
        let calculs = 0;
        const libelle = computed(() => {
            calculs++;
            return i18n.getMessage("essaiLangue", [1]);
        });
        void libelle.value;
        i18n.getMessage("essaiLangue", [3]);
        void libelle.value;
        expect(calculs).toBe(1);
    });

    it("un watch ne relance pas son action pour un texte lu dans l'action", async () => {
        const source = ref(0);
        let actions = 0;
        const arreter = watch(source, () => {
            actions++;
            i18n.getMessage("essaiLangue", [1]);
        });
        source.value = 1;
        await nextTick();
        await i18next.changeLanguage("fr");
        await nextTick();
        expect(actions).toBe(1);
        arreter();
    });
});
