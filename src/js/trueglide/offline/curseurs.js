// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : réglage simplifié (curseurs) de la carte récoltée : le firmware recalcule les PID et les filtres à partir des
// curseurs. Mêmes formules et mêmes nombres (32 bits) que src/main/config/simplified_tuning.c, contrôlés contre le
// firmware simulé (test/js/trueglide_accord_cli_onglets.test.js). À l'envoi, la vraie carte refait le calcul et le résultat
// est relu : un écart arrête l'envoi.

const f = Math.fround;
const AXES = ["roll", "pitch", "yaw"];
// PID_ROLL_DEFAULT, PID_PITCH_DEFAULT, PID_YAW_DEFAULT et D_MAX_DEFAULT (src/main/flight/pid.h) : P, I, D, F, D max
const DEPART = [
    [45, 80, 30, 120, 40],
    [47, 84, 34, 125, 46],
    [45, 80, 0, 120, 0],
];
const PID_MAX = 250;
const F_MAX = 1000;
const HZ_MAX = 1000;
const MODES = { OFF: 0, RP: 2, RPY: 3 };
const DTERM = { dyn_min: 75, dyn_max: 150, lpf2: 150 };
const GYRO = { dyn_min: 250, dyn_max: 500, lpf2: 500 };

const entier = (x, max) => Math.trunc(Math.min(max, Math.max(0, x)));
const produit = (...x) => x.reduce((a, b) => f(a * b));

export const CURSEURS_PID = [
    "simplified_pids_mode",
    "simplified_master_multiplier",
    "simplified_d_gain",
    "simplified_pi_gain",
    "simplified_d_max_gain",
    "simplified_feedforward_gain",
    "simplified_i_gain",
    "simplified_pitch_d_gain",
    "simplified_pitch_pi_gain",
];

function pid(v) {
    const part = (nom) => f(Number(v[nom]) / 100);
    const tout = part("simplified_master_multiplier");
    const pi = part("simplified_pi_gain");
    const d = part("simplified_d_gain");
    const ff = part("simplified_feedforward_gain");
    const i = part("simplified_i_gain");
    const dMax = part("simplified_d_max_gain");
    const out = {};
    for (let a = 0; a < (MODES[v.simplified_pids_mode] ?? 0); a++) {
        const [P, I, D, F, M] = DEPART[a];
        const tangageD = a === 1 ? part("simplified_pitch_d_gain") : 1;
        const tangagePi = a === 1 ? part("simplified_pitch_pi_gain") : 1;
        out[`p_${AXES[a]}`] = entier(produit(P, tout, pi, tangagePi), PID_MAX);
        out[`i_${AXES[a]}`] = entier(produit(I, tout, pi, i, tangagePi), PID_MAX);
        out[`d_${AXES[a]}`] = entier(produit(D, tout, d, tangageD), PID_MAX);
        out[`f_${AXES[a]}`] = entier(produit(F, tout, tangagePi, ff), F_MAX);
        const gain = M > 0 ? f(dMax + f(f(f(1 - dMax) * D) / M)) : 1;
        out[`d_max_${AXES[a]}`] = entier(produit(M, tout, d, tangageD, gain), PID_MAX);
    }
    return out;
}

// filtres coupés (0) : laissés coupés
function filtres(v, nom, depart) {
    if (v[`simplified_${nom}_filter`] !== "ON") {
        return {};
    }
    const m = Number(v[`simplified_${nom}_filter_multiplier`]);
    const hz = (x) => entier(Math.trunc((x * m) / 100), HZ_MAX);
    const out = {};
    if (Number(v[`${nom}_lpf1_dyn_min_hz`])) {
        out[`${nom}_lpf1_dyn_min_hz`] = hz(depart.dyn_min);
        out[`${nom}_lpf1_dyn_max_hz`] = hz(depart.dyn_max);
    }
    if (Number(v[`${nom}_lpf1_static_hz`])) {
        out[`${nom}_lpf1_static_hz`] = hz(depart.dyn_min);
    }
    if (Number(v[`${nom}_lpf2_static_hz`])) {
        out[`${nom}_lpf2_static_hz`] = hz(depart.lpf2);
    }
    return out;
}

/** v : { nom du CLI: valeur }. Valeurs que la carte calcule pour ces curseurs : { pid, gyro, dterm }, noms du CLI. */
export function calculerCurseurs(v) {
    return { pid: pid(v), gyro: filtres(v, "gyro", GYRO), dterm: filtres(v, "dterm", DTERM) };
}

/** Réglages dont le calcul dépend ou qu'il change. */
export const REGLAGES_CURSEURS = [
    ...CURSEURS_PID,
    ...["gyro", "dterm"].flatMap((n) => [
        `simplified_${n}_filter`,
        `simplified_${n}_filter_multiplier`,
        `${n}_lpf1_dyn_min_hz`,
        `${n}_lpf1_dyn_max_hz`,
        `${n}_lpf1_static_hz`,
        `${n}_lpf2_static_hz`,
    ]),
    ...AXES.flatMap((a) => ["p", "i", "d", "f", "d_max"].map((x) => `${x}_${a}`)),
];
export { AXES };
