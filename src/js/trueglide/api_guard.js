// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide (04/12/2026, essai TG-2612-E1) : carte dont l'API MSP est plus récente que celle que ce logiciel connaît
// (Betaflight 2026.12, API 1.49 : ports par fonction…). Ses réponses peuvent être mal lues (onglet Ports : tous les
// ports « Désactivé », même MSP sur USB) : écrire renverrait ces valeurs fausses à la carte. Lecture seule : aucune
// écriture n'est envoyée, sauf le redémarrage (pour flasher un autre firmware).
// Audit du 05/12/2026 : chaque code de MSPCodes est classé ici, « lecture » ou « écriture bloquée » (test qui parcourt
// tous les codes) : un nouveau code ne passe pas sans décision.
import semver from "semver";

// écritures par leur nom : réglages (SET), enregistrement, choix ou copie de profil
const WRITE_NAME = /^MSP2?_(COMMON_)?SET_|^MSP2_SET_|^MSP_EEPROM_WRITE$|^MSP_SELECT_SETTING$|^MSP_COPY_PROFILE$/;
// écritures dont le nom ne dit pas « SET » : remise aux défauts, commandes aux ESC, étalonnages, effacement de la
// mémoire de vol, police OSD, appairage du récepteur, affichage OSD
export const EXTRA_WRITE_NAMES = [
    "MSP_RESET_CONF",
    "MSP2_SEND_DSHOT_COMMAND",
    "MSP_ACC_CALIBRATION",
    "MSP_MAG_CALIBRATION",
    "MSP_DATAFLASH_ERASE",
    "MSP_OSD_CHAR_WRITE",
    "MSP2_BETAFLIGHT_BIND",
    "MSP_DISPLAYPORT",
];
// toujours permis (essai TG-2612-E3, 05/12/2026 : MSP_SET_RTC bloqué arrêtait la connexion avant finishOpen) :
export const ALWAYS_ALLOWED = [
    "MSP_SET_REBOOT", // redémarrage (vers le bootloader pour flasher un autre firmware), rien d'enregistré
    "MSP_SET_RTC", // heure de la carte, en mémoire vive seulement, rien d'enregistré
    "MSP_ARMING_DISABLE", // ne fait qu'interdire l'armement pendant la connexion, en mémoire vive
];
// lectures (ne changent rien sur la carte ; MSP_CALCULATE_* et MSP_VALIDATE_* calculent sans enregistrer)
export const READ_NAMES = [
    "MSP_API_VERSION",
    "MSP_FC_VARIANT",
    "MSP_FC_VERSION",
    "MSP_BOARD_INFO",
    "MSP_BUILD_INFO",
    "MSP_NAME",
    "MSP_BATTERY_CONFIG",
    "MSP_MODE_RANGES",
    "MSP_FEATURE_CONFIG",
    "MSP_BOARD_ALIGNMENT_CONFIG",
    "MSP_CURRENT_METER_CONFIG",
    "MSP_MIXER_CONFIG",
    "MSP_RX_CONFIG",
    "MSP_LED_COLORS",
    "MSP_LED_STRIP_CONFIG",
    "MSP_RSSI_CONFIG",
    "MSP_ADJUSTMENT_RANGES",
    "MSP_CF_SERIAL_CONFIG",
    "MSP_VOLTAGE_METER_CONFIG",
    "MSP_SONAR",
    "MSP_PID_CONTROLLER",
    "MSP_ARMING_CONFIG",
    "MSP_RX_MAP",
    "MSP_BF_CONFIG",
    "MSP_BF_BUILD_INFO",
    "MSP_DATAFLASH_SUMMARY",
    "MSP_DATAFLASH_READ",
    "MSP_LOOP_TIME",
    "MSP_FAILSAFE_CONFIG",
    "MSP_RXFAIL_CONFIG",
    "MSP_SDCARD_SUMMARY",
    "MSP_BLACKBOX_CONFIG",
    "MSP_OSD_CONFIG",
    "MSP_OSD_CHAR_READ",
    "MSP_VTX_CONFIG",
    "MSP_ADVANCED_CONFIG",
    "MSP_FILTER_CONFIG",
    "MSP_PID_ADVANCED",
    "MSP_SENSOR_CONFIG",
    "MSP_STATUS",
    "MSP_RAW_IMU",
    "MSP_SERVO",
    "MSP_MOTOR",
    "MSP_RC",
    "MSP_RAW_GPS",
    "MSP_COMP_GPS",
    "MSP_ATTITUDE",
    "MSP_ALTITUDE",
    "MSP_ANALOG",
    "MSP_RC_TUNING",
    "MSP_PID",
    "MSP_MISC",
    "MSP_BOXNAMES",
    "MSP_PIDNAMES",
    "MSP_WP",
    "MSP_BOXIDS",
    "MSP_SERVO_CONFIGURATIONS",
    "MSP_MOTOR_3D_CONFIG",
    "MSP_RC_DEADBAND",
    "MSP_SENSOR_ALIGNMENT",
    "MSP_LED_STRIP_MODECOLOR",
    "MSP_VOLTAGE_METERS",
    "MSP_CURRENT_METERS",
    "MSP_BATTERY_STATE",
    "MSP_MOTOR_CONFIG",
    "MSP_GPS_CONFIG",
    "MSP_COMPASS_CONFIG",
    "MSP_GPS_RESCUE",
    "MSP_VTXTABLE_BAND",
    "MSP_VTXTABLE_POWERLEVEL",
    "MSP_MOTOR_TELEMETRY",
    "MSP_SIMPLIFIED_TUNING",
    "MSP_CALCULATE_SIMPLIFIED_PID",
    "MSP_CALCULATE_SIMPLIFIED_GYRO",
    "MSP_CALCULATE_SIMPLIFIED_DTERM",
    "MSP_VALIDATE_SIMPLIFIED_TUNING",
    "MSP_STATUS_EX",
    "MSP_UID",
    "MSP_GPS_SV_INFO",
    "MSP_ATTITUDE_QUATERNION",
    "MSP_BEEPER_CONFIG",
    "MSP_OSD_CANVAS",
    "MSP_MULTIPLE_MSP",
    "MSP_MODE_RANGES_EXTRA",
    "MSP_ACC_TRIM",
    "MSP_SERVO_MIX_RULES",
    "MSP_RTC",
    "MSP_DEBUGMSG",
    "MSP_DEBUG",
    "MSP2_COMMON_SERIAL_CONFIG",
    "MSP2_MOTOR_OUTPUT_REORDERING",
    "MSP2_GET_VTX_DEVICE_STATUS",
    "MSP2_GET_OSD_WARNINGS",
    "MSP2_GET_TEXT",
    "MSP2_GET_LED_STRIP_CONFIG_VALUES",
    "MSP2_SENSOR_CONFIG_ACTIVE",
    "MSP2_MCU_INFO",
    "MSP2_GYRO_SENSOR",
];
// pas des codes MSP : types de texte de MSP2_GET_TEXT / MSP2_SET_TEXT rangés dans MSPCodes
export const NOT_CODES = [
    "PILOT_NAME",
    "CRAFT_NAME",
    "PID_PROFILE_NAME",
    "RATE_PROFILE_NAME",
    "BUILD_KEY",
    "BATTERY_PROFILE_NAME",
];

export function isBlockedWriteName(name) {
    return (WRITE_NAME.test(name) || EXTRA_WRITE_NAMES.includes(name)) && !ALWAYS_ALLOWED.includes(name);
}

export function apiTooNew(apiVersion, maxSupported) {
    return Boolean(semver.valid(apiVersion) && semver.valid(maxSupported) && semver.gt(apiVersion, maxSupported));
}

// Fonction de garde pour MSP : (code) => nom de l'écriture refusée, sinon null. Construite à partir des seuls noms
// d'écriture (un type de texte au même numéro qu'un code ne peut pas masquer une écriture).
export function makeWriteGuard(MSPCodes) {
    const blocked = new Map();
    for (const [name, code] of Object.entries(MSPCodes)) {
        if (!NOT_CODES.includes(name) && isBlockedWriteName(name)) {
            blocked.set(code, name);
        }
    }
    return (code) => blocked.get(code) ?? null;
}
