// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : changements préparés d'une carte hors ligne, réglage par réglage (« p_roll : 45 → 60 »), et retrait de l'un
// d'eux (par le pilote, ou parce que la vraie carte l'a refusé). Un onglet renvoie toute sa page : enlever la commande ne
// suffit pas, la valeur finale doit redevenir celle de la récolte (ou du dernier envoi) partout.

import { accorde, contexteDe, lignesDe, retourRecolte } from "./accord.js";
import { OfflineBoard, ancienneVersion, refaire, refairePreparation } from "./board.js";
import { changementsRecoltes, cleDe, profilsChanges, reglagesPerdus } from "./changements.js";
import { profilsActifs } from "./delta.js";
import { cleMsp, estProfil, identites, nomAffiche, profilsInutiles } from "./lignes.js";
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

const choisir = (contexte) => (contexte ? [{ cli: contexte }] : []);
const sauver = (rec, codes, writes) => {
    const copie = copier(rec);
    refairePreparation(copie, codes, writes);
    return copie;
};

// Changements qu'aucun réglage du CLI ne dit (octets d'une page que la table ne relie pas) : « LECTURE : champ avant → après »
function autresChangements(rec, codes, changements, decode, max) {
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
        describeTabChanges({ before: avant[contexte] ?? {}, expected: apres[contexte] }, codes.names, decode, max).map(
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
    const nomDe = (code) => Object.keys(codes.names).find((n) => codes.names[n] === Number(code)) ?? `MSP ${code}`;
    if (lignesSimulees(rec).length) {
        return changementsSimules(rec);
    }
    if (!rec?.writes?.length) {
        return [];
    }
    if (ancienneVersion(rec)) {
        const profils = profilsChanges(rec);
        return [
            ...rec.writes.filter((w) => w.cli === undefined || !estProfil(w.cli)).map((w) => w.cli ?? nomDe(w.code)),
            ...profils.map((c) => profilEnClair(c.profil, mots(c.avant)[1], mots(c.apres)[1])),
        ].map((texte) => ({ contexte: "", texte, retirable: false }));
    }
    const changements = changementsRecoltes(rec);
    // pages dont aucune lecture ne rend les valeurs : dites par leur nom
    const illisibles = (rec.notReread ?? []).filter((c) => rec.writes.some((w) => Number(w.code) === Number(c)));
    const lignes = [
        ...changements.map((c) => ({
            contexte: c.contexte,
            texte: c.profil ? profilEnClair(c.profil, mots(c.avant)[1], mots(c.apres)[1]) : enClair(c.avant, c.apres),
            retirable: !rec.enAttenteRelecture,
            cle: c.cle,
        })),
        ...autresChangements(rec, codes, changements, decode, Infinity),
        ...illisibles.map((c) => ({ contexte: "", texte: nomDe(c), retirable: false })),
    ];
    // des écritures, mais aucun changement : montrées quand même, jamais une écriture cachée
    const gardees = lignes.length ? [] : rec.writes.filter((w) => w.cli === undefined || !estProfil(w.cli));
    return [...lignes, ...gardees.map((w) => ({ contexte: "", texte: w.cli ?? nomDe(w.code), retirable: false }))];
}

// une page d'onglet a pu changer ce réglage sans qu'on puisse le relire : sa commande n'est jamais jugée inutile
function peutEtreCache(rec, cli) {
    const nom = cli.match(VALEUR)?.[1].toLowerCase();
    const relu = nom ? accorde(rec, nom) : (rec.table?.familles ?? []).includes(genreDe(cli));
    return !relu && rec.writes.some((w) => w.cli === undefined);
}

// ce que la préparation donne, pour comparer deux façons d'y arriver
function etatFinal(rec) {
    const etat = (r) =>
        JSON.stringify([
            Object.entries(r.lignes ?? {}).sort(),
            Object.entries(r.familles ?? {})
                .map(([nom, l]) => [nom, [...l].sort()])
                .sort(),
            Object.entries(r.msp).sort(),
            r.profils ?? null,
            r.notReread ?? [],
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
    return etat(normal(copier(rec)));
}

// Écritures sans effet sur le résultat (page d'un onglet dont le seul changement a été retiré, « profile N » resté seul…)
const LIMITE = 80;
function simplifier(rec, codes) {
    let courant = rec;
    const voulu = etatFinal(rec);
    for (let encore = true; encore;) {
        encore = false;
        const w = courant.writes;
        const pages = [...new Set(w.filter((x) => x.cli === undefined).map((x) => x.code))];
        const seules =
            w.length <= LIMITE
                ? [...w.keys()].filter((i) => w[i].cli !== undefined && !peutEtreCache(courant, w[i].cli))
                : [];
        const essais = [
            ...pages.map((code) => (x) => x.code !== code || x.cli !== undefined),
            ...seules.reverse().map((i) => (_, n) => n !== i),
        ];
        for (const garder of essais) {
            const essai = sauver(courant, codes, w.filter(garder));
            if (etatFinal(essai) === voulu) {
                courant = essai;
                encore = true;
                break;
            }
        }
    }
    return courant;
}

// chaque écriture et ce qu'elle règle : { w, cle, genre: "profil" | "page" | "set" | "commande" }
function reperer(rec, codes) {
    const { scope } = profileSections(rec);
    const actifs = { ...harvestedProfiles(rec) };
    return rec.writes.map((w) => {
        if (w.cli === undefined) {
            return { w, cle: cleMsp(w.code, fromHex(w.payload ?? ""), codes.names, actifs).cle, genre: "page" };
        }
        if (estProfil(w.cli)) {
            actifs[genreDe(w.cli)] = Number(mots(w.cli)[1]);
            return { w, cle: null, genre: "profil" };
        }
        const nom = w.cli.match(VALEUR)?.[1].toLowerCase();
        const cle = cleDe(scope[nom] ? `${scope[nom]} ${actifs[scope[nom]]}` : "", w.cli);
        return { w, cle, genre: nom ? "set" : "commande" };
    });
}

// Écritures qu'on peut sans doute enlever, réglage par réglage { clé: [écritures] } : commandes d'un réglage que la liste
// ne montre pas (« set p_roll = 50 », puis remis à 45) ; commandes et pages refaites plus loin.
function superflues(rec, codes) {
    const montres = new Set(changementsRecoltes(rec).map((c) => c.cle));
    const [sansEffet, refaites, vues] = [new Map(), new Map(), new Set()];
    const ajouter = (ou, cle, w) => ou.set(cle, [...(ou.get(cle) ?? []), w]);
    for (const { w, cle, genre } of reperer(rec, codes).toReversed()) {
        if (genre === "profil") {
            continue;
        }
        const illisible = genre === "page" && (rec.notReread ?? []).includes(Number(w.code));
        if (genre !== "page" && !montres.has(cle) && !peutEtreCache(rec, w.cli)) {
            ajouter(sansEffet, cle, w);
        } else if (vues.has(cle) && genre !== "commande" && !illisible) {
            ajouter(refaites, cle, w);
        }
        vues.add(cle);
    }
    return { sansEffet, refaites };
}

/**
 * Commandes gardées sans être un changement de la liste : elles remettent la valeur d'avant après une page d'onglet qui la
 * change, ou peut l'avoir changée sans qu'on le relise. [« p_roll (profile 0) = 45 »]
 */
export function remises(rec, codes) {
    if (lignesSimulees(rec).length || !rec?.writes?.length || !rec.mspAvant) {
        return [];
    }
    const montres = new Set(changementsRecoltes(rec).map((c) => c.cle));
    return reperer(rec, codes)
        .filter(({ cle, genre }) => (genre === "set" || genre === "commande") && !montres.has(cle))
        .map(({ w, cle }) => {
            const valeur = w.cli.match(VALEUR)?.[2];
            return `${nomAffiche(w.cli, contexteId(cle))}${valeur === undefined ? "" : ` = ${valeur}`}`;
        });
}

// « profile N » dont rien ne dépend (une page d'onglet peut dépendre de chaque genre de profil),
function profilsSuperflus(rec) {
    const { scope } = profileSections(rec);
    const depend = (w) =>
        w.cli === undefined
            ? ["profile", "rateprofile", "battery_profile"]
            : [scope[w.cli.match(VALEUR)?.[1].toLowerCase()]];
    const inutiles = profilsInutiles(
        rec.writes.map((w) => w.cli ?? ""),
        (i) => depend(rec.writes[i]),
        harvestedProfiles(rec),
    );
    // ou qui choisissent le profil déjà actif
    const actifs = { ...harvestedProfiles(rec) };
    return rec.writes.filter((w, i) => {
        if (w.cli === undefined || !estProfil(w.cli) || inutiles.has(i)) {
            return inutiles.has(i);
        }
        const [genre, n] = [genreDe(w.cli), Number(mots(w.cli)[1])];
        const deja = actifs[genre] === n;
        actifs[genre] = n;
        return deja;
    });
}

/**
 * À l'enregistrement : les écritures sans effet sur le résultat sont enlevées. Aucun changement : plus rien à envoyer. Ce
 * qui part est donc ce que la liste montre.
 */
export function nettoyer(rec, codes) {
    if (!rec.writes.length || !rec.mspAvant) {
        return;
    }
    const voulu = etatFinal(rec);
    const depart = copier(rec);
    retourRecolte(depart);
    if (etatFinal(depart) === voulu) {
        retourRecolte(rec);
        return;
    }
    // enlevées seulement si le résultat reste le même
    const enlever = (ecritures) => {
        if (!ecritures.length) {
            return true;
        }
        const essai = copier(rec);
        refaire(
            essai,
            codes,
            rec.writes.filter((w) => !ecritures.includes(w)),
        );
        if (etatFinal(essai) !== voulu) {
            return false;
        }
        remplacer(rec, rec.aCorriger ? { ...essai, aCorriger: rec.aCorriger } : essai);
        return true;
    };
    for (const sorte of ["sansEffet", "refaites"]) {
        const trouvees = () => superflues(rec, codes)[sorte];
        // toutes à la fois ; sinon réglage par réglage : l'un d'eux est nécessaire (rec.writes change à chaque fois)
        if (!enlever([...trouvees().values()].flat())) {
            for (const cle of trouvees().keys()) {
                enlever(trouvees().get(cle) ?? []);
            }
            // du réglage nécessaire, seule la dernière commande compte
            for (const [cle, ecritures] of trouvees()) {
                if (ecritures.length > 1) {
                    enlever((trouvees().get(cle) ?? []).slice(1));
                }
            }
        }
    }
    enlever(profilsSuperflus(rec));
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
 * (« profile N » : ses réglages iraient dans un autre profil). Page d'un onglet : aussi ce qui est perdu avec elle, perdus
 * (reglagesPerdus) et champs ([{ contexte, texte }] : « LECTURE : champ avant → après », qu'aucun réglage du CLI ne dit).
 */
export function mettreDeCote(rec, codes, n, decode = () => null) {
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
    const page = w.cli === undefined;
    const avant = changementsRecoltes(rec);
    const champs = () => (page ? autresChangements(rec, codes, changementsRecoltes(rec), decode, Infinity) : []);
    const champsAvant = champs();
    const changement = !page && avant.find((c) => c.cle === cleDe(contexte, w.cli));
    if (!changement || !retirerChangement(rec, codes, changement)) {
        refairePreparation(
            rec,
            codes,
            rec.writes.filter((x, i) => i !== n && (w.cli !== undefined || x.cli !== undefined || cle(x) !== cle(w))),
        );
    }
    if (!page) {
        return { contexte, profils };
    }
    const dit = (c) => `${c.contexte}|${c.texte}`;
    const restants = new Set(champs().map(dit));
    return {
        contexte,
        profils,
        perdus: reglagesPerdus(avant, changementsRecoltes(rec)),
        champs: champsAvant.filter((c) => !restants.has(dit(c))),
    };
}
