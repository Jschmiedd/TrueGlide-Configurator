// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : changements préparés d'une carte hors ligne, réglage par réglage (« p_roll : 45 → 60 »), et retrait de l'un
// d'eux (par le pilote, ou parce que la vraie carte l'a refusé). Un onglet renvoie toute sa page : enlever la commande ne
// suffit pas, la valeur finale doit redevenir celle de la récolte (ou du dernier envoi) partout.

import { contexteDe, lignesDe, retourRecolte, valeursRecoltees } from "./accord.js";
import { OfflineBoard, ancienneVersion, refairePreparation } from "./board.js";
import { profilsActifs } from "./delta.js";
import { cleMsp, cleReglage, estProfil, identites } from "./lignes.js";
import { currentProfiles, harvestedProfiles, profileSections } from "./profiles.js";
import { lignesSimulees } from "./store.js";
import { describeTabChanges } from "./tab_reread.js";
import { fromHex } from "./frames.js";

// la carte gardée est du JSON ; celle de l'écran est un objet suivi par Vue, que structuredClone refuse
const copier = (rec) => JSON.parse(JSON.stringify(rec));
const mots = (c) => c.trim().split(/\s+/);
const genreDe = (cli) => mots(cli)[0].toLowerCase();
const VALEUR = /^set\s+(\w+)\s*=\s*(.*)$/i;
const contexteId = (id) => id.slice(0, id.indexOf("|"));
const cleDe = (contexte, cli) => `${contexte}|${cleReglage(cli)}`;

/** « p_roll : 45 → 60 », ou les deux lignes du CLI (« feature -GPS → feature GPS »). */
function enClair(avant, apres) {
    const [a, b] = [avant?.match(VALEUR), apres.match(VALEUR)];
    return b ? `${b[1]} : ${a?.[2] ?? "?"} → ${b[2]}` : `${avant ?? "?"} → ${apres}`;
}
const profilEnClair = (genre, avant, apres) => `${genre} : ${avant ?? "?"} → ${apres}`;

// --- carte simulée : une commande par réglage ---

function changementsSimules(rec) {
    const lignes = lignesSimulees(rec);
    const base = String(rec.simulee.base ?? "")
        .split("\n")
        .map((l) => l.trim());
    const ids = identites(base);
    const avant = new Map(base.map((l, n) => [cleDe(contexteId(ids[n]), l), l]));
    const actifs = profilsActifs(rec.simulee.base);
    const contextes = lignes.map(({ id }) => contexteId(id));
    return lignes.flatMap(({ cli, id }, n) => {
        const contexte = contextes[n];
        if (!estProfil(cli)) {
            return [{ contexte, texte: enClair(avant.get(cleDe(contexte, cli)), cli), retirable: true, ids: [id] }];
        }
        // un « profile N » n'est montré que s'il change le profil actif ; il se retire si aucun réglage n'en dépend
        const genre = genreDe(cli);
        const siens = lignes.filter((l) => estProfil(l.cli) && genreDe(l.cli) === genre);
        const dernier = siens.at(-1).id === id && lignes.lastIndexOf(siens.at(-1)) === n;
        const profil = Number(mots(cli)[1]);
        if (!dernier || profil === actifs[genre]) {
            return [];
        }
        return [
            {
                contexte: "",
                texte: profilEnClair(genre, actifs[genre], profil),
                retirable: !contextes.some((c) => c.startsWith(`${genre} `)),
                ids: siens.map((l) => l.id),
            },
        ];
    });
}

// --- carte récoltée : ce que les écritures changent, d'après get et dump ---

function changementsRecoltes(rec) {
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
    const [actifs, fin] = [harvestedProfiles(rec) ?? {}, currentProfiles(rec) ?? {}];
    for (const genre of Object.keys(fin).filter((g) => fin[g] !== actifs[g])) {
        const [a, b] = [`${genre} ${actifs[genre]}`, `${genre} ${fin[genre]}`];
        out.push({ contexte: "", cle: `profil actif ${genre}`, avant: a, apres: b, profil: genre });
    }
    return out;
}

const choisir = (contexte) => (contexte ? [{ cli: contexte }] : []);
const sauver = (rec, codes, writes) => {
    const copie = copier(rec);
    refairePreparation(copie, codes, writes);
    return copie;
};

// Changements qu'aucun réglage du CLI ne dit (octets d'une page que la table ne relie pas) : « LECTURE : champ avant → après »
function autresChangements(rec, codes, changements, decode) {
    const depart = copier(rec);
    delete depart.aCorriger;
    retourRecolte(depart);
    const b = new OfflineBoard(depart, codes);
    for (const c of changements) {
        choisir(c.contexte).forEach((w) => b.cli(w.cli));
        b.cli(c.apres);
    }
    const [avant, apres] = [depart, rec].map((r) => ({ "": r.msp, ...pages(r) }));
    return Object.keys(apres).flatMap((contexte) =>
        describeTabChanges({ before: avant[contexte] ?? {}, expected: apres[contexte] }, codes.names, decode).map(
            (texte) => ({ contexte, texte, retirable: false }),
        ),
    );
}

// réponses des profils pas actifs : { "profile 1": { clé: hex } }
function pages(rec) {
    const genres = { pid: "profile", rate: "rateprofile", battery: "battery_profile" };
    const out = {};
    for (const [genre, cli] of Object.entries(genres)) {
        for (const [n, msp] of Object.entries(rec.profils?.[genre] ?? {})) {
            out[`${cli} ${n}`] = msp;
        }
    }
    return out;
}

/**
 * Changements préparés, un par réglage : [{ contexte, texte, retirable }]. contexte : « profile 1 », ou « » pour un réglage
 * commun. decode(code, octets) : MSPHelper.decodeIsolated, pour les champs qu'aucun réglage du CLI ne dit.
 */
export function lignesPreparees(rec, codes, decode = () => null) {
    if (lignesSimulees(rec).length) {
        return changementsSimules(rec);
    }
    if (!rec?.writes?.length) {
        return [];
    }
    if (ancienneVersion(rec)) {
        const nom = (code) => Object.keys(codes.names).find((n) => codes.names[n] === Number(code)) ?? `MSP ${code}`;
        return rec.writes.map((w) => ({ contexte: "", texte: w.cli ?? nom(w.code), retirable: false }));
    }
    const changements = changementsRecoltes(rec);
    return [
        ...changements.map((c) => ({
            contexte: c.contexte,
            texte: c.profil ? profilEnClair(c.profil, mots(c.avant)[1], mots(c.apres)[1]) : enClair(c.avant, c.apres),
            retirable: !rec.enAttenteRelecture,
            cle: c.cle,
        })),
        ...autresChangements(rec, codes, changements, decode),
    ];
}

// Écritures sans effet sur le résultat (page d'un onglet dont le seul changement a été retiré, « profile N » resté seul…)
const LIMITE = 80;
function simplifier(rec, codes) {
    const etat = (r) =>
        JSON.stringify([
            Object.entries(r.lignes ?? {}).sort(),
            Object.entries(r.familles ?? {})
                .map(([nom, l]) => [nom, [...l].sort()])
                .sort(),
            Object.entries(r.msp).sort(),
            r.profils ?? null,
            currentProfiles(r),
        ]);
    // familles relues mais pas changées : comme à la récolte
    const normal = (r) => {
        for (const [nom, l] of Object.entries(r.familles ?? {})) {
            if (JSON.stringify(l) === JSON.stringify(r.dejaEnvoye?.familles?.[nom] ?? lignesDe(r, nom))) {
                delete r.familles[nom];
            }
        }
        return r;
    };
    let courant = rec;
    const voulu = etat(normal(copier(rec)));
    for (let encore = true; encore;) {
        encore = false;
        const w = courant.writes;
        const pages = [...new Set(w.filter((x) => x.cli === undefined).map((x) => x.code))];
        const seules =
            w.length <= LIMITE ? w.map((x, i) => (x.cli === undefined ? null : i)).filter((i) => i !== null) : [];
        const essais = [
            ...pages.map((code) => (x) => x.code !== code || x.cli !== undefined),
            ...seules.reverse().map((i) => (_, n) => n !== i),
        ];
        for (const garder of essais) {
            const essai = sauver(courant, codes, w.filter(garder));
            if (etat(normal(copier(essai))) === voulu) {
                courant = essai;
                encore = true;
                break;
            }
        }
    }
    return courant;
}

// Retire un réglage : ses commandes d'abord ; si une page d'onglet l'écrit encore, sa valeur d'avant est remise après elle.
function retirerChangement(rec, codes, changement) {
    const { scope } = profileSections(rec);
    const actifs = { ...harvestedProfiles(rec) };
    const fin = currentProfiles(rec);
    const garder = rec.writes.filter((w) => {
        if (w.cli === undefined) {
            return true;
        }
        if (estProfil(w.cli)) {
            actifs[genreDe(w.cli)] = Number(mots(w.cli)[1]);
            return true;
        }
        const genre = scope[w.cli.match(VALEUR)?.[1].toLowerCase()];
        return cleDe(genre ? `${genre} ${actifs[genre]}` : "", w.cli) !== changement.cle;
    });
    const reste = (r) => changementsRecoltes(r).find((c) => c.cle === changement.cle);
    let essai = sauver(rec, codes, garder);
    if (reste(essai) && changement.avant !== undefined) {
        const [genre, n] = changement.contexte.split(" ");
        const ailleurs = genre && fin?.[genre] !== Number(n);
        essai = sauver(rec, codes, [
            ...garder,
            ...(ailleurs ? choisir(changement.contexte) : []),
            { cli: changement.avant },
            ...(ailleurs ? [{ cli: `${genre} ${fin[genre]}` }] : []),
        ]);
    }
    const attendus = changementsRecoltes(rec).filter((c) => c.cle !== changement.cle);
    if (
        JSON.stringify(
            changementsRecoltes(essai)
                .map(({ cle, apres }) => [cle, apres])
                .sort(),
        ) !== JSON.stringify(attendus.map(({ cle, apres }) => [cle, apres]).sort())
    ) {
        return false;
    }
    essai = simplifier(essai, codes);
    remplacer(rec, essai);
    return true;
}

function remplacer(rec, autre) {
    for (const k of Object.keys(rec)) {
        delete rec[k];
    }
    Object.assign(rec, autre);
}

/** Retire la ligne n de lignesPreparees(). Rend false si elle ne peut pas l'être (rien n'est changé). */
export function retirerLigne(rec, codes, n) {
    const ligne = lignesPreparees(rec, codes)[n];
    if (!ligne?.retirable) {
        return false;
    }
    if (ligne.ids) {
        rec.simulee.exclues = [...new Set([...(rec.simulee.exclues ?? []), ...ligne.ids])];
        return true;
    }
    return retirerChangement(
        rec,
        codes,
        changementsRecoltes(rec).find((c) => c.cle === ligne.cle),
    );
}

/** Retire tous les changements préparés de la carte récoltée. */
export function toutRetirer(rec) {
    retourRecolte(rec);
}

/**
 * Écriture refusée par la vraie carte, la n-ième de l'envoi : mise de côté. Rend { contexte }, ou null si elle reste
 * (« profile N » : ses réglages iraient dans un autre profil).
 */
export function mettreDeCote(rec, codes, n) {
    const simulees = lignesSimulees(rec);
    if (simulees.length) {
        const { cli, id } = simulees[n];
        if (estProfil(cli)) {
            return null;
        }
        rec.simulee.exclues = [...(rec.simulee.exclues ?? []), id];
        return { contexte: contexteId(id) };
    }
    const w = rec.writes[n];
    if (w.cli !== undefined && estProfil(w.cli)) {
        return null;
    }
    // le profil de cette écriture : celui choisi juste avant elle
    const jusque = { ...rec, writes: rec.writes.slice(0, n) };
    const nom = w.cli?.match(VALEUR)?.[1].toLowerCase();
    const profils = currentProfiles(jusque);
    const cle = (x) => cleMsp(x.code, fromHex(x.payload ?? ""), codes.names).cle;
    const contexte = nom ? contexteDe(jusque, nom) : "";
    if (ancienneVersion(rec)) {
        rec.writes = rec.writes.filter((_, i) => i !== n);
        rec.recolteARefaire = true;
        return { contexte, profils };
    }
    const changement = w.cli !== undefined && changementsRecoltes(rec).find((c) => c.cle === cleDe(contexte, w.cli));
    if (!changement || !retirerChangement(rec, codes, changement)) {
        refairePreparation(
            rec,
            codes,
            rec.writes.filter((x, i) => i !== n && (w.cli !== undefined || x.cli !== undefined || cle(x) !== cle(w))),
        );
    }
    return { contexte, profils };
}
