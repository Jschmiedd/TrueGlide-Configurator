<template>
    <BaseTab tab-name="firmware_flasher">
        <div class="content_wrapper">
            <div class="tab_title">{{ $t("tabFirmwareFlasher") }}</div>

            <!-- TrueGlide : un seul écran (fichier .hex local ou mise à jour en ligne TrueGlide, puis flash). Pas de
                 compilation en ligne (cloud build Betaflight désactivé). -->
            <div class="flasher-tab-area">
                <OnlineFirmwarePanel
                    :disabled="state.flashingInProgress || state.loadFileButtonDisabled"
                    :on-firmware="handleOnlineFirmware"
                />
                <FlasherFlashTab
                    :on-load-firmware="handleLoadFile"
                    :flash-ring-color="flashRingColor"
                    :on-no-reboot-change="handleNoRebootChange"
                    :on-erase-chip-change="handleEraseChipChange"
                    :on-flash-manual-baud-change="handleFlashManualBaudChange"
                    :on-flash-manual-baud-rate-change="handleFlashManualBaudRateChange"
                    :on-restore-backup="handleRestoreBackup"
                    :firmware-accepts-config="firmwareAcceptsConfig"
                />
            </div>
        </div>

        <div class="content_toolbar toolbar_fixed_bottom">
            <UFieldGroup orientation="horizontal">
                <UButton
                    :disabled="state.flashButtonDisabled"
                    color="success"
                    :loading="state.flashingInProgress"
                    @click="handleFlashFirmware"
                >
                    {{ $t("firmwareFlasherFlashFirmware") }}
                </UButton>
                <UDropdownMenu v-slot="{ open }" :items="flashActionMenuItems" :content="{ align: 'end', side: 'top' }">
                    <UButton
                        color="success"
                        :variant="state.flashButtonDisabled ? 'soft' : 'solid'"
                        :class="{
                            'bg-success/30 hover:bg-success/40 ring ring-inset ring-success/40':
                                !state.flashingInProgress && state.flashButtonDisabled,
                        }"
                        :icon="open ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
                        :aria-label="$t('firmwareFlasherFlashFirmwareOptions')"
                        :disabled="state.flashingInProgress"
                        square
                    />
                </UDropdownMenu>
            </UFieldGroup>
            <UButton
                icon="i-lucide-hard-drive-download"
                :disabled="state.loadFileButtonDisabled || state.flashingInProgress"
                @click="handleLoadFile"
                >{{ $t("tfFlasherButtonLoadTrueGlide") }}</UButton
            >
        </div>

        <UModal v-model:open="verifyBoardOpen" :close="false" :dismissible="false">
            <template #body>
                <div v-html="verifyBoardContentHtml"></div>
            </template>
            <template #footer>
                <div class="flex justify-end gap-2 w-full">
                    <UButton
                        :label="$t('firmwareFlasherButtonAbort')"
                        variant="outline"
                        @click="handleVerifyBoardAbort"
                    />
                    <UButton :label="$t('firmwareFlasherButtonContinue')" @click="handleVerifyBoardContinue" />
                </div>
            </template>
        </UModal>
    </BaseTab>
</template>

<script lang="ts">
import { computed, defineComponent, ref, onMounted, onBeforeUnmount, inject, nextTick, provide, watch } from "vue";
import BaseTab from "./BaseTab.vue";
import { i18n } from "../../js/localization";
import { useDialog } from "@/composables/useDialog";
import { useFirmwareFlashing, cleanUnifiedConfigFile } from "../../composables/useFirmwareFlashing";
import { get as getConfig, set as setConfig } from "../../js/ConfigStorage";
import { hasCustomDefaultsArea } from "../../js/ConfigInserter";
import { getTracking } from "../../js/Analytics";
import DeviceHandler from "../../js/device_handler";
import { gui_log } from "../../js/gui_log";
import FileSystem from "../../js/FileSystem";
import AutoBackup, { getLastBackupData, resetLastBackupData } from "../../js/utils/AutoBackup";
import AutoRestore from "../../js/utils/AutoRestore";
import { EventBus } from "../eventBus";
import STM32 from "../../js/protocols/webstm32";
import { useFlightControllerStore } from "@/stores/fc";
import FlasherFlashTab from "./firmware-flasher/FlasherFlashTab.vue";
import OnlineFirmwarePanel from "./firmware-flasher/OnlineFirmwarePanel.vue";
import { FLASHER_STATE, createFlasherState } from "./firmware-flasher/flasherState";
import type { FirmwareData, FlashMessageTypes, ShowDialogVerifyBoard } from "../../composables/useFirmwareFlashing";
import type { DropdownMenuItem } from "@nuxt/ui";
import { useConnectionStore } from "../../stores/connection";
import { useNavigationStore } from "../../stores/navigation";
import { initialEraseChip, confirmEraseBeforeFlash, shouldOfferRestore } from "../../js/trueglide/flasher_erase.js";
import {
    boardConfirmationNeeded,
    checkTrueGlideFirmwareFile,
    hexContainsBoardName,
    lastBoardLabel,
    lastConnectedBoard,
    needsFullErase,
    parseTrueGlideFirmwareName,
} from "../../js/trueglide/firmware_source.js";

type Translate = (key: string, params?: Record<string, unknown>) => string;

/** A picked file, as FileSystem.pickOpenFile returns it; only its name is read here. */
interface PickedFile {
    name: string;
}

/** TrueGlide: result of the firmware file name check (js/trueglide/firmware_source.js). */
interface TrueGlideFirmwareCheck {
    filename: string;
    isTrueGlide: boolean;
    model: string | null;
    version: string | null;
    mcu: string | null;
    board: string | null;
    connectedBoard: string;
    boardMismatch: boolean;
}

export default defineComponent({
    name: "FirmwareFlasherTab",
    components: {
        BaseTab,
        FlasherFlashTab,
        OnlineFirmwarePanel,
    },
    setup() {
        const connectionStore = useConnectionStore();
        const navigationStore = useNavigationStore();
        // Get $t from Vue i18n if available, otherwise use fallback
        const $t = inject<Translate>("$t", (key, params) => i18n.getMessage(key, params));
        const dialog = useDialog();
        const fcStore = useFlightControllerStore();

        // Reactive state, provided to the sub-tabs below. TrueGlide: plus the firmware file check
        // (see js/trueglide/firmware_source.js), read by FlasherFlashTab.
        const state = Object.assign(createFlasherState(), {
            tfFirmwareCheck: null as TrueGlideFirmwareCheck | null,
            tfNonTrueGlideConfirmed: false,
            tfBoardMismatchConfirmed: false,
        });
        provide(FLASHER_STATE, state);

        // TrueGlide (audit du 08/11/2026) : flash fait avec effacement complet -> restauration proposée après réussite
        let flashedWithErase = false;
        watch(
            () => state.lastFlashResultClass,
            (resultClass) => {
                const offer = shouldOfferRestore({
                    erased: flashedWithErase,
                    resultClass,
                    backup: getLastBackupData(),
                    restoreInProgress: state.restoreInProgress,
                    restoreCompleted: state.restoreCompleted,
                });
                if (offer) {
                    flashedWithErase = false;
                    if (globalThis.confirm($t("tfFlasherRestoreOffer"))) {
                        void handleRestoreBackup();
                    }
                }
            },
        );

        // Verify board dialog refs
        const verifyBoardOpen = ref(false);
        const verifyBoardContentHtml = ref("");
        const verifyBoardOnAcceptCallback = ref<(() => void) | null>(null);
        const verifyBoardOnAbortCallback = ref<(() => void) | null>(null);

        let dfuMonitorInterval: ReturnType<typeof setInterval> | null = null;

        const logHead = "[FIRMWARE_FLASHER]";

        const FLASH_MESSAGE_TYPES: FlashMessageTypes = {
            NEUTRAL: "NEUTRAL",
            VALID: "VALID",
            INVALID: "INVALID",
            ACTION: "ACTION",
            ERASING: "ERASING",
            FLASHING: "FLASHING",
            VERIFYING: "VERIFYING",
        };

        // Helper functions
        const getExtension = (key: string | null | undefined) => {
            if (!key) {
                return undefined;
            }
            const lower = key.toLowerCase();
            return lower.split("?")[0].split("#")[0].split(".").pop();
        };

        // Flashing state control - update reactive state instead of DOM
        const enableFlashButton = (enabled: boolean) => {
            state.flashButtonDisabled = !enabled;
        };
        // TrueGlide: no online loading of Betaflight builds; kept as a no-op for the composables that call it.
        const enableLoadRemoteFileButton = (_enabled: boolean) => {};

        const enableLoadFileButton = (enabled: boolean) => {
            state.loadFileButtonDisabled = !enabled;
        };

        const enableDfuExitButton = (enabled: boolean | undefined) => {
            state.dfuExitButtonDisabled = !enabled;
        };

        const updateDfuExitButtonState = () => {
            const selectedDevice = DeviceHandler.devicePicker?.selectedDevice || "";
            const hasDfuPortSelected = typeof selectedDevice === "string" && selectedDevice.startsWith("usb");
            enableDfuExitButton(DeviceHandler.dfuAvailable || hasDfuPortSelected);
        };

        const flashingMessage = (message: string | null, type: string) => {
            switch (type) {
                case FLASH_MESSAGE_TYPES.VALID:
                    state.progressLabelClass = "valid";
                    break;
                case FLASH_MESSAGE_TYPES.INVALID:
                    state.progressLabelClass = "invalid";
                    break;
                case FLASH_MESSAGE_TYPES.ACTION:
                    state.progressLabelClass = "actionRequired";
                    break;
                case FLASH_MESSAGE_TYPES.ERASING:
                    state.progressLabelClass = "erasing";
                    break;
                case FLASH_MESSAGE_TYPES.FLASHING:
                    state.progressLabelClass = "flashing";
                    break;
                case FLASH_MESSAGE_TYPES.VERIFYING:
                    state.progressLabelClass = "verifying";
                    break;
                case FLASH_MESSAGE_TYPES.NEUTRAL:
                default:
                    state.progressLabelClass = "";
                    break;
            }
            if (message !== null) {
                state.progressLabelText = message;
            }

            // Capture terminal flash results for persistence (VALID = success, INVALID = failure)
            // Must check flashProgressValue because flashProgress(100) clears flashingInProgress
            // before the final flashingMessage call arrives.
            if (
                (state.flashingInProgress || state.flashProgressValue > 0) &&
                (type === FLASH_MESSAGE_TYPES.VALID || type === FLASH_MESSAGE_TYPES.INVALID)
            ) {
                state.lastFlashResultText = state.progressLabelText;
                state.lastFlashResultClass = state.progressLabelClass;
            }
        };

        const flashProgress = (value: number) => {
            const n = Number(value);
            if (!Number.isFinite(n)) {
                return;
            }
            state.flashProgressValue = Math.max(0, Math.min(100, n));
            if (n >= 100) {
                state.flashingInProgress = false;
                connectionStore.flashingInProgress = false;
            }
        };

        const resetFlashingState = () => {
            state.flashProgressValue = 0;
            state.flashingInProgress = false;
            connectionStore.flashingInProgress = false;
            enableFlashButton(
                !!firmwareFlashing.getParsedHex() ||
                    !!firmwareFlashing.getUf2Binary() ||
                    !!firmwareFlashing.getEspBinary(),
            );
            updateDfuExitButtonState();
            enableLoadFileButton(true);

            if (firmwareFlashing.getParsedHex() || firmwareFlashing.getUf2Binary() || firmwareFlashing.getEspBinary()) {
                if (state.preFlashingMessage && state.preFlashingMessageType) {
                    flashingMessage(state.preFlashingMessage, state.preFlashingMessageType);
                }
            } else {
                flashingMessage($t("firmwareFlasherFirmwareNotLoaded"), FLASH_MESSAGE_TYPES.NEUTRAL);
            }
        };

        const preservePreFlashingState = () => {
            state.preFlashingMessage = state.progressLabelText;

            if (state.progressLabelClass === "valid") {
                state.preFlashingMessageType = FLASH_MESSAGE_TYPES.VALID;
            } else if (state.progressLabelClass === "invalid") {
                state.preFlashingMessageType = FLASH_MESSAGE_TYPES.INVALID;
            } else if (state.progressLabelClass === "actionRequired") {
                state.preFlashingMessageType = FLASH_MESSAGE_TYPES.ACTION;
            } else {
                state.preFlashingMessageType = FLASH_MESSAGE_TYPES.NEUTRAL;
            }
        };

        const clearBoardConfig = () => {
            state.config = {};
            state.isConfigLocal = false;
            state.configFilename = null;
        };

        const setBoardConfig = (config: string[], filename?: string) => {
            state.config = config.join("\n");
            const hasFilename = filename !== undefined;
            state.isConfigLocal = hasFilename;
            state.configFilename = hasFilename ? filename : null;
        };

        const clearLoadedFirmwareInfo = () => {
            state.firmwareLoadedName = "";
            state.firmwareLoadedSize = "";
            state.firmwareLoadedIsLocal = false;
            state.tfFirmwareCheck = null;
            state.tfNonTrueGlideConfirmed = false;
        };

        const clearBufferedFirmware = () => {
            clearBoardConfig();
            firmwareFlashing.clearFirmwareState();
            state.firmware_type = undefined;
            state.localFirmwareLoaded = false;
            state.filename = null;
            clearLoadedFirmwareInfo();
            // NOTE: Do not reset the backup here. After a serial flash the board
            // reboots and the device-removed event calls clearBufferedFirmware(),
            // which would wipe the backup needed by the post-flash restore button.
            // The backup is reset when a new flash begins (handleFlashFirmware).
        };

        // TrueGlide: board name read by MSP during a connection (or a serial flash), otherwise empty
        const getLocalBoardName = () => fcStore.config?.boardName || "";
        // board read right now by MSP; otherwise (disconnected, DFU mode) the kept name may be another board's
        const isBoardLive = () => connectionStore.connectionValid === true;

        const refreshTrueGlideCheck = (): TrueGlideFirmwareCheck | null => {
            if (!state.filename) {
                state.tfFirmwareCheck = null;
                return null;
            }
            state.tfFirmwareCheck = checkTrueGlideFirmwareFile(
                state.filename,
                isBoardLive() ? getLocalBoardName() : "",
            ) as TrueGlideFirmwareCheck;
            return state.tfFirmwareCheck;
        };

        const showLoadedFirmware = (filename: string, bytes: number) => {
            state.filename = filename;
            state.firmwareLoadedName = filename;
            state.lastFlashResultText = "";
            state.lastFlashResultClass = "";
            state.firmwareLoadedSize = $t("firmwareFlasherFirmwareSize", { bytes });
            state.firmwareLoadedIsLocal = state.localFirmwareLoaded;
            state.tfNonTrueGlideConfirmed = false;
            state.tfBoardMismatchConfirmed = false;
            refreshTrueGlideCheck();

            flashingMessage($t("firmwareFlasherFirmwareLocalLoaded", { filename, bytes }), FLASH_MESSAGE_TYPES.NEUTRAL);
            enableFlashButton(true);

            const tracking = getTracking();
            tracking?.sendEvent(tracking.EVENT_CATEGORIES.FLASHING, "FirmwareLoaded", {
                firmwareSize: bytes,
                firmwareName: filename,
                firmwareSource: "file",
            });
        };

        /**
         * TrueGlide: asks for confirmation before flashing a file whose name is not a TrueGlide firmware's, or whose
         * content does not match the board. One confirmation per loaded file.
         * @returns true when the flash may go on
         */
        const confirmNonTrueGlideFirmware = async (): Promise<boolean> => {
            const check = refreshTrueGlideCheck();
            if (!check) {
                return true;
            }
            if (!check.isTrueGlide && !state.tfNonTrueGlideConfirmed) {
                const confirmed = await dialog.showYesNo(
                    $t("tfFlasherNotTrueGlideTitle"),
                    $t("tfFlasherNotTrueGlideConfirm", { filename: check.filename }),
                    {
                        yesText: $t("tfFlasherNotTrueGlideFlashAnyway"),
                        noText: $t("cancel"),
                    },
                );
                state.tfNonTrueGlideConfirmed = confirmed === true;
                if (!state.tfNonTrueGlideConfirmed) {
                    return false;
                }
            }
            // TrueGlide (audit du 06/11/2026) : contrôle du contenu du fichier, pas seulement de son nom.
            const parsedHex = firmwareFlashing.getParsedHex();
            // fichier TrueGlide dont le contenu n'est pas celui de la carte de son nom (fichier renommé) : refusé
            if (check.isTrueGlide && check.board && hexContainsBoardName(parsedHex, check.board) === false) {
                await dialog.showYesNo(
                    $t("tfFlasherContentTitle"),
                    $t("tfFlasherContentRefused", { fileBoard: check.board }),
                    {
                        yesText: $t("close"),
                        noText: $t("cancel"),
                    },
                );
                return false;
            }
            // carte lue en ce moment, que le contenu du fichier ne nomme pas : oui explicite demandé
            const liveBoard = isBoardLive() ? getLocalBoardName() : "";
            if (
                liveBoard &&
                hexContainsBoardName(parsedHex, liveBoard) === false &&
                !check.boardMismatch &&
                !state.tfBoardMismatchConfirmed
            ) {
                const confirmed = await dialog.showYesNo(
                    $t("tfFlasherBoardMismatchTitle"),
                    $t("tfFlasherContentOtherBoard", { connectedBoard: liveBoard }),
                    { yesText: $t("tfFlasherNotTrueGlideFlashAnyway"), noText: $t("cancel") },
                );
                state.tfBoardMismatchConfirmed = confirmed === true;
                if (!state.tfBoardMismatchConfirmed) {
                    return false;
                }
            }
            // TrueGlide: a file for another board than the one connected needs an explicit yes too (not only a banner);
            // a local file with no board read right now (disconnected, DFU) too: nothing can be checked
            const need = boardConfirmationNeeded(check, { isLocal: state.localFirmwareLoaded, live: isBoardLive() });
            if (need && !state.tfBoardMismatchConfirmed) {
                const confirmed = await dialog.showYesNo(
                    // TrueGlide (essai TG-2612-U1): a board not read right now is not a different board
                    $t(need === "mismatch" ? "tfFlasherBoardMismatchTitle" : "tfFlasherBoardUnknownTitle"),
                    need === "mismatch"
                        ? $t("tfFlasherBoardMismatchWarning", {
                              fileBoard: check.board,
                              connectedBoard: check.connectedBoard,
                          })
                        : $t("tfFlasherBoardUnknownWarning", {
                              fileBoard: check.board || "?",
                              lastBoard: lastBoardLabel(getLocalBoardName()),
                          }),
                    {
                        yesText: $t("tfFlasherNotTrueGlideFlashAnyway"),
                        noText: $t("cancel"),
                    },
                );
                state.tfBoardMismatchConfirmed = confirmed === true;
                return state.tfBoardMismatchConfirmed;
            }
            return true;
        };

        const cleanUnifiedConfigFileWrapper = (input: string) => {
            return cleanUnifiedConfigFile(input, {
                flashingMessage,
                gui_log,
                t: $t,
                flashMessageTypes: FLASH_MESSAGE_TYPES,
            });
        };

        // Initialize UI setup on mount (TrueGlide: no board / build selection, nothing loaded from the build API)
        const setupUIHandlers = () => {
            // TrueGlide (audit du 08/11/2026) : jamais repris d'une ouverture précédente, toujours non au départ
            state.eraseChip = initialEraseChip(setConfig);

            // Setup no reboot setting
            state.noRebootSequence = getConfig<boolean>("no_reboot_sequence").no_reboot_sequence;
            state.flashOnConnectWrapperVisible = state.noRebootSequence;

            // Setup manual baud rate
            state.flashManualBaud = getConfig<boolean>("flash_manual_baud").flash_manual_baud;
            state.flashManualBaudRate = getConfig<number>("flash_manual_baud_rate").flash_manual_baud_rate || 256000;

            flashingMessage($t("firmwareFlasherLoadFirmwareFile"), FLASH_MESSAGE_TYPES.NEUTRAL);

            updateDfuExitButtonState();
        };

        const saveFirmware = async () => {
            const fileType = state.firmware_type;
            try {
                const contents = fileType === "UF2" ? firmwareFlashing.getUf2Binary() : firmwareFlashing.getIntelHex();
                if (!fileType || !state.filename || !contents) {
                    // Reading .toUpperCase() of undefined threw here before, into the same catch.
                    throw new TypeError("No firmware loaded to save");
                }
                const file = await FileSystem.pickSaveFile(
                    state.filename,
                    $t("fileSystemPickerFiles", { typeof: fileType.toUpperCase() }),
                    `.${fileType.toLowerCase()}`,
                    "firmware-file",
                );
                if (!file) {
                    return false;
                }

                await FileSystem.writeFile(file, contents);
                return true;
            } catch (err) {
                console.error(err);
                return false;
            }
        };

        let eventListenerRefs: ReturnType<typeof firmwareFlashing.setupFlashingEventListeners> | null = null;

        const setupEventBusListeners = () => {
            const { detectedUsbDevice, onDeviceRemoved } = firmwareFlashing.setupFlashingEventListeners({
                getFlashOnConnect: () => state.flashOnConnect,
                // TrueGlide: no online board selection, nothing to reset on the board side
                onBoardChange: async () => {},
                clearBufferedFirmware,
                updateDfuExitButtonState,
                initiateFlashing,
                startFlashing,
            });

            EventBus.$on("device-handler:auto-select-usb-device", detectedUsbDevice);
            EventBus.$on("device-handler:device-removed", onDeviceRemoved);

            // Store references for proper cleanup in onBeforeUnmount
            eventListenerRefs = { detectedUsbDevice, onDeviceRemoved };
        };

        onMounted(() => {
            navigationStore.activeTab = "firmware_flasher";

            // Reset state on tab initialization
            firmwareFlashing.clearFirmwareState();
            state.localFirmwareLoaded = false;
            state.isConfigLocal = false;
            state.lastFlashResultText = "";
            state.lastFlashResultClass = "";
            clearLoadedFirmwareInfo();

            // Setup UI handlers and event bus listeners
            setupUIHandlers();
            setupEventBusListeners();

            // Localize content
            i18n.localizePage();
        });

        const teardownEventBusListeners = () => {
            if (!eventListenerRefs) {
                return;
            }

            EventBus.$off("device-handler:auto-select-usb-device", eventListenerRefs.detectedUsbDevice);
            EventBus.$off("device-handler:device-removed", eventListenerRefs.onDeviceRemoved);
            eventListenerRefs = null;
        };

        onBeforeUnmount(() => {
            teardownEventBusListeners();

            if (dfuMonitorInterval) {
                clearInterval(dfuMonitorInterval);
                dfuMonitorInterval = null;
            }
        });

        const cleanup = (callback?: () => void) => {
            teardownEventBusListeners();

            if (callback) {
                callback();
            }
        };

        /**
         * Show a dialog prompting the user to grant USB permission for DFU.
         * Called by STM32 protocol when the browser blocks requestDevice()
         * due to missing user gesture. The dialog button provides that gesture.
         */
        const requestDfuPermission = () => {
            const onCancel = () => {
                STM32.handleError();
                enableDfuExitButton(true);
            };

            dialog.openYesNo(
                $t("stm32UsbDfuNotFound"),
                $t("stm32DfuPermissionRequired"),
                async () => {
                    try {
                        const device = await DeviceHandler.dfuProtocol.requestPermission();
                        if (!device) {
                            onCancel();
                        }
                        // handleNewDevice → addedDevice → detectedUsbDevice → startFlashing
                    } catch (e) {
                        console.error(`${logHead} DFU permission request failed:`, e);
                        onCancel();
                    }
                },
                onCancel,
                {
                    yesText: $t("portsSelectPermissionDFU"),
                    noText: $t("dialogClose"),
                },
            );
        };

        // Flashing methods
        // Flashing methods
        const startFlashing = () => {
            firmwareFlashing.startFlashing({
                config: state.config,
                clearBoardConfig,
                // Flash HEX options
                eraseChip: state.eraseChip,
                noRebootSequence: state.noRebootSequence,
                flashManualBaud: state.flashManualBaud,
                flashManualBaudRate: state.flashManualBaudRate,
                filename: state.filename,
                resetFlashingState,
                requestDfuPermission,
                // TrueGlide : quand le nom du fichier donne la carte, le protocole série la compare à la carte lue par
                // MSP juste avant le redémarrage (dialogue de vérification) ; sinon pas de carte à vérifier.
                selectedBoard: state.tfFirmwareCheck?.board ?? undefined,
                localFirmwareLoaded: !state.tfFirmwareCheck?.board,
                showDialogVerifyBoard,
                // UI callbacks
                setFlashOnConnect: (value) => {
                    state.flashOnConnect = value;
                },
            });
        };

        const startBackup = async (callback: () => void) => {
            connectionStore.connectLock = true;

            const aborted = function (message: string) {
                // TrueGlide (essai TG-2612-U1): the result is kept while the flash still counts as running, otherwise
                // the stop was silent; it is also written to the log
                flashingMessage($t(message), FLASH_MESSAGE_TYPES.INVALID);
                gui_log($t(message));
                connectionStore.connectLock = false;
                state.flashingInProgress = false;
                connectionStore.flashingInProgress = false;
                enableFlashButton(true);
                enableLoadRemoteFileButton(true);
                enableLoadFileButton(true);
            };

            const callBackWhenPortAvailable = function () {
                const startTime = Date.now();
                const interval = setInterval(() => {
                    if (DeviceHandler.portAvailable) {
                        clearInterval(interval);
                        callback();
                    } else if (Date.now() - startTime > 5000) {
                        clearInterval(interval);
                        aborted("portsSelectNone");
                    }
                }, 100);
            };

            void AutoBackup.execute((result) => {
                connectionStore.connectLock = false;
                if (result) {
                    callBackWhenPortAvailable();
                } else {
                    aborted("firmwareFlasherCanceledBackup");
                }
            });
        };

        const initiateFlashing = async () => {
            // TrueGlide: "flash once connected" path: the confirmation may not have been given yet
            if (!(await confirmNonTrueGlideFirmware())) {
                resetFlashingState();
                return;
            }
            startFlashing();
        };

        // Initialize firmware flashing composable
        const firmwareFlashing = useFirmwareFlashing({
            flashingMessage,
            flashProgress,
            FLASH_MESSAGE_TYPES,
            $t,
            logHead,
        });

        const firmwareAcceptsConfig = computed(() => {
            const parsedHex = firmwareFlashing.getParsedHex();
            return !!parsedHex && hasCustomDefaultsArea(parsedHex);
        });

        const handleNoRebootChange = () => {
            setConfig({ no_reboot_sequence: state.noRebootSequence });
            state.flashOnConnectWrapperVisible = state.noRebootSequence;
            if (!state.noRebootSequence) {
                state.flashOnConnect = false;
            }
        };

        // TrueGlide (audit du 08/11/2026) : le choix vaut pour cette ouverture de l'onglet seulement (pas mémorisé)
        const handleEraseChipChange = () => {};

        const handleFlashManualBaudChange = () => {
            setConfig({ flash_manual_baud: state.flashManualBaud });
        };

        const handleFlashManualBaudRateChange = () => {
            const baud = Number.parseInt(String(state.flashManualBaudRate));
            setConfig({ flash_manual_baud_rate: baud });
        };

        // DFU permission request — moved here from the global ConnectButton dropdown
        const showDfuButton = DeviceHandler.showUsbOption;
        const handleRequestDfuPermission = () => DeviceHandler.requestDevicePermission("usb");

        // Click event handlers for buttons
        const handleExitDfu = async () => {
            await firmwareFlashing.exitDfu({
                dfuExitButtonDisabled: state.dfuExitButtonDisabled,
                connectLock: connectionStore.connectLock,
            });
        };

        const handleFlashFirmware = async () => {
            if (state.flashButtonDisabled) {
                return;
            }

            // TrueGlide: file that does not look like a TrueGlide firmware: explicit confirmation before any flash
            if (!(await confirmNonTrueGlideFirmware())) {
                return;
            }

            // TrueGlide (audit du 08/11/2026) : effacement complet actif -> confirmation (tous les réglages effacés)
            // TrueGlide (essai TG-2612-U1): the app's own dialog, not the browser's, which opened on top of the
            // previous question still closing
            const eraseOk = await confirmEraseBeforeFlash(state.eraseChip, () =>
                dialog.showYesNo($t("firmwareFlasherFullChipErase"), $t("tfFlasherEraseConfirm"), {
                    yesText: $t("yes"),
                    noText: $t("cancel"),
                }),
            );
            if (!eraseOk) {
                return;
            }
            flashedWithErase = state.eraseChip;

            // Reset any previous backup cache before starting a new flash
            resetLastBackupData();

            state.progressLabelText = "";
            state.lastFlashResultText = "";
            state.lastFlashResultClass = "";
            state.restoreInProgress = false;
            state.restoreCompleted = false;
            state.flashingInProgress = true;
            connectionStore.flashingInProgress = true;
            await nextTick();

            const options = {
                connectLock: connectionStore.connectLock,
                firmwareType: state.firmware_type,
                filename: state.filename,
                flashOnConnect: state.flashOnConnect,
                portAvailable: DeviceHandler.portAvailable,
                dfuAvailable: DeviceHandler.dfuAvailable,
                preservePreFlashingState,
                enableFlashButton,
                enableDfuExitButton,
                enableLoadRemoteFileButton,
                enableLoadFileButton,
                saveFirmware,
                startFlashing,
                startBackup,
                initiateFlashing,
                progressCallback: () => {
                    /* callback reserved for future use */
                },
            };

            try {
                await firmwareFlashing.runFlashWorkflow(options);
            } catch (error) {
                state.flashingInProgress = false;
                connectionStore.flashingInProgress = false;
                throw error;
            }
        };

        const processFirmwareFile = async (file: PickedFile, extension: string, data: FirmwareData) => {
            state.localFirmwareLoaded = true;
            const result = await firmwareFlashing.processFirmware(data, extension, {
                enableFlashButton,
                enableLoadRemoteFileButton,
                showLoadedFirmware,
                key: file.name,
                isLocalFile: true,
            });
            if (result) {
                state.firmware_type = result.firmwareType;
            }
            enableLoadFileButton(true);
        };

        // TrueGlide: firmware downloaded and checked by the TrueGlide online update, loaded like a local file
        const handleOnlineFirmware = async ({ name, text }: { name: string; text: string }) => {
            enableFlashButton(false);
            await processFirmwareFile({ name }, "hex", text);
            // same board, other version family (2026.6 -> 2026.12, Betaflight 4.5 -> 2026.12): full chip erase switched on
            const target = parseTrueGlideFirmwareName(name);
            const last = lastConnectedBoard();
            const sameBoard =
                Boolean(target.board) && String(last?.board ?? "").toUpperCase() === String(target.board).toUpperCase();
            if (sameBoard && needsFullErase(last?.version, target.version)) {
                state.eraseChip = true;
                gui_log($t("tfFlasherEraseNewVersion", { from: last?.version, to: target.version }));
            }
        };

        const processConfigFile = (file: PickedFile, data: string) => {
            clearBufferedFirmware();
            const config = cleanUnifiedConfigFileWrapper(data);
            if (config === null) {
                return;
            }

            setBoardConfig(config, file.name);

            if (state.isConfigLocal && !firmwareFlashing.getParsedHex()) {
                flashingMessage($t("firmwareFlasherLoadedConfig"), FLASH_MESSAGE_TYPES.NEUTRAL);
                return;
            }

            const shouldEnableFlash =
                (state.isConfigLocal && firmwareFlashing.getParsedHex() && !state.localFirmwareLoaded) ||
                state.localFirmwareLoaded;
            if (shouldEnableFlash) {
                enableFlashButton(true);
                flashingMessage(
                    $t("firmwareFlasherFirmwareLocalLoaded", {
                        filename: file.name,
                        bytes: firmwareFlashing.getParsedHex()?.bytes_total || 0,
                    }),
                    FLASH_MESSAGE_TYPES.NEUTRAL,
                );
            }
        };

        // TrueGlide: local loading of a TrueGlide firmware (.hex), always possible without Internet
        const handleLoadFile = async () => {
            if (state.loadFileButtonDisabled) {
                return;
            }

            enableFlashButton(false);
            enableLoadFileButton(false);

            try {
                const file = await FileSystem.pickOpenFile(
                    $t("tfFlasherPickerFirmwareFiles"),
                    [".hex"],
                    "firmware-file",
                );

                if (!file) {
                    enableFlashButton(!!firmwareFlashing.getParsedHex());
                    enableLoadFileButton(true);
                    return;
                }

                const extension = getExtension(file.name);

                if (extension === "uf2" || extension === "bin") {
                    const data = await FileSystem.readFileAsBlob(file);
                    await processFirmwareFile(file, extension, data);
                } else if (extension === "hex") {
                    const data = await FileSystem.readFile(file);
                    await processFirmwareFile(file, extension, data);
                } else {
                    const data = await FileSystem.readFile(file);
                    processConfigFile(file, data);
                }
            } catch (error) {
                console.error("Error reading file:", error);
                enableLoadFileButton(true);
            }
        };

        const handleVerifyBoardAbort = () => {
            verifyBoardOpen.value = false;
            const onAbort = verifyBoardOnAbortCallback.value;
            verifyBoardOnAcceptCallback.value = null;
            verifyBoardOnAbortCallback.value = null;
            if (onAbort) {
                onAbort();
            }
        };

        const handleVerifyBoardContinue = () => {
            verifyBoardOpen.value = false;
            const onAccept = verifyBoardOnAcceptCallback.value;
            verifyBoardOnAcceptCallback.value = null;
            verifyBoardOnAbortCallback.value = null;
            if (onAccept) {
                onAccept();
            }
        };

        // Handle restore backup functionality
        const handleRestoreBackup = async () => {
            // Check if there's a backup available
            const backupData = getLastBackupData();
            if (!backupData) {
                dialog.openInfo(
                    $t("warningTitle"),
                    $t("firmwareFlasherNoBackupAvailable"),
                    () => {}, // Empty callback to satisfy onConfirm requirement
                );
                return;
            }

            // Check if firmware version supports MSP CLI (4.5.4+)
            // Note: We check the API version directly in AutoRestore.execute() for more accuracy
            // This check is for user experience to show an info dialog before the operation
            // But we still let the operation proceed since it will be verified in AutoRestore

            // Confirmation dialog
            dialog.openYesNo(
                $t("firmwareFlasherRestoreBackupTitle"),
                $t("firmwareFlasherRestoreBackupConfirm"),
                async () => {
                    // Parse backup content into CLI lines
                    const fileLines = backupData.split(/\r?\n/).map((line) => line.trim());

                    // Prepend "defaults nosave" if not present
                    const hasDefaultsNoSave = fileLines.some((line) => line.trim().toLowerCase() === "defaults nosave");
                    const cliLines = hasDefaultsNoSave ? fileLines : ["defaults nosave", ...fileLines];

                    // Set connect lock to prevent tab switching interference
                    connectionStore.connectLock = true;
                    state.restoreInProgress = true;

                    // Open wait dialog
                    dialog.openWait($t("firmwareFlasherRestoreBackupTitle"), null);

                    // Execute restore
                    AutoRestore.execute(cliLines, (result) => {
                        dialog.close();
                        connectionStore.connectLock = false;
                        state.restoreInProgress = false;

                        if (result.success) {
                            // Hide the restore button — restore already applied and saved.
                            state.restoreCompleted = true;
                            if ((result.skipped ?? 0) > 0) {
                                gui_log($t("firmwareFlasherRestoreBackupSuccessSkipped", { count: result.skipped }));
                            } else {
                                gui_log($t("firmwareFlasherRestoreBackupSuccess"));
                            }
                        } else {
                            const errorMsg = result.errors || "Unknown error";
                            gui_log($t("firmwareFlasherRestoreBackupFailed", { 1: errorMsg }));
                            dialog.openInfo(
                                $t("warningTitle"),
                                $t("firmwareFlasherRestoreBackupFailed", { 1: errorMsg }),
                                () => {}, // onConfirm — openInfo's 3rd arg must be a callback, not options
                            );
                        }
                    });
                },
                () => {
                    // No-op for "No" click
                },
            );
        };

        const showDialogVerifyBoard: ShowDialogVerifyBoard = (selected, verified, onAccept, onAbort) => {
            verifyBoardContentHtml.value = $t("firmwareFlasherVerifyBoard", {
                selected_board: selected,
                verified_board: verified,
            });

            if (!verifyBoardOpen.value) {
                verifyBoardOnAcceptCallback.value = onAccept;
                verifyBoardOnAbortCallback.value = onAbort;
                verifyBoardOpen.value = true;
            }
        };

        const flashActionMenuItems = computed(() => {
            const group: DropdownMenuItem[] = [
                {
                    label: $t("firmwareFlasherFlashFirmware"),
                    icon: "i-lucide-zap",
                    disabled: state.flashButtonDisabled || state.flashingInProgress,
                    onSelect: handleFlashFirmware,
                },
                {
                    label: $t("firmwareFlasherExitDfu"),
                    icon: "i-lucide-usb",
                    disabled: state.dfuExitButtonDisabled || state.flashingInProgress,
                    onSelect: handleExitDfu,
                },
            ];
            if (showDfuButton) {
                group.push({
                    label: $t("firmwareFlasherFindDfuDevice"),
                    icon: "i-lucide-cpu",
                    disabled: state.flashingInProgress,
                    onSelect: handleRequestDfuPermission,
                });
            }
            return [group];
        });

        const flashRingColor = computed(() => {
            switch (state.progressLabelClass) {
                case "invalid":
                case "erasing":
                    return "error";
                case "flashing":
                    return "warning";
                case "valid":
                case "verifying":
                    return "success";
                default:
                    return "primary";
            }
        });

        // Return all public methods and state
        return {
            state,
            flashRingColor,
            firmwareAcceptsConfig,
            flashActionMenuItems,
            FLASH_MESSAGE_TYPES,
            verifyBoardOpen,
            verifyBoardContentHtml,
            // Functions
            enableFlashButton,
            enableLoadFileButton,
            enableDfuExitButton,
            flashingMessage,
            flashProgress,
            resetFlashingState,
            startFlashing,
            cleanup,
            handleNoRebootChange,
            handleEraseChipChange,
            handleFlashManualBaudChange,
            handleFlashManualBaudRateChange,
            handleExitDfu,
            handleFlashFirmware,
            handleLoadFile,
            handleOnlineFirmware,
            handleRequestDfuPermission,
            showDfuButton,
            handleVerifyBoardAbort,
            handleVerifyBoardContinue,
            handleRestoreBackup,
            saveFirmware,
        };
    },
});
</script>

<style lang="less">
.tab-firmware_flasher {
    min-height: 100%;

    .flasher-tab-area {
        min-height: 200px;
    }

    .content_wrapper .flashing-wait {
        min-height: 150px;
        height: 50%;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 1rem;
    }
    .flash-status-message {
        padding: 0.5rem 1rem;
        border-radius: 0.25rem;
        font-size: 0.85rem;
    }
    .grid-box-spacer {
        height: 1rem;
    }
    .options {
        position: relative;
        line-height: 18px;
        text-align: start;
        label {
            display: flex;
            align-items: center;
            gap: 0.5rem;
            input {
                margin-inline-end: 0;
            }
            .helpicon {
                float: none;
                margin-inline-start: 3px;
                margin-top: 0;
                display: inline-block;
                align-self: center;
            }
        }
        #flash_manual_baud_rate {
            margin-inline-start: 0.5rem;
        }
    }
    .board-selection-grid {
        display: grid;
        grid-template-columns: 1fr auto auto;
        gap: 0.5rem;
        align-items: start;
    }

    .board-selection-grid .grid-row {
        display: contents;
    }

    .board-selection-grid .grid-row.select-row {
        display: contents;
    }

    .board-selection-grid .grid-row:not(.select-row) {
        display: grid;
        grid-column: 1 / -1;
    }

    .board-selection-grid .build-select,
    .board-selection-grid .board-select,
    .board-selection-grid .firmware-version {
        grid-column: 1;
    }

    .board-selection-grid .help-icon-cell {
        grid-column: 2;
        text-align: center;
        padding-inline-start: 0.5rem;
        padding-inline-end: 0.5rem;
        width: 30px;
    }

    .board-selection-grid .action-button-cell {
        grid-column: 3;
        display: flex;
        align-items: center;
        justify-content: flex-end;
        align-self: center;
    }
    .detect-board {
        position: relative;
        top: auto;
        height: auto;
        inset-inline-end: auto;
        z-index: auto;
        pointer-events: all;
        display: flex;
        span {
            padding: 0 0.5rem;
            background-color: var(--primary-500);
            cursor: pointer;
            color: var(--surface-50);
            font-size: 10px;
            border-radius: 999px;
            transition:
                color 200ms,
                background-color 200ms;
            display: flex;
            align-items: center;
            gap: 0.5rem;
        }
        &.disabled {
            pointer-events: none;
            cursor: default;
            span {
                background-color: var(--surface-500);
                color: var(--text);
                cursor: default;
            }
        }
    }

    .select-group {
        display: flex;
        flex-direction: column;
        gap: 0.25rem;
        strong {
            font-size: 12px;
        }
    }
    /* Keep help icons inline with the selects inside Build Configuration */
    .build_configuration .select-group {
        display: grid;
        grid-template-columns: 1fr auto;
        row-gap: 0.25rem;
        align-items: center;
    }
    .build_configuration .select-group > strong {
        grid-column: 1 / -1;
    }
    .build_configuration .select-group .helpicon {
        grid-column: 2;
        margin-top: 0; /* keep vertically centered */
    }
    .build_configuration {
        .build_configuration_toggle_wrapper {
            display: flex;
            flex-wrap: nowrap;
            align-items: center;
            gap: 0.5rem;
        }
        .spacer_box_title {
            white-space: nowrap;
        }
    }

    .default_btn {
        width: fit-content;
        padding-top: 0.25rem;
        padding-inline-end: 0.25rem;
        a {
            padding: 0.15rem 0.5rem;
        }
    }

    /* Waiting overlay shown during flashing */
    .flashing-wait p {
        text-align: center;
        padding: 0 1rem;
        font-size: 14px;
    }

    /* Cloud build info grid */
    .cloud_build_grid {
        display: grid;
        grid-template-columns: auto 1fr auto;
        gap: 1rem 2rem;
        align-items: center;
        margin-top: 1rem;
        padding-top: 1rem;
        border-top: 1px solid var(--border);
    }

    .cloud_build_grid .info_row {
        display: contents;
    }

    .cloud_build_grid strong {
        text-align: end;
        white-space: nowrap;
        padding-inline-end: 1rem;
    }

    .cloud_build_grid a {
        text-align: start;
    }

    .cloud_build_grid .status_wrapper {
        display: flex;
        flex-direction: column;
        gap: 0.5rem;
    }

    @media all and (max-width: 575px) {
        .detect-board {
            span {
                height: 18px;
                padding: 0 1rem !important;
                & > div {
                    display: none;
                }
            }
        }
    }

    .btn {
        a {
            margin-top: 0;
            margin-bottom: 0;
            background-color: var(--primary-500);
            border-radius: 3px;
            border: 1px solid var(--primary-600);
            color: black;
            float: inline-end;
            font-weight: bold;
            font-size: 12px;
            display: block;
            cursor: pointer;
            transition: all ease 0.2s;
            padding: 0 0.5rem;
            line-height: 28px;
            user-select: none;
            white-space: nowrap;
            &:hover {
                background-color: var(--primary-400);
                transition: all ease 0.2s;
            }
            &:active {
                background-color: var(--primary-500);
                transition: all ease 0s;
                box-shadow: inset 0 1px 5px rgba(0, 0, 0, 0.35);
            }
            &.disabled {
                background-color: var(--surface-500);
                border: 1px solid var(--surface-400);
                color: var(--surface-900);
                cursor: default;
            }
        }
    }

    /* Container management */

    /* Multi Selects */

    /* FIX: Hide search text when selection is present */

    /* Dropdown list styling */

    /* 1. Reset the internal input to remove borders/outlines */

    /* 2. Target the placeholder text specifically */

    /* 3. Target the native placeholder inside the search input */

    /* 4. Ensure the selected single value matches page font size */

    /* Firmware version dropdown should appear above expert options but below board select when both open */

    /* List styling for recovery and warning text in FlasherFlashTab */

    .note-text-format ul {
        list-style: none !important;
        margin-inline-start: 0.5rem !important;
        margin-top: 0.5rem !important;
        margin-bottom: 0.5rem !important;
        padding-inline-start: 0 !important;
    }

    .note-text-format li {
        margin-bottom: 0.25rem !important;
        margin-inline-start: 0 !important;
        padding-inline-start: 1.5em !important; /* space for dash */
        text-indent: -1.5em !important; /* hanging indent so wrapped lines align after dash */
        position: relative;
    }

    .note-text-format li::before {
        content: "– " !important;
        margin-inline-end: 0.5rem !important;
        color: var(--text) !important;
    }
}

/* The unstable-firmware dialog is teleported out of the tab, so it is styled by its own class.
   Its message is a list, which Tailwind's base styles would otherwise strip of bullets. */
.dialog-unstable-firmware {
    ul {
        margin-inline-start: 1.5rem;
        margin-top: 0.5rem;
        margin-bottom: 0.5rem;
    }

    li {
        list-style: disc;
        margin-bottom: 0.25rem;
        margin-inline-start: 0.5rem;
    }
}
</style>
