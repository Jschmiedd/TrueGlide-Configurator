// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : ce qui partira vers la vraie carte, lisible avant de confirmer l'envoi des changements préparés.
// Les mêmes lignes que « Changements préparés » (« profile 1 p_roll : 45 → 47 ») : la question montre ce qu'elle compte.

import { changementsPrepares, remisesPreparees } from "./nombre.js";
import { finalProfiles } from "./profiles.js";
import { commandesSimulees } from "./store.js";

const MAX_LIGNES = 40;

// Profils actifs qui changent après l'envoi (numérotés à partir de 1 comme dans le logiciel), sinon null.
function profileChanges(rec, fin) {
    const avant = rec?.carte ?? {};
    const change = (n, old) => Number.isInteger(n) && Number.isInteger(old) && n !== old;
    const pid = change(fin.profile, avant.profil);
    const rates = change(fin.rateprofile, avant.profilRate);
    const batterie = change(fin.battery_profile, avant.profilBatterie);
    if (!pid && !rates && !batterie) {
        return null;
    }
    return {
        pid: pid ? fin.profile + 1 : null,
        rates: rates ? fin.rateprofile + 1 : null,
        batterie: batterie ? fin.battery_profile + 1 : null,
        // profils actifs de la carte avant l'envoi (récolte), mêmes numéros
        avant: { pid: avant.profil + 1, rates: avant.profilRate + 1, batterie: avant.profilBatterie + 1 },
    };
}

/**
 * @returns {{ lignes: string[], reste: number, remises: string[], profils: { pid: number|null, rates: number|null, batterie: number|null, avant: object } | null }}
 * profils : profils actifs de la vraie carte après l'envoi (numérotés à partir de 1 comme dans le logiciel), quand
 * les commandes en changent ; null sinon.
 */
export function describePrepared(rec) {
    const tout = changementsPrepares(rec).map((l) => `${l.contexte} ${l.texte}`.trim());
    const commandes = commandesSimulees(rec);
    // TrueGlide (08/12/2026) : les profils choisis hors ligne restent actifs à l'envoi ; on l'annonce aussi ici
    const profils = profileChanges(rec, finalProfiles(commandes.length ? commandes : rec?.writes));
    return {
        lignes: tout.slice(0, MAX_LIGNES),
        reste: Math.max(0, tout.length - MAX_LIGNES),
        profils,
        remises: remisesPreparees(rec),
    };
}
