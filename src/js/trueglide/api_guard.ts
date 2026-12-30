// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide (04/12/2026, essai TG-2612-E1) : carte dont l'API MSP est plus récente que celle que ce logiciel connaît.
// Ses réponses peuvent être mal lues (onglet Ports : tous les ports « Désactivé », même MSP sur USB) : écrire
// renverrait ces valeurs fausses à la carte. Lecture seule : aucune écriture n'est envoyée, sauf le redémarrage
// (pour flasher un autre firmware), l'heure et l'interdiction d'armer.
// Audit du 05/12/2026 : chaque code de MSPCodes est classé ici, « lecture » ou « écriture bloquée » (test qui parcourt
// tous les codes) : un nouveau code ne passe pas sans décision.
// TrueGlide (12/12/2026) : repris pour Betaflight App 2026.12 (API 1.49 connue : une carte en 1.50 est gardée).
import semver from "semver";
import { i18n } from "../localization";

// écritures par leur nom : réglages (SET), enregistrement, choix ou copie de profil
const WRITE_NAME = /^MSP2?_(COMMON_)?SET_|^MSP_EEPROM_WRITE$|^MSP_SELECT_SETTING$|^MSP_COPY_PROFILE$/;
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
// lecture ou écriture selon le contenu : « nom » lit un réglage, « nom = valeur » l'écrit (2026.12). Bloqué quand le
// contenu porte un « = ».
export const PAYLOAD_WRITE_NAMES = ["MSP2_CLI_SETTING"];
// toujours permis (essai TG-2612-E3, 05/12/2026 : MSP_SET_RTC bloqué arrêtait la connexion avant finishOpen) :
export const ALWAYS_ALLOWED = [
    "MSP_REBOOT", // redémarrage (vers le bootloader pour flasher un autre firmware), rien d'enregistré
    "MSP_SET_RTC", // heure de la carte, en mémoire vive seulement, rien d'enregistré
    "MSP_SET_ARMING_DISABLED", // ne fait qu'interdire l'armement pendant la connexion, en mémoire vive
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
    "MSP_SONAR_ALTITUDE",
    "MSP_PID_CONTROLLER",
    "MSP_ARMING_CONFIG",
    "MSP_RX_MAP",
    "MSP_DATAFLASH_SUMMARY",
    "MSP_DATAFLASH_READ",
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
    "MSP_GPSSVINFO",
    "MSP_ATTITUDE_QUATERNION",
    "MSP_PITOT",
    "MSP_WING",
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
    "MSP2_GYRO_SENSOR_ACTIVE",
    "MSP2_CLI_SETTING_INFO",
];
// pas des codes MSP rangés dans MSPCodes (en 2026.12 les types de texte sont à part, dans MSP2TextType) ; gardé pour
// le jour où un tel nom y revient
export const NOT_CODES: string[] = [];

const EQUALS = "=".codePointAt(0);

export function isBlockedWriteName(name: string): boolean {
    return (WRITE_NAME.test(name) || EXTRA_WRITE_NAMES.includes(name)) && !ALWAYS_ALLOWED.includes(name);
}

// TrueGlide (28/12/2026, audit du protocole hors ligne) : sur une carte trop récente, le CLI aussi est en lecture
// seule (avant : seul MSP était gardé, le CLI écrivait encore). Permis : lectures et listes, commentaires, « exit »
// (redémarrage sans enregistrer), « bl » et « dfu » (pour flasher un autre firmware).
const CLI_READ_ONLY =
    /^(|#.*|(get|diff|dump|help)(\s.*)?|status|version|tasks|exit|bl(\s+rom)?|dfu|resource|serial|feature|aux|map|rxfail|rxrange|adjrange|dma|timer|mixer|beeper|vtxtable|profile|rateprofile|battery_profile|feature\s+list|beeper\s+list|mixer\s+list|dma\s+show|timer\s+(list|show)|resource\s+show)$/i;
// TrueGlide (28/12/2026, audit) : « show » et « list » seulement là où le firmware les connaît (src/main/cli/cli.c) :
// ailleurs (« aux list », « profile list »…) le mot est lu comme un numéro et la commande ÉCRIT (aux 0 effacé, profil
// 0 choisi). Caractère hors ASCII imprimable (retour chariot, tabulation, « Ċ »…) : refusé.

// TrueGlide (29/12/2026, audit) : une commande du CLI ne contient que de l'ASCII imprimable (0x20-0x7E) ; tout autre
// caractère pourrait devenir un saut de ligne une fois tronqué à 8 bits.
const PRINTABLE_CLI = /^[\x20-\x7e]*$/;

export function isPrintableCli(line: string): boolean {
    return PRINTABLE_CLI.test(String(line));
}

export function cliUnprintableMessage(): string {
    return i18n.getMessage("tfCliUnprintable");
}

/** true si cette ligne du CLI écrit (ou peut écrire) dans la carte. */
export function cliWriteRefused(line: string): boolean {
    const text = String(line);
    return !isPrintableCli(text.replace(/[\r\n]+$/, "")) || !CLI_READ_ONLY.test(text.trim());
}

export function apiTooNew(apiVersion: string, maxSupported: string): boolean {
    return Boolean(semver.valid(apiVersion) && semver.valid(maxSupported) && semver.gt(apiVersion, maxSupported));
}

// noms des codes : MSPCodes est une énumération TypeScript, qui range aussi le chemin inverse (numéro → nom)
export function codeNames(MSPCodes: object): string[] {
    return Object.entries(MSPCodes)
        .filter(([, code]) => typeof code === "number")
        .map(([name]) => name);
}

export type WriteGuard = (code: number, data?: ArrayLike<number> | false) => string | null;

// Fonction de garde pour MSP : (code, contenu) => nom de l'écriture refusée, sinon null. Construite à partir des seuls
// noms d'écriture (un nom hors code au même numéro qu'un code ne peut pas masquer une écriture).
// TrueGlide (contre-audit de b6528127, D8) : carte hors ligne : actions qui n'agissent que sur une vraie carte
// (étalonnages, effacement de la mémoire de vol, commandes DShot aux ESC, remise d'usine, police OSD, appairage). Elles
// ne partent pas : l'écran dit « non exécuté hors ligne » au lieu de « réussi ».
export const OFFLINE_ACTION_NAMES = [
    "MSP_ACC_CALIBRATION",
    "MSP_MAG_CALIBRATION",
    "MSP_DATAFLASH_ERASE",
    "MSP2_SEND_DSHOT_COMMAND",
    "MSP_RESET_CONF",
    "MSP_OSD_CHAR_WRITE",
    "MSP2_BETAFLIGHT_BIND",
];

export function makeOfflineActionGuard(MSPCodes: object): WriteGuard {
    const blocked = new Map<number, string>();
    for (const name of OFFLINE_ACTION_NAMES) {
        const code = (MSPCodes as Record<string, number>)[name];
        if (code !== undefined) {
            blocked.set(code, name);
        }
    }
    return (code) => blocked.get(code) ?? null;
}

export function makeWriteGuard(MSPCodes: object): WriteGuard {
    const blocked = new Map<number, string>();
    const byPayload = new Map<number, string>();
    for (const name of codeNames(MSPCodes)) {
        const code = (MSPCodes as Record<string, number>)[name];
        if (NOT_CODES.includes(name)) {
            continue;
        }
        if (isBlockedWriteName(name)) {
            blocked.set(code, name);
        } else if (PAYLOAD_WRITE_NAMES.includes(name)) {
            byPayload.set(code, name);
        }
    }
    return (code, data) => {
        const name = blocked.get(code);
        if (name) {
            return name;
        }
        const payloadName = byPayload.get(code);
        if (payloadName && data && Array.prototype.includes.call(data, EQUALS)) {
            return payloadName;
        }
        return null;
    };
}
