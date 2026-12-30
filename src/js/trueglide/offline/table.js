// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : la même valeur dans le CLI et dans les onglets de la carte hors ligne. table_msp.json (produite par
// scripts/table-msp/generer.cjs sur le firmware simulé) dit où chaque réglage du CLI se lit dans les réponses MSP.
// Elle est contrôlée sur la carte récoltée elle-même, dont le « dump all » et les réponses MSP disent la même chose :
// un réglage qui ne correspond pas est écarté (« ecartes »), le reste sert dans les deux sens.

import TABLE from "./table_msp.json";
import { hex } from "./frames.js";

const OCTETS = { u8: 1, i8: 1, u16: 2, i16: 2, u32: 4 };

// Codages que la mesure ne peut pas déduire (noms, listes de nombres, état lu seulement après un redémarrage) ; chacun
// est contrôlé contre le firmware simulé par scripts/table-msp/controler.cjs.
const texte = (type) => [{ l: `MSP2_GET_TEXT:${type}`, t: "texte" }];
const A_LA_MAIN = {
    pilot_name: texte("01"),
    craft_name: [...texte("02"), { l: "MSP_NAME", t: "nom" }],
    profile_name: texte("03"),
    rateprofile_name: texte("04"),
    battery_profile_name: texte("0b"),
    rpm_filter_weights: [{ l: "MSP_FILTER_CONFIG", o: 53, t: "octets", n: 3 }],
    motor_output_reordering: [{ l: "MSP2_MOTOR_OUTPUT_REORDERING", o: 1, t: "octets", n: 8 }],
    osd_stat_bitmask: [{ l: "MSP_OSD_CONFIG", t: "stats" }],
    dshot_bidir: [{ l: "MSP_MOTOR_CONFIG", o: 8, n: 1, m: 1, v: { OFF: 0, ON: 1 } }],
};
// change ce que la carte répond pour le nom du drone, sans être lu lui-même
const SANS_LECTURE = new Set(["osd_craftname_msgs"]);
const VISIBLES = Object.fromEntries(
    Object.entries({ ...TABLE.visibles, ...A_LA_MAIN }).filter(([n]) => !SANS_LECTURE.has(n)),
);
const INVISIBLES = new Set([...TABLE.invisibles, ...SANS_LECTURE]);

export const API_MESUREE = TABLE.api;

/** « visible » (lu dans un onglet), « invisible » (aucun onglet ne le lit), « inconnu » (absent du firmware mesuré). */
export function visibilite(nom) {
    if (Object.hasOwn(VISIBLES, nom)) {
        return "visible";
    }
    return INVISIBLES.has(nom) ? "invisible" : "inconnu";
}

export const reglagesVisibles = () => Object.keys(VISIBLES);
/** Plage [min, max] ou liste de noms permis, connues pour le firmware mesuré seulement ; undefined sinon. */
export const plageMesuree = (nom) => TABLE.plages?.[nom];
// une place arrondie (dixième) ou tronquée ne redonne pas la valeur
export const lisible = (place) => !place.f || place.f === "airmode";
export const placesDe = (nom) => (Object.hasOwn(VISIBLES, nom) ? VISIBLES[nom] : []);

// clé « code:paramètres » d'une lecture de la table
export function cleDe(lecture, names) {
    const [nom, param = ""] = lecture.split(":");
    return `${names[nom]}:${param}`;
}

// MSP_OSD_CONFIG : positions des éléments à partir de l'octet 10, puis l'état des statistiques, puis le reste : la place
// du reste dépend du nombre d'éléments et de statistiques, qui change d'une version à l'autre.
const OSD_ELEMENTS = 10;
export const osdNombres = (b) => {
    const elements = b[7] ?? 0;
    return { elements, stats: b[OSD_ELEMENTS + 2 * elements] ?? 0 };
};
function octetDe(place, b) {
    if (place.l !== "MSP_OSD_CONFIG" || place.o < OSD_ELEMENTS) {
        return place.o;
    }
    const ici = osdNombres(b);
    const finElements = OSD_ELEMENTS + 2 * TABLE.osd.elements;
    if (place.o < finElements) {
        return place.o < OSD_ELEMENTS + 2 * ici.elements ? place.o : -1;
    }
    return place.o + 2 * (ici.elements - TABLE.osd.elements) + (ici.stats - TABLE.osd.stats);
}

const nombre = (b, o, n) => {
    let v = 0;
    for (let i = n - 1; i >= 0; i--) {
        v = v * 256 + b[o + i];
    }
    return v;
};
const poser = (b, o, n, v) => {
    let x = v;
    for (let i = 0; i < n; i++) {
        b[o + i] = x % 256;
        x = Math.floor(x / 256);
    }
};
const ascii = (b) => String.fromCharCode(...b);
const vide = (t) => (t === "" ? "-" : t);

/** Valeur du CLI lue à cette place, ou null (hors de la réponse, ou valeur que la liste ne connaît pas). */
export function lirePlace(place, b) {
    if (place.t === "texte") {
        return b.length >= 2 ? vide(ascii(b.slice(2, 2 + b[1]))) : null;
    }
    if (place.t === "nom") {
        return vide(ascii(b));
    }
    if (place.t === "stats") {
        const { elements, stats } = osdNombres(b);
        const debut = OSD_ELEMENTS + 2 * elements + 1;
        if (b.length < debut + stats) {
            return null;
        }
        let v = 0;
        for (let i = 0; i < stats; i++) {
            v += b[debut + i] ? 2 ** i : 0;
        }
        return String(v);
    }
    const o = octetDe(place, b);
    const n = place.t === "octets" ? place.n : place.v ? place.n : OCTETS[place.t];
    if (o < 0 || o + n > b.length) {
        return null;
    }
    if (place.t === "octets") {
        return [...b.slice(o, o + n)].join(",");
    }
    const brut = nombre(b, o, n);
    if (place.v) {
        const bits = (brut & place.m) >>> 0;
        return Object.keys(place.v).find((nom) => place.v[nom] === bits) ?? null;
    }
    const signe = place.t.startsWith("i") && brut >= 2 ** (8 * n - 1) ? brut - 2 ** (8 * n) : brut;
    if (place.f === "airmode") {
        return String((signe - 1000) / 10);
    }
    return place.f ? null : String(signe);
}

const bonneListe = (place, valeur) => {
    const liste = valeur.split(",").map((x) => x.trim());
    return liste.length === place.n && liste.every((x) => /^\d+$/.test(x) && Number(x) < 256);
};
/** Suite de nombres incomplète : le firmware la refuse, ou met des zéros à la fin selon sa version. */
export const suiteFausse = (nom, valeur) =>
    placesDe(nom).some((place) => place.t === "octets" && !bonneListe(place, valeur));

/** Écrit la valeur du CLI à cette place ; rend les nouveaux octets, ou null si elle ne peut pas y aller. */
export function ecrirePlace(place, b, valeur) {
    const v = valeur === "-" ? "" : valeur;
    if (place.t === "texte") {
        return Uint8Array.from([b[0], v.length, ...Array.from(v, (c) => c.charCodeAt(0) & 0xff)]);
    }
    if (place.t === "nom") {
        return Uint8Array.from(Array.from(v, (c) => c.charCodeAt(0) & 0xff));
    }
    const out = Uint8Array.from(b);
    if (place.t === "stats") {
        const { elements, stats } = osdNombres(b);
        const debut = OSD_ELEMENTS + 2 * elements + 1;
        for (let i = 0; i < stats; i++) {
            out[debut + i] = Math.floor(Number(valeur) / 2 ** i) % 2;
        }
        return Number.isInteger(Number(valeur)) ? out : null;
    }
    const o = octetDe(place, b);
    if (place.t === "octets") {
        const liste = valeur.split(",").map((x) => Number(x.trim()));
        if (o < 0 || o + place.n > b.length || !bonneListe(place, valeur)) {
            return null;
        }
        out.set(liste, o);
        return out;
    }
    const n = place.v ? place.n : OCTETS[place.t];
    if (o < 0 || o + n > b.length) {
        return null;
    }
    if (place.v) {
        const nom = Object.keys(place.v).find((x) => x.toLowerCase() === valeur.toLowerCase());
        if (nom === undefined) {
            return null;
        }
        poser(out, o, n, ((nombre(b, o, n) & ~place.m) >>> 0) + place.v[nom]);
        return out;
    }
    if (!/^-?\d+$/.test(valeur)) {
        return null;
    }
    let brut = Number(valeur);
    if (place.f === "dixieme") {
        brut = Math.floor((brut + 5) / 10);
    } else if (place.f === "airmode") {
        brut = 1000 + 10 * brut;
    } else if (place.f === "bas") {
        brut %= 2 ** (8 * n);
    }
    poser(out, o, n, brut < 0 ? brut + 2 ** (8 * n) : brut);
    return out;
}

/** La valeur du CLI et la lecture disent-elles la même chose, à toutes les places de ce réglage ? */
export function memeValeur(nom, valeur, lire) {
    return placesDe(nom).every((place) => {
        const b = lire(place.l);
        if (!b) {
            return false;
        }
        const ecrit = ecrirePlace(place, b, valeur);
        return ecrit !== null && hex(ecrit) === hex(b);
    });
}
