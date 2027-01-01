// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : virgule et point dans les cases de nombre, dans toutes les langues ; une saisie refusée ne change rien.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { nextTick, ref } from "vue";
import * as locales from "@nuxt/ui/locale";

const messages: string[] = [];
vi.mock("@nuxt/ui/composables/useToast", async (original) => ({
    ...(await original<object>()),
    useToast: () => ({
        add: (t: { title: string }) => messages.push(t.title),
        toasts: { value: [] },
        remove: () => {},
    }),
}));
vi.mock("@/js/localization", () => ({
    i18n: { getMessage: (k: string, a: string[]) => `${k}(${a.join("|")})`, getCurrentLocale: () => "fr" },
}));

type Options = { min?: number; max?: number; step?: number; format?: object };
let monte: ReturnType<typeof mount> | null = null;
const recus: unknown[] = [];

// la case telle que les onglets l'écrivent (UInputNumber), dans la langue demandée
async function ouvrir(langue: "fr" | "en" | "de", depart: number | undefined, o: Options = {}) {
    const valeur = ref(depart);
    const { default: Case } = await import("./trueglide_nombre_case.vue");
    monte = mount(Case, {
        attachTo: document.body,
        props: {
            langue: locales[langue],
            options: o,
            valeur: depart,
            "onUpdate:valeur": (v: unknown) => {
                recus.push(v);
                valeur.value = v as number;
                monte?.setProps({ valeur: v } as never);
            },
        } as never,
    });
    await nextTick();
    const el = document.querySelector<HTMLInputElement>('input[role="spinbutton"]')!;
    return { el, valeur };
}

// frappe touche par touche, comme un navigateur : « beforeinput » peut refuser
async function taper(el: HTMLInputElement, texte: string, { coller = false } = {}) {
    el.focus();
    el.select();
    for (const data of coller ? [texte] : [...texte]) {
        const e = new InputEvent("beforeinput", {
            data,
            inputType: coller ? "insertFromPaste" : "insertText",
            bubbles: true,
            cancelable: true,
        });
        if (el.dispatchEvent(e)) {
            el.setRangeText(data, el.selectionStart!, el.selectionEnd!, "end");
            el.dispatchEvent(new Event("input", { bubbles: true }));
        }
        await nextTick();
    }
}
async function sortir(el: HTMLInputElement) {
    el.blur();
    await new Promise((r) => setTimeout(r));
}
const PILE = { min: 1, max: 4.3, step: 0.01 };

beforeEach(() => {
    messages.length = 0;
    recus.length = 0;
});
afterEach(() => {
    monte?.unmount();
    monte = null;
});

describe.each(["fr", "en", "de"] as const)("langue %s", (langue) => {
    const d = langue === "en" ? "." : ",";

    it.each(["3,6", "3.6"])("« %s » tapé : 3,6", async (texte) => {
        const { el, valeur } = await ouvrir(langue, 3.5, PILE);
        await taper(el, texte);
        await sortir(el);
        expect(valeur.value).toBe(3.6);
        expect(el.value).toBe(`3${d}6`);
        expect(messages).toEqual([]);
    });

    it.each(["3,6", "3.6"])("« %s » collé, puis Entrée : 3,6", async (texte) => {
        const { el, valeur } = await ouvrir(langue, 3.5, PILE);
        await taper(el, texte, { coller: true });
        el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        await nextTick();
        expect(valeur.value).toBe(3.6);
    });

    it.each(["1,234.5", "1.234,5", "1 234,5", "1234.5"])("« %s » collé : 1234,5", async (texte) => {
        const { el, valeur } = await ouvrir(langue, 10, { min: 0, max: 5000, step: 0.1 });
        await taper(el, texte, { coller: true });
        await sortir(el);
        expect(valeur.value).toBe(1234.5);
    });

    it("hors limites : rien n'est changé, et c'est dit", async () => {
        const { el, valeur } = await ouvrir(langue, 3.5, PILE);
        await taper(el, "36");
        await sortir(el);
        expect(valeur.value).toBe(3.5);
        expect(recus).toEqual([]);
        expect(el.value).toBe(`3${d}5`);
        expect(messages).toEqual([`tfNumberOutOfLimits(36|3${d}5|1|4${d}3)`]);
    });

    it("nombre pas compris : l'ancienne valeur revient, et c'est dit", async () => {
        const { el, valeur } = await ouvrir(langue, 3.5, PILE);
        await taper(el, "3,6,1", { coller: true });
        await sortir(el);
        expect(valeur.value).toBe(3.5);
        expect(el.value).toBe(`3${d}5`);
        expect(messages).toEqual([`tfNumberNotRead(3,6,1|3${d}5)`]);
    });

    it("milliers jamais affichés avec un séparateur", async () => {
        const { el } = await ouvrir(langue, 12500, { min: 0, max: 20000, step: 1 });
        expect(el.value).toBe("12500");
    });
});

describe("valeurs jamais changées en silence", () => {
    it("entre deux pas : la valeur prise est dite", async () => {
        const { el, valeur } = await ouvrir("fr", 100, { min: 0, max: 1000, step: 10 });
        await taper(el, "127");
        await sortir(el);
        expect(valeur.value).toBe(130);
        expect(messages).toEqual(["tfNumberRounded(127|130)"]);
    });

    it("« 3,6 » dans une case de nombres entiers : jamais 36", async () => {
        const { el, valeur } = await ouvrir("en", 5, {
            min: 0,
            max: 100,
            step: 1,
            format: { maximumFractionDigits: 0 },
        });
        await taper(el, "3,6");
        await sortir(el);
        expect(valeur.value).toBe(4);
        expect(messages).toEqual(["tfNumberRounded(3.6|4)"]);
    });

    it("entrer et sortir sans rien taper : rien n'est envoyé, même si la carte a une valeur entre deux pas ou hors limites", async () => {
        for (const depart of [3.456, 9]) {
            const { el, valeur } = await ouvrir("fr", depart, { min: 1, max: 4.3, step: 0.1 });
            el.focus();
            await sortir(el);
            el.focus();
            el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
            await sortir(el);
            expect(valeur.value).toBe(depart);
            monte?.unmount();
        }
        expect(recus).toEqual([]);
        expect(messages).toEqual([]);
    });

    it("case vidée : l'ancienne valeur revient", async () => {
        const { el, valeur } = await ouvrir("en", 3.5, PILE);
        el.focus();
        el.value = "";
        el.dispatchEvent(new Event("input", { bubbles: true }));
        await sortir(el);
        expect(valeur.value).toBe(3.5);
        expect(el.value).toBe("3.5");
        expect(recus).toEqual([]);
    });

    it("case sans valeur : un nombre tapé est pris, vide reste vide", async () => {
        const { el, valeur } = await ouvrir("en", undefined, { step: 0.5 });
        el.focus();
        await sortir(el);
        expect(valeur.value).toBeUndefined();
        await taper(el, "-1,5");
        await sortir(el);
        expect(valeur.value).toBe(-1.5);
    });

    it("flèche après une saisie hors limites : part de l'ancienne valeur", async () => {
        const { el, valeur } = await ouvrir("en", 3.5, PILE);
        await taper(el, "36");
        el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
        await nextTick();
        expect(valeur.value).toBe(3.49);
        expect(messages).toHaveLength(1);
    });

    it("flèche après « 3,6 » : 3,61", async () => {
        const { el, valeur } = await ouvrir("en", 3.5, PILE);
        await taper(el, "3,6");
        el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
        await nextTick();
        expect(valeur.value).toBe(3.61);
    });

    it("valeur changée par la carte pendant que la case est ouverte, puis sortie : gardée", async () => {
        const { el, valeur } = await ouvrir("en", 3.5, PILE);
        el.focus();
        valeur.value = 3.8;
        await monte!.setProps({ valeur: 3.8 } as never);
        await sortir(el);
        expect(valeur.value).toBe(3.8);
        expect(el.value).toBe("3.8");
        expect(recus).toEqual([]);
    });
});

describe("case de nombres entiers, trois chiffres après un seul séparateur", () => {
    it.each(["1,234", "1.234", "12,500"])(
        "« %s » : deux lectures possibles, rien n'est changé, et c'est dit",
        async (texte) => {
            const { el, valeur } = await ouvrir("en", 900, { min: 0, max: 20000, step: 1 });
            await taper(el, texte);
            await sortir(el);
            expect(valeur.value).toBe(900);
            expect(el.value).toBe("900");
            expect(recus).toEqual([]);
            expect(messages).toHaveLength(1);
            expect(messages[0]).toMatch(/^tfNumberAmbiguous\(.*\|900\|(1234|12500)\)$/);
        },
    );

    it("« 1,234 » dans une case à décimales : 1,234", async () => {
        const { el, valeur } = await ouvrir("en", 1, { min: 0, max: 5, step: 0.001 });
        await taper(el, "1,234");
        await sortir(el);
        expect(valeur.value).toBe(1.234);
    });
});

describe("case simple (PlainNumberInput : page Pré-vol, visualiseur)", () => {
    async function simple(depart: number, props: object) {
        const { default: Case } = await import("../../src/components/trueglide/PlainNumberInput.vue");
        monte = mount(Case, {
            attachTo: document.body,
            props: {
                modelValue: depart,
                ...props,
                "onUpdate:modelValue": (v: number) => {
                    recus.push(v);
                    monte?.setProps({ modelValue: v } as never);
                },
            } as never,
        });
        const el = monte.element as HTMLInputElement;
        const ecrire = async (texte: string) => {
            el.value = texte;
            el.dispatchEvent(new Event("change", { bubbles: true }));
            await nextTick();
        };
        return { el, ecrire };
    }

    it.each(["7,5", "7.5"])("« %s » : 7,5, jamais 75", async (texte) => {
        const { ecrire } = await simple(10, { min: 1, max: 500, step: 0.1 });
        await ecrire(texte);
        expect(recus).toEqual([7.5]);
    });

    it.each([
        ["900", "tfNumberOutOfLimits"],
        ["abc", "tfNumberNotRead"],
    ])("« %s » : rien n'est changé, et c'est dit", async (texte, cle) => {
        const { el, ecrire } = await simple(10, { min: 1, max: 500, step: 0.1 });
        await ecrire(texte);
        expect(recus).toEqual([]);
        expect(el.value).toBe("10");
        expect(messages[0]).toContain(cle);
    });

    it("nombres entiers : arrondi dit, flèches au pas et dans les limites", async () => {
        const { el, ecrire } = await simple(9, { min: 6, max: 10, step: 1 });
        await ecrire("7,4");
        expect(recus).toEqual([7]);
        expect(messages[0]).toContain("tfNumberRounded");
        for (let i = 0; i < 5; i++) {
            el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
            await nextTick();
        }
        expect(recus.at(-1)).toBe(10);
    });
});
