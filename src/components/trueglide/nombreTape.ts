// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide (01/01/2027) : lecture d'un nombre tapé. La virgule et le point sont la décimale dans toutes les langues (avant :
// « 3,6 » tapé en anglais devenait 36, et « 3.6 » tapé en français aussi).

const ESPACES = /[\s\u00A0\u202F'’]/g;
// un seul séparateur : la décimale ; des milliers, puis l'autre séparateur : « 1,234.5 » ou « 1.234,5 »
const SIMPLE = /^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/;
const MILLIERS = /^[+-]?\d{1,3}(?:(,)\d{3}(?:,\d{3})*\.\d+|(\.)\d{3}(?:\.\d{3})*,\d+)$/;

/** Le nombre écrit, ou null s'il n'est pas compris. */
export function lireNombre(texte: string): number | null {
    const t = texte.replaceAll(ESPACES, "").replace("−", "-");
    const milliers = MILLIERS.exec(t);
    const net = milliers ? t.replaceAll(milliers[1] ?? milliers[2], "") : t;
    return SIMPLE.test(net) ? Number(net.replace(",", ".")) : null;
}

/** Vrai si ce texte a des chiffres d'une autre écriture (arabe, persan…) : laissé à la case d'origine. */
export const autresChiffres = (texte: string): boolean =>
    /[^\x00-\x7F]/.test(texte) && /\p{Nd}/u.test(texte.replaceAll(/\d/g, ""));
