// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, shallowMount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import PidSubTab from "../../src/components/tabs/pid-tuning/PidSubTab.vue";
import { useFlightControllerStore } from "../../src/stores/fc";

vi.mock("i18next-vue", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

function mountTab() {
    return shallowMount(PidSubTab, {
        // le gain du compas n'est que dans le cadre « tous les PID »
        props: { expertMode: true, showAllPids: true },
        global: { renderStubDefaultSlot: true, mocks: { $t: (key: string) => key } },
    });
}

/** min et max du seul champ affiché dont la valeur est `value`. */
function limitsOf(wrapper: ReturnType<typeof mountTab>, value: number) {
    const inputs = wrapper
        .findAllComponents({ name: "InputNumber" })
        .filter((input) => input.props("modelValue") === value);
    expect(inputs).toHaveLength(1);
    return { min: inputs[0].props("min"), max: inputs[0].props("max") };
}

describe("PID : force Angle, force et transition Horizon, gain du compas (MSP_SET_PID, API 1.49)", () => {
    let wrapper: ReturnType<typeof mountTab>;

    beforeEach(() => {
        setActivePinia(createPinia());
    });

    afterEach(() => {
        wrapper.unmount();
    });

    async function limitsAt(apiVersion: string) {
        const fcStore = useFlightControllerStore();
        fcStore.resetState();
        fcStore.config.apiVersion = apiVersion;
        fcStore.pidNames = ["ROLL", "PITCH", "YAW", "LEVEL", "MAG"];
        fcStore.pids = [
            [40, 50, 30],
            [41, 51, 31],
            [42, 52, 32],
            [61, 62, 63],
            [64, 0, 0],
        ];
        wrapper = mountTab();
        await flushPromises();
        return {
            angle: limitsOf(wrapper, 61),
            horizon: limitsOf(wrapper, 62),
            transition: limitsOf(wrapper, 63),
            mag: limitsOf(wrapper, 64),
        };
    }

    it("garde 0 à 255 avant l'API 1.49", async () => {
        expect(await limitsAt("1.48.0")).toEqual({
            angle: { min: 0, max: 255 },
            horizon: { min: 0, max: 255 },
            transition: { min: 0, max: 255 },
            mag: { min: 0, max: 255 },
        });
    });

    it("prend les bornes de la carte en API 1.49 : 200, 100, 10 à 200, 250", async () => {
        expect(await limitsAt("1.49.0")).toEqual({
            angle: { min: 0, max: 200 },
            horizon: { min: 0, max: 100 },
            transition: { min: 10, max: 200 },
            mag: { min: 0, max: 250 },
        });
    });
});
