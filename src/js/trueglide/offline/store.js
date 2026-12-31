// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : cartes hors ligne gardées dans ce navigateur, jusqu'à MAX_BOARDS (une par drone, reconnue par le
// numéro unique de la carte). Une seule est « active » : c'est elle que la carte hors ligne ouvre, et que
// loadBoard() / saveBoard() lisent et écrivent. Le fichier carte s'enregistre aussi sur l'ordinateur.

import { FORMAT, VERSION, enAttenteDeListe } from "./board.js";
import { profilsActifs } from "./delta.js";
import { estProfil, identites, profilsInutiles } from "./lignes.js";
import { forbiddenWrite } from "./safety.js";

// TrueGlide (11/12/2026) : 6 cartes au lieu de 3. Mémoire du navigateur pleine : writeAll() refuse
// l'ajout avec un message, et les cartes déjà gardées ne changent pas.
export const MAX_BOARDS = 6;
const KEY = "trueglide-cartes-hors-ligne";
const LEGACY_KEY = "trueglide-carte-hors-ligne"; // avant le 02/11/2026 : une seule carte

function valid(o) {
    return o && o.format === FORMAT ? o : null;
}

function readAll(storage) {
    try {
        const o = JSON.parse(storage?.getItem(KEY) ?? "null");
        if (o && Array.isArray(o.slots)) {
            const slots = Array.from({ length: MAX_BOARDS }, (_, i) => valid(o.slots[i]));
            const active = Number.isInteger(o.active) && slots[o.active] ? o.active : slots.findIndex(Boolean);
            return { active, slots };
        }
    } catch {
        // illisible : on repart de l'ancienne carte unique, s'il y en a une
    }
    let legacy = null;
    try {
        legacy = valid(JSON.parse(storage?.getItem(LEGACY_KEY) ?? "null"));
    } catch {
        legacy = null;
    }
    const slots = Array.from({ length: MAX_BOARDS }, (_, i) => (i === 0 ? legacy : null));
    return { active: legacy ? 0 : -1, slots };
}

function writeAll(state, storage) {
    try {
        storage.setItem(KEY, JSON.stringify(state));
    } catch (e) {
        throw new Error(`Cartes hors ligne non enregistrées (mémoire du navigateur pleine ?) : ${e?.message ?? e}`);
    }
    storage.removeItem?.(LEGACY_KEY);
}

/**
 * TrueGlide (13/12/2026, demande de l'audit pour 6 cartes) : place prise par les cartes hors ligne dans ce navigateur,
 * en octets (le navigateur garde le texte en UTF-16 : 2 octets par caractère). 0 si rien n'est gardé.
 */
export function storedBytes(storage = globalThis.localStorage) {
    try {
        return (storage?.getItem(KEY)?.length ?? 0) * 2;
    } catch {
        return 0;
    }
}

/** Les cartes gardées : [{ index, rec, active }], places libres omises. */
export function listBoards(storage = globalThis.localStorage) {
    const { active, slots } = readAll(storage);
    return slots.map((rec, index) => (rec ? { index, rec, active: index === active } : null)).filter(Boolean);
}

/** Carte active, ou null. */
export function loadBoard(storage = globalThis.localStorage) {
    const { active, slots } = readAll(storage);
    return active >= 0 ? slots[active] : null;
}

// TrueGlide (contre-audit de b6528127, D2) : plusieurs onglets du navigateur. Chaque carte gardée a son identifiant
// (« id », donné à son ajout) et un numéro de version (« rev », +1 à chaque enregistrement). saveBoard écrit la carte
// dans SA place (pas dans la place active, qu'un autre onglet a pu changer), et seulement si personne ne l'a changée
// depuis qu'elle a été lue ; sinon rien n'est écrit et l'erreur le dit (avant : la carte d'un autre drone était
// écrasée, ou les écritures d'un autre onglet perdues).
export const STALE_BOARD_MESSAGE =
    "La carte hors ligne a été changée ou retirée dans un autre onglet du navigateur : rien n'est enregistré ici. Déconnectez puis reconnectez la carte hors ligne.";

function newBoardId() {
    return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** Identifiant d'une carte gardée ; null pour une carte gardée avant le 30/12/2026 (sans « id »). */
export function boardId(rec) {
    return typeof rec?.id === "string" && rec.id ? rec.id : null;
}

/** Carte gardée de cet identifiant, ou null. */
export function loadBoardById(id, storage = globalThis.localStorage) {
    return id ? (readAll(storage).slots.find((rec) => boardId(rec) === id) ?? null) : null;
}

/**
 * Garde une carte dans sa place (écritures préparées, carte simulée…). Carte sans place : prend une place comme une
 * récolte. Lève STALE_BOARD_MESSAGE si sa place a été prise ou changée ailleurs depuis sa lecture.
 */
export function saveBoard(recording, storage = globalThis.localStorage) {
    const state = readAll(storage);
    const id = boardId(recording);
    let index = id ? state.slots.findIndex((rec) => boardId(rec) === id) : -1;
    if (!id) {
        // carte gardée avant les identifiants : sa place est l'active, si celle-ci n'en a pas non plus
        if (state.active < 0) {
            addBoard(recording, storage);
            return;
        }
        if (boardId(state.slots[state.active])) {
            throw new Error(STALE_BOARD_MESSAGE);
        }
        index = state.active;
        recording.id = newBoardId();
    }
    if (index < 0 || (state.slots[index]?.rev ?? 0) !== (recording.rev ?? 0)) {
        throw new Error(STALE_BOARD_MESSAGE);
    }
    const next = { ...recording, rev: (recording.rev ?? 0) + 1 };
    state.slots[index] = next;
    writeAll(state, storage);
    recording.rev = next.rev;
}

/** Place de la carte de ce numéro unique, ou -1. */
export function findBoardIndex(uid, storage = globalThis.localStorage) {
    if (!uid) {
        return -1;
    }
    return readAll(storage).slots.findIndex((rec) => rec?.carte?.uid === uid);
}

/**
 * Place que prendrait une nouvelle récolte de cette carte : la sienne (même numéro unique), sinon une place libre ;
 * -1 si les MAX_BOARDS places sont prises par d'autres cartes.
 */
export function placeFor(uid, storage = globalThis.localStorage) {
    const { slots } = readAll(storage);
    const own = uid ? slots.findIndex((rec) => rec?.carte?.uid === uid) : -1;
    return own >= 0 ? own : slots.findIndex((rec) => !rec);
}

/**
 * Commandes de la carte simulée à envoyer, sans celles que la vraie carte a refusées ou que le pilote a retirées :
 * [{ cli, id }] (id : lignes.js). Un « profile N » ne part que si un réglage en a besoin, ou s'il change le profil actif.
 */
export function lignesSimulees(rec) {
    const commandes = rec?.simulee?.commandes ?? [];
    const ids = identites(commandes);
    const toutes = commandes.map((cli, n) => ({ cli, id: ids[n] }));
    const exclues = new Set(rec?.simulee?.exclues ?? []);
    if (!exclues.size) {
        return toutes;
    }
    const gardees = toutes.filter((l) => estProfil(l.cli) || !exclues.has(l.id));
    const genresDe = (l) => (estProfil(l.cli) ? [] : [l.id.split(" ")[0]]);
    // changement de profil retiré par le pilote : seulement si aucun réglage n'est dans un profil de cette sorte
    const voulues = gardees.filter((l) => {
        const genre = l.cli.trim().split(/\s+/)[0].toLowerCase();
        return !estProfil(l.cli) || !exclues.has(l.id) || gardees.some((x) => genresDe(x).includes(genre));
    });
    const inutiles = profilsInutiles(
        voulues.map((l) => l.cli),
        (n) => genresDe(voulues[n]),
        profilsActifs(rec.simulee.base),
    );
    return voulues.filter((_, n) => !inutiles.has(n));
}

export const commandesSimulees = (rec) => lignesSimulees(rec).map((l) => l.cli);

/** Changements préparés pas encore envoyés d'une carte gardée : commandes de la carte simulée, sinon écritures. */
export function pendingCount(rec) {
    // liste pas encore recalculée : au moins un changement
    return commandesSimulees(rec).length || rec?.writes?.length || (enAttenteDeListe(rec) ? 1 : 0);
}

/**
 * TrueGlide (28/12/2026) : changements préparés de la carte que addBoard(recording) remplacerait (même drone), 0 sinon.
 * Avant, ouvrir un fichier carte du même drone les effaçait sans rien demander.
 */
export function pendingReplacedBy(recording, storage = globalThis.localStorage) {
    const uid = recording?.carte?.uid;
    const index = findBoardIndex(uid, storage);
    return index >= 0 ? pendingCount(readAll(storage).slots[index]) : 0;
}

/** Récolte ou fichier ouvert : remplace la carte du même drone, sinon prend une place libre ; devient la carte active. */
export function addBoard(recording, storage = globalThis.localStorage) {
    const state = readAll(storage);
    const index = placeFor(recording?.carte?.uid, storage);
    if (index < 0) {
        throw new Error(
            `${MAX_BOARDS} cartes hors ligne sont déjà gardées : en supprimer une (Tableau de bord) avant d'en ajouter une autre.`,
        );
    }
    // nouvelle carte (récolte, fichier) : nouvel identifiant ; un onglet qui avait l'ancienne ne peut plus l'écrire
    const next = { ...recording, id: newBoardId(), rev: 0 };
    state.slots[index] = next;
    state.active = index;
    writeAll(state, storage);
    recording.id = next.id;
    recording.rev = 0;
    return index;
}

/** Choisit la carte active (celle qu'ouvre la carte hors ligne). */
export function setActiveBoard(index, storage = globalThis.localStorage) {
    const state = readAll(storage);
    if (!state.slots[index]) {
        return false;
    }
    state.active = index;
    writeAll(state, storage);
    return true;
}

/** Supprime une carte gardée ; la première restante devient active. */
export function removeBoard(index, storage = globalThis.localStorage) {
    const state = readAll(storage);
    state.slots[index] = null;
    if (state.active === index) {
        state.active = state.slots.findIndex(Boolean);
    }
    writeAll(state, storage);
}

/** Supprime la carte active. */
export function clearBoard(storage = globalThis.localStorage) {
    const { active } = readAll(storage);
    if (active >= 0) {
        removeBoard(active, storage);
    }
}

/** Nom affiché d'une carte gardée : nom du drone (craft_name) s'il est connu, puis la carte. */
export function boardLabel(rec) {
    const carte = rec?.carte ?? {};
    const drone = carte.drone || craftNameFromRecording(rec);
    return drone ? `${drone} (${carte.nom || "?"})` : carte.nom || "?";
}

// craft_name lu dans la récolte quand le fichier date d'avant le champ « drone » : MSP2_GET_TEXT type 2
// (« 02, longueur, texte »), sinon l'ancien MSP_NAME (code 10, le texte seul)
const MSP2_GET_TEXT = 0x3006;
function textOf(hexText) {
    let s = "";
    for (let i = 0; i + 1 < hexText.length; i += 2) {
        const c = Number.parseInt(hexText.slice(i, i + 2), 16);
        if (c >= 32) {
            s += String.fromCharCode(c);
        }
    }
    return s.trim();
}
function craftNameFromRecording(rec) {
    const text = rec?.msp?.[`${MSP2_GET_TEXT}:02`];
    if (text && text.length >= 4) {
        return textOf(text.slice(4));
    }
    const name = rec?.msp?.["10:"];
    return name ? textOf(name) : "";
}

// Ouvre un fichier carte (texte JSON) ; refuse un autre format ou une autre version.
// TrueGlide (audit du 07/11/2026, mineur) : taille maximale d'un fichier carte (une récolte fait moins de 1 Mo)
export const MAX_BOARD_FILE_CHARS = 8 * 1024 * 1024;
export function parseBoardFile(text, MSPCodes = null) {
    if (typeof text !== "string" || text.length > MAX_BOARD_FILE_CHARS) {
        throw new Error("Fichier carte trop gros ou vide : refusé.");
    }
    let o;
    try {
        o = JSON.parse(text);
    } catch {
        throw new Error("Fichier carte illisible (JSON abîmé).");
    }
    if (o?.format !== FORMAT) {
        throw new Error("Ce fichier n'est pas un fichier carte TrueGlide.");
    }
    if (o.version !== VERSION) {
        throw new Error(`Version du fichier carte non prise en charge : ${o.version}.`);
    }
    const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
    // TrueGlide (22/11/2026) : unsupported et cli sont lus par la carte hors ligne : absents = vides, autre type = refus
    if (
        !isObject(o.msp) ||
        (o.unsupported !== undefined && !isObject(o.unsupported)) ||
        (o.cli !== undefined && (!isObject(o.cli) || !Object.values(o.cli).every(Array.isArray))) ||
        (o.writes !== undefined && !Array.isArray(o.writes)) ||
        (o.simulee !== undefined && o.simulee !== null && !isObject(o.simulee)) ||
        (o.simulee?.commandes !== undefined && !Array.isArray(o.simulee.commandes))
    ) {
        throw new Error("Fichier carte incomplet (récolte absente) : refusé.");
    }
    // (contre-audit de 0829b0a1, E6) la relecture d'un envoi n'est prévue que dans le navigateur qui l'a fait : l'attente
    // n'est pas reprise du fichier ; les changements préparés, eux, restent
    delete o.enAttenteRelecture;
    o.unsupported ??= {};
    o.cli ??= {};
    o.writes ??= [];
    // audit du 06/11/2026 : un fichier carte ne peut contenir que des réglages (rien qui agisse tout de suite)
    if (MSPCodes) {
        const writes = [...o.writes, ...(o.simulee?.commandes ?? []).map((cli) => ({ cli }))];
        const bad = forbiddenWrite(writes, MSPCodes);
        if (bad) {
            throw new Error(
                `Ce fichier contient une commande qui n'est pas un réglage (${bad.cli ?? `MSP ${bad.code}`}) : refusé.`,
            );
        }
    }
    return o;
}
