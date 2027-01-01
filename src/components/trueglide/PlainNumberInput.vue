<template>
    <input
        ref="el"
        type="text"
        inputmode="decimal"
        :value="ecrire(modelValue)"
        @change="valider"
        @keydown.up.prevent="pas(1)"
        @keydown.down.prevent="pas(-1)"
    />
</template>

<script setup lang="ts">
// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide (01/01/2027) : case de nombre simple, à la place de <input type="number"> : celle du navigateur lit la virgule
// selon SA langue (« 7,5 » tapé dans Chrome en anglais donnait 75). Mêmes règles que NumberInput.ts.
import { useTemplateRef } from "vue";
import { useToast } from "@nuxt/ui/composables/useToast";
import { i18n } from "@/js/localization";
import { jugerNombre } from "./nombreTape";

const props = withDefaults(defineProps<{ modelValue: number; min?: number; max?: number; step?: number }>(), {
    min: undefined,
    max: undefined,
    step: 1,
});
const emit = defineEmits<{ "update:modelValue": [valeur: number] }>();
const el = useTemplateRef<HTMLInputElement>("el");
const toast = useToast();

const ecrire = (n: number) =>
    new Intl.NumberFormat(i18n.getCurrentLocale(), { useGrouping: false, maximumFractionDigits: 10 }).format(n);

const dire = (cle: string, args: string[]) =>
    toast.add({ title: i18n.getMessage(cle, args), color: "warning", icon: "i-lucide-triangle-alert" });

// Rend la valeur tapée, ou null : ancienne valeur remise
function valider(): number | null {
    const case_ = el.value;
    const texte = case_?.value.trim() ?? "";
    if (!case_ || texte === ecrire(props.modelValue)) {
        return props.modelValue;
    }
    const juge = jugerNombre(texte, {
        affiche: ecrire(props.modelValue),
        min: props.min ?? null,
        max: props.max ?? null,
        entier: props.step % 1 === 0,
        ecrire,
    });
    if ("n" in juge) {
        const n = props.step % 1 === 0 ? Math.round(juge.n) : juge.n;
        if (n !== juge.n) {
            dire("tfNumberRounded", [ecrire(juge.n), ecrire(n)]);
        }
        case_.value = ecrire(n);
        emit("update:modelValue", n);
        return n;
    }
    case_.value = ecrire(props.modelValue);
    if (texte) {
        dire(juge.cle, juge.args);
    }
    return null;
}

function pas(sens: 1 | -1) {
    const n = valider();
    if (n !== null) {
        const suivant = Math.min(props.max ?? Infinity, Math.max(props.min ?? -Infinity, n + sens * props.step));
        emit("update:modelValue", Number(suivant.toFixed(10)));
    }
}
</script>
