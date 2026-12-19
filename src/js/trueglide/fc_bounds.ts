// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide (15/12/2026) : depuis l'API MSP 1.49 (Betaflight et TRUEGLIDE 2026.12), la carte ramène en silence à sa
// borne chaque valeur reçue par MSP (sbufRead*Constrained dans msp.c). Une valeur saisie hors de ces bornes serait
// affichée par le logiciel mais pas gardée par la carte. Bornes relevées dans le firmware TRUEGLIDE 2026.12.1
// (révision 38f9f5353), unités de la trame MSP.
import semver from "semver";
import { API_VERSION_1_49 } from "../data_storage";

export interface Range {
    min: number;
    max: number;
}

export const MSP_BOUNDS_1_49 = Object.freeze({
    dtermNotch: { min: 0, max: 1000 }, // LPF_MAX_HZ
    feedforward: { min: 0, max: 1000 }, // F_GAIN_MAX
    antiGravityGain: { min: 0, max: 250 }, // ANTI_GRAVITY_GAIN_MAX
    dshotBeaconTone: { min: 1, max: 5 }, // DSHOT_CMD_BEACON1..5
    magDeclination: { min: -300, max: 300 }, // dixièmes de degré, IMU_MAG_DECLINATION_MAX
    motorPulse: { min: 750, max: 2250 }, // PWM_PULSE_MIN..MAX : maxthrottle, mincommand, failsafe_throttle
    deadband3dLow: { min: 750, max: 1500 },
    deadband3dHigh: { min: 1500, max: 2250 },
    deadband3dThrottle: { min: 1, max: 100 },
    virtualCurrentOffset: { min: 0, max: 16000 }, // lu non signé : un négatif deviendrait 16000
    gpsRescueGroundSpeed: { min: 200, max: 3000 }, // cm/s
    hoverThrottle: { min: 2, max: 1700 },
    // MSP_SET_PID borne par MIN() / constrain(), pas par sbufRead*Constrained
    levelAngleStrength: { min: 0, max: 200 }, // ANGLE_P_GAIN_MAX
    horizonStrength: { min: 0, max: 100 }, // HORIZON_LEVEL_STRENGTH_MAX
    horizonTransition: { min: 10, max: 200 }, // HORIZON_LIMIT_STICKS_MIN..MAX
    pidGain: { min: 0, max: 250 }, // PID_GAIN_MAX (gain P du compas)
} satisfies Record<string, Range>);

export type BoundName = keyof typeof MSP_BOUNDS_1_49;

/** true si la carte borne les valeurs reçues par MSP (API 1.49 ou plus récente). */
export function clampsMspWrites(apiVersion: string | undefined | null): boolean {
    return Boolean(apiVersion && semver.valid(apiVersion) && semver.gte(apiVersion, API_VERSION_1_49));
}

/**
 * Plage de saisie : celle du logiciel, réduite à celle de la carte en API 1.49+.
 * `scale` : valeur affichée = valeur MSP / scale (ex. 10 pour des dixièmes).
 */
export function inputRange(apiVersion: string | undefined | null, name: BoundName, uiRange: Range, scale = 1): Range {
    if (!clampsMspWrites(apiVersion)) {
        return { ...uiRange };
    }
    const fc = MSP_BOUNDS_1_49[name];
    return {
        min: Math.max(uiRange.min, fc.min / scale),
        max: Math.min(uiRange.max, fc.max / scale),
    };
}

/** Valeur ramenée dans la plage de la carte en API 1.49+ (même calcul que le firmware), sinon inchangée. */
export function clampForBoard(
    apiVersion: string | undefined | null,
    name: BoundName,
    value: number,
    scale = 1,
): number {
    if (!clampsMspWrites(apiVersion)) {
        return value;
    }
    const fc = MSP_BOUNDS_1_49[name];
    return Math.min(fc.max / scale, Math.max(fc.min / scale, value));
}
