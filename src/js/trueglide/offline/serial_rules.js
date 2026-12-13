// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : contrôle des ports série de la carte hors ligne, comme le firmware (src/main/io/serial.c,
// isSerialConfigValid, appelé par validateAndFixConfig). Une configuration refusée par le firmware est corrigée par la
// vraie carte au redémarrage : jusqu'à MSP API 1.48, ports remis entièrement par défaut (PG_RESET(serialConfig)),
// récepteur compris ; depuis 2026.12 (MSP API 1.49), réglages *_uart retirés des ports en conflit (MSP gardé), puis, si
// la configuration reste refusée, tous les ports libérés et msp_1_uart remis sur le premier port (config.c,
// serialDropConflictingAssignments puis serialResetFeatureAssignments). La carte hors ligne, qui rejoue la récolte, ne
// le ferait pas d'elle-même. On le signale et on n'envoie pas.

import { fromHex } from "./frames.js";

export const FUNCTION = {
    MSP: 1 << 0,
    GPS: 1 << 1,
    TELEMETRY_FRSKY_HUB: 1 << 2,
    TELEMETRY_HOTT: 1 << 3,
    TELEMETRY_LTM: 1 << 4,
    TELEMETRY_SMARTPORT: 1 << 5,
    RX_SERIAL: 1 << 6,
    BLACKBOX: 1 << 7,
    TELEMETRY_MAVLINK: 1 << 9,
    ESC_SENSOR: 1 << 10,
    VTX_SMARTAUDIO: 1 << 11,
    TELEMETRY_IBUS: 1 << 12,
    VTX_TRAMP: 1 << 13,
    RCDEVICE: 1 << 14,
    LIDAR: 1 << 15,
    FRSKY_OSD: 1 << 16,
    VTX_MSP: 1 << 17,
    GIMBAL: 1 << 18,
    OSD_CUSTOM_TEXT: 1 << 19,
};
const F = FUNCTION;
// numéros des ports (src/main/io/serial.h) : USB 20, ports logiciels 30 à 39, LPUART 40 à 49, UART 50 à 69
// (UART1 = 51, ou UART0 = 50 sur les processeurs qui en ont un), ports PIO 70 et plus
const SERIAL_PORT_USB_VCP = 20;
const SOFTSERIAL_FIRST = 30;
const LPUART_FIRST = 40;
const UART_FIRST = 50;
const PIOUART_FIRST = 70;
const isSoftSerial = (id) => id >= SOFTSERIAL_FIRST && id < LPUART_FIRST;
const MAX_MSP_PORT_COUNT = 3;
const TELEMETRY_SHAREABLE = F.TELEMETRY_FRSKY_HUB | F.TELEMETRY_LTM | F.TELEMETRY_MAVLINK;
const TELEMETRY_PORT_FUNCTIONS = TELEMETRY_SHAREABLE | F.TELEMETRY_HOTT | F.TELEMETRY_SMARTPORT;
const SHARABLE_WITH_MSP = F.BLACKBOX | TELEMETRY_PORT_FUNCTIONS | F.VTX_MSP;
// récepteurs série dont la ligne TX peut porter une télémétrie partagée (telemetryCheckRxPortShared)
const SERIALRX_SHARED_TELEMETRY = new Set([1, 2, 3, 4, 5, 6, 7, 15, 16]); // SPEKTRUM2048, SBUS, SUMD, SUMH, XBUS ×2, IBUS, SPEKTRUM1024, MAVLINK
const SERIALRX_IBUS = 7;

function bitCount(mask) {
    let n = 0;
    for (let m = mask >>> 0; m; m >>>= 1) {
        n += m & 1;
    }
    return n;
}

function portName(id) {
    if (id === SERIAL_PORT_USB_VCP) {
        return "USB";
    }
    if (isSoftSerial(id)) {
        return `SOFTSERIAL${id - SOFTSERIAL_FIRST + 1}`;
    }
    if (id >= LPUART_FIRST && id < UART_FIRST) {
        return `LPUART${id - LPUART_FIRST + 1}`;
    }
    if (id >= UART_FIRST && id < PIOUART_FIRST) {
        return `UART${id - UART_FIRST}`;
    }
    if (id >= PIOUART_FIRST) {
        return `PIOUART${id - PIOUART_FIRST}`;
    }
    return `port ${id}`;
}

function rxSharesTelemetry(mask, serialrxProvider) {
    if (mask & F.RX_SERIAL && mask & TELEMETRY_SHAREABLE && SERIALRX_SHARED_TELEMETRY.has(serialrxProvider)) {
        return true;
    }
    return Boolean(mask & F.TELEMETRY_IBUS && mask & F.RX_SERIAL && serialrxProvider === SERIALRX_IBUS);
}

/**
 * Même règle que le firmware. Rend la raison du refus (texte), ou null si la configuration est acceptée.
 * @param {{identifier: number, mask: number}[]} ports
 * @param {number} serialrxProvider valeur de serialrx_provider (MSP_RX_CONFIG, octet 0)
 */
export function serialPortsProblem(ports, serialrxProvider) {
    let mspPorts = 0;
    for (const { identifier, mask: raw } of ports) {
        // ports logiciels : le firmware retire de lui-même MSP et récepteur, sans refuser
        const mask = isSoftSerial(identifier) ? (raw & ~(F.MSP | F.RX_SERIAL)) >>> 0 : raw >>> 0;
        if (mask & F.MSP) {
            mspPorts++;
        }
        if (identifier === SERIAL_PORT_USB_VCP && !(mask & F.MSP)) {
            return "le port USB doit garder MSP";
        }
        const bits = bitCount(mask);
        if (mask & F.VTX_MSP && bits === 1) {
            return `${portName(identifier)} : VTX (MSP) doit partager le port avec MSP ou le récepteur`;
        }
        if (bits > 1) {
            if (bits > bitCount(F.MSP | SHARABLE_WITH_MSP)) {
                return `${portName(identifier)} : trop de fonctions sur le même port`;
            }
            const mspShared = mask & F.MSP && mask & SHARABLE_WITH_MSP;
            if (!mspShared && !rxSharesTelemetry(mask, serialrxProvider)) {
                return `${portName(identifier)} : ces fonctions ne peuvent pas partager le même port`;
            }
        }
    }
    if (mspPorts === 0) {
        return "aucun port avec MSP";
    }
    if (mspPorts > MAX_MSP_PORT_COUNT) {
        return `MSP sur ${mspPorts} ports (${MAX_MSP_PORT_COUNT} au plus)`;
    }
    return null;
}

/** Ports lus dans la réponse MSP2_COMMON_SERIAL_CONFIG : nombre, puis par port : id, masque 32 bits, 4 vitesses. */
export function parseSerialConfig(bytes) {
    if (!bytes?.length) {
        return null;
    }
    const count = bytes[0];
    if (!count) {
        return [];
    }
    const size = Math.floor((bytes.length - 1) / count);
    if (size < 5) {
        return null;
    }
    const ports = [];
    for (let i = 0; i < count; i++) {
        const at = 1 + i * size;
        const mask = (bytes[at + 1] | (bytes[at + 2] << 8) | (bytes[at + 3] << 16) | (bytes[at + 4] << 24)) >>> 0;
        ports.push({ identifier: bytes[at], mask });
    }
    return ports;
}

// TrueGlide (13/12/2026) : MSP API 1.49 (2026.12). Les fonctions des ports sont des réglages par fonction (msp_1_uart,
// rx_uart…). Masque de chaque port refait comme le firmware (src/main/io/serial_feature_map.c,
// serialSynthesizeFunctionMask). Réglage absent du dump all (fonction non compilée) : pas de port.
const SETTING_FUNCTION = {
    gps_uart: F.GPS,
    rx_uart: F.RX_SERIAL,
    blackbox_uart: F.BLACKBOX,
    esc_sensor_uart: F.ESC_SENSOR,
    rcdevice_uart: F.RCDEVICE,
    gimbal_uart: F.GIMBAL,
    rangefinder_uart: F.LIDAR,
    opticalflow_uart: F.LIDAR,
    osd_custom_text_uart: F.OSD_CUSTOM_TEXT,
};
const MSP_SLOTS = ["msp_1_uart", "msp_2_uart", "msp_3_uart"];
const TELEMETRY_SLOTS = [1, 2, 3];
// valeurs des tables du CLI (src/main/cli/settings.c) -> bits (vtxFunctionMask, osdFunctionMask,
// telemetryProviderFunctionMask) ; une valeur absente de ces tables ne prend aucun bit
const VTX_TYPE = { SMARTAUDIO: F.VTX_SMARTAUDIO, TRAMP: F.VTX_TRAMP, MSP: F.VTX_MSP | F.MSP };
const VTX_TYPES = ["NONE", "RTC6705", "SMARTAUDIO", "TRAMP", "MSP"];
const OSD_DEVICE = { FRSKYOSD: F.FRSKY_OSD, MSP: F.MSP };
const OSD_DEVICES = ["NONE", "AUTO", "MAX7456", "MSP", "FRSKYOSD", "FBOSD"];
const TELEMETRY_PROTOCOL = {
    FRSKY_HUB: F.TELEMETRY_FRSKY_HUB,
    HOTT: F.TELEMETRY_HOTT,
    LTM: F.TELEMETRY_LTM,
    SMARTPORT: F.TELEMETRY_SMARTPORT,
    MAVLINK: F.TELEMETRY_MAVLINK,
    IBUS: F.TELEMETRY_IBUS,
};
const TELEMETRY_PROTOCOLS = ["NONE", ...Object.keys(TELEMETRY_PROTOCOL)];
// table lookupTableSerialRX : la position est la valeur de serialrx_provider
const SERIALRX_NAMES = [
    "NONE",
    "SPEK2048",
    "SBUS",
    "SUMD",
    "SUMH",
    "XB-B",
    "XB-B-RJ01",
    "IBUS",
    "JETIEXBUS",
    "CRSF",
    "SRXL",
    "CUSTOM",
    "FPORT",
    "SRXL2",
    "GHST",
    "SPEK1024",
    "MAVLINK",
];
const PORT_SETTINGS = [
    ...MSP_SLOTS,
    ...Object.keys(SETTING_FUNCTION),
    "vtx_uart",
    "osd_uart",
    ...TELEMETRY_SLOTS.map((n) => `telemetry_${n}_uart`),
];
const SELECTORS = {
    vtx_type: VTX_TYPES,
    osd_displayport_device: OSD_DEVICES,
    ...Object.fromEntries(TELEMETRY_SLOTS.map((n) => [`telemetry_${n}_protocol`, TELEMETRY_PROTOCOLS])),
};
const SERIALRX_SETTING = "serialrx_provider";
const NONE = -1;

// Nom d'un port dans le CLI (serialPortNames de serial.c : VCP, UARTn, SOFTn, LPUARTn, PIOUARTn) -> numéro.
export function portIdentifierFromName(name) {
    const v = String(name ?? "")
        .trim()
        .toUpperCase();
    if (v === "NONE") {
        return NONE;
    }
    if (v === "VCP") {
        return SERIAL_PORT_USB_VCP;
    }
    const m = v.match(/^(UART|SOFT|LPUART|PIOUART)(\d+)$/);
    if (!m) {
        return null;
    }
    const n = Number(m[2]);
    const base = { UART: UART_FIRST, SOFT: SOFTSERIAL_FIRST - 1, LPUART: LPUART_FIRST - 1, PIOUART: PIOUART_FIRST }[
        m[1]
    ];
    return base + n;
}

function cliPortName(id) {
    if (id === SERIAL_PORT_USB_VCP) {
        return "USB";
    }
    return isSoftSerial(id) ? `SOFT${id - SOFTSERIAL_FIRST + 1}` : portName(id);
}

// Valeur acceptée par le CLI de la carte, en majuscules, sinon null (le firmware refuse le « set », rien ne change).
// Un port n'est accepté que s'il existe sur la carte (findSerialPortByName).
function acceptedValue(name, value, portIds) {
    const v = String(value).trim().toUpperCase();
    if (PORT_SETTINGS.includes(name)) {
        const id = portIdentifierFromName(v);
        return id === NONE || portIds.has(id) ? id : null;
    }
    if (name === SERIALRX_SETTING) {
        const i = SERIALRX_NAMES.indexOf(v);
        return i >= 0 ? i : null;
    }
    return SELECTORS[name]?.includes(v) ? v : null;
}

/**
 * Réglages des ports de la carte hors ligne, état actuel : « dump all » récolté, puis, dans l'ordre, les écritures
 * gardées hors ligne (« set » du CLI, et MSP_SET_RX_CONFIG pour le récepteur). null sans dump all récolté.
 * Le dump all récolté n'est jamais modifié par la carte hors ligne : les « set » tapés hors ligne sont dans rec.writes.
 */
export function portSettings(rec, MSPCodes, portIds) {
    const dump = rec?.cli?.["dump all"];
    if (!dump?.length) {
        return null;
    }
    const out = {};
    const apply = (line) => {
        const m = String(line ?? "")
            .trim()
            .match(/^set\s+(\w+)\s*=\s*(.*)$/i);
        if (!m) {
            return;
        }
        const name = m[1].toLowerCase();
        const v = acceptedValue(name, m[2], portIds);
        if (v !== null) {
            out[name] = v;
        }
    };
    for (const line of dump) {
        apply(line);
    }
    if (out[SERIALRX_SETTING] === undefined) {
        const rx = rec?.msp?.[`${MSPCodes.MSP_RX_CONFIG}:`];
        out[SERIALRX_SETTING] = rx ? fromHex(rx)[0] : 0;
    }
    for (const w of rec?.writes ?? []) {
        if (w?.cli !== undefined) {
            apply(w.cli);
        } else if (w?.code === MSPCodes.MSP_SET_RX_CONFIG && w.payload) {
            const p = fromHex(w.payload);
            if (p.length) {
                out[SERIALRX_SETTING] = p[0];
            }
        }
    }
    return out;
}

/** Réglages qui prennent ce port, avec leurs bits (serialGetPortClaims). */
export function portClaims(settings, id) {
    const claims = [];
    const add = (setting, mask) => {
        if (settings[setting] === id) {
            claims.push({ setting, mask });
        }
    };
    for (const s of MSP_SLOTS) {
        add(s, F.MSP);
    }
    for (const [s, bit] of Object.entries(SETTING_FUNCTION)) {
        add(s, bit);
    }
    add("vtx_uart", VTX_TYPE[settings.vtx_type] ?? 0);
    add("osd_uart", OSD_DEVICE[settings.osd_displayport_device] ?? 0);
    for (const n of TELEMETRY_SLOTS) {
        add(`telemetry_${n}_uart`, TELEMETRY_PROTOCOL[settings[`telemetry_${n}_protocol`]] ?? 0);
    }
    return claims;
}

// telemetryCheckRxPortShared (src/main/telemetry/telemetry.c), avec la règle MSP par télémétrie + VTX MSP
// (USE_MSP_OVER_TELEMETRY, toujours compilé)
function rxSharesTelemetry149(mask, serialrxProvider) {
    return rxSharesTelemetry(mask, serialrxProvider) || Boolean(mask & F.RX_SERIAL && mask & F.VTX_MSP);
}

/**
 * Même règle que le firmware 2026.12 (isSerialConfigValid, serialPortFunctionsConflict). Rend la raison du refus, ou
 * null si la configuration est acceptée.
 * @param {number[]} portIds ports de la carte (ordre de MSP2_COMMON_SERIAL_CONFIG)
 * @param {Record<string, number|string>} settings réglages lus par portSettings
 */
export function assignedPortsProblem(portIds, settings) {
    const provider = Number(settings[SERIALRX_SETTING] ?? 0);
    for (const id of portIds) {
        const claims = portClaims(settings, id);
        const mask = claims.reduce((m, c) => m | c.mask, 0) >>> 0;
        const name = cliPortName(id);
        const who = [...new Set(claims.filter((c) => c.mask).map((c) => c.setting))].join(", ");
        if (id === SERIAL_PORT_USB_VCP && !(mask & F.MSP)) {
            return "le port USB doit garder MSP";
        }
        if (isSoftSerial(id) && mask & (F.MSP | F.RX_SERIAL)) {
            return `${name} : ni MSP ni récepteur sur un port logiciel (${who})`;
        }
        const bits = bitCount(mask);
        if (mask & F.VTX_MSP && bits === 1) {
            return `${name} : VTX (MSP) doit partager le port avec MSP ou le récepteur`;
        }
        if (bits > 1) {
            const mspShared = mask & F.MSP && (mask & ~(F.MSP | SHARABLE_WITH_MSP)) === 0;
            if (!mspShared && !rxSharesTelemetry149(mask, provider)) {
                return `${name} : ces fonctions ne peuvent pas partager le même port (${who})`;
            }
        }
    }
    // seuls les msp_N_uart comptent (un OSD ou un VTX en MSP ne suffit pas)
    if (!MSP_SLOTS.some((s) => settings[s] !== undefined && settings[s] !== NONE)) {
        return "aucun port avec MSP (msp_1_uart à msp_3_uart sur NONE)";
    }
    return null;
}

// Version de l'API MSP de la carte récoltée (« 1.49.0 ») : 1.49 ou plus ? Comparaison des nombres (1.50 > 1.49,
// 1.5 < 1.49) ; null si illisible. Limite connue : les règles télémétrie et récepteur + VTX MSP supposent le firmware
// compilé avec USE_TELEMETRY et USE_MSP_OVER_TELEMETRY (cas des firmwares TrueGlide).
export function apiAtLeast149(api) {
    const m = String(api ?? "").match(/^(\d+)\.(\d+)/);
    if (!m) {
        return null;
    }
    const [major, minor] = [Number(m[1]), Number(m[2])];
    return major > 1 || (major === 1 && minor >= 49);
}

/**
 * Raison du refus pour la carte hors ligne (fichier carte), ou null : configuration acceptée, ou pas de lecture des
 * ports dans la récolte (rien à juger).
 */
export function recordingSerialProblem(rec, MSPCodes) {
    const serial = rec?.msp?.[`${MSPCodes.MSP2_COMMON_SERIAL_CONFIG}:`];
    const rx = rec?.msp?.[`${MSPCodes.MSP_RX_CONFIG}:`];
    const ports = serial ? parseSerialConfig(fromHex(serial)) : null;
    if (!ports) {
        return null;
    }
    // TrueGlide (13/12/2026) : depuis Betaflight 2026.12 (MSP API 1.49), MSP2_COMMON_SERIAL_CONFIG renvoie un masque 0
    // pour chaque port (msp.c) : les fonctions sont les réglages *_uart. Masques refaits d'après le dump all récolté et
    // les « set » gardés hors ligne (avant, 11/12/2026, essai TG-2612-H7V1 : pas de jugement du tout). API inconnue :
    // tous les masques à 0 veut dire 2026.12. Sans dump all : rien à juger.
    const api149 = apiAtLeast149(rec?.carte?.api) ?? (ports.length > 0 && ports.every((p) => p.mask === 0));
    if (api149) {
        const ids = ports.map((p) => p.identifier);
        const settings = portSettings(rec, MSPCodes, new Set(ids));
        // dump all sans msp_N_uart : ce n'est pas un firmware 2026.12, rien à juger
        if (!settings || !MSP_SLOTS.some((s) => s in settings)) {
            return null;
        }
        return assignedPortsProblem(ids, settings);
    }
    const provider = rx ? fromHex(rx)[0] : 0;
    return serialPortsProblem(ports, provider);
}
