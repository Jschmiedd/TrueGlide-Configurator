// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide (01/01/2027) : textes du mode hors ligne, dans la langue du logiciel (locales/<langue>/messages.json).

import { i18n } from "../../localization";

// D'où vient chaque texte rendu : un texte gardé dans la carte hors ligne (« À corriger ») est redit dans la langue du moment
const MAX_ORIGINES = 1000;
const origines = new Map();

/** Texte de cette clé ; args : $1, $2… tels quels (ni échappés, ni cherchés comme clés). */
export function dire(cle, ...args) {
    const valeurs = Object.fromEntries(args.map((a, i) => [i + 1, String(a)]));
    const options = args.length ? [{ ...valeurs, interpolation: { escapeValue: false } }] : [];
    const texte = i18n.getMessage(cle, ...options) || cle;
    origines.delete(texte);
    origines.set(texte, { cle, args: args.map(String) });
    if (origines.size > MAX_ORIGINES) {
        origines.delete(origines.keys().next().value);
    }
    return texte;
}

/** { cle, args } d'un texte rendu par dire(), à garder à côté de lui ; undefined pour un autre texte (réponse de la carte). */
export function origineDe(texte) {
    const o = origines.get(texte);
    return o && { cle: o.cle, args: o.args.map((a) => origineDe(a) ?? a) };
}

/** Le même texte dans la langue du moment ; origine absente (carte gardée par une version d'avant) : le texte gardé. */
export function redire(origine, texte) {
    if (typeof origine === "string") {
        return origine;
    }
    if (typeof origine?.cle !== "string" || !Array.isArray(origine.args)) {
        return texte;
    }
    const dit = dire(origine.cle, ...origine.args.map((a) => redire(a, "")));
    return dit === origine.cle ? texte : dit;
}
