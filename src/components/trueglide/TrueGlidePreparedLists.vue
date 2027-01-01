<!--
    TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
    Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
    TrueGlide : carte hors ligne : réglages à corriger et changements préparés, chacun avec « Retirer ».
-->
<template>
    <div v-if="toFix.length" class="mt-3 text-sm" data-testid="to-fix">
        <p class="font-semibold text-(--error-700)">{{ msg("tfToFixTitle", [toFix.length]) }}</p>
        <p class="opacity-70">{{ msg("tfToFixHelp") }}</p>
        <ul class="mt-1">
            <li v-for="l in toFix" :key="l.cle" class="flex flex-wrap items-center gap-2 py-0.5">
                <span class="whitespace-pre-wrap">{{ lignesLisibles([l])[0] }}</span>
                <UButton
                    size="xs"
                    color="neutral"
                    variant="soft"
                    :disabled="locked"
                    :title="msg('tfToFixRemoveHelp')"
                    @click="removeToFix(l)"
                >
                    {{ msg("tfToFixRemove") }}
                </UButton>
            </li>
        </ul>
    </div>
    <details v-if="prepared.length" class="mt-3 text-sm" data-testid="prepared">
        <summary class="font-semibold cursor-pointer">{{ msg("tfPreparedTitle", [prepared.length]) }}</summary>
        <ul class="mt-1">
            <li
                v-for="(l, i) in prepared"
                :key="`${i} ${l.contexte} ${l.texte}`"
                class="flex flex-wrap items-center gap-2 py-0.5"
            >
                <span v-if="l.contexte" class="opacity-70">{{ l.contexte }}</span>
                <span>{{ l.texte }}</span>
                <UButton
                    v-if="l.retirable"
                    size="xs"
                    color="neutral"
                    variant="soft"
                    :disabled="locked"
                    @click="removePrepared(i)"
                >
                    {{ msg("tfToFixRemove") }}
                </UButton>
            </li>
        </ul>
        <p v-if="old" class="mt-1 opacity-70">{{ msg("tfPreparedOld") }}</p>
        <p v-else-if="partial" class="mt-1 flex flex-wrap items-center gap-2">
            <span class="opacity-70">{{ msg("tfPreparedPartial") }}</span>
            <UButton size="xs" color="neutral" variant="soft" :disabled="locked" @click="keep(toutRetirer)">
                {{ msg("tfPreparedRemoveAll") }}
            </UButton>
        </p>
    </details>
    <p v-if="report" class="mt-2 text-xs opacity-70">{{ report }}</p>
</template>

<script setup>
import { computed } from "vue";
import { i18n } from "@/js/localization";
import { gui_log } from "@/js/gui_log";
import { dire } from "@/js/trueglide/offline/textes.js";
import MSPCodes from "@/js/msp/MSPCodes";
import { lignesLisibles, listeACorriger, retirerACorriger } from "@/js/trueglide/offline/a_corriger.js";
import { ancienneVersion, writeCodes } from "@/js/trueglide/offline/board.js";
import { boardChanged } from "@/js/trueglide/offline/harvest_state.js";
import { changementsPrepares } from "@/js/trueglide/offline/nombre.js";
import { retirerLigne, toutRetirer } from "@/js/trueglide/offline/retirer.js";
import { saveBoard } from "@/js/trueglide/offline/store.js";

// locked : carte hors ligne ouverte, récolte ou envoi en cours : la carte gardée ne se change pas d'ici
const props = defineProps({ rec: { type: Object, required: true }, locked: { type: Boolean, default: false } });

const msg = (key, args) => i18n.getMessage(key, args);
const toFix = computed(() => listeACorriger(props.rec));
const prepared = computed(() => changementsPrepares(props.rec));
const old = computed(() => ancienneVersion(props.rec));
// changements d'un onglet qu'aucun réglage du CLI ne dit : ils ne se retirent qu'ensemble
const partial = computed(
    () => !props.rec.enAttenteRelecture && !props.rec.simulee?.eeprom && prepared.value.some((l) => !l.retirable),
);

// carte récoltée (la carte simulée fait tourner le vrai firmware : tout y est relié)
const report = computed(() => {
    const { table, simulee, carte } = props.rec;
    if (simulee?.eeprom || table === undefined) {
        return "";
    }
    if (!table) {
        return msg("tfTableMissing");
    }
    const text = msg("tfTableReport", [table.confirmes, table.peuProuves.length, table.ecartes.length]);
    return table.mesuree ? text : `${text} ${msg("tfTableNotMeasured", [carte?.api ?? "?"])}`;
});

function keep(change) {
    const rec = JSON.parse(JSON.stringify(props.rec));
    change(rec);
    try {
        saveBoard(rec);
    } catch (e) {
        gui_log(dire("tfHlLog", e?.message ?? e));
    }
    boardChanged();
}

function removeToFix(l) {
    keep((rec) => retirerACorriger(rec, (cle) => cle === l.cle));
}

function removePrepared(i) {
    keep((rec) => {
        if (!retirerLigne(rec, writeCodes(MSPCodes), i)) {
            gui_log(msg("tfPreparedNotRemoved"));
        }
    });
}
</script>
