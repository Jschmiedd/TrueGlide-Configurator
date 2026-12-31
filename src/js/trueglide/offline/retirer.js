// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : changements préparés d'une carte hors ligne, ligne par ligne, et retrait d'une ligne (par le pilote, ou parce
// que la vraie carte l'a refusée). Une ligne « profile N » ne se retire pas seule : les réglages qui la suivent iraient dans
// un autre profil.

import { refairePreparation } from "./board.js";
import { estProfil, profilsInutiles } from "./lignes.js";
import { harvestedProfiles, profileSections } from "./profiles.js";
import { lignesSimulees } from "./store.js";

const GENRES = ["profile", "rateprofile", "battery_profile"];
const genreDe = (cli) => cli.trim().split(/\s+/)[0].toLowerCase();

// Écritures de la carte récoltée : profil de chacune, et genres de profil dont elle a besoin
function ecrituresSituees(rec) {
    const { scope } = profileSections(rec);
    const actifs = { ...harvestedProfiles(rec) };
    return (rec?.writes ?? []).map((w) => {
        if (w.cli !== undefined && estProfil(w.cli)) {
            actifs[genreDe(w.cli)] = Number(w.cli.trim().split(/\s+/)[1]);
            return { cli: w.cli, contexte: "", besoins: [] };
        }
        const genre = scope[w.cli?.match(/^set\s+(\w+)/i)?.[1].toLowerCase()];
        return {
            cli: w.cli,
            code: w.code,
            contexte: genre && Number.isInteger(actifs[genre]) ? `${genre} ${actifs[genre]}` : "",
            // écriture d'onglet : sa page peut être celle d'un profil
            besoins: w.cli === undefined ? GENRES : genre ? [genre] : [],
        };
    });
}

/**
 * Changements préparés, dans l'ordre de l'envoi : [{ cli, code, contexte, retirable }]. contexte : « profile 1 », ou « » pour un
 * réglage commun ; retirable : false pour un « profile N » dont d'autres lignes ont besoin.
 */
export function lignesPreparees(rec) {
    const simulees = lignesSimulees(rec);
    const lignes = simulees.length
        ? simulees.map(({ cli, id }) => {
              const contexte = id.slice(0, id.indexOf("|"));
              return { cli, contexte, besoins: contexte ? [contexte.split(" ")[0]] : [] };
          })
        : ecrituresSituees(rec);
    return lignes.map(({ besoins, ...l }) => ({
        ...l,
        besoins,
        retirable: l.cli === undefined || !estProfil(l.cli) || !lignes.some((x) => x.besoins.includes(genreDe(l.cli))),
    }));
}

/** Retire la ligne n de lignesPreparees(rec). Rend false si elle ne se retire pas seule. */
export function retirerLigne(rec, codes, n) {
    const lignes = lignesPreparees(rec);
    if (!lignes[n]?.retirable) {
        return false;
    }
    // changement de profil seul : toutes les lignes de cette sorte, pour revenir au profil actif de la carte
    const genre = lignes[n].cli !== undefined && estProfil(lignes[n].cli) ? genreDe(lignes[n].cli) : null;
    const retiree = (i) =>
        genre ? lignes[i].cli !== undefined && estProfil(lignes[i].cli) && genreDe(lignes[i].cli) === genre : i === n;
    const simulees = lignesSimulees(rec);
    if (simulees.length) {
        const ids = simulees.filter((_, i) => retiree(i)).map((l) => l.id);
        rec.simulee.exclues = [...new Set([...(rec.simulee.exclues ?? []), ...ids])];
        return true;
    }
    const garder = lignes.flatMap((_, i) => (retiree(i) ? [] : [i]));
    const inutiles = profilsInutiles(
        garder.map((i) => lignes[i].cli ?? ""),
        (i) => lignes[garder[i]].besoins,
        harvestedProfiles(rec),
    );
    refairePreparation(
        rec,
        codes,
        garder.filter((_, i) => !inutiles.has(i)).map((i) => rec.writes[i]),
    );
    return true;
}
