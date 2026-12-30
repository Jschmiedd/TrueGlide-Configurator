// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : liste « À corriger » d'une carte hors ligne : les réglages demandés que la carte n'a pas gardés. Elle est
// rangée dans la carte hors ligne (rec.aCorriger), donc aussi dans son fichier et après un rechargement de la page.

import { nomsDesFonctions } from "./familles.js";
import { fromHex } from "./frames.js";
import { applyWrite } from "./writes.js";
import { checkTabReread, describeTabChanges, readKeysOf } from "./tab_reread.js";

// Réglages du lien radio : perdus, le drone peut ne plus répondre à l'émetteur
const RADIO =
    /(^|[\s:])(serial|map|rxfail|rxrange)\b|serialrx|receiver|rx_spi|crsf|expresslrs|elrs|sbus|spektrum|\bRX_|SERIAL_CONFIG|RX_CONFIG|RX_MAP/i;

/** Un réglage à corriger. cle : le même réglage corrigé ou refusé de nouveau remplace la ligne. */
export function ligneACorriger({ cle, onglet = "", reglage, valeur = "", raison = "" }) {
    return { cle: String(cle).toLowerCase(), onglet, reglage, valeur: String(valeur), raison };
}

export const estRadio = (l) => RADIO.test(`${l.cle} ${l.reglage}`);

export function listeACorriger(rec) {
    return Array.isArray(rec?.aCorriger) ? rec.aCorriger : [];
}

export function ajouterACorriger(rec, lignes) {
    const cles = new Set(lignes.map((l) => l.cle));
    rec.aCorriger = [...listeACorriger(rec).filter((l) => !cles.has(l.cle)), ...lignes];
}

/** Retire les lignes dont la clé remplit la condition ; rend leur nombre. */
export function retirerACorriger(rec, condition) {
    const avant = listeACorriger(rec);
    const reste = avant.filter((l) => !condition(l.cle));
    if (reste.length) {
        rec.aCorriger = reste;
    } else {
        delete rec.aCorriger;
    }
    return avant.length - reste.length;
}

const texte = (l) =>
    [l.onglet, `${l.reglage}${l.valeur ? ` = ${l.valeur}` : ""}`, l.raison].filter(Boolean).join(" : ");
export const lignesLisibles = (lignes) => lignes.map((l) => `• ${texte(l)}`);

// Ce qu'un « Enregistrer » d'onglet a demandé : lectures attendues après ses écritures { clé: hex }, d'après les
// lectures faites par l'onglet (msp) et les écritures dans l'ordre.
export function lecturesAttendues(ecritures, msp, names) {
    const fake = { msp: structuredClone(msp) };
    const cles = new Set();
    for (const e of ecritures) {
        const ses = readKeysOf(e.code, e.payload, names, fake.msp);
        if (applyWrite(fake, names, e.code, e.payload)) {
            for (const k of ses.filter((x) => x in fake.msp)) {
                cles.add(k);
            }
        }
    }
    return Object.fromEntries([...cles].map((k) => [k, fake.msp[k]]));
}

// raison connue (src/main/config/config.c, validateAndFixConfig) ; les autres : la carte ne la dit pas
const RAISONS = { GPS: "aucun port série n'est réglé pour elle (onglet Ports)" };
const fonctionsDe = (b) => nomsDesFonctions((b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0);
const ligneFonction = (cle, nom, valeur, raison) =>
    ligneACorriger({ cle: `msp:${cle}:${nom}`, reglage: `fonction ${nom}`, valeur, raison });
const fonctionCoupee = (cle, nom) =>
    ligneFonction(cle, nom, "ON", `la carte l'a coupée en enregistrant${RAISONS[nom] ? ` : ${RAISONS[nom]}` : ""}`);

function fonctionsPasGardees(cle, voulu, lu) {
    const [demandees, gardees] = [fonctionsDe(voulu), fonctionsDe(lu)];
    return [
        ...demandees.filter((n) => !gardees.includes(n)).map((n) => fonctionCoupee(cle, n)),
        ...gardees
            .filter((n) => !demandees.includes(n))
            .map((n) => ligneFonction(cle, n, "OFF", "la carte l'a remise en marche en enregistrant")),
    ];
}

/**
 * Après l'enregistrement d'un envoi : fonctions demandées que le firmware coupe pour une raison connue (GPS sans port
 * série). voulu, lu : MSP_FEATURE_CONFIG en hex (voulu null : aucun onglet) ; commandes : lignes du CLI envoyées.
 * Rend { lignes, seules } (seules : aucune autre fonction ne diffère de voulu).
 */
export function fonctionsCoupees(cle, voulu, lu, commandes = []) {
    const gardees = fonctionsDe(fromHex(lu));
    const demandees = voulu ? fonctionsDe(fromHex(voulu)) : [];
    const parCli = (nom) =>
        /^feature\s+\w/i.test(commandes.findLast((c) => new RegExp(`^feature\\s+-?${nom}$`, "i").test(c.trim())) ?? "");
    const lignes = Object.keys(RAISONS)
        .filter((nom) => !gardees.includes(nom) && (demandees.includes(nom) || parCli(nom)))
        .map((nom) => fonctionCoupee(cle, nom));
    const autres = voulu ? fonctionsPasGardees(cle, fromHex(voulu), fromHex(lu)) : [];
    return { lignes, seules: autres.every((a) => lignes.some((l) => l.cle === a.cle)) };
}

/**
 * Écarts entre les lectures attendues et celles de la carte après son enregistrement : { lignes, cles } (cles : toutes
 * les lectures comparées). decode : MSPHelper.decodeIsolated.
 */
export async function ecartsApresEnregistrement(attendues, lues, names, decode) {
    const read = async (code, param) => lues[`${code}:${param}`] ?? null;
    const lignes = [];
    for (const [k, voulu] of Object.entries(attendues)) {
        const { mismatches } = await checkTabReread({ [k]: voulu }, names, read);
        if (!mismatches.length) {
            continue;
        }
        if (Number(k.split(":")[0]) === names.MSP_FEATURE_CONFIG && lues[k]) {
            lignes.push(...fonctionsPasGardees(k, fromHex(voulu), fromHex(lues[k])));
            continue;
        }
        // « lecture : champ gardé → demandé »
        for (const t of describeTabChanges({ expected: { [k]: voulu }, before: { [k]: lues[k] } }, names, decode)) {
            const m = t.match(/^(\S+) : (.*?) (\S+) → (.*)$/);
            lignes.push(
                ligneACorriger({
                    cle: `msp:${k}:${m?.[2] ?? t}`,
                    reglage: m ? `${m[1]} ${m[2]}` : t,
                    valeur: m?.[4] ?? "",
                    raison: `la carte a gardé ${m?.[3] ?? "une autre valeur"} en enregistrant`,
                }),
            );
        }
    }
    return { lignes, cles: Object.keys(attendues) };
}
