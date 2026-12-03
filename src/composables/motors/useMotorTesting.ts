/*
 * This file is part of Betaflight.
 *
 * Betaflight is free software. You can redistribute this software
 * and/or modify this software under the terms of the GNU General
 * Public License as published by the Free Software Foundation,
 * either version 3 of the License, or (at your option) any later
 * version.
 *
 * Betaflight is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 *
 * See the GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public
 * License along with this software.
 *
 * If not, see <http://www.gnu.org/licenses/>.
 */

/**
 * Motor Testing Composable
 * Handles motor testing logic with safety features
 * Based on original motors.js motorsEnableTestMode handler
 */

import { ref, computed, watch, onUnmounted, unref, isRef, type MaybeRef, type Ref } from "vue";
import MSP from "@/js/msp";
import MSPCodes from "@/js/msp/MSPCodes";
import { mspHelper } from "@/js/msp/MSPHelper";
import DshotCommand from "@/js/utils/DshotCommand";
import { i18n } from "@/js/localization";
import { useFlightControllerStore } from "@/stores/fc";
import { bit_check } from "@/js/bit";
import { MspBuffer } from "@/js/msp/mspBytes";

// TrueGlide: a ref, a plain { value } holder (tests, older callers) or a bare value
function readValue<T>(source: MaybeRef<T> | { value: T }): T {
    if (isRef(source)) {
        return source.value;
    }
    if (source !== null && typeof source === "object" && "value" in source) {
        return (source as { value: T }).value;
    }
    return source as T;
}

export function useMotorTesting(
    configHasChanged: Readonly<Ref<boolean>>,
    showWarningDialog: (message: string) => void,
    digitalProtocolConfigured?: MaybeRef<boolean>,
    zeroThrottleValue?: MaybeRef<number | null | undefined>,
    allowedRange: MaybeRef<{ min: number; max: number } | null | undefined> = null,
) {
    // TrueGlide (2e relecture indépendante du 07/11/2026, point 2) : null = arrêt de la carte pas relu. Alors AUCUNE
    // valeur n'est envoyée aux moteurs (plus de repli sur l'écran ni sur 1000, qui fait tourner une carte en 3D).
    const getZeroThrottleValue = (): number | null => {
        const v = readValue(zeroThrottleValue);
        return typeof v === "number" && Number.isFinite(v) ? v : null;
    };
    // affichage seulement (curseurs au repos) ; jamais envoyé
    const displayZero = (): number => getZeroThrottleValue() ?? 1000;
    const fcStore = useFlightControllerStore();

    const motorsTestingEnabled = ref(false);
    // TrueGlide: true once this tab has driven the motors (test enabled at least once)
    const motorCommandsSent = ref(false);
    // TrueGlide: true while the test really runs on the board (enableMotorTesting done, disable not yet)
    let testStarted = false;
    // stop value read back on the board when the test started: used for every stop until the test ends, even if the
    // tab's value is reset meanwhile (a running test must always be stoppable)
    let activeStop: number | null = null;
    const currentStop = (): number | null => (testStarted ? activeStop : getZeroThrottleValue());
    const motorValues = ref<number[]>(new Array(8).fill(displayZero()));
    const masterValue = ref(displayZero());

    // Safety: Keys that don't trigger motor stop. TrueGlide (relecture du 07/11/2026) : Home / End removed: they jump a
    // slider to an end (full reverse in 3D), so they now stop the test like any other key
    const ignoreKeys = new Set(["PageUp", "PageDown", "ArrowUp", "ArrowDown", "AltLeft", "AltRight", "Tab"]);

    /**
     * Safety handler - stops motor testing on any non-navigation key press, or when the page
     * becomes hidden (firmware keeps the last MSP_SET_MOTOR value with no timeout).
     */
    const disableMotorTest = (e: Event): void => {
        if (!motorsTestingEnabled.value) {
            return;
        }
        if (e.type === "keydown" && ignoreKeys.has((e as KeyboardEvent).code)) {
            return;
        }
        if (e.type === "visibilitychange" && !document.hidden) {
            return;
        }
        motorsTestingEnabled.value = false;
    };

    const safetyEvents = ["keydown", "visibilitychange"] as const;

    /**
     * Enable motor testing
     * - Sends DShot extended telemetry command
     * - Sets up keyboard listener
     * - Disables arming
     */
    const enableMotorTesting = (): void => {
        testStarted = true;
        activeStop = getZeroThrottleValue();
        // TrueGlide (audit du 07/11/2026, F1) : au départ du test, TOUS les curseurs (et le maître) sont mis sur l'arrêt
        // relu sur la carte. Avant, ils gardaient la valeur affichée au montage (1000 avant la relecture) : en 3D,
        // toucher un seul curseur envoyait 1000 (pleine marche arrière) aux autres moteurs.
        if (activeStop !== null) {
            motorValues.value = new Array(8).fill(activeStop);
            masterValue.value = activeStop;
        }
        startKeepAlive();
        motorCommandsSent.value = true;
        // Only send DShot command for digital protocols
        if (unref(digitalProtocolConfigured)) {
            const buffer = new MspBuffer();
            buffer.push8(DshotCommand.dshotCommandType_e.DSHOT_CMD_TYPE_BLOCKING);
            buffer.push8(255); // Send to all ESCs
            buffer.push8(1); // 1 command
            buffer.push8(13); // Enable extended dshot telemetry
            MSP.send_message(MSPCodes.MSP2_SEND_DSHOT_COMMAND, buffer);
        }

        // Add safety listeners
        safetyEvents.forEach((type) => document.addEventListener(type, disableMotorTest));

        // Enable arming during motor testing
        mspHelper.enableArmingForMotorTest();
    };

    /**
     * Disable motor testing
     * - Removes keyboard listener
     * - Re-enables arming
     * - Sends DShot motor stop command for digital protocols
     * - Stops all motors
     */
    const disableMotorTesting = (): void => {
        // TrueGlide (2e relecture, point 2) : test refusé ou jamais démarré -> rien n'est envoyé à la carte
        if (!testStarted) {
            return;
        }
        // Remove safety listeners
        safetyEvents.forEach((type) => document.removeEventListener(type, disableMotorTest));

        // Disable arming
        mspHelper.disableArming();

        // For digital protocols, send motor stop command to prevent spinning after reboot
        if (unref(digitalProtocolConfigured)) {
            const buffer = new MspBuffer();
            buffer.push8(DshotCommand.dshotCommandType_e.DSHOT_CMD_TYPE_BLOCKING);
            buffer.push8(DshotCommand.ALL_MOTORS); // Send to all ESCs
            buffer.push8(1); // 1 command
            buffer.push8(DshotCommand.dshotCommands_e.DSHOT_CMD_MOTOR_STOP); // Motor stop command
            MSP.send_message(MSPCodes.MSP2_SEND_DSHOT_COMMAND, buffer);
        }

        // Explicitly stop all motors to prevent spinning after reboot
        stopKeepAlive();
        stopAllMotors(activeStop);
        testStarted = false;
        activeStop = null;
        lastSentValues = null;
    };

    /**
     * Watch motor testing enable/disable
     */
    watch(motorsTestingEnabled, (enabled) => {
        // TrueGlide: never start without the board's own stop value (read back on the board)
        if (enabled && getZeroThrottleValue() === null) {
            motorsTestingEnabled.value = false;
            return;
        }
        // CRITICAL SAFETY: Prevent testing if configuration has changed
        if (enabled && configHasChanged.value) {
            const message = i18n.getMessage("motorsDialogSettingsChanged");
            showWarningDialog(message);
            // Force disable
            motorsTestingEnabled.value = false;
            return;
        }

        if (enabled) {
            enableMotorTesting();
        } else {
            disableMotorTesting();
        }
    });

    /**
     * Watch for configuration changes and stop motor testing if active
     */
    watch(configHasChanged, (changed) => {
        if (changed && motorsTestingEnabled.value) {
            motorsTestingEnabled.value = false;
        }
    });

    // Cleanup on unmount — restore to normal connected state (arming disabled)
    onUnmounted(() => {
        stopKeepAlive();
        if (motorsTestingEnabled.value) {
            disableMotorTesting();
        }
    });

    /**
     * Send motor values to FC
     * `@param` {number[]} values - Motor values (length 8), each 1000-2000
     */
    const sendMotorCommand = (values: number[]): boolean => {
        // TrueGlide: an unknown value is never sent (null / NaN would become 0 on the wire)
        if (!Array.isArray(values) || values.some((v) => !Number.isFinite(v))) {
            return false;
        }
        // TrueGlide (audit du 07/11/2026, F1 et F2) : dernier contrôle avant la carte. Seul l'arrêt relu est permis hors
        // test ; pendant le test, chaque valeur doit être l'arrêt ou dans la plage des curseurs (limite au banc comprise).
        const stop = currentStop();
        const range = readValue(allowedRange);
        const allowed = (v: number): boolean =>
            v === stop ||
            (testStarted &&
                !!range &&
                Number.isFinite(range.min) &&
                Number.isFinite(range.max) &&
                v >= range.min &&
                v <= range.max);
        if (!values.every(allowed)) {
            console.warn("TrueGlide : valeurs moteurs refusées (hors arrêt et hors plage du test)", values);
            return false;
        }
        const buffer: number[] = [];
        for (const value of values) {
            buffer.push(value & 0xff, (value >> 8) & 0xff);
        }
        MSP.send_message(MSPCodes.MSP_SET_MOTOR, buffer);
        lastSentValues = testStarted ? [...values] : null;
        return true;
    };

    // TrueGlide (audit du 07/11/2026, F4) : le firmware arrête seul les moteurs si aucune trame MSP_SET_MOTOR n'arrive
    // pendant 1 s (une simple interrogation ne suffit plus). Pendant le test, les dernières valeurs envoyées sont
    // renvoyées toutes les 300 ms (repassent par le contrôle ci-dessus).
    let lastSentValues: number[] | null = null;
    let keepAlive: ReturnType<typeof setInterval> | null = null;
    function startKeepAlive(): void {
        stopKeepAlive();
        keepAlive = setInterval(() => {
            if (testStarted && lastSentValues) {
                sendMotorCommand(lastSentValues);
            }
        }, 300);
    }
    function stopKeepAlive(): void {
        if (keepAlive) {
            clearInterval(keepAlive);
            keepAlive = null;
        }
        lastSentValues = null;
    }

    /**
     * Stop all motors immediately
     */
    const stopAllMotors = (stopValue: number | null = currentStop()): boolean => {
        if (stopValue === null || !Number.isFinite(stopValue)) {
            return false; // TrueGlide: board stop unknown -> nothing sent
        }
        const values: number[] = new Array(8).fill(stopValue);
        sendMotorCommand(values);
        motorValues.value = values;
        masterValue.value = stopValue;
        return true;
    };

    // Arm state detection: fcStore.config.mode bit 0 indicates armed (matches original update_arm_status)
    const isArmed = computed(() => bit_check(fcStore.config.mode, 0));

    // Sliders disabled when not testing or when armed via RC (matches original setSlidersEnabled)
    const slidersDisabled = computed(() => !motorsTestingEnabled.value || isArmed.value);

    // Watch arm state changes during motor testing (matches original update_ui arm detection)
    watch(isArmed, () => {
        if (!motorsTestingEnabled.value) {
            return;
        }

        // FC armed or disarmed via RC: sliders back to zero throttle. TrueGlide (relecture du 07/11/2026) : the stop is
        // also SENT, otherwise the board keeps the last slider value and the motor restarts with it at disarm while
        // the screen shows zero
        stopAllMotors(currentStop());
    });

    return {
        motorsTestingEnabled,
        motorValues,
        masterValue,
        isArmed,
        slidersDisabled,
        sendMotorCommand,
        stopAllMotors,
        motorCommandsSent,
    };
}
