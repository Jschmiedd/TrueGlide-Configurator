// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide (29/12/2026, lot II de l'audit du mode hors ligne) : la carte et les ESC du même drone doivent aller
// ensemble. TrueGlide ESC Configurator (onglet ESC, même site) garde la dernière lecture des ESC de chaque drone dans le
// navigateur, sous le numéro unique de la carte. Ces données sont lues seulement (aucun code partagé), et ne servent qu'à
// REFUSER ou AVERTIR, jamais à permettre une écriture : tout le site partage ce stockage, et il se change à la main.
// Le numéro unique reste dans le navigateur : jamais dans un message copiable ni un fichier.

import { fromHex } from "./frames.js";

const ESC_KEY = "trueglide-esc-drones";
// au-delà, la lecture des ESC est trop vieille pour juger
export const ESC_READ_MAX_AGE_DAYS = 30;

/**
 * Numéro unique de la carte, chaque mot de 32 bits sur 8 chiffres hexadécimaux : la forme que TrueGlide ESC
 * Configurator v45 range aussi (fcUid). config.uid : les 3 mots lus par MSP_UID. "" si inconnu.
 */
export function escUidOf(configUid) {
    if (!Array.isArray(configUid) || configUid.length === 0) {
        return "";
    }
    return configUid.map((w) => (w >>> 0).toString(16).padStart(8, "0")).join("");
}

// date ISO stricte (« 2026-12-28T10:00:00.000Z », millisecondes facultatives), rien d'autre (audit D6)
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const isDate = (v) => typeof v === "string" && ISO.test(v) && !Number.isNaN(Date.parse(v));

function validEsc(esc) {
    return (
        esc &&
        Number.isInteger(esc.index) &&
        esc.index >= 0 &&
        typeof esc.firmwareName === "string" &&
        esc.firmwareName.length > 0 &&
        esc.settings &&
        typeof esc.settings === "object" &&
        !Array.isArray(esc.settings)
    );
}

// numéro unique au format de la carte (fcUid, rangé par TrueGlide ESC Configurator v45). Les drones gardés avant n'ont
// que l'ancienne forme, ambiguë (mots sans zéros devant) : ils ne comptent pas (audit D8).
const findDrone = (drones, uid) => drones.find((d) => d && typeof d.fcUid === "string" && d.fcUid === uid);

function escPreparedCount(drone) {
    return Array.isArray(drone?.prepared?.escs) ? drone.prepared.escs.length : 0;
}

/**
 * Changements ESC préparés et pas encore envoyés pour ce drone, comptés même quand la lecture des ESC est « inconnue »
 * (audit D4). 0 si rien n'est gardé ou si c'est illisible.
 */
export function escPendingCount(uid, storage = globalThis.localStorage) {
    if (!uid) {
        return 0;
    }
    try {
        const drones = JSON.parse(storage?.getItem(ESC_KEY) ?? "null");
        return Array.isArray(drones) ? escPreparedCount(findDrone(drones, uid)) : 0;
    } catch {
        return 0;
    }
}

/**
 * Changements ESC préparés dans des drones gardés avant la v45 (sans fcUid) : on ne sait pas de quelle carte ils sont,
 * ils comptent comme « inconnus » (audit du 29/12, point 10). 0 si aucun ou illisible.
 */
export function escLegacyPendingCount(storage = globalThis.localStorage) {
    try {
        const drones = JSON.parse(storage?.getItem(ESC_KEY) ?? "null");
        return Array.isArray(drones)
            ? drones.filter((d) => d && typeof d.fcUid !== "string").reduce((n, d) => n + escPreparedCount(d), 0)
            : 0;
    } catch {
        return 0;
    }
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
    const drone = findDrone(drones, uid);
    const backup = drone?.backup;
    if (!backup || !Array.isArray(backup.escs) || !backup.escs.length || !backup.escs.every(validEsc)) {
        return null;
    }
    // chaque sortie une seule fois (audit D6 : [0,0,0,0] n'est pas 4 ESC)
    if (new Set(backup.escs.map((e) => e.index)).size !== backup.escs.length) {
        return null;
    }
    // date de la lecture elle-même, stricte, jamais une autre à sa place (audit D6)
    const date = isDate(backup.date) ? backup.date : null;
    if (!date || now - Date.parse(date) > ESC_READ_MAX_AGE_DAYS * 86400000 || Date.parse(date) > now + 60000) {
        return null;
    }
    // ESC flashés ou écrits hors de l'envoi des changements préparés après cette lecture : inconnus
    if (drone.escChangedAt !== undefined) {
        // illisible : inconnus (audit D6)
        if (!isDate(drone.escChangedAt) || Date.parse(drone.escChangedAt) > Date.parse(date)) {
            return null;
        }
    }
    const prepared = escPreparedCount(drone);
    return {
        date,
        escs: backup.escs.map((e) => ({ index: e.index, firmwareName: e.firmwareName, settings: { ...e.settings } })),
        prepared,
    };
}

// Firmwares d'ESC connus, noms exacts de TrueGlide ESC Configurator. Liste fermée (audit D2) : tout autre nom est
// refusé (UNKNOWN, BLHeli_32…), comme les firmwares que l'ESC Configurator ne lit pas en entier et ne reconnaît qu'au
// réglage NAME (JESC, BLHeli_M, AM32-PIN ; src/Containers/App/stateSlice.js). bidir : DShot bidirectionnel (vitesse
// des moteurs) possible ; dshotOnly : DShot seulement.
const UNSUPPORTED_NAMES = ["JESC", "BLHeli_M", "BLHeli_32", "AM32-PIN"];
const firmwareOf = (esc) =>
    Object.hasOwn(ESC_FIRMWARES, esc.firmwareName) && !UNSUPPORTED_NAMES.includes(esc.settings?.NAME)
        ? ESC_FIRMWARES[esc.firmwareName]
        : null;
const ESC_FIRMWARES = {
    Bluejay: { bidir: true, dshotOnly: true },
    AM32: { bidir: true, dshotOnly: false },
    BLHeli_S: { bidir: false, dshotOnly: false },
    BLHeli: { bidir: false, dshotOnly: false },
};

/** ESC en mode bidirectionnel (3D) : Bluejay / BLHeli_S sens 3 ou 4, AM32 BIDIRECTIONAL_MODE 1. */
export function escIsBidirectional(esc) {
    if (esc.firmwareName === "AM32") {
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
    BI: 2,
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

/** Nombre de moteurs d'un mélangeur, ou null (inconnu, avion, hélico, ou mélangeur personnalisé : non vérifiable). */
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
    const unknown = [
        ...new Set(escs.filter((e) => !firmwareOf(e)).map((e) => String(e.settings?.NAME || e.firmwareName))),
    ];
    if (unknown.length) {
        problems.push(`firmware d'ESC inconnu (${unknown.join(", ")}) : accord avec la carte non vérifiable`);
    }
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
        const old = escs.filter((e) => firmwareOf(e)?.bidir === false);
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
    if (protocol && !dshot && escs.some((e) => firmwareOf(e)?.dshotOnly === true)) {
        problems.push(`protocole moteur ${protocol} : les ESC Bluejay n'acceptent que le DShot`);
    }
    const motors = mixerMotorCount(fc.mixer);
    if (motors === null) {
        problems.push(`mélangeur ${fc.mixer ?? "?"} : nombre de moteurs non vérifiable`);
    } else if (motors !== escs.length) {
        problems.push(`mélangeur ${fc.mixer} : ${motors} moteurs, mais ${escs.length} ESC lus`);
    }
    return problems;
}

// réglages de la carte qui doivent aller avec les ESC, dont l'ordre et le câblage des sorties moteur (audit D3)
export const ESC_LINKED_SETTINGS =
    /^set\s+(yaw_motors_reversed|dshot_bidir|motor_pwm_protocol|motor_output_reordering)\s*=|^feature\s+-?3d\b|^(mixer|mmix|timer|dma)(\s|$)|^resource\s+motor\b/i;
export const ESC_LINKED_CODES = [
    "MSP_SET_MIXER_CONFIG",
    "MSP_SET_MOTOR_CONFIG",
    "MSP_SET_ADVANCED_CONFIG",
    "MSP_SET_FEATURE_CONFIG",
    "MSP_SET_MOTOR_3D_CONFIG",
    "MSP2_SET_MOTOR_OUTPUT_REORDERING",
];

/** L'envoi touche-t-il un réglage qui doit aller avec les ESC ? */
export function touchesEscLinked(writes, names) {
    const codes = new Set(ESC_LINKED_CODES.map((n) => names[n]).filter((c) => c !== undefined));
    return writes.some((w) =>
        w.cli !== undefined ? ESC_LINKED_SETTINGS.test(String(w.cli).trim()) : codes.has(Number(w.code)),
    );
}

// Octets de la LECTURE qui doivent aller avec les ESC, pour chaque écriture d'onglet : { read, bytes(lecture) }
// (src/js/msp/MSPHelper.ts). Fonctions : le bit 3D (12) ; réglages avancés : le protocole ; moteurs : le DShot
// bidirectionnel ; mélangeur et 3D : tout.
const LINKED_BYTES = {
    MSP_SET_FEATURE_CONFIG: { read: "MSP_FEATURE_CONFIG", bytes: (g) => [g[1] & 0x10] },
    MSP_SET_ADVANCED_CONFIG: { read: "MSP_ADVANCED_CONFIG", bytes: (g) => [g[3]] },
    MSP_SET_MOTOR_CONFIG: { read: "MSP_MOTOR_CONFIG", bytes: (g) => [g[8]] },
    MSP_SET_MIXER_CONFIG: { read: "MSP_MIXER_CONFIG", bytes: (g) => [...g] },
    MSP_SET_MOTOR_3D_CONFIG: { read: "MSP_MOTOR_3D_CONFIG", bytes: (g) => [...g] },
};

/**
 * TrueGlide (contre-audit de 4ba9f86f, G2) : l'envoi CHANGE-t-il un réglage qui doit aller avec les ESC ? Un onglet
 * renvoie toute sa page : la plupart des « Enregistrer » contiennent les fonctions ou le protocole sans y toucher.
 * Comparé à la vraie carte branchée. read(code) -> réponse en hexadécimal, ou null ; apply : applyWrite (writes.js).
 * Lecture impossible ou écriture inconnue : oui (prudent).
 */
export async function changesEscLinked(writes, names, read, apply) {
    const suspects = writes.filter((w) => touchesEscLinked([w], names));
    if (!suspects.length) {
        return false;
    }
    const fake = { msp: {} };
    for (const w of suspects) {
        const name = ESC_LINKED_CODES.find((n) => names[n] === Number(w.code));
        const rule = w.cli === undefined ? LINKED_BYTES[name] : undefined;
        if (!rule) {
            return true;
        }
        const code = names[rule.read];
        const key = `${code}:`;
        if (!(key in fake.msp)) {
            const reply = await Promise.resolve(read(code, "")).catch(() => null);
            if (typeof reply !== "string" || !reply.length) {
                return true;
            }
            fake.msp[key] = reply;
        }
        const linked = () => rule.bytes(fromHex(fake.msp[key]));
        const before = linked();
        if (!apply(fake, names, Number(w.code), fromHex(w.payload ?? ""))) {
            return true;
        }
        const after = linked();
        if (before.length !== after.length || before.some((b, i) => b === undefined || b !== after[i])) {
            return true;
        }
    }
    return false;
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
