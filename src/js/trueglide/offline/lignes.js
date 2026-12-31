// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : quelle ligne règle quoi, et dans quel profil. « set p_roll = 60 » du profil 0 et du profil 1 sont le même
// texte : une ligne préparée est donc toujours reconnue avec son profil (retirer, mettre de côté, « À corriger »).

const PROFIL = /^(profile|rateprofile|battery_profile)\s+(\d+)$/i;
const AUTRE_PROFIL = /^osd_profile\s+\d+$/i;
const propre = (c) => String(c).trim().replace(/\s+/g, " ");

export const estProfil = (c) => PROFIL.test(propre(c));
const genreDe = (c) => propre(c).split(" ")[0].toLowerCase();

// nombre de mots qui désignent le réglage, quand ce n'est pas deux (« aux 3 », « led 12 », « timer B06 »)
const MOTS = { mixer: 1, map: 1, name: 1, resource: 3, dma: 3, mode_color: 3 };
const MARCHE_ARRET = new Set(["feature", "beeper", "beacon"]);

/** Le réglage visé, sans sa valeur : « set p_roll », « feature gps », « vtxtable band 1 », « resource motor 2 ». */
export function cleReglage(commande) {
    const mots = propre(commande).toLowerCase().replace(/\s*=/, " =").split(" ");
    const [nom, second] = mots;
    let n = MOTS[nom] ?? 2;
    if (nom === "vtxtable" && second === "band") {
        n = 3;
    } else if (nom === "smix" && second === "reverse") {
        n = 4;
    }
    if (MARCHE_ARRET.has(nom)) {
        return `${nom} ${(second ?? "").replace(/^-/, "")}`.trim();
    }
    return mots.slice(0, n).join(" ");
}

/** Clé d'une commande dans « À corriger » ; contexte : son profil (« profile 1 »), « » pour un réglage commun. */
export const cleCommande = (commande, contexte = "") => `cli:${contexte ? `${contexte}|` : ""}${cleReglage(commande)}`;

/** Le réglage tel qu'il s'affiche : « p_roll (profile 1) », sinon la commande entière. */
export function nomAffiche(commande, contexte = "") {
    const set = propre(commande).match(/^set\s+(\w+)\s*=/i);
    return set ? `${set[1]}${contexte ? ` (${contexte})` : ""}` : propre(commande);
}

/**
 * Identité de chaque commande tirée d'un dump : « profile 1|set p_roll = 60 ». Un « set » est dans le dernier profil choisi
 * avant lui ; les autres commandes ne sont d'aucun profil.
 */
export function identites(commandes) {
    let contexte = "";
    return commandes.map((c) => {
        const ligne = propre(c);
        if (PROFIL.test(ligne)) {
            contexte = ligne.toLowerCase();
        } else if (AUTRE_PROFIL.test(ligne)) {
            contexte = "";
        }
        return `${/^set\s/i.test(ligne) ? contexte : ""}|${ligne}`;
    });
}

/**
 * Lignes « profile N » dont rien ne dépend plus : { index à enlever }. Un genre de profil sans réglage est enlevé en
 * entier si le profil actif reste celui de la carte ; sinon c'est un changement de profil voulu, il est gardé.
 * dependances(i) : genres de profil dont la ligne i a besoin ; actifs : { profile: 0, … } sur la vraie carte.
 */
export function profilsInutiles(lignes, dependances, actifs) {
    const inutiles = new Set();
    for (const genre of ["profile", "rateprofile", "battery_profile"]) {
        let actif = actifs?.[genre];
        const choix = [...lignes.keys()].filter((i) => estProfil(lignes[i]) && genreDe(lignes[i]) === genre);
        for (const [n, i] of choix.entries()) {
            const suivant = choix[n + 1] ?? lignes.length;
            let utile = false;
            for (let j = i + 1; j < suivant && !utile; j++) {
                utile = dependances(j).includes(genre);
            }
            const profil = Number(propre(lignes[i]).split(" ")[1]);
            if (!utile && (profil === actif || n < choix.length - 1)) {
                inutiles.add(i);
            } else {
                actif = profil;
            }
        }
    }
    return inutiles;
}

// écritures d'onglet qui changent un élément à la fois : octets qui donnent son rang
const RANGS = {
    MSP_SET_LED_STRIP_CONFIG: [0],
    MSP_SET_LED_STRIP_MODECOLOR: [0, 1],
    MSP_SET_SERVO_CONFIGURATION: [0],
    MSP_SET_SERVO_MIX_RULE: [0],
    MSP_SET_MODE_RANGE: [0],
    MSP_SET_ADJUSTMENT_RANGE: [0],
    MSP_SET_RXFAIL_CONFIG: [0],
    MSP_SET_VTXTABLE_BAND: [0],
    MSP_SET_VTXTABLE_POWERLEVEL: [0],
    MSP2_SET_TEXT: [0],
    // élément ou statistique (4e octet), sinon réglages communs (255)
    MSP_SET_OSD_CONFIG: [0, 3],
};
// pages d'un profil : le même code vise un autre réglage dans un autre profil
const PAGES = {
    MSP_SET_PID: "profile",
    MSP_SET_PID_ADVANCED: "profile",
    MSP_SET_FILTER_CONFIG: "profile",
    MSP_SET_SIMPLIFIED_TUNING: "profile",
    MSP_SET_RC_TUNING: "rateprofile",
};

/** Écriture d'onglet dans « À corriger » : { cle, precision } (precision : son rang ou son profil, pour l'afficher). */
export function cleMsp(code, payload, names, profils = null) {
    const nom = Object.keys(names ?? {}).find((n) => names[n] === Number(code));
    const rangs = (RANGS[nom] ?? []).map((o) => payload?.[o] ?? "").filter((v) => v !== "");
    if (rangs.length) {
        return { cle: `msp:${code}:n${rangs.join(",")}`, precision: ` n° ${rangs[0]}` };
    }
    const genre = PAGES[nom];
    if (genre && Number.isInteger(profils?.[genre])) {
        return { cle: `msp:${code}:${genre} ${profils[genre]}`, precision: ` (${genre} ${profils[genre]})` };
    }
    return { cle: `msp:${code}`, precision: "" };
}
