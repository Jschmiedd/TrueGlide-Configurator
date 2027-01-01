// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide (01/01/2027) : case de nombre de tout le logiciel, à la place de UInputNumber (nuxt-ui.vite.ts). Même
// composant, avec trois règles de plus :
//  - la virgule et le point sont la décimale dans toutes les langues, jamais un séparateur de milliers ;
//  - une saisie pas comprise ou hors limites ne change rien : l'ancienne valeur revient, et c'est dit ;
//  - sortir d'une case sans rien y taper n'envoie jamais de valeur (elle était arrondie au pas de la case).

import { defineComponent, getCurrentInstance, h, onBeforeUnmount, onMounted, onUpdated } from "vue";
import InputNumber from "@nuxt/ui/components/InputNumber.vue";
import { useLocale } from "@nuxt/ui/composables/useLocale";
import { useToast } from "@nuxt/ui/composables/useToast";
import { i18n } from "@/js/localization";
import { autresChiffres, lireNombre } from "./nombreTape";

const PAS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown"]);

const NumberInput = defineComponent({
    name: "InputNumber",
    inheritAttrs: false,
    props: {
        modelValue: { type: null, default: undefined },
        modelModifiers: { type: Object, default: undefined },
        formatOptions: { type: Object, default: undefined },
        min: { type: Number, default: undefined },
        max: { type: Number, default: undefined },
    },
    emits: ["update:modelValue", "change"],
    setup(props, { attrs, slots, emit }) {
        const { code } = useLocale();
        const toast = useToast();
        const instance = getCurrentInstance();
        let racine: HTMLElement | null = null;
        // texte de la case pour la valeur en place : autre chose = le pilote a tapé
        let affiche = "";
        let valeur: unknown;
        // pendant la validation par la case d'origine : ce qui a été tapé, et si sa réponse est ignorée
        let tape: number | null = null;
        let ignorer = false;
        let fin: ReturnType<typeof setTimeout> | undefined;

        const champ = () => racine?.querySelector<HTMLInputElement>('input[role="spinbutton"]') ?? null;
        const ecrire = (n: number) =>
            new Intl.NumberFormat(code.value, { useGrouping: false, maximumFractionDigits: 20 }).format(n);
        const dire = (cle: string, args: string[]) =>
            toast.add({ title: i18n.getMessage(cle, args), color: "warning", icon: "i-lucide-triangle-alert" });
        function poser(el: HTMLInputElement, texte: string) {
            if (el.value !== texte) {
                el.value = texte;
                // la case d'origine garde sa copie du texte
                el.dispatchEvent(new Event("input", { bubbles: true }));
            }
        }
        function noter() {
            affiche = champ()?.value ?? "";
            valeur = props.modelValue;
        }

        // texte tapé contrôlé avant que la case d'origine le lise. Rend le nombre tapé, ou null : ancienne valeur remise
        function controler(el: HTMLInputElement): number | null {
            const texte = el.value.trim();
            const n = lireNombre(texte);
            const [min, max] = ["min", "max"].map((k) => el.getAttribute(`aria-value${k}`));
            if (n !== null && (min === null || n >= Number(min)) && (max === null || n <= Number(max))) {
                poser(el, ecrire(n));
                return n;
            }
            poser(el, affiche);
            if (n === null && texte) {
                dire("tfNumberNotRead", [texte, affiche]);
            } else if (n !== null) {
                dire(min === null ? "tfNumberTooBig" : max === null ? "tfNumberTooSmall" : "tfNumberOutOfLimits", [
                    texte,
                    affiche,
                    min === null ? "" : ecrire(Number(min)),
                    max === null ? "" : ecrire(Number(max)),
                ]);
            }
            return null;
        }
        // vide permis seulement là où la valeur peut manquer
        const laisser = (el: HTMLInputElement) =>
            el.readOnly ||
            el.disabled ||
            autresChiffres(el.value) ||
            (!el.value.trim() && (props.modelModifiers?.optional || props.modelValue == null));

        function valider() {
            const el = champ();
            if (!el || laisser(el)) {
                return;
            }
            tape = el.value === affiche ? null : controler(el);
            ignorer = tape === null;
            // la case d'origine répond pendant ce même évènement. Pas une microtâche : le navigateur les exécute entre deux
            // écouteurs, donc avant elle
            clearTimeout(fin);
            fin = setTimeout(() => {
                tape = null;
                ignorer = false;
            });
        }
        // flèches, molette, boutons + et - : ils partent du texte de la case
        function avantPas() {
            const el = champ();
            if (el && !laisser(el) && el.value !== affiche) {
                controler(el);
            }
        }

        function saisie(e: InputEvent) {
            const el = champ();
            if (!el || e.target !== el || e.isComposing || !e.data || !/^[+\-−\d.,\s]+$/.test(e.data)) {
                return;
            }
            // la case d'origine avalerait le séparateur d'une autre langue (« 3.6 » devenait « 36 »)
            e.stopPropagation();
            if (e.data === "," || e.data === ".") {
                e.preventDefault();
                const decimale = ecrire(1.5)[1];
                el.setRangeText(
                    decimale,
                    el.selectionStart ?? el.value.length,
                    el.selectionEnd ?? el.value.length,
                    "end",
                );
                el.dispatchEvent(new Event("input", { bubbles: true }));
            }
        }
        const touche = (e: KeyboardEvent) => (e.key === "Enter" ? valider() : PAS.has(e.key) && avantPas());
        const ecoutes: [string, (e: never) => void][] = [
            ["beforeinput", saisie],
            ["keydown", touche],
            ["blur", valider],
            ["wheel", avantPas],
            ["pointerdown", avantPas],
        ];

        onMounted(() => {
            racine = instance?.proxy?.$el ?? null;
            // avant la case d'origine (phase de capture)
            ecoutes.forEach(([nom, f]) =>
                racine?.addEventListener(nom, f as EventListener, { capture: true, passive: nom === "wheel" }),
            );
            noter();
        });
        onBeforeUnmount(() => {
            ecoutes.forEach(([nom, f]) => racine?.removeEventListener(nom, f as EventListener, { capture: true }));
        });
        // langue, format ou valeur changés hors de la saisie ; le texte en cours de frappe n'est pas pris pour la valeur
        onUpdated(() => {
            if (props.modelValue !== valeur || document.activeElement !== champ()) {
                noter();
            }
        });

        function changer(v: unknown) {
            if (ignorer) {
                return;
            }
            if (tape !== null && typeof v === "number" && Math.abs(v - tape) > 1e-9) {
                dire("tfNumberRounded", [ecrire(tape), ecrire(v)]);
            }
            emit("update:modelValue", v);
        }

        return () =>
            h(
                InputNumber,
                {
                    ...attrs,
                    modelValue: props.modelValue,
                    modelModifiers: props.modelModifiers,
                    min: props.min,
                    max: props.max,
                    formatOptions: { ...props.formatOptions, useGrouping: false },
                    "onUpdate:modelValue": changer,
                    onChange: (e: Event) => ignorer || emit("change", e),
                } as never,
                slots,
            );
    },
});

export default NumberInput as unknown as typeof InputNumber;
