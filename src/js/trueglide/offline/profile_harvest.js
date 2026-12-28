// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide (29/11/2026) : profils PID et rates dans l'onglet « Réglages de PID » de la carte hors ligne.
// Récolte : chaque profil est choisi tour à tour (MSP_SELECT_SETTING : mémoire vive seulement, rien n'est enregistré
// dans la carte), ses lectures sont gardées, puis les profils actifs sont remis. Hors ligne : changer de profil dans
// l'onglet affiche ce profil ; le changement est gardé pour l'envoi comme « profile N » / « rateprofile N ».

import { currentProfiles, harvestedProfiles } from "./profiles.js";

export const RATE_FLAG = 0x80;
// TrueGlide (02/12/2026) : profils batterie (firmware TRUEGLIDE, BATTERYPROFILE_MASK de MSP_SELECT_SETTING)
export const BATTERY_FLAG = 0x40;
const KINDS = ["pid", "rate", "battery"];
// lectures qui dépendent du profil PID ou du profil de rates (src/main/msp/msp.c : currentPidProfile,
// currentControlRateProfile) ; MSP2_GET_TEXT seulement pour les noms de profil
const PID_READS = ["MSP_PID", "MSP_PID_ADVANCED", "MSP_FILTER_CONFIG", "MSP_SIMPLIFIED_TUNING"];
const RATE_READS = ["MSP_RC_TUNING"];
// currentBatteryProfile : tensions et capacité (MSP_BATTERY_CONFIG), capacité (MSP_BATTERY_STATE)
const BATTERY_READS = ["MSP_BATTERY_CONFIG", "MSP_BATTERY_STATE"];
export const READS = { pid: PID_READS, rate: RATE_READS, battery: BATTERY_READS };
// MSP2_GET_TEXT : 3 nom du profil PID, 4 nom du profil de rates, 11 nom du profil batterie
const TEXT_NAME = { pid: "03", rate: "04", battery: "0b" };
const CLI_NAME = { pid: "profile", rate: "rateprofile", battery: "battery_profile" };
// MSP_STATUS / MSP_STATUS_EX : place du profil PID (10) et du profil de rates (14, MSP_STATUS_EX seulement)
const STATUS_PID_BYTE = 10;
const STATUS_RATE_BYTE = 14;
// MSP_STATUS_EX (src/main/msp/msp.c) : 2 + 2 + 2 + 4, profil PID (10), charge (11-12), nombre de profils PID (13),
// profil de rates (14), puis octet 15 = nombre n d'octets de modes en plus, n octets, 1 + 4 (blocages d'armement),
// 1 (état), 2 (température), 1 (nombre de profils de rates), 1 (nombre de profils batterie), 1 (profil batterie
// actif) : octet 26 + n. Betaflight s'arrête avant le nombre de profils batterie. (Audit 0f2f802 : 15, pas 17.)
const STATUS_EX_EXTRA_COUNT = 15;

function statusBatteryByte(b) {
    if (b.length <= STATUS_EX_EXTRA_COUNT) {
        return null;
    }
    const at = STATUS_EX_EXTRA_COUNT + 1 + b[STATUS_EX_EXTRA_COUNT] + 1 + 4 + 1 + 2 + 1 + 1;
    return b.length > at ? at : null;
}

// Clés « code:paramètres » des lectures d'un genre de profil, parmi celles récoltées.
export function profileKeys(msp, names, kind) {
    const codes = READS[kind].map((n) => names[n]).filter((c) => c !== undefined);
    const text = names.MSP2_GET_TEXT;
    const textParam = TEXT_NAME[kind];
    return Object.keys(msp).filter((k) => {
        const [code, param] = k.split(":");
        return codes.includes(Number(code)) || (Number(code) === text && param === textParam);
    });
}

function selectValue(kind, n) {
    return kind === "pid" ? n : n | (kind === "rate" ? RATE_FLAG : BATTERY_FLAG);
}

// Récolte des profils non actifs. io : { select(value), read(code, paramHex) -> hex | null }. counts : { pid, rate,
// battery } ; profils batterie seulement si le firmware en a (counts.battery > 0 et active.battery connu).
// Rend { nb: { pid, rate, battery }, pid: { n: { clé: hex } }, rate: {…}, battery: {…} } ; les profils actifs sont
// remis même en cas d'erreur.
export async function harvestProfiles({ msp, names, active, counts, io }) {
    const withBattery = Number.isInteger(active.battery) && counts.battery > 0;
    const kinds = withBattery ? KINDS : ["pid", "rate"];
    const out = {
        nb: { pid: counts.pid, rate: counts.rate, battery: withBattery ? counts.battery : 0 },
        pid: {},
        rate: {},
        battery: {},
    };
    try {
        for (const kind of kinds) {
            const keys = profileKeys(msp, names, kind);
            for (let n = 0; n < counts[kind]; n++) {
                if (n === active[kind]) {
                    continue;
                }
                await io.select(selectValue(kind, n));
                const values = {};
                for (const k of keys) {
                    const [code, param] = k.split(":");
                    const v = await io.read(Number(code), param);
                    if (v !== null && v !== undefined) {
                        values[k] = v;
                    }
                }
                out[kind][n] = values;
            }
            await io.select(selectValue(kind, active[kind]));
        }
    } finally {
        for (const kind of kinds) {
            await io.select(selectValue(kind, active[kind]));
        }
    }
    return out;
}

// TrueGlide (28/12/2026, audit du protocole hors ligne) : après la récolte des profils, les profils actifs de la
// carte sont relus (MSP_STATUS_EX). Profil remis différent de l'actif, ou relecture impossible : texte du problème,
// sinon null. La récolte s'arrête alors (rien n'est gardé) et le message dit de vérifier les profils.
export function restoredProfilesProblem(statusHex, active) {
    if (typeof statusHex !== "string" || !statusHex.length) {
        return "profils actifs de la carte non relus après la récolte des profils";
    }
    const b = statusHex.match(/../g).map((x) => parseInt(x, 16));
    const found = {
        pid: b.length > STATUS_PID_BYTE ? b[STATUS_PID_BYTE] : null,
        rate: b.length > STATUS_RATE_BYTE ? b[STATUS_RATE_BYTE] : null,
        battery: Number.isInteger(active.battery) && statusBatteryByte(b) !== null ? b[statusBatteryByte(b)] : null,
    };
    for (const kind of KINDS) {
        if (!Number.isInteger(active[kind]) || (kind === "battery" && found.battery === null)) {
            continue;
        }
        if (found[kind] !== active[kind]) {
            return `profil ${CLI_NAME[kind]} de la carte : ${found[kind] ?? "?"} au lieu de ${active[kind]} après la récolte des profils`;
        }
    }
    return null;
}

// Profils affichés hors ligne : { pid, rate, battery } (actifs récoltés, puis les changements gardés pour l'envoi).
export function viewedProfiles(rec) {
    const c = currentProfiles(rec);
    return c ? { pid: c.profile, rate: c.rateprofile, battery: c.battery_profile } : null;
}

function activeProfiles(rec) {
    const a = harvestedProfiles(rec);
    return a ? { pid: a.profile, rate: a.rateprofile, battery: a.battery_profile } : null;
}

// Changement de profil demandé par l'onglet : { ok, cli } ou { ok: false }.
export function selectProfile(rec, value) {
    const active = activeProfiles(rec);
    if (!rec?.profils?.nb || !active) {
        return { ok: false };
    }
    // même ordre que le firmware : bit batterie d'abord, puis bit rates
    const kind = value & BATTERY_FLAG ? "battery" : value & RATE_FLAG ? "rate" : "pid";
    const n = kind === "battery" ? value & ~BATTERY_FLAG : value & ~RATE_FLAG;
    if (!(n < (rec.profils.nb[kind] ?? 0)) || !Number.isInteger(active[kind])) {
        return { ok: false };
    }
    return { ok: true, cli: `${CLI_NAME[kind]} ${n}` };
}

// Réponse vue hors ligne pour la clé k (hex), selon les profils affichés ; undefined : réponse habituelle.
export function profileResponse(rec, names, k) {
    const view = viewedProfiles(rec);
    const active = activeProfiles(rec);
    if (!view || !active || !rec.profils) {
        return undefined;
    }
    const code = Number(k.split(":")[0]);
    if (code === names.MSP_STATUS || code === names.MSP_STATUS_EX) {
        const base = rec.msp[k] ?? rec.msp[`${code}:`];
        if (base === undefined) {
            return undefined;
        }
        const b = base.match(/../g).map((x) => parseInt(x, 16));
        if (b.length > STATUS_PID_BYTE) {
            b[STATUS_PID_BYTE] = view.pid;
        }
        if (code === names.MSP_STATUS_EX && b.length > STATUS_RATE_BYTE) {
            b[STATUS_RATE_BYTE] = view.rate;
        }
        const at = statusBatteryByte(b);
        if (code === names.MSP_STATUS_EX && at !== null && Number.isInteger(view.battery) && rec.profils.nb?.battery) {
            b[at] = view.battery;
        }
        return b.map((x) => x.toString(16).padStart(2, "0")).join("");
    }
    for (const kind of ["battery", "rate", "pid"]) {
        if (view[kind] !== active[kind]) {
            const v = rec.profils[kind]?.[view[kind]]?.[k];
            if (v !== undefined) {
                return v;
            }
        }
    }
    return undefined;
}

// Une écriture faite hors ligne sur un profil non actif : appliquée aux réponses de ce profil, pas à celles du profil
// actif. apply(tmpRec) applique l'écriture comme d'habitude (writes.js) ; rend true si la lecture est à jour.
export function applyToViewedProfile(rec, names, apply) {
    const view = viewedProfiles(rec);
    const active = activeProfiles(rec);
    if (!view || !active || !rec.profils || KINDS.every((kind) => view[kind] === active[kind])) {
        return null;
    }
    const owner = {};
    for (const kind of KINDS) {
        for (const k of profileKeys(rec.msp, names, kind)) {
            owner[k] = kind;
        }
    }
    const shown = { ...rec.msp };
    for (const k of Object.keys(owner)) {
        const v = profileResponse(rec, names, k);
        if (v !== undefined) {
            shown[k] = v;
        }
    }
    const tmp = { ...rec, msp: { ...shown } };
    const ok = apply(tmp);
    for (const [k, v] of Object.entries(tmp.msp)) {
        if (v === shown[k]) {
            continue;
        }
        const kind = owner[k];
        if (kind && view[kind] !== active[kind]) {
            rec.profils[kind][view[kind]] ??= {};
            rec.profils[kind][view[kind]][k] = v;
        } else {
            rec.msp[k] = v;
        }
    }
    return ok;
}

// Octets propres au profil PID dans les lectures qui mélangent réglages du profil et réglages communs (src/main/msp/
// msp.c) : MSP_FILTER_CONFIG (filtres D-term du profil ; filtres gyro, encoches, RPM : communs) et MSP_SIMPLIFIED_TUNING
// (PID et D-term simplifiés du profil : octets 0 à 34 ; gyro simplifié : commun). Les autres octets sont communs à
// tous les profils.
const FILTER_PROFILE_BYTES = [1, 2, 3, 4, 9, 10, 11, 12, 17, 26, 27, 28, 33, 34, 35, 36, 47];
const SIMPLIFIED_PROFILE_BYTES = Array.from({ length: 35 }, (_, i) => i);
// MSP_BATTERY_CONFIG : octets 5 et 6 (sources de la mesure de tension et de courant) communs à tous les profils
// batterie ; MSP_BATTERY_STATE : seule la capacité (octets 1-2) est propre au profil, le reste est la mesure.
const BATTERY_CONFIG_PROFILE_BYTES = [0, 1, 2, 3, 4, 7, 8, 9, 10, 11, 12];
const BATTERY_STATE_PROFILE_BYTES = [1, 2];

function profileBytes(names, code) {
    if (code === names.MSP_FILTER_CONFIG) {
        return { kind: "pid", own: new Set(FILTER_PROFILE_BYTES) };
    }
    if (code === names.MSP_SIMPLIFIED_TUNING) {
        return { kind: "pid", own: new Set(SIMPLIFIED_PROFILE_BYTES) };
    }
    if (code === names.MSP_BATTERY_CONFIG) {
        return { kind: "battery", own: new Set(BATTERY_CONFIG_PROFILE_BYTES) };
    }
    if (code === names.MSP_BATTERY_STATE) {
        return { kind: "battery", own: new Set(BATTERY_STATE_PROFILE_BYTES) };
    }
    return null;
}

// Après une écriture : les réglages communs (filtres gyro…) sont recopiés dans la réponse de chaque profil, pour que
// changer de profil ne les remette pas à l'ancienne valeur. source : profils affichés au moment de l'écriture.
export function shareCommonBytes(rec, names) {
    if (!rec?.profils) {
        return;
    }
    for (const k of Object.keys(rec.msp)) {
        const bytes = profileBytes(names, Number(k.split(":")[0]));
        if (!bytes) {
            continue;
        }
        const { kind, own } = bytes;
        const shown = profileResponse(rec, names, k) ?? rec.msp[k];
        const src = shown.match(/../g) ?? [];
        const copy = (target) => {
            const t = target.match(/../g) ?? [];
            for (let i = 0; i < Math.min(t.length, src.length); i++) {
                if (!own.has(i)) {
                    t[i] = src[i];
                }
            }
            return t.join("");
        };
        rec.msp[k] = copy(rec.msp[k]);
        for (const n of Object.keys(rec.profils[kind] ?? {})) {
            if (rec.profils[kind][n][k] !== undefined) {
                rec.profils[kind][n][k] = copy(rec.profils[kind][n][k]);
            }
        }
    }
}
