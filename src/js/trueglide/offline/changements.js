// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : ce que la préparation d'une carte récoltée change, réglage par réglage, et ce qu'une écriture refusée a perdu.

import { lignesDe, valeursRecoltees } from "./accord.js";
import { cleReglage } from "./lignes.js";
import { currentProfiles, harvestedProfiles } from "./profiles.js";

/** Un réglage et son profil : « profile 1|set p_roll ». */
export const cleDe = (contexte, cli) => `${contexte}|${cleReglage(cli)}`;

// --- carte récoltée : ce que les écritures changent, d'après get et dump ---

/** [{ contexte, cle, avant, apres }], avant et apres en lignes du CLI ; profil : changement de profil actif. */
export function changementsRecoltes(rec) {
    const recoltees = valeursRecoltees(rec);
    const deja = rec.dejaEnvoye ?? {};
    const out = [];
    for (const cle of new Set([...Object.keys(rec.lignes ?? {}), ...Object.keys(deja.lignes ?? {})])) {
        const [contexte, nom] = cle.split("|");
        const avant = deja.lignes?.[cle] ?? recoltees[cle];
        const apres = rec.lignes?.[cle] ?? recoltees[cle];
        if (avant !== apres) {
            const [a, b] = [avant === undefined ? undefined : `set ${nom} = ${avant}`, `set ${nom} = ${apres}`];
            out.push({ contexte, cle: cleDe(contexte, b), avant: a, apres: b });
        }
    }
    for (const nom of new Set([...Object.keys(rec.familles ?? {}), ...Object.keys(deja.familles ?? {})])) {
        const parCle = (lignes) => new Map(lignes.map((l) => [cleDe("", l), l]));
        const avant = parCle(deja.familles?.[nom] ?? lignesDe(rec, nom));
        for (const [cle, apres] of parCle(rec.familles?.[nom] ?? lignesDe(rec, nom))) {
            if (avant.get(cle) !== apres) {
                out.push({ contexte: "", cle, avant: avant.get(cle), apres });
            }
        }
    }
    return [...out, ...profilsChanges(rec)];
}

/** Profils actifs changés par la préparation, même forme que changementsRecoltes(). */
export function profilsChanges(rec) {
    const [actifs, fin] = [harvestedProfiles(rec) ?? {}, currentProfiles(rec) ?? {}];
    return Object.keys(fin)
        .filter((genre) => fin[genre] !== actifs[genre])
        .map((genre) => {
            const [avant, apres] = [`${genre} ${actifs[genre]}`, `${genre} ${fin[genre]}`];
            return { contexte: "", cle: `profil actif ${genre}`, avant, apres, profil: genre };
        });
}

/**
 * Réglages voulus que la préparation n'a plus : [{ contexte, commande }], commande avec la valeur voulue. avant, apres :
 * changementsRecoltes() avant et après la mise de côté d'une écriture.
 */
export function reglagesPerdus(avant, apres) {
    const [voulus, restes] = [avant, apres].map((l) => new Map(l.filter((c) => !c.profil).map((c) => [c.cle, c])));
    return [
        ...[...voulus.values()].map((c) => ({ ...c, commande: c.apres })),
        // remis comme à la récolte par l'écriture perdue : une commande d'avant elle repartirait
        ...[...restes.values()].filter((c) => !voulus.has(c.cle)).map((c) => ({ ...c, commande: c.avant })),
    ]
        .filter(({ cle, commande }) => {
            const reste = restes.get(cle);
            return commande !== undefined && commande !== reste?.apres;
        })
        .map(({ contexte, commande }) => ({ contexte, commande }));
}
