<template>
    <UApp :locale="langue">
        <UInputNumber
            :model-value="valeur"
            :min="options.min"
            :max="options.max"
            :step="options.step"
            :format-options="options.format"
            orientation="vertical"
            @update:model-value="$emit('update:valeur', $event)"
        />
    </UApp>
</template>

<script setup lang="ts">
// case de nombre telle que les onglets l'écrivent, pour trueglide_nombre_decimal.test.ts
import type { Locale, Messages } from "@nuxt/ui";

defineProps<{
    langue: Locale<Messages>;
    valeur?: number;
    options: { min?: number; max?: number; step?: number; format?: object };
}>();
defineEmits<{ "update:valeur": [valeur: unknown] }>();
</script>
