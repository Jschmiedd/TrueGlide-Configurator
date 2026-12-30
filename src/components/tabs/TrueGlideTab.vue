<!--
    TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
    Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
-->
<template>
    <BaseTab :tab-name="tabName">
        <div class="content_wrapper">
            <div class="tab_title">{{ $t(title) }}</div>

            <UiBox v-if="state === 'unsupported'" type="warning" highlight class="mb-4">
                <p class="text-sm">{{ $t("trueglideUnsupported") }}</p>
            </UiBox>
            <UiBox v-else-if="state === 'loading'" class="mb-4">
                <p class="text-sm">{{ $t("trueglideLoading") }}</p>
            </UiBox>
            <UiBox v-else-if="state === 'error'" type="error" highlight class="mb-4">
                <p class="text-sm">{{ $t("trueglideReadError") }} {{ errorText }}</p>
            </UiBox>

            <template v-else>
                <UiBox v-if="sections.length" type="info" class="mb-4">
                    <p class="text-sm">{{ $t(intro) }}</p>
                </UiBox>
                <UiBox v-if="sections.length && !visibleSections.length" type="warning" highlight class="mb-4">
                    <p class="text-sm">{{ $t("tfTabNotInFirmware") }}</p>
                </UiBox>
                <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <UiBox
                        v-for="section in visibleSections"
                        :key="section.key"
                        :title="$t(section.title)"
                        :help="$t(section.help)"
                    >
                        <SettingRow
                            v-for="s in section.settings.filter((x) => x.name in original)"
                            :key="s.name"
                            :label="$t(labelKey(s.name))"
                            :help="$t(helpKey(s.name))"
                        >
                            <USwitch
                                v-if="s.type === 'onoff'"
                                :model-value="edited[s.name] === 'ON'"
                                size="sm"
                                @update:model-value="(v) => (edited[s.name] = v ? 'ON' : 'OFF')"
                            />
                            <USelect
                                v-else-if="s.type === 'choice'"
                                v-model="edited[s.name]"
                                :items="s.values"
                                size="xs"
                                class="w-36"
                            />
                            <div v-else class="flex items-center gap-2">
                                <UInputNumber
                                    v-model="edited[s.name]"
                                    :min="s.scale ? s.min / s.scale : s.min"
                                    :max="s.scale ? s.max / s.scale : s.max"
                                    :step="s.scale ? 0.1 : 1"
                                    size="xs"
                                    orientation="vertical"
                                    :format-options="{ useGrouping: false }"
                                    class="w-24"
                                />
                                <span class="text-sm">{{ s.unit }}</span>
                            </div>
                        </SettingRow>
                    </UiBox>
                    <UiBox v-if="showCamera" :title="$t('tfCameraTitle')" :help="$t('tfCameraHelp')">
                        <p v-if="!camera.outputs.length" class="text-sm">{{ $t("tfCameraNoPinio") }}</p>
                        <template v-else>
                            <SettingRow :label="$t('tfCameraOutput')" :help="$t('tfCameraOutputHelp')">
                                <USelect v-model="camera.index" :items="cameraOutputItems" size="xs" class="w-56" />
                            </SettingRow>
                            <SettingRow :label="$t('tfCameraControl')" :help="$t('tfCameraControlHelp')">
                                <USelect v-model="camera.control" :items="cameraControlItems" size="xs" class="w-56" />
                            </SettingRow>
                            <p v-if="cameraConflict" class="text-sm mt-2 text-(--warning-700)">
                                {{ $t("tfCameraConflict", { use: cameraConflict }) }}
                            </p>
                            <p class="text-xs mt-2">{{ $t("tfCameraAfter") }}</p>
                            <div class="mt-3">
                                <UButton
                                    :label="$t('tfCameraApply')"
                                    size="sm"
                                    variant="subtle"
                                    icon="i-lucide-camera"
                                    :disabled="!camera.index || camera.control === null"
                                    @click="applyCameraPower"
                                />
                            </div>
                        </template>
                    </UiBox>
                    <!-- extra boxes of a tab (e.g. the Speeder diagram), fed with the values being edited -->
                    <slot name="extra" :edited="edited"></slot>
                </div>
            </template>
        </div>
        <div v-if="sections.length" class="content_toolbar toolbar_fixed_bottom">
            <UButton
                :label="$t('trueglideRefresh')"
                color="neutral"
                variant="subtle"
                :disabled="state === 'loading'"
                @click="load"
            />
            <UButton :label="$t('trueglideSave')" :disabled="state !== 'ready' || !dirty" @click="save" />
        </div>
    </BaseTab>
</template>

<script setup>
import { askConfirm, tellUser } from "@/js/trueglide/ask";
import { cliRefused } from "@/js/trueglide/studio_tab.js";
import { computed, onMounted, reactive, ref } from "vue";
import BaseTab from "./BaseTab.vue";
import UiBox from "@/components/elements/UiBox.vue";
import SettingRow from "@/components/elements/SettingRow.vue";
import { send, discardAndReconnect, isMspCliSupported } from "@/composables/useMspCliSession";
import {
    backupBeforeWrite,
    saveAndVerify,
    verificationMessage,
    lowCurrentLimit,
    riskyChanges,
    riskyQuestion,
} from "@/js/trueglide/write_guard.js";
import { useFlightControllerStore } from "@/stores/fc";
import { gui_log } from "@/js/gui_log";
import { i18n } from "@/js/localization";
import {
    SECTIONS,
    GET_COMMANDS,
    parseGet,
    changeCommands,
    labelKey,
    helpKey,
    ALL_SETTINGS,
    toDisplay,
} from "@/js/trueglide/settings";
import {
    CAMERA_CONTROLS,
    cameraPowerCommand,
    cameraPreselect,
    parsePinio,
    pinioConflict,
} from "@/js/trueglide/camera_power";

const fcStore = useFlightControllerStore();

// TrueGlide features are split into several tabs (Protections, Speeder, Navigation, Camera, Radio telemetry):
// each one shows its own sections of the same settings list.
const props = defineProps({
    tabName: { type: String, required: true },
    title: { type: String, required: true },
    sections: { type: Array, default: () => [] },
    showCamera: { type: Boolean, default: false },
    // intro text above the settings; the navigation tab shows mostly Betaflight settings, so it has its own
    intro: { type: String, default: "trueglideIntro" },
});

const state = ref("loading");
const errorText = ref("");
const original = reactive({});
const edited = reactive({});

// A section is shown only if the connected firmware has at least one of its settings (STANDARD has no mission
// settings, plain Betaflight has none of them).
const visibleSections = computed(() =>
    SECTIONS.filter((s) => props.sections.includes(s.key) && s.settings.some((x) => x.name in original)),
);
const dirty = computed(() => changeCommands(original, edited).commands.length > 0);

async function load() {
    if (!isMspCliSupported()) {
        state.value = "unsupported";
        return;
    }
    state.value = "loading";
    try {
        const values = {};
        for (const command of GET_COMMANDS) {
            Object.assign(values, parseGet(await send(command, { timeoutMs: 5000 })));
        }
        for (const k of Object.keys(original)) {
            delete original[k];
            delete edited[k];
        }
        for (const s of ALL_SETTINGS) {
            if (s.name in values) {
                original[s.name] = values[s.name];
                edited[s.name] = toDisplay(s, values[s.name]);
            }
        }
        await loadCamera();
        state.value = Object.keys(values).length ? "ready" : "unsupported";
    } catch (error) {
        errorText.value = String(error?.message ?? error);
        state.value = "error";
    }
}

// Résultat de la relecture après l'enregistrement : journal, et alerte si un réglage n'est pas en place.
function reportVerification(saved, file) {
    const text = verificationMessage(saved, file, (k, a) => i18n.getMessage(k, a));
    gui_log(text);
    if (saved.lost || saved.mismatches?.length) {
        void tellUser(text);
    }
}

async function save() {
    const { commands, errors } = changeCommands(original, edited);
    if (errors.length) {
        gui_log(`${i18n.getMessage("trueglideInvalid")} ${errors.join(", ")}`);
        return;
    }
    if (!commands.length) {
        return;
    }
    state.value = "loading";
    // audit du 06/11/2026 : sauvegarde (diff all) avant toute écriture ; TrueGlide (28/12/2026, audit) : et avant les
    // questions, comme partout, puis relecture après l'enregistrement
    const backup = await backupBeforeWrite(fcStore.config?.craftName || fcStore.config?.boardName);
    if (!backup.ok) {
        errorText.value = i18n.getMessage("tfOfflineBackupFailed", [backup.reason]);
        state.value = "error";
        return;
    }
    if (!backup.offline) {
        gui_log(i18n.getMessage("tfStudioBackupSaved", [backup.file]));
    }
    // TrueGlide (28/12/2026, audit) : la liste complète, comme Studio et Réglage
    if (
        !(await askConfirm(
            i18n.getMessage(backup.offline ? "tfOfflinePrepareConfirmList" : "tfTrueglideSendConfirmList", [
                commands.length,
                commands.join("\n"),
            ]),
        ))
    ) {
        state.value = "ready";
        return;
    }
    // power_guard_current de 1 à 9 A : le drone ne pourra pas voler (valeur de banc) : confirmation
    const low = lowCurrentLimit(commands);
    if (low !== null && !(await askConfirm(i18n.getMessage("tfPowerGuardLowConfirm", [low])))) {
        state.value = "ready";
        return;
    }
    // TrueGlide (audit du 07/11/2026, F6) : failsafe, perte de signal en vol automatique… : la même question
    // « réglages à risque » que Studio, Réglage et la carte hors ligne (valeur d'avant : celle lue sur la carte)
    const beforeLines = Object.entries(original).map(([k, v]) => `set ${k} = ${v}`);
    const risky = riskyChanges(commands, beforeLines).filter((r) => !/^set\s+power_guard_current\b/i.test(r.command));
    if (risky.length && !(await askConfirm(riskyQuestion(risky, (k, a) => i18n.getMessage(k, a))))) {
        state.value = "ready";
        return;
    }
    try {
        for (const command of commands) {
            // TrueGlide (28/12/2026) : même contrôle que l'envoi hors ligne (« nom set to … » exigé, réponse vide = refus)
            const failed = cliRefused(await send(command), command);
            if (failed) {
                throw new Error(`${command} : ${failed}`);
            }
        }
    } catch (error) {
        errorText.value = String(error?.message ?? error);
        state.value = "error";
        // nothing stored: the settings already sent are dropped by a restart without saving
        await discardAndReconnect();
        return;
    }
    // "save" reboots the flight controller; the app reconnects like after a preset. "Saved" only once it succeeded.
    const saved = await saveAndVerify(backup.lines, { commands, file: backup.file });
    if (!saved.ok) {
        // TrueGlide (audit du 29/12, défaut 11) : pas de réponse à « save » : peut-être enregistré
        errorText.value = saved.uncertain
            ? i18n.getMessage("tfSaveUncertain", [String(saved.error?.message ?? saved.error)])
            : String(saved.error?.message ?? saved.error);
        state.value = "error";
        // TrueGlide (28/12/2026) : enregistrement non confirmé : redémarrage sans enregistrer (rien ne reste en mémoire vive)
        await discardAndReconnect();
        return;
    }
    if (!saved.offline) {
        gui_log(i18n.getMessage("trueglideSaved"));
    }
    reportVerification(saved, backup.file);
}

// Camera / payload power: a PINIO output switched by a radio switch (USER1..4) or by arming
const camera = reactive({ boxes: [], outputs: [], index: null, control: null });

async function loadCamera() {
    const lines = [...(await send("get pinio_box")), ...(await send("resource", { timeoutMs: 5000 }))];
    const pinio = parsePinio(lines);
    camera.boxes = pinio.boxes;
    camera.outputs = pinio.outputs;
    const pick = cameraPreselect(pinio.outputs);
    camera.index = pick.index;
    camera.control = pick.control;
}

const cameraOutputItems = computed(() =>
    camera.outputs.map((o) => ({
        value: o.index,
        label: `PINIO ${o.index} (${o.pin}) : ${o.use ?? i18n.getMessage("tfCameraFree")}`,
    })),
);
const cameraControlItems = computed(() =>
    CAMERA_CONTROLS.map((c) => ({
        value: c.id,
        label: c.id === 0 ? i18n.getMessage("tfCameraWhenArmed") : i18n.getMessage("tfCameraSwitch", { mode: c.name }),
    })),
);
const cameraConflict = computed(() => {
    const output = camera.outputs.find((o) => o.index === camera.index);
    return output ? pinioConflict(output, camera.control) : null;
});

async function applyCameraPower() {
    let command;
    try {
        command = cameraPowerCommand(camera.boxes, camera.index, camera.control);
    } catch (error) {
        gui_log(String(error?.message ?? error));
        return;
    }
    state.value = "loading";
    const backup = await backupBeforeWrite(fcStore.config?.craftName || fcStore.config?.boardName);
    if (!backup.ok) {
        errorText.value = i18n.getMessage("tfOfflineBackupFailed", [backup.reason]);
        state.value = "error";
        return;
    }
    if (!backup.offline) {
        gui_log(i18n.getMessage("tfStudioBackupSaved", [backup.file]));
    }
    // TrueGlide (28/12/2026, audit) : la caméra non plus n'est pas écrite sans question
    if (
        !(await askConfirm(
            i18n.getMessage(backup.offline ? "tfOfflinePrepareConfirmList" : "tfTrueglideSendConfirmList", [
                1,
                command,
            ]),
        ))
    ) {
        state.value = "ready";
        return;
    }
    try {
        const failed = cliRefused(await send(command), command);
        if (failed) {
            throw new Error(`${command} : ${failed}`);
        }
    } catch (error) {
        errorText.value = String(error?.message ?? error);
        state.value = "error";
        await discardAndReconnect();
        return;
    }
    const saved = await saveAndVerify(backup.lines, { commands: [command], file: backup.file });
    if (!saved.ok) {
        // TrueGlide (audit du 29/12, défaut 11) : pas de réponse à « save » : peut-être enregistré
        errorText.value = saved.uncertain
            ? i18n.getMessage("tfSaveUncertain", [String(saved.error?.message ?? saved.error)])
            : String(saved.error?.message ?? saved.error);
        state.value = "error";
        // TrueGlide (28/12/2026) : enregistrement non confirmé : redémarrage sans enregistrer (rien ne reste en mémoire vive)
        await discardAndReconnect();
        return;
    }
    if (!saved.offline) {
        gui_log(i18n.getMessage("tfCameraDone"));
    }
    reportVerification(saved, backup.file);
}

onMounted(load);
</script>
