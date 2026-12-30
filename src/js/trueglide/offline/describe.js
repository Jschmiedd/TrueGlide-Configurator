// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : ce qui partira vers la vraie carte, lisible avant de confirmer l'envoi des changements préparés.
//  - carte simulée : les commandes du CLI (écart entre les « dump all ») ;
//  - carte hors ligne qui rejoue la récolte : les écritures MSP, par leur nom.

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
 * @returns {{ lignes: string[], reste: number, profils: { pid: number|null, rates: number|null, batterie: number|null, avant: object } | null }}
 * profils : profils actifs de la vraie carte après l'envoi (numérotés à partir de 1 comme dans le logiciel), quand
 * les commandes en changent ; null sinon.
 */
export function describePrepared(rec, MSPCodes) {
    const commandes = commandesSimulees(rec);
    let tout;
    let profils = null;
    if (commandes.length) {
        tout = [...commandes];
        profils = profileChanges(rec, finalProfiles(commandes));
    } else {
        const noms = Object.fromEntries(Object.entries(MSPCodes ?? {}).map(([k, v]) => [v, k]));
        tout = (rec?.writes ?? []).map((w) => (w.cli !== undefined ? w.cli : (noms[w.code] ?? `MSP ${w.code}`)));
        // TrueGlide (08/12/2026) : les profils choisis hors ligne restent actifs à l'envoi ; on l'annonce aussi ici
        profils = profileChanges(rec, finalProfiles(rec?.writes));
    }
    return { lignes: tout.slice(0, MAX_LIGNES), reste: Math.max(0, tout.length - MAX_LIGNES), profils };
}
