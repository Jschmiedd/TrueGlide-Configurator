// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : un onglet écrit un groupe de réglages entier (tous les PID, toute la radio…) avec ce que le logiciel a en
// mémoire. Si sa lecture a échoué (liaison coupée, délai dépassé), cette mémoire est à zéro : l'enregistrer mettrait les
// PID à zéro sur la carte. Un groupe jamais lu depuis la connexion n'est donc pas écrit.

const WHOLE_GROUP_WRITES = [
    "MSP_SET_PID",
    "MSP_SET_PID_ADVANCED",
    "MSP_SET_RC_TUNING",
    "MSP_SET_FILTER_CONFIG",
    "MSP_SET_SIMPLIFIED_TUNING",
    "MSP_SET_RX_CONFIG",
    "MSP_SET_RX_MAP",
    "MSP_SET_RSSI_CONFIG",
    "MSP_SET_RC_DEADBAND",
    "MSP_SET_FAILSAFE_CONFIG",
    "MSP_SET_GPS_RESCUE",
    "MSP_SET_GPS_CONFIG",
    "MSP_SET_FEATURE_CONFIG",
    "MSP_SET_MOTOR_CONFIG",
    "MSP_SET_MOTOR_3D_CONFIG",
    "MSP_SET_MIXER_CONFIG",
    "MSP_SET_ADVANCED_CONFIG",
    "MSP_SET_ARMING_CONFIG",
    "MSP_SET_BATTERY_CONFIG",
    "MSP_SET_BEEPER_CONFIG",
    "MSP_SET_BLACKBOX_CONFIG",
    "MSP_SET_BOARD_ALIGNMENT_CONFIG",
    "MSP_SET_SENSOR_ALIGNMENT",
    "MSP_SET_SENSOR_CONFIG",
    "MSP_SET_COMPASS_CONFIG",
    "MSP_SET_VTX_CONFIG",
];

/** (code écrit, codes lus depuis la connexion) => nom de l'écriture à refuser, sinon null. */
export function makeUnreadGuard(codes: Record<string, number | string>) {
    const pairs = new Map(
        WHOLE_GROUP_WRITES.map((name) => [codes[name], { name, read: codes[name.replace("SET_", "")] as number }]),
    );
    return (code: number, answered: ReadonlySet<number>): string | null => {
        const pair = pairs.get(code);
        return pair && !answered.has(pair.read) ? pair.name : null;
    };
}
