// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide (29/11/2026) : profils PID et rates dans l'onglet « Réglages de PID » de la carte hors ligne.
// Récolte : chaque profil est choisi tour à tour (MSP_SELECT_SETTING : mémoire vive seulement, rien n'est enregistré
// dans la carte), ses lectures sont gardées, puis les profils actifs sont remis. Hors ligne : changer de profil dans
// l'onglet affiche ce profil ; le changement est gardé pour l'envoi comme « profile N » / « rateprofile N ».

import { currentProfiles, harvestedProfiles } from "./profiles.js";

export const RATE_FLAG = 0x80;
// lectures qui dépendent du profil PID ou du profil de rates (src/main/msp/msp.c : currentPidProfile,
// currentControlRateProfile) ; MSP2_GET_TEXT seulement pour les noms de profil
const PID_READS = ["MSP_PID", "MSP_PID_ADVANCED", "MSP_FILTER_CONFIG", "MSP_SIMPLIFIED_TUNING"];
const RATE_READS = ["MSP_RC_TUNING"];
const TEXT_PID_NAME = "03";
const TEXT_RATE_NAME = "04";
// MSP_STATUS / MSP_STATUS_EX : place du profil PID (10) et du profil de rates (14, MSP_STATUS_EX seulement)
const STATUS_PID_BYTE = 10;
const STATUS_RATE_BYTE = 14;

// Clés « code:paramètres » des lectures d'un genre de profil, parmi celles récoltées.
export function profileKeys(msp, names, kind) {
    const codes = (kind === "pid" ? PID_READS : RATE_READS).map((n) => names[n]).filter((c) => c !== undefined);
    const text = names.MSP2_GET_TEXT;
    const textParam = kind === "pid" ? TEXT_PID_NAME : TEXT_RATE_NAME;
    return Object.keys(msp).filter((k) => {
        const [code, param] = k.split(":");
        return codes.includes(Number(code)) || (Number(code) === text && param === textParam);
    });
}

// Récolte des profils non actifs. io : { select(value), read(code, paramHex) -> hex | null }. counts : { pid, rate }.
// Rend { nb: { pid, rate }, pid: { n: { clé: hex } }, rate: { n: { clé: hex } } } ; les profils actifs sont remis
// même en cas d'erreur.
export async function harvestProfiles({ msp, names, active, counts, io }) {
    const out = { nb: { pid: counts.pid, rate: counts.rate }, pid: {}, rate: {} };
    try {
        for (const kind of ["pid", "rate"]) {
            const keys = profileKeys(msp, names, kind);
            for (let n = 0; n < counts[kind]; n++) {
                if (n === active[kind]) {
                    continue;
                }
                await io.select(kind === "pid" ? n : n | RATE_FLAG);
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
            await io.select(kind === "pid" ? active.pid : active.rate | RATE_FLAG);
        }
    } finally {
        await io.select(active.pid);
        await io.select(active.rate | RATE_FLAG);
    }
    return out;
}

// Profils affichés hors ligne : { pid, rate } (actifs récoltés, puis les changements gardés pour l'envoi).
export function viewedProfiles(rec) {
    const c = currentProfiles(rec);
    return c ? { pid: c.profile, rate: c.rateprofile } : null;
}

function activeProfiles(rec) {
    const a = harvestedProfiles(rec);
    return a ? { pid: a.profile, rate: a.rateprofile } : null;
}

// Changement de profil demandé par l'onglet : { ok, cli } ou { ok: false }.
export function selectProfile(rec, value) {
    if (!rec?.profils?.nb || !activeProfiles(rec)) {
        return { ok: false };
    }
    const kind = value & RATE_FLAG ? "rate" : "pid";
    const n = value & ~RATE_FLAG;
    if (n >= rec.profils.nb[kind]) {
        return { ok: false };
    }
    return { ok: true, cli: `${kind === "pid" ? "profile" : "rateprofile"} ${n}` };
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
        return b.map((x) => x.toString(16).padStart(2, "0")).join("");
    }
    for (const kind of ["rate", "pid"]) {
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
    if (!view || !active || !rec.profils || (view.pid === active.pid && view.rate === active.rate)) {
        return null;
    }
    const owner = {};
    for (const kind of ["pid", "rate"]) {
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

function profileBytes(names, code) {
    if (code === names.MSP_FILTER_CONFIG) {
        return new Set(FILTER_PROFILE_BYTES);
    }
    if (code === names.MSP_SIMPLIFIED_TUNING) {
        return new Set(SIMPLIFIED_PROFILE_BYTES);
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
        const own = profileBytes(names, Number(k.split(":")[0]));
        if (!own) {
            continue;
        }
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
        for (const n of Object.keys(rec.profils.pid ?? {})) {
            if (rec.profils.pid[n][k] !== undefined) {
                rec.profils.pid[n][k] = copy(rec.profils.pid[n][k]);
            }
        }
    }
}
