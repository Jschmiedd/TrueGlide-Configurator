// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : CLI et onglets de la carte récoltée d'accord entre eux, comme sur une carte branchée. Un « set » (ou feature,
// aux, serial…) change les réponses MSP que lisent les onglets ; un « Enregistrer » d'onglet change get, dump et diff.
// La récolte elle-même (rec.cli) n'est jamais modifiée ; les changements sont rangés à côté :
//  - rec.lignes   { "profile 0|p_roll": "50", "|motor_poles": "12" } : valeurs changées, par profil ;
//  - rec.familles { aux: [lignes] } : lignes en place des autres commandes ;
//  - rec.mspAvant, rec.profilsAvant : réponses MSP d'avant le premier changement ;
//  - rec.table    { confirmes, ecartes, peuProuves, familles, mesuree } : ce que la récolte de cette carte a confirmé.

import { applyCliSet } from "./writes.js";
import { fromHex, hex } from "./frames.js";
import { applyToViewedProfile, profileKeys, profileResponse, shareCommonBytes } from "./profile_harvest.js";
import { cleReglage } from "./lignes.js";
import { currentProfiles, harvestedProfiles, profileCount, profileSections } from "./profiles.js";
import { AXES, REGLAGES_CURSEURS, calculerCurseurs } from "./curseurs.js";
import { famille, familleDe, ligneCompacte, memesLignes, nomsDesFamilles } from "./familles.js";
import {
    API_MESUREE,
    cleDe,
    ecrirePlace,
    lirePlace,
    lisible,
    memeValeur,
    placesDe,
    reglagesVisibles,
    visibilite,
} from "./table.js";

const PROFIL = /^(profile|rateprofile|battery_profile)\s+(\d+)$/i;
const AUTRE_PROFIL = /^osd_profile\s+\d+$/i;
const SET = /^set\s+(\w+)\s*=\s*(.*)$/i;
const GENRES = { pid: "profile", rate: "rateprofile", battery: "battery_profile" };

const mot = (l) => String(l).trim().split(/\s+/)[0].toLowerCase();
export const lignesDe = (rec, nom) => (rec?.cli?.["dump all"] ?? []).map(ligneCompacte).filter((l) => mot(l) === nom);

// profil où se range un réglage : « profile 1 », ou « » s'il est commun à tous
export function contexteDe(rec, nom) {
    const genre = profileSections(rec).scope[nom];
    const n = genre ? currentProfiles(rec)?.[genre] : undefined;
    return genre && Number.isInteger(n) ? `${genre} ${n}` : "";
}

// valeurs du « dump all » récolté : { "contexte|nom": valeur }
export function valeursRecoltees(rec) {
    const out = {};
    let section = "";
    for (const l of rec?.cli?.["dump all"] ?? []) {
        const t = ligneCompacte(l);
        if (PROFIL.test(t) || AUTRE_PROFIL.test(t)) {
            section = AUTRE_PROFIL.test(t) ? "" : t.toLowerCase();
            continue;
        }
        const m = t.match(SET);
        if (m) {
            out[`${section}|${m[1].toLowerCase()}`] = m[2].trim();
        }
    }
    return out;
}

/** Valeur en place d'un réglage (récoltée, puis préparée), dans le profil choisi ; undefined s'il n'existe pas. */
export function valeurEnPlace(rec, nom, recoltees = valeursRecoltees(rec)) {
    const cle = `${contexteDe(rec, nom)}|${nom}`;
    return rec.lignes?.[cle] ?? recoltees[cle];
}

// --- contrôle à la récolte ---

function lecteur(rec, names) {
    return (lecture) => {
        const v = rec.msp?.[cleDe(lecture, names)];
        return v === undefined ? null : fromHex(v);
    };
}

function lecturesDeFamille(f, lire) {
    const b = {};
    for (const l of f.lectures) {
        const v = lire(l);
        if (v) {
            b[l] = v;
        }
    }
    const premiere = f.lectures[0];
    const necessaires = f.necessaires ? (b[premiere] ? [premiere, ...f.necessaires(b)] : [premiere]) : f.lectures;
    return necessaires.every((l) => b[l]) ? b : null;
}

/** Lectures dont la table et les familles ont besoin : { clé: lecture }, pour compléter ce que les onglets ont lu. */
export function lecturesUtiles(rec, names) {
    const lire = lecteur(rec, names);
    const lectures = new Set(reglagesVisibles().flatMap((n) => placesDe(n).map((p) => p.l)));
    for (const nom of nomsDesFamilles()) {
        const f = famille(nom, lignesDe(rec, nom));
        const premiere = lire(f.lectures[0]);
        const suite = f.necessaires ? (premiere ? f.necessaires({ [f.lectures[0]]: premiere }) : []) : f.lectures;
        [f.lectures[0], ...suite].forEach((l) => lectures.add(l));
    }
    return [...lectures].map((l) => cleDe(l, names)).filter((k) => !k.startsWith("undefined"));
}

/**
 * Contrôle de la table sur la récolte, avant tout changement : le « dump all » et les réponses MSP de cette carte
 * doivent dire la même chose. Écrit rec.table ; complète rec.profils (réponses des profils pas actifs).
 */
export function controlerTable(rec, names) {
    const actifs = harvestedProfiles(rec) ?? {};
    const { scope } = profileSections(rec);
    const recoltees = valeursRecoltees(rec);
    const lire = lecteur(rec, names);
    const ecartes = [];
    const peuProuves = [];
    let confirmes = 0;
    for (const nom of reglagesVisibles()) {
        const genre = scope[nom];
        const valeur = recoltees[`${genre ? `${genre} ${actifs[genre]}` : ""}|${nom}`];
        if (valeur === undefined) {
            continue;
        }
        if (!memeValeur(nom, valeur, lire)) {
            ecartes.push(nom);
        } else if (placesDe(nom).every((p) => nulle(p, lire(p.l)))) {
            peuProuves.push(nom);
        } else {
            confirmes++;
        }
    }
    const familles = nomsDesFamilles().filter((nom) => {
        const lignes = lignesDe(rec, nom);
        if (!lignes.length) {
            return false;
        }
        const f = famille(nom, lignes);
        const b = lecturesDeFamille(f, lire);
        try {
            return b !== null && memesLignes(f.lignes(b), lignes);
        } catch {
            return false;
        }
    });
    rec.table = { confirmes, ecartes, peuProuves, familles, mesuree: rec.carte?.api === API_MESUREE };
    completerProfils(rec, names, actifs, scope, recoltees);
    return rec.table;
}

// un zéro (ou un nom vide) peut correspondre par hasard à une autre place
function nulle(place, b) {
    const v = lirePlace(place, b);
    return v === "0" || v === "-" || (place.v !== undefined && place.v[v] === 0);
}

// Réponses des profils pas actifs, d'après le « dump all » : l'onglet Réglages de PID peut alors changer de profil. Un seul
// réglage du profil écarté : ce genre de profil n'est pas proposé (l'onglet montrerait une valeur du profil actif).
function completerProfils(rec, names, actifs, scope, recoltees) {
    if (rec.profils?.nb) {
        return;
    }
    const profils = { nb: {}, pid: {}, rate: {}, battery: {} };
    for (const [genre, cli] of Object.entries(GENRES)) {
        const noms = reglagesVisibles().filter((n) => scope[n] === cli);
        const nb = profileCount(rec, cli);
        if (!Number.isInteger(actifs[cli]) || !noms.length || noms.some((n) => rec.table.ecartes.includes(n))) {
            continue;
        }
        const cles = profileKeys(rec.msp, names, genre);
        profils.nb[genre] = nb;
        for (let n = 0; n < nb; n++) {
            if (n === actifs[cli]) {
                continue;
            }
            const msp = Object.fromEntries(cles.map((k) => [k, rec.msp[k]]));
            for (const nom of noms) {
                ecrireDans(msp, names, nom, recoltees[`${cli} ${n}|${nom}`] ?? "");
            }
            profils[genre][n] = msp;
        }
    }
    if (Object.keys(profils.nb).length) {
        rec.profils = profils;
    }
}

function ecrireDans(msp, names, nom, valeur) {
    for (const place of placesDe(nom)) {
        const k = cleDe(place.l, names);
        const apres = msp[k] === undefined ? null : ecrirePlace(place, fromHex(msp[k]), valeur);
        if (apres) {
            msp[k] = hex(apres);
        }
    }
}

const famillesSures = (rec) => rec.table?.familles ?? [];
/** Le réglage se change dans les deux sens sur cette carte (sinon : gardé, mais l'onglet montre l'ancienne valeur). */
export function accorde(rec, nom) {
    return visibilite(nom) === "visible" && Boolean(rec.table) && !rec.table.ecartes.includes(nom);
}

// --- changements ---

/** À appeler avant tout changement : les réponses MSP de la récolte sont gardées une fois, pour pouvoir y revenir. */
export function avantChangement(rec) {
    if (!rec.mspAvant) {
        rec.mspAvant = { ...rec.msp };
        if (rec.profils) {
            rec.profilsAvant = structuredClone(rec.profils);
        }
    }
}

// Change les réponses MSP du profil affiché ; faire(msp) écrit dans { clé: hex }.
function changerMsp(rec, names, faire) {
    avantChangement(rec);
    if (applyToViewedProfile(rec, names, (r) => (faire(r.msp), true)) === null) {
        faire(rec.msp);
    }
    shareCommonBytes(rec, names);
}

const vue = (rec, names, k) => profileResponse(rec, names, k) ?? rec.msp[k];

/** Réponses vues par les onglets, pour ces clés : à prendre avant une écriture, pour apresEcriture(). */
export function vueDe(rec, names, cles) {
    return Object.fromEntries(cles.map((k) => [k, vue(rec, names, k)]));
}

/** Après une écriture d'onglet : les valeurs qu'elle a changées sont reportées dans get, dump et diff. */
export function apresEcriture(rec, names, avant) {
    const changees = Object.keys(avant).filter((k) => avant[k] !== vue(rec, names, k));
    if (!changees.length || !rec.table) {
        return;
    }
    const recoltees = valeursRecoltees(rec);
    for (const nom of reglagesVisibles()) {
        const place = placesDe(nom).find((p) => lisible(p) && changees.includes(cleDe(p.l, names)));
        const k = place && cleDe(place.l, names);
        if (!place || avant[k] === undefined || !accorde(rec, nom)) {
            continue;
        }
        const v = lirePlace(place, fromHex(vue(rec, names, k)));
        const cle = `${contexteDe(rec, nom)}|${nom}`;
        if (v !== null && v !== lirePlace(place, fromHex(avant[k])) && recoltees[cle] !== undefined) {
            noter(rec, cle, v, recoltees);
        }
    }
    ecranHd(rec, names, avant, recoltees);
    reporterFamilles(rec, names, changees);
}

// MSP_SET_OSD_CONFIG qui passe du système HD à l'analogique, ou l'inverse : la carte change aussi la sortie de l'écran
// (src/main/msp/msp.c) ; aucun onglet ne lit ce réglage
const VIDEO_HD = 3;
function ecranHd(rec, names, avant, recoltees) {
    const k = `${names.MSP_OSD_CONFIG}:`;
    if (avant[k] === undefined) {
        return;
    }
    const hd = (v) => fromHex(v)[1] === VIDEO_HD;
    const maintenant = hd(vue(rec, names, k));
    if (hd(avant[k]) !== maintenant && recoltees["|osd_displayport_device"] !== undefined) {
        noter(rec, "|osd_displayport_device", maintenant ? "MSP" : "AUTO", recoltees);
    }
}

function noter(rec, cle, valeur, recoltees) {
    rec.lignes ??= {};
    if (recoltees[cle] === valeur) {
        delete rec.lignes[cle];
    } else {
        rec.lignes[cle] = valeur;
    }
}

function reporterFamilles(rec, names, cles) {
    const lire = lecteur(rec, names);
    for (const nom of famillesSures(rec)) {
        const f = famille(nom, lignesDe(rec, nom));
        if (!f.lectures.some((l) => cles.includes(cleDe(l, names)))) {
            continue;
        }
        const b = lecturesDeFamille(f, lire);
        if (b) {
            rec.familles ??= {};
            rec.familles[nom] = f.lignes(b, rec.familles[nom] ?? lignesDe(rec, nom));
        }
    }
}

/** « set nom = valeur » accepté : reporté dans get, dump, diff et, si la table le permet, dans les onglets. */
export function apresSet(rec, names, nom, valeur) {
    noter(rec, `${contexteDe(rec, nom)}|${nom}`, valeur, valeursRecoltees(rec));
    if (!names || !accorde(rec, nom)) {
        return;
    }
    // valeur que la table ne connaît pas (liste plus longue dans un firmware plus récent) : l'onglet ne peut pas la montrer
    const place = placesDe(nom)[0];
    if (ecrirePlace(place, fromHex(vue(rec, names, cleDe(place.l, names))), valeur) === null) {
        rec.table.ecartes.push(nom);
        return;
    }
    changerMsp(rec, names, (msp) => ecrireDans(msp, names, nom, valeur));
}

/**
 * Autre commande de réglage (feature, aux, serial, rxrange…) : reportée dans dump et diff et, pour une famille confirmée
 * par la récolte, dans les onglets. false : la carte la refuserait (famille confirmée seulement).
 */
export function apresCommande(rec, names, commande) {
    const c = ligneCompacte(commande);
    const nom = mot(c);
    const recoltees = lignesDe(rec, nom);
    if (names && familleDe(c) && famillesSures(rec).includes(nom)) {
        const f = famille(nom, recoltees);
        const lire = lecteur(rec, names);
        const b = lecturesDeFamille(f, lire);
        const actuelles = rec.familles?.[nom] ?? recoltees;
        const fait = b && f.appliquer(c.split(" ").slice(1), b, actuelles);
        if (!fait) {
            return false;
        }
        rec.familles ??= {};
        avantChangement(rec);
        const avant = { ...rec.msp };
        for (const [l, v] of Object.entries(b)) {
            rec.msp[cleDe(l, names)] = hex(v);
        }
        rec.familles[nom] = Array.isArray(fait) ? fait : actuelles;
        reporterFamilles(
            rec,
            names,
            Object.keys(rec.msp).filter((k) => rec.msp[k] !== avant[k]),
        );
        return true;
    }
    // sans onglet, ou pas confirmée : la ligne du même réglage (« rxrange 1 … », « resource MOTOR 1 … ») est remplacée
    const actuelles = rec.familles?.[nom] ?? recoltees;
    const cle = cleReglage(c);
    const at = actuelles.findIndex((l) => cleReglage(l) === cle);
    // « feature » : la carte liste d'abord toutes les fonctions coupées, puis celles en marche
    const nouvelles = nom === "feature" && !c.includes(" -") ? [c.replace(" ", " -"), c] : [c];
    rec.familles ??= {};
    rec.familles[nom] =
        at < 0
            ? [...actuelles, ...nouvelles]
            : actuelles.flatMap((l, n) => (n === at ? nouvelles : cleReglage(l) === cle ? [] : [l]));
    return true;
}

// --- curseurs du réglage simplifié ---

const SIMPLIFIE = "MSP_SIMPLIFIED_TUNING";

function curseursAccordes(rec) {
    return REGLAGES_CURSEURS.every((n) => accorde(rec, n));
}

// valeurs du profil affiché, puis celles d'une demande de l'onglet (même ordre que la lecture, à partir de l'octet debut)
function valeursCurseurs(rec, names, payload, debut) {
    const v = {};
    const k = cleDe(SIMPLIFIE, names);
    const demande = fromHex(vue(rec, names, k));
    demande.set(payload.slice(0, demande.length - debut), debut);
    for (const nom of REGLAGES_CURSEURS) {
        const places = placesDe(nom).filter(lisible);
        const demandee = places.find((p) => p.l === SIMPLIFIE && p.o >= debut && p.o < debut + payload.length);
        const place = demandee ?? places[0];
        v[nom] = lirePlace(place, demandee ? demande : fromHex(vue(rec, names, cleDe(place.l, names))));
    }
    return v;
}

/** Curseurs que cette page veut changer, même si la carte hors ligne ne peut pas les calculer : [{ contexte, commande }]. */
export function curseursDemandes(rec, names, payload) {
    const k = cleDe(SIMPLIFIE, names);
    const lu = vue(rec, names, k);
    if (typeof lu !== "string") {
        return [];
    }
    const actuel = fromHex(lu);
    const demande = Uint8Array.from(actuel);
    demande.set((payload ?? []).slice(0, demande.length));
    return REGLAGES_CURSEURS.flatMap((nom) => {
        const place = placesDe(nom).find((p) => p.l === SIMPLIFIE && lisible(p));
        const [a, b] = place ? [lirePlace(place, actuel), lirePlace(place, demande)] : [null, null];
        return b === null || a === b ? [] : [{ contexte: contexteDe(rec, nom), commande: `set ${nom} = ${b}` }];
    });
}

/** MSP_SET_SIMPLIFIED_TUNING : curseurs écrits, puis PID et filtres recalculés comme la carte. false : pas possible ici. */
export function ecrireCurseurs(rec, names, payload) {
    if (!curseursAccordes(rec)) {
        return false;
    }
    const v = valeursCurseurs(rec, names, payload, 0);
    const { pid, gyro, dterm } = calculerCurseurs(v);
    const apres = { ...v, ...pid, ...gyro, ...dterm };
    const cles = [...new Set(REGLAGES_CURSEURS.flatMap((n) => placesDe(n).map((p) => cleDe(p.l, names))))];
    const avant = vueDe(rec, names, cles);
    changerMsp(rec, names, (msp) => {
        for (const nom of REGLAGES_CURSEURS) {
            ecrireDans(msp, names, nom, String(apres[nom]));
        }
    });
    apresEcriture(rec, names, avant);
    return true;
}

// Réponses calculées par la carte pendant que l'onglet bouge un curseur : rien n'est changé.
const u16 = (v) => [Number(v) & 255, Number(v) >> 8];
export function repondreCurseurs(rec, names, code, payload) {
    const debut = {
        [names.MSP_CALCULATE_SIMPLIFIED_PID]: 0,
        [names.MSP_CALCULATE_SIMPLIFIED_DTERM]: 17,
        [names.MSP_CALCULATE_SIMPLIFIED_GYRO]: 35,
        [names.MSP_VALIDATE_SIMPLIFIED_TUNING]: 0,
    }[code];
    if (debut === undefined || !curseursAccordes(rec)) {
        return null;
    }
    const v = valeursCurseurs(rec, names, payload, debut);
    const { pid, gyro, dterm } = calculerCurseurs(v);
    if (code === names.MSP_VALIDATE_SIMPLIFIED_TUNING) {
        return [pid, gyro, dterm].map((x) => (Object.keys(x).every((n) => Number(v[n]) === x[n]) ? 1 : 0));
    }
    const r = { ...v, ...pid, ...gyro, ...dterm };
    if (code === names.MSP_CALCULATE_SIMPLIFIED_PID) {
        return AXES.flatMap((a) => [
            ...[`p_${a}`, `i_${a}`, `d_${a}`, `d_max_${a}`].map((n) => Number(r[n])),
            ...u16(r[`f_${a}`]),
        ]);
    }
    const n = code === names.MSP_CALCULATE_SIMPLIFIED_GYRO ? "gyro" : "dterm";
    return [
        ...payload.slice(0, 2),
        ...["lpf1_static_hz", "lpf2_static_hz", "lpf1_dyn_min_hz", "lpf1_dyn_max_hz"].flatMap((x) =>
            u16(r[`${n}_${x}`]),
        ),
        ...Array(8).fill(0),
    ];
}

/**
 * « simplified_tuning apply | disable » : la carte le fait pour tous les profils PID. Rend les « set » qui font la même
 * chose, un par un (la question d'envoi peut alors les montrer) ; null si la carte récoltée ne permet pas de les calculer.
 */
export function commandesCurseurs(rec, action) {
    const actuel = currentProfiles(rec)?.profile;
    if (!curseursAccordes(rec) || !Number.isInteger(actuel)) {
        return null;
    }
    const recoltees = valeursRecoltees(rec);
    const { scope } = profileSections(rec);
    const lire = (n, nom) => {
        const cle = `${scope[nom] === "profile" ? `profile ${n}` : contexteDe(rec, nom)}|${nom}`;
        return rec.lignes?.[cle] ?? recoltees[cle];
    };
    const out = [];
    const communs = [];
    for (let n = 0; n < profileCount(rec, "profile"); n++) {
        const v = Object.fromEntries(REGLAGES_CURSEURS.map((nom) => [nom, lire(n, nom)]));
        const { pid, gyro, dterm } = calculerCurseurs(v);
        const voulues =
            action === "disable"
                ? { simplified_pids_mode: "OFF", simplified_dterm_filter: "OFF", simplified_gyro_filter: "OFF" }
                : { ...pid, ...gyro, ...dterm };
        const changees = Object.entries(voulues).filter(([nom, x]) => String(x) !== v[nom]);
        const ligne = ([nom, x]) => `set ${nom} = ${x}`;
        if (n === 0) {
            communs.push(...changees.filter(([nom]) => scope[nom] !== "profile").map(ligne));
        }
        const propres = changees.filter(([nom]) => scope[nom] === "profile").map(ligne);
        if (propres.length) {
            out.push(`profile ${n}`, ...propres);
        }
    }
    return [...communs, ...(out.length ? [...out, `profile ${actuel}`] : [])];
}

/** Copie d'un profil (0 : PID, 1 : rates) : les « set » qui rendent le profil dst pareil à src ; null si impossible. */
export function commandesCopie(rec, sorte, dst, src) {
    const genre = ["profile", "rateprofile"][sorte];
    const actuel = currentProfiles(rec)?.[genre];
    const nb = genre ? profileCount(rec, genre) : 0;
    if (!Number.isInteger(actuel) || dst >= nb || src >= nb) {
        return null;
    }
    const recoltees = valeursRecoltees(rec);
    const { scope } = profileSections(rec);
    if (!Object.values(scope).includes(genre)) {
        return null;
    }
    const lire = (n, nom) => rec.lignes?.[`${genre} ${n}|${nom}`] ?? recoltees[`${genre} ${n}|${nom}`];
    const changees = Object.keys(scope).filter((n) => scope[n] === genre && lire(src, n) !== lire(dst, n));
    return changees.length
        ? [`${genre} ${dst}`, ...changees.map((n) => `set ${n} = ${lire(src, n)}`), `${genre} ${actuel}`]
        : [];
}

// --- réponses du CLI ---

const placeFamille = (lignes) =>
    lignes.findIndex((l) => /^(profile|rateprofile|battery_profile)\s+\d+$/i.test(l.trim()));

function dumpEnPlace(rec) {
    const out = [];
    const mises = new Set();
    let section = "";
    for (const l of rec.cli["dump all"]) {
        const t = ligneCompacte(l);
        const nom = mot(t);
        if (PROFIL.test(t) || AUTRE_PROFIL.test(t)) {
            section = AUTRE_PROFIL.test(t) ? "" : t.toLowerCase();
        }
        if (rec.familles?.[nom]) {
            if (!mises.has(nom)) {
                mises.add(nom);
                out.push(...rec.familles[nom]);
            }
            continue;
        }
        const m = t.match(SET);
        const v = m ? rec.lignes?.[`${section}|${m[1].toLowerCase()}`] : undefined;
        out.push(v === undefined ? l : `set ${m[1]} = ${v}`);
    }
    const nouvelles = Object.keys(rec.familles ?? {}).filter((n) => !mises.has(n));
    const at = placeFamille(out);
    out.splice(at < 0 ? out.length : at, 0, ...nouvelles.flatMap((n) => rec.familles[n]));
    return profilsEnPlace(rec, out);
}

// le dump finit par les profils actifs : ceux choisis depuis la récolte
function profilsEnPlace(rec, lignes) {
    const actuels = currentProfiles(rec);
    for (const genre of Object.values(GENRES)) {
        const i = lignes.findLastIndex((l) => new RegExp(`^${genre}\\s+\\d+$`, "i").test(l.trim()));
        if (i >= 0 && Number.isInteger(actuels?.[genre])) {
            lignes[i] = `${genre} ${actuels[genre]}`;
        }
    }
    return lignes;
}

function lignesChangees(rec, nom) {
    const avant = new Set(lignesDe(rec, nom));
    const apres = rec.familles[nom];
    if (nom !== "feature") {
        return apres.filter((l) => !avant.has(l));
    }
    const marche = (lignes) => new Set([...lignes].filter((l) => !l.startsWith("feature -")));
    const [a, b] = [marche(avant), marche(apres)];
    return [
        ...[...a].filter((l) => !b.has(l)).map((l) => l.replace("feature ", "feature -")),
        ...[...b].filter((l) => !a.has(l)),
    ];
}

function diffEnPlace(rec) {
    const reste = { ...rec.lignes };
    const familles = Object.keys(rec.familles ?? {});
    const out = [];
    let section = "";
    for (const l of rec.cli["diff all"]) {
        const t = ligneCompacte(l);
        const nom = mot(t);
        if (PROFIL.test(t)) {
            section = t.toLowerCase();
        }
        if (familles.includes(nom)) {
            const encore = rec.familles[nom].includes(t) && (nom !== "feature" || t.startsWith("feature -") === false);
            if (encore) {
                out.push(l);
            }
            continue;
        }
        const m = t.match(SET);
        const cle = m && `${section}|${m[1].toLowerCase()}`;
        if (cle && reste[cle] !== undefined) {
            out.push(`set ${m[1]} = ${reste[cle]}`);
            delete reste[cle];
            continue;
        }
        out.push(l);
    }
    for (const [cle, v] of Object.entries(reste)) {
        const [contexte, nom] = cle.split("|");
        const at = contexte ? out.findIndex((l) => ligneCompacte(l).toLowerCase() === contexte) + 1 : placeFamille(out);
        out.splice(at < 0 ? out.length : at, 0, `set ${nom} = ${v}`);
    }
    const at = placeFamille(out);
    out.splice(at < 0 ? out.length : at, 0, ...familles.flatMap((n) => lignesChangees(rec, n)));
    return profilsEnPlace(rec, out);
}

// Réponse de « get » pour ces réglages, avec les plages : le bloc de chacun dans le « get » complet de la récolte
function blocsGet(rec, texte) {
    const out = [];
    let garde = false;
    for (const l of rec.cli.get ?? []) {
        const m = String(l).match(/^(\w+)\s*=/);
        garde = m ? m[1].toLowerCase().includes(texte) : garde;
        if (garde) {
            out.push(l);
        }
    }
    return out;
}

// « get texte » : les réglages dont le nom contient ce texte, comme le firmware
function getEnPlace(rec, commande) {
    const texte = commande.replace(/^get\s*/i, "").toLowerCase();
    const recoltees = valeursRecoltees(rec);
    const valeur = (nom) => valeurEnPlace(rec, nom, recoltees);
    const lues = Object.hasOwn(rec.cli, commande) ? rec.cli[commande] : blocsGet(rec, texte);
    if (lues.length) {
        const copie = { cli: { x: [...lues] } };
        for (const l of lues) {
            const m = String(l).match(/^(\w+)\s*=\s*(.*)$/);
            const v = m && valeur(m[1].toLowerCase());
            if (m && v !== undefined && v !== m[2].trim()) {
                applyCliSet(copie, `set ${m[1]} = ${v}`);
            }
        }
        return copie.cli.x;
    }
    const noms = [...new Set(Object.keys(recoltees).map((k) => k.split("|")[1]))].filter((n) => n.includes(texte));
    return noms.length ? noms.filter((n) => valeur(n) !== undefined).flatMap((n) => [`${n} = ${valeur(n)}`, ""]) : null;
}

/** Réponse du CLI à une lecture, changements préparés compris ; null si la récolte ne permet pas de répondre. */
export function lireCli(rec, commande) {
    const c = ligneCompacte(commande);
    const bas = c.toLowerCase();
    if (bas === "dump all" && rec.cli?.["dump all"]) {
        return dumpEnPlace(rec);
    }
    if (bas === "diff all" && rec.cli?.["diff all"]) {
        return diffEnPlace(rec);
    }
    if (/^get\b/.test(bas) && rec.cli?.["dump all"]) {
        return getEnPlace(rec, c);
    }
    if (rec.familles?.[bas]) {
        return bas === "feature" ? null : rec.familles[bas];
    }
    return Object.hasOwn(rec.cli ?? {}, c) ? rec.cli[c] : null;
}

// --- envoi ---

/**
 * Un onglet renvoie toute sa page. Une valeur tapée au CLI qu'il ne pouvait pas montrer (réglage écarté ou inconnu, famille
 * pas confirmée) y est encore l'ancienne : sa commande est déplacée après l'écriture, pour rester la valeur finale.
 * lecturesDe(write) : clés des lectures que change une écriture d'onglet. Rend les commandes déplacées.
 */
export function rejouerApresOnglets(rec, names, lecturesDe) {
    const ecritures = rec.writes ?? [];
    const { scope } = profileSections(rec);
    const deplacees = [];
    const reste = [];
    const actifs = { ...harvestedProfiles(rec) };
    ecritures.forEach((w, i) => {
        const c = ligneCompacte(w.cli ?? "");
        const p = c.match(PROFIL);
        if (p) {
            actifs[p[1].toLowerCase()] = Number(p[2]);
        }
        const suivantes = ecritures.slice(i + 1).filter((x) => x.cli === undefined);
        if (w.cli === undefined || p || !suivantes.length || !estCachee(rec, names, c, suivantes, lecturesDe)) {
            reste.push(w);
            return;
        }
        const genre = scope[c.match(SET)?.[1].toLowerCase()];
        deplacees.push({ w, profil: genre ? [genre, actifs[genre]] : null });
    });
    if (!deplacees.length) {
        return [];
    }
    const fin = currentProfiles(rec);
    for (const { w, profil } of deplacees) {
        const ailleurs = profil && fin?.[profil[0]] !== profil[1];
        reste.push(
            ...(ailleurs ? [{ cli: `${profil[0]} ${profil[1]}` }] : []),
            w,
            ...(ailleurs ? [{ cli: `${profil[0]} ${fin[profil[0]]}` }] : []),
        );
    }
    rec.writes = reste;
    return deplacees.map(({ w }) => w.cli);
}

function estCachee(rec, names, c, suivantes, lecturesDe) {
    const nom = c.match(SET)?.[1].toLowerCase();
    const touche = (lectures) => {
        const cles = lectures.map((l) => cleDe(l, names).split(":")[0]);
        return suivantes.some((w) => lecturesDe(w).some((k) => cles.includes(k.split(":")[0])));
    };
    if (nom) {
        const v = visibilite(nom);
        return v === "inconnu" || (v === "visible" && !accorde(rec, nom) && touche(placesDe(nom).map((p) => p.l)));
    }
    const f = familleDe(c);
    return Boolean(f) && !famillesSures(rec).includes(f) && touche(famille(f, lignesDe(rec, f)).lectures);
}

/** Remet la carte comme à la récolte (ou après le dernier envoi réussi), sans aucun changement préparé. */
export function retourRecolte(rec) {
    if (rec.mspAvant) {
        rec.msp = rec.mspAvant;
        if (rec.profilsAvant) {
            rec.profils = rec.profilsAvant;
        }
    }
    for (const k of ["mspAvant", "profilsAvant", "lignes", "familles", "notReread"]) {
        delete rec[k];
    }
    Object.assign(rec, structuredClone(rec.dejaEnvoye ?? {}));
    rec.writes = [];
}

/** Après un envoi relu : les valeurs préparées sont celles de la vraie carte, les prochains changements en partent. */
export function nouveauDepart(rec) {
    const { lignes = {}, familles = {} } = rec;
    rec.dejaEnvoye = structuredClone({ lignes, familles });
    delete rec.mspAvant;
    delete rec.profilsAvant;
    rec.writes = [];
}
