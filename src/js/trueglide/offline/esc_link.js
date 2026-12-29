// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide (29/12/2026, lot II de l'audit du mode hors ligne) : la carte et les ESC du même drone doivent aller
// ensemble. TrueGlide ESC Configurator (onglet ESC, même site) garde la dernière lecture des ESC de chaque drone dans le
// navigateur, sous le numéro unique de la carte. Ces données sont lues seulement (aucun code partagé), et ne servent qu'à
// REFUSER ou AVERTIR, jamais à permettre une écriture : tout le site partage ce stockage, et il se change à la main.
// Le numéro unique reste dans le navigateur : jamais dans un message copiable ni un fichier.

const ESC_KEY = "trueglide-esc-drones";
// au-delà, la lecture des ESC est trop vieille pour juger
export const ESC_READ_MAX_AGE_DAYS = 30;

/**
 * Numéro unique de la carte tel que TrueGlide ESC Configurator le range (« 0 » puis chaque mot de 32 bits en
 * hexadécimal, sans zéros devant : son format depuis la v38, gardé pour ne pas perdre les drones déjà gardés).
 * config.uid : les 3 mots lus par MSP_UID. "" si inconnu.
 */
export function escUidOf(configUid) {
    if (!Array.isArray(configUid) || configUid.length === 0) {
        return "";
    }
    return `0${configUid.map((w) => (w >>> 0).toString(16)).join("")}`;
}

const isDate = (v) => typeof v === "string" && !Number.isNaN(Date.parse(v));

function validEsc(esc) {
    return (
        esc &&
        Number.isInteger(esc.index) &&
        typeof esc.firmwareName === "string" &&
        esc.firmwareName.length > 0 &&
        esc.settings &&
        typeof esc.settings === "object" &&
        !Array.isArray(esc.settings)
    );
}

/**
 * Dernière lecture des ESC du drone de cette carte (numéro unique), ou null (pas de lecture, illisible, trop vieille,
 * ou ESC flashés ou écrits depuis : « inconnus »). { date, escs: [{ index, firmwareName, settings }], prepared }
 */
export function readEscDrone(uid, storage = globalThis.localStorage, now = Date.now()) {
    if (!uid) {
        return null;
    }
    let drones;
    try {
        drones = JSON.parse(storage?.getItem(ESC_KEY) ?? "null");
    } catch {
        return null;
    }
    if (!Array.isArray(drones)) {
        return null;
    }
    const drone = drones.find((d) => d && d.uid === uid);
    const backup = drone?.backup;
    if (!backup || !Array.isArray(backup.escs) || !backup.escs.length || !backup.escs.every(validEsc)) {
        return null;
    }
    const date = isDate(backup.date) ? backup.date : isDate(drone.date) ? drone.date : null;
    if (!date || now - Date.parse(date) > ESC_READ_MAX_AGE_DAYS * 86400000 || Date.parse(date) > now + 60000) {
        return null;
    }
    // ESC flashés ou écrits hors de l'envoi des changements préparés après cette lecture : inconnus
    if (isDate(drone.escChangedAt) && Date.parse(drone.escChangedAt) > Date.parse(date)) {
        return null;
    }
    const prepared = Array.isArray(drone.prepared?.escs) ? drone.prepared.escs.length : 0;
    return {
        date,
        escs: backup.escs.map((e) => ({ index: e.index, firmwareName: e.firmwareName, settings: { ...e.settings } })),
        prepared,
    };
}

const BLUEJAY = /^(bluejay|tglide)/i;
// BLHeli_S d'origine : pas de DShot bidirectionnel (télémétrie de vitesse des moteurs)
const NO_BIDIR_DSHOT = /^blheli(_s)?$/i;

/** ESC en mode bidirectionnel (3D) : Bluejay / BLHeli_S sens 3 ou 4, AM32 BIDIRECTIONAL_MODE 1. */
export function escIsBidirectional(esc) {
    if (/^am32/i.test(esc.firmwareName)) {
        return Number(esc.settings.BIDIRECTIONAL_MODE) === 1;
    }
    const d = Number(esc.settings.MOTOR_DIRECTION);
    return d === 3 || d === 4;
}

// nombre de moteurs des mélangeurs courants (src/main/flight/mixer_init.c)
const MIXER_MOTORS = {
    TRI: 3,
    QUADP: 4,
    QUADX: 4,
    QUADX1234: 4,
    BICOPTER: 2,
    Y4: 4,
    Y6: 6,
    HEX6: 6,
    HEX6X: 6,
    HEX6H: 6,
    OCTOX8: 8,
    OCTOFLATP: 8,
    OCTOFLATX: 8,
    OCTOX8P: 8,
    VTAIL4: 4,
    ATAIL4: 4,
};

/** Nombre de moteurs d'un mélangeur, ou null (inconnu, sans moteur, ou mélangeur personnalisé). */
export function mixerMotorCount(mixer) {
    return MIXER_MOTORS[String(mixer ?? "").toUpperCase()] ?? null;
}

/**
 * Règles d'accord entre la carte (telle que relue, après les écritures) et la dernière lecture des ESC. Rend la liste
 * des problèmes (textes), vide si tout va ensemble.
 * fc : { yawReversed, yawReversedBefore, dshotBidir, protocol, feature3d, mixer }
 */
export function escCoherenceProblems(fc, escDrone) {
    const problems = [];
    const escs = escDrone.escs;
    if (fc.yawReversed !== null && fc.yawReversedBefore !== null && fc.yawReversed !== fc.yawReversedBefore) {
        problems.push(
            "yaw_motors_reversed change : le sens des ESC doit changer avec lui, et il ne s'écrit jamais hors ligne (au banc, hélices retirées, ESC branchés)",
        );
    }
    const bidir = escs.filter(escIsBidirectional).length;
    if (fc.feature3d && bidir !== escs.length) {
        problems.push(
            `mode 3D de la carte, mais ${escs.length - bidir} ESC sur ${escs.length} pas en mode bidirectionnel`,
        );
    }
    if (!fc.feature3d && bidir > 0) {
        problems.push(`${bidir} ESC en mode bidirectionnel (3D), mais la carte n'est pas en mode 3D`);
    }
    const protocol = String(fc.protocol ?? "").toUpperCase();
    const dshot = protocol.startsWith("DSHOT");
    if (fc.dshotBidir) {
        const old = escs.filter((e) => NO_BIDIR_DSHOT.test(e.firmwareName));
        if (old.length) {
            problems.push(
                `DShot bidirectionnel activé, mais ${old.length} ESC en ${old[0].firmwareName} ne le gèrent pas (passer en Bluejay)`,
            );
        }
        if (!dshot) {
            problems.push(
                `DShot bidirectionnel activé avec le protocole ${protocol || "?"} : il faut un protocole DSHOT`,
            );
        }
    }
    if (protocol && !dshot && escs.some((e) => BLUEJAY.test(e.firmwareName))) {
        problems.push(`protocole moteur ${protocol} : les ESC Bluejay n'acceptent que le DShot`);
    }
    const motors = mixerMotorCount(fc.mixer);
    if (motors !== null && motors !== escs.length) {
        problems.push(`mélangeur ${fc.mixer} : ${motors} moteurs, mais ${escs.length} ESC lus`);
    }
    return problems;
}

// réglages de la carte qui doivent aller avec les ESC
export const ESC_LINKED_SETTINGS =
    /^set\s+(yaw_motors_reversed|dshot_bidir|motor_pwm_protocol)\s*=|^feature\s+-?3d\b|^mixer\s/i;
export const ESC_LINKED_CODES = [
    "MSP_SET_MIXER_CONFIG",
    "MSP_SET_MOTOR_CONFIG",
    "MSP_SET_ADVANCED_CONFIG",
    "MSP_SET_FEATURE_CONFIG",
    "MSP_SET_MOTOR_3D_CONFIG",
];

/** L'envoi touche-t-il un réglage qui doit aller avec les ESC ? */
export function touchesEscLinked(writes, names) {
    const codes = new Set(ESC_LINKED_CODES.map((n) => names[n]).filter((c) => c !== undefined));
    return writes.some((w) =>
        w.cli !== undefined ? ESC_LINKED_SETTINGS.test(String(w.cli).trim()) : codes.has(Number(w.code)),
    );
}

const value = (lines, name) => {
    const l = (lines ?? []).map((x) => String(x).trim()).find((x) => x.toLowerCase().startsWith(`${name} =`));
    return l ? l.slice(l.indexOf("=") + 1).trim() : null;
};

/**
 * État de la carte relu sur la vraie carte (en mémoire vive) : rend fc pour escCoherenceProblems, ou null si une
 * lecture manque. send(commande) -> lignes ; before : lignes « diff all » de la sauvegarde d'avant l'envoi.
 */
export async function readFcMotorState(send, before) {
    const yaw = value(await send("get yaw_motors_reversed"), "yaw_motors_reversed");
    const bidir = value(await send("get dshot_bidir"), "dshot_bidir");
    const protocol = value(await send("get motor_pwm_protocol"), "motor_pwm_protocol");
    const featureLines = (await send("feature")).map(String);
    const enabled = featureLines.find((l) => /^Enabled:/i.test(l.trim()));
    // « Mixer: QUADX » (src/main/cli/cli.c, cliMixer)
    const mixerLine = (await send("mixer")).map((l) => String(l).trim()).find((l) => /^Mixer:\s*\S+/i.test(l));
    if (yaw === null || bidir === null || protocol === null || !enabled || !mixerLine) {
        return null;
    }
    // valeur d'avant : la ligne de la sauvegarde, sinon la valeur par défaut du firmware (OFF)
    const beforeLine = (before ?? []).map(String).find((l) => /^set\s+yaw_motors_reversed\s*=/i.test(l.trim()));
    const yawBefore = beforeLine ? beforeLine.split("=")[1].trim().toUpperCase() === "ON" : false;
    return {
        yawReversed: yaw.toUpperCase() === "ON",
        yawReversedBefore: yawBefore,
        dshotBidir: bidir.toUpperCase() === "ON",
        protocol,
        feature3d: /(^|\s)3D(\s|$)/i.test(enabled.replace(/^Enabled:/i, " ")),
        mixer: mixerLine.replace(/^Mixer:\s*/i, "").split(/\s+/)[0],
    };
}

/** Une ligne pour la question d'envoi : l'état des ESC du drone (jamais le numéro unique). */
export function escSummary(escDrone, msg) {
    if (!escDrone) {
        return msg("tfOfflineEscUnknown");
    }
    const firmwares = [...new Set(escDrone.escs.map((e) => e.firmwareName))].join(", ");
    return msg("tfOfflineEscSummary", [new Date(escDrone.date).toLocaleString(), escDrone.escs.length, firmwares]);
}
