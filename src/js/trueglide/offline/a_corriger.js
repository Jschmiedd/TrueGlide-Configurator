// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : liste « À corriger » d'une carte hors ligne : les réglages demandés que la carte n'a pas gardés. Elle est
// rangée dans la carte hors ligne (rec.aCorriger), donc aussi dans son fichier et après un rechargement de la page.

import { dire, origineDe, redire } from "./textes.js";
import { nomsDesFonctions } from "./familles.js";
import { fromHex } from "./frames.js";
import { cleCommande, nomAffiche } from "./lignes.js";
import { applyWrite } from "./writes.js";
import { checkTabReread, describeTabChanges, readKeysOf } from "./tab_reread.js";

// Réglages du lien radio : perdus, le drone peut ne plus répondre à l'émetteur
const RADIO =
    /(^|[\s:])(serial|map|rxfail|rxrange)\b|serialrx|receiver|rx_spi|crsf|expresslrs|elrs|sbus|spektrum|\bRX_|SERIAL_CONFIG|RX_CONFIG|RX_MAP/i;

/**
 * Un réglage à corriger. cle : le même réglage corrigé ou refusé de nouveau remplace la ligne ; page (facultatif) : clé de
 * l'écriture d'onglet qui le portait, la ligne part aussi quand cette écriture est acceptée.
 */
export function ligneACorriger({ cle, page, onglet = "", reglage, valeur = "", raison = "" }) {
    const ligne = { cle: String(cle).toLowerCase(), onglet, reglage, valeur: String(valeur), raison };
    return page ? { ...ligne, page } : ligne;
}

/** La même, pour une commande du CLI et son profil : « p_roll (profile 1) = 60 ». */
export function commandeACorriger(commande, contexte, suite = {}) {
    return ligneACorriger({
        cle: cleCommande(commande, contexte),
        reglage: nomAffiche(commande, contexte),
        valeur: commande.match(/^set\s+\w+\s*=\s*(.*)$/i)?.[1] ?? "",
        ...suite,
    });
}

/** « LECTURE : champ avant → après » (describeTabChanges), en morceaux ; le texte entier est dans champ s'il est autre. */
export function champLu(texte) {
    const m = texte.match(/^(\S+) : (.*?) (\S+) → (.*)$/);
    return {
        champ: m?.[2] ?? texte,
        reglage: m ? dire("tfHlPair", m[1], m[2]) : texte,
        avant: m?.[3],
        valeur: m?.[4] ?? "",
    };
}

/** Le champ dans une clé : le même dans toutes les langues (« octet 3 »). */
export function cleChamp(champ) {
    const o = origineDe(champ);
    return o?.cle === "tfHlByte" ? `octet ${o.args[0]}` : champ;
}

export const estRadio = (l) => RADIO.test(`${l.cle} ${l.reglage}`);

export function listeACorriger(rec) {
    return Array.isArray(rec?.aCorriger) ? rec.aCorriger : [];
}

// D'où viennent les textes d'une ligne, gardé avec elle : elle est redite dans la langue du logiciel, même si la carte a été
// préparée dans une autre
function avecOrigines(l) {
    const textes = ["onglet", "reglage", "raison"].map((k) => [k, origineDe(l[k])]).filter(([, o]) => o);
    return textes.length ? { ...l, origines: Object.fromEntries(textes) } : l;
}

export function ajouterACorriger(rec, lignes) {
    const cles = new Set(lignes.map((l) => l.cle));
    rec.aCorriger = [...listeACorriger(rec).filter((l) => !cles.has(l.cle)), ...lignes.map(avecOrigines)];
}

/** Retire les lignes dont la clé remplit la condition ; rend leur nombre. */
export function retirerACorriger(rec, condition) {
    const avant = listeACorriger(rec);
    const reste = avant.filter((l) => !condition(l.cle, l.page));
    if (reste.length) {
        rec.aCorriger = reste;
    } else {
        delete rec.aCorriger;
    }
    return avant.length - reste.length;
}

function texte(l) {
    const [onglet, reglage, raison] = ["onglet", "reglage", "raison"].map((k) => redire(l.origines?.[k], l[k]));
    return [onglet, `${reglage}${l.valeur ? ` = ${l.valeur}` : ""}`, raison].filter(Boolean).join(" : ");
}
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
const RAISONS = { GPS: "tfHlGpsNoPort" };
const fonctionsDe = (b) => nomsDesFonctions((b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0);
const ligneFonction = (cle, nom, valeur, raison) =>
    ligneACorriger({ cle: `msp:${cle}:${nom}`, reglage: dire("tfHlFeature", nom), valeur, raison });
const fonctionCoupee = (cle, nom) =>
    ligneFonction(
        cle,
        nom,
        "ON",
        RAISONS[nom] ? dire("tfHlFeatureCutWhy", dire(RAISONS[nom])) : dire("tfHlFeatureCut"),
    );

function fonctionsPasGardees(cle, voulu, lu) {
    const [demandees, gardees] = [fonctionsDe(voulu), fonctionsDe(lu)];
    return [
        ...demandees.filter((n) => !gardees.includes(n)).map((n) => fonctionCoupee(cle, n)),
        ...gardees
            .filter((n) => !demandees.includes(n))
            .map((n) => ligneFonction(cle, n, "OFF", dire("tfHlFeatureBack"))),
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
            const { champ, reglage, avant, valeur } = champLu(t);
            lignes.push(
                ligneACorriger({
                    cle: `msp:${k}:${cleChamp(champ)}`,
                    reglage,
                    valeur,
                    raison: dire("tfHlKept", avant ?? dire("tfHlOtherValue")),
                }),
            );
        }
    }
    return { lignes, cles: Object.keys(attendues) };
}
