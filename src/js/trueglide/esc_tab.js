// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : onglet ESC. Il affiche TrueGlide ESC Configurator (logiciel public séparé, licence AGPL v3) dans une
// version figée, sans fusionner le code. Une seule connexion USB à la fois : le Configurator se déconnecte de la carte
// en entrant dans l'onglet, et demande à l'onglet de libérer le port avant d'en sortir (refusé pendant un flash).

// Version figée de la page de TrueGlide ESC Configurator (dépôt Jschmiedd/TrueGlide-ESC-Configurator) : v44
// (318101c ; nouvelle adresse, versions précédentes laissées telles quelles). Comme la v43, plus : après un flash qui
// n'a pas abouti, rien n'est écrit dans l'ESC tant qu'il n'a pas été relu. Validée au banc TGE-V44 (16/12) ; même
// version que /app/ du site ESC (décision de Johann du 16/12 : « OUI POUR APP EN V44 », « et onglet trueglide esc en v44 »).
export const ESC_TAB_URL = "https://jschmiedd.github.io/TrueGlide-ESC-Configurator/onglet/v44/";
export const ESC_TAB_ORIGIN = new URL(ESC_TAB_URL).origin;

const RELEASE_TIMEOUT_MS = 3000;

const state = { frame: null, connected: false, pending: null };

// Message venant de l'onglet ESC : { source: "trueglide-esc", event: "ready" | "connected" | "disconnected" | "busy" }.
// Retourne l'événement reconnu, ou null pour un message étranger (autre origine ou autre source).
export function readEscMessage(event, origin = ESC_TAB_ORIGIN) {
    if (!event || event.origin !== origin || !event.data || event.data.source !== "trueglide-esc") {
        return null;
    }
    const known = ["ready", "connected", "disconnected", "busy"];
    return known.includes(event.data.event) ? event.data.event : null;
}

// TrueGlide (29/12/2026, lot II) : l'onglet ESC a pris la carte (passerelle vers les ESC, ou essai des moteurs). En
// sortant de la passerelle, le firmware remet les sorties moteur au niveau bas mais ne redémarre pas
// (src/main/io/serial_4way.c, esc4wayRelease) : à la reconnexion, la carte est redémarrée (sans rien enregistrer) et
// relue avant toute écriture. Gardé pour la session du navigateur (un rechargement de la page ne l'efface pas).
const PASSTHROUGH_KEY = "trueglide-passerelle-esc";

function storage() {
    try {
        return globalThis.sessionStorage ?? null;
    } catch {
        return null;
    }
}

// TrueGlide (contre-audit de 0829b0a1, E2) : l'onglet ESC choisit lui-même son port : la carte qu'il a prise n'est pas
// connue ici (elle peut être un autre drone que le dernier connecté). Après la passerelle, CHAQUE vraie carte est donc
// redémarrée une fois à sa connexion ; la marque garde la liste de celles déjà redémarrées (jamais la carte hors ligne).
function rebooted() {
    try {
        const list = JSON.parse(storage()?.getItem(PASSTHROUGH_KEY) ?? "[]");
        return Array.isArray(list) ? list : [];
    } catch {
        return [];
    }
}

export function escPassthroughPending(board = {}) {
    if (!storage()?.getItem(PASSTHROUGH_KEY) || board.offline) {
        return false;
    }
    return board.uid === undefined || !rebooted().includes(board.uid);
}

// navigateur qui refuse d'écrire (fenêtre privée, plein) : sans effet, la carte est de toute façon redémarrée avant
// chaque envoi hors ligne (clean_boot.ts, audit D5)
function markEscPassthrough() {
    try {
        storage()?.setItem(PASSTHROUGH_KEY, "[]");
    } catch {
        // rien
    }
}

/**
 * À la connexion d'une carte : si l'onglet ESC a servi depuis son dernier redémarrage, la redémarre (reboot : rien
 * n'est enregistré) et rend true ; la connexion qui suit relit la carte. Sinon false.
 */
export function rebootAfterEscPassthrough(reboot, board = {}) {
    if (!escPassthroughPending(board)) {
        return false;
    }
    try {
        if (board.uid === undefined) {
            storage()?.removeItem(PASSTHROUGH_KEY);
        } else {
            storage()?.setItem(PASSTHROUGH_KEY, JSON.stringify([...rebooted(), board.uid]));
        }
    } catch {
        // écriture refusée : marque retirée, sinon la carte redémarrerait à chaque connexion
        storage()?.removeItem(PASSTHROUGH_KEY);
    }
    reboot();
    return true;
}

function onMessage(event) {
    const what = readEscMessage(event);
    if (!what) {
        return;
    }
    if (what === "connected") {
        state.connected = true;
        markEscPassthrough();
    } else if (what === "disconnected") {
        state.connected = false;
    }
    if (state.pending && (what === "disconnected" || what === "busy")) {
        const resolve = state.pending;
        state.pending = null;
        resolve(what);
    }
}

export function attachEscFrame(frame) {
    state.frame = frame;
    state.connected = false;
    globalThis.addEventListener?.("message", onMessage);
}

export function detachEscFrame() {
    globalThis.removeEventListener?.("message", onMessage);
    state.frame = null;
    state.connected = false;
    state.pending = null;
    releaseInFlight = null;
}

export function isEscTabHoldingPort() {
    return Boolean(state.frame && state.connected);
}

// Demande à l'onglet ESC de libérer le port USB. Résultat : "disconnected" (port libre), "busy" (lecture, écriture ou
// flash en cours : ne pas quitter), ou "timeout" (pas de réponse : l'onglet sera fermé, ce qui ferme son port).
// TrueGlide (audit du 07/11/2026, F7) : une seule demande à la fois. Un 2e clic reçoit la réponse de la 1re (avant, il
// l'écrasait : la 1re répondait « timeout » et l'onglet se fermait même pendant un flash qui avait répondu « busy »).
let releaseInFlight = null;
export function requestEscRelease(timeoutMs = RELEASE_TIMEOUT_MS) {
    if (!isEscTabHoldingPort()) {
        return Promise.resolve("disconnected");
    }
    if (releaseInFlight) {
        return releaseInFlight;
    }
    releaseInFlight = new Promise((resolve) => {
        const finish = (what) => {
            releaseInFlight = null;
            resolve(what);
        };
        const timer = setTimeout(() => {
            state.pending = null;
            finish("timeout");
        }, timeoutMs);
        state.pending = (what) => {
            clearTimeout(timer);
            finish(what);
        };
        state.frame.contentWindow.postMessage(
            { source: "trueglide-configurator", command: "disconnect" },
            ESC_TAB_ORIGIN,
        );
    });
    return releaseInFlight;
}
