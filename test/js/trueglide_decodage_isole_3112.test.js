// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : la liste des changements préparés décode des réponses pendant l'affichage. Dans un composant, Pinia rend le
// magasin de l'application, même si un autre est actif : le décodage écrivait dans l'état de la carte branchée.
import { describe, expect, it } from "vitest";
import { computed, h, nextTick } from "vue";
import { createPinia, setActivePinia } from "pinia";
import { mount } from "@vue/test-utils";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { decodeIsolated } from "../../src/js/msp/MSPHelper";
import { useFlightControllerStore } from "../../src/stores/fc";

const BANDE = Uint8Array.from([3, 2, 65, 66, 67, 0, 2, 1, 0, 2, 0]);

describe("décodage à part, pendant l'affichage d'un composant", () => {
    it("rend les champs, sans rien changer à la carte branchée ni redessiner sans fin", async () => {
        const pinia = createPinia();
        setActivePinia(pinia);
        const reel = useFlightControllerStore();
        reel.vtxTableBand.vtxtable_band_number = 1;
        const avant = JSON.stringify(reel.$state);
        let calculs = 0;
        const w = mount(
            {
                setup() {
                    const lu = computed(() => {
                        calculs++;
                        return decodeIsolated(MSPCodes.MSP_VTXTABLE_BAND, BANDE).vtxTableBand;
                    });
                    return () => h("p", `${lu.value.vtxtable_band_number} ${lu.value.vtxtable_band_name}`);
                },
            },
            { global: { plugins: [pinia] } },
        );
        expect(w.text()).toBe("3 AB");
        expect(JSON.stringify(reel.$state)).toBe(avant);
        // une mesure en direct de la carte ne refait pas le calcul
        reel.config.cpuload = 12;
        await nextTick();
        expect(calculs).toBe(1);
        // le magasin de l'application reste celui en place
        expect(useFlightControllerStore()).toBe(reel);
    });
});
