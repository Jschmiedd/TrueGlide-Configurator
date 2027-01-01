// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide (01/01/2027) : lecture d'un nombre tapé. La virgule et le point sont la décimale dans toutes les langues (avant :
// « 3,6 » tapé en anglais devenait 36, et « 3.6 » tapé en français aussi). Même règle dans studio/js/nombres.js.

const ESPACES = /[\s\u00A0\u202F'’]/g;
// un seul séparateur : la décimale ; des milliers, puis l'autre séparateur : « 1,234.5 » ou « 1.234,5 »
const SIMPLE = /^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/;
const MILLIERS = /^[+-]?\d{1,3}(?:(,)\d{3}(?:,\d{3})*\.\d+|(\.)\d{3}(?:\.\d{3})*,\d+)$/;
// « 1,234 » dans une case de nombres entiers : 1234 ou 1,234 ?
const DOUTEUX = /^[+-]?\d{1,3}[.,]\d{3}$/;

const net = (texte: string) => texte.replaceAll(ESPACES, "").replace("−", "-");

/** Le nombre écrit, ou null s'il n'est pas compris. */
export function lireNombre(texte: string): number | null {
    const t = net(texte);
    const milliers = MILLIERS.exec(t);
    const sansMilliers = milliers ? t.replaceAll(milliers[1] ?? milliers[2], "") : t;
    return SIMPLE.test(sansMilliers) ? Number(sansMilliers.replace(",", ".")) : null;
}

/** Vrai si ce texte a des chiffres d'une autre écriture (arabe, persan…) : laissé à la case d'origine. */
export const autresChiffres = (texte: string): boolean => /\p{Nd}/u.test(texte.replaceAll(/\d/g, ""));

export interface Case {
    /** texte de la valeur en place */
    affiche: string;
    min: number | null;
    max: number | null;
    /** la case ne prend que des nombres entiers */
    entier: boolean;
    ecrire: (n: number) => string;
}

/** Saisie contrôlée : le nombre, ou le message qui dit pourquoi l'ancienne valeur reste. */
export function jugerNombre(texte: string, c: Case): { n: number } | { cle: string; args: string[] } {
    const n = lireNombre(texte);
    if (c.entier && DOUTEUX.test(net(texte))) {
        return { cle: "tfNumberAmbiguous", args: [texte, c.affiche, net(texte).replace(/[.,]/, "")] };
    }
    if (n === null) {
        return { cle: "tfNumberNotRead", args: [texte, c.affiche] };
    }
    if ((c.min === null || n >= c.min) && (c.max === null || n <= c.max)) {
        return { n };
    }
    const [min, max] = [c.min, c.max].map((x) => (x === null ? "" : c.ecrire(x)));
    const cle = c.min === null ? "tfNumberTooBig" : c.max === null ? "tfNumberTooSmall" : "tfNumberOutOfLimits";
    return { cle, args: [texte, c.affiche, min, max] };
}
