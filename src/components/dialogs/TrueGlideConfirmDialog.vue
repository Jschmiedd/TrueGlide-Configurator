<!--
    TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
    Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
    TrueGlide (28/12/2026, audit du protocole hors ligne) : question dans l'application, à la place de confirm() du
    navigateur où « OK » est le bouton par défaut. Ici « Annuler » a le focus ; Échap ou un clic à côté = Annuler.
    Texte affiché tel quel (jamais en HTML : il contient des lignes de la carte).
-->
<template>
    <UModal
        :open="open"
        :title="title || $t('tfConfirmTitle')"
        :close="false"
        class="trueglide-confirm"
        @update:open="(v: boolean) => !v && $emit('no')"
    >
        <template #body>
            <p class="whitespace-pre-line break-words max-h-[60vh] overflow-y-auto">{{ text }}</p>
        </template>
        <template #footer>
            <div class="flex flex-wrap gap-2 justify-end w-full">
                <UButton
                    v-if="!info"
                    color="neutral"
                    variant="solid"
                    autofocus
                    data-test="confirm-no"
                    @click="$emit('no')"
                >
                    {{ noText || $t("cancel") }}
                </UButton>
                <UButton
                    :color="info ? 'primary' : 'error'"
                    :variant="info ? 'solid' : 'soft'"
                    :autofocus="info"
                    data-test="confirm-yes"
                    @click="$emit('yes')"
                >
                    {{ yesText || (info ? $t("close") : $t("tfConfirmYes")) }}
                </UButton>
            </div>
        </template>
    </UModal>
</template>

<script setup lang="ts">
import { ref } from "vue";

defineProps<{
    title?: string;
    text: string;
    yesText?: string;
    noText?: string;
    /** Message seul (à la place de alert()) : un bouton « Fermer ». */
    info?: boolean;
}>();

defineEmits(["yes", "no"]);

const open = ref(false);

defineExpose({
    show: () => {
        open.value = true;
    },
    close: () => {
        open.value = false;
    },
});
</script>
