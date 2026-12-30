// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide (29/12/2026, audit du lot II, D5) : avant CHAQUE envoi hors ligne, la carte est redémarrée sans rien
// enregistrer, puis relue. Sa mémoire vive est alors celle de sa mémoire enregistrée : rien de laissé par l'onglet ESC
// (passerelle, essai des moteurs), le CLI ou un onglet. Gardé en mémoire du logiciel seulement (pas dans le navigateur,
// qui peut perdre ou garder une marque à tort) : la carte est « propre » seulement si la connexion en cours suit un
// redémarrage demandé ici (moins de 60 s avant, au plus une coupure de liaison entre les deux), si la carte le prouve
// (« System Uptime » de « status » plus court que le temps écoulé depuis la demande), et si rien n'a été écrit depuis
// (MSP, CLI). Un envoi consomme ce redémarrage. (Audit du 29/12 : une carte sur batterie, en UART ou en BLE peut ne
// pas redémarrer, ou être reconnectée bien plus tard après des changements faits par un autre logiciel.)
import MSPCodes from "../msp/MSPCodes";
import { cliWriteRefused, makeWriteGuard, type WriteGuard } from "./api_guard";

let isWrite: WriteGuard | null = null;
let writes = 0;
// heure de la demande de redémarrage, et coupures de liaison vues depuis
let requestedAt: number | null = null;
let closesSinceRequest = 0;
// liaison ouverte (finishOpen) : une même coupure arrive deux fois (finishClose puis l'événement « disconnect », onClosed) ;
// elle n'est comptée qu'une fois (DÉVELOPPEMENT, relecture de ed035187)
let linkUp = false;
// connexion « propre » : nombre d'écritures à ce moment, et heure de la demande qu'elle suit
let cleanAt: number | null = null;
let rebootRequestedAt: number | null = null;
export const CLEAN_REBOOT_MAX_MS = 60000;
const now = () => Date.now();

/** Appelé pour chaque trame MSP envoyée : compte les écritures (mêmes règles que la lecture seule). */
export function noteMsp(code: number, data?: ArrayLike<number> | false): void {
    isWrite ??= makeWriteGuard(MSPCodes);
    if (isWrite(code, data)) {
        writes++;
    }
}

/** Commande du CLI par MSP : compte celles qui peuvent écrire. */
export function noteCli(line: string): void {
    if (cliWriteRefused(line)) {
        writes++;
    }
}

/** Ligne tapée dans l'onglet CLI (liaison brute) : comptée comme une écriture, toujours. */
export function noteRawCli(): void {
    writes++;
}

/** Redémarre la carte sans enregistrer ; la prochaine connexion sera « propre ». */
export function requestCleanReboot(reboot: () => void): void {
    requestedAt = now();
    closesSinceRequest = 0;
    cleanAt = null;
    rebootRequestedAt = null;
    reboot();
}

/** À chaque connexion terminée (finishOpen). */
export function connectionOpened(): void {
    const fresh = requestedAt !== null && closesSinceRequest <= 1 && now() - requestedAt <= CLEAN_REBOOT_MAX_MS;
    cleanAt = fresh ? writes : null;
    rebootRequestedAt = fresh ? requestedAt : null;
    requestedAt = null;
    closesSinceRequest = 0;
    linkUp = true;
}

/** Déconnexion : plus rien n'est sûr ; une 2e coupure après la demande l'annule (elle ne suit plus le redémarrage). */
export function connectionClosed(): void {
    cleanAt = null;
    rebootRequestedAt = null;
    const counted = linkUp;
    linkUp = false;
    if (requestedAt !== null && counted) {
        closesSinceRequest++;
        if (closesSinceRequest > 1) {
            requestedAt = null;
        }
    }
    if (requestedAt !== null && now() - requestedAt > CLEAN_REBOOT_MAX_MS) {
        requestedAt = null;
    }
}

export function isCleanBoot(): boolean {
    return cleanAt !== null && cleanAt === writes && rebootRequestedAt !== null;
}

/** Temps de fonctionnement de la carte lu dans « status » (« System Uptime: 12 seconds »), en secondes, ou null. */
export function uptimeSeconds(lines: readonly unknown[]): number | null {
    for (const l of lines ?? []) {
        const m = String(l).match(/System Uptime:\s*(\d+)\s*seconds/i);
        if (m) {
            return Number(m[1]);
        }
    }
    return null;
}

/**
 * Preuve du redémarrage : la carte est propre (isCleanBoot) ET « status » donne un temps de fonctionnement plus court
 * que le temps écoulé depuis la demande de redémarrage (marge 2 s), lui-même sous 60 s à la connexion.
 */
export async function proveCleanBoot(sendFn: (command: string) => Promise<readonly unknown[]>): Promise<boolean> {
    if (!isCleanBoot() || rebootRequestedAt === null) {
        return false;
    }
    const since = rebootRequestedAt;
    let lines: readonly unknown[];
    try {
        lines = await sendFn("status");
    } catch {
        return false;
    }
    const up = uptimeSeconds(lines);
    return up !== null && isCleanBoot() && up * 1000 <= now() - since + 2000;
}

/** Un envoi commence à écrire : le redémarrage est utilisé, le suivant en demandera un autre. */
export function consumeCleanBoot(): void {
    cleanAt = null;
    rebootRequestedAt = null;
}

// TrueGlide (contre-audit de b6528127, D3) : envoi hors ligne coupé (page rechargée, onglet fermé, navigateur planté) :
// les écritures déjà faites restent en mémoire vive de la carte, et un « Sauvegarder » d'onglet les rendrait
// permanentes. Une marque est gardée dans le navigateur pendant l'envoi ; à la connexion suivante, la carte est
// redémarrée sans rien enregistrer. localStorage (pas sessionStorage) : la marque survit à la fermeture du navigateur.
const SEND_KEY = "trueglide-envoi-en-cours";
let sending = false;

function sendStorage(): Storage | null {
    try {
        return globalThis.localStorage ?? null;
    } catch {
        return null;
    }
}

function onBeforeUnload(event: BeforeUnloadEvent): void {
    event.preventDefault();
    // anciens navigateurs : le texte n'est pas montré, mais il faut une valeur pour avoir la question
    event.returnValue = "";
}

/** Numéro unique de la carte, comme boardIdentity (offline/identity.js) : 3 mots de 32 bits en hexadécimal. */
export function uidHex(uid: unknown): string {
    return Array.isArray(uid) ? uid.map((n) => (Number(n) >>> 0).toString(16).padStart(8, "0")).join("") : "";
}

/** Carte qui se connecte : son numéro unique (vide s'il est inconnu) ; offline : la carte hors ligne. */
export interface ConnectingBoard {
    uid?: string;
    offline?: boolean;
}

// TrueGlide (contre-audit de 0829b0a1, E2) : la marque garde le numéro unique de la carte de l'envoi ; seule CETTE carte
// la consomme (jamais la carte hors ligne, ni un autre drone). Ancienne marque (date seule) ou numéro inconnu : toute
// vraie carte la consomme (prudent : un redémarrage de trop ne coûte rien).
function markUid(raw: string): string {
    try {
        const o = JSON.parse(raw) as { uid?: unknown };
        return typeof o?.uid === "string" ? o.uid : "";
    } catch {
        return "";
    }
}

/** Juste avant la première écriture d'un envoi : marque gardée, et question du navigateur si on quitte la page. */
export function markSendStarted(uid = ""): void {
    sending = true;
    try {
        sendStorage()?.setItem(SEND_KEY, JSON.stringify({ date: new Date().toISOString(), uid }));
    } catch {
        // navigateur qui refuse d'écrire : la garde de la page reste
    }
    globalThis.addEventListener?.("beforeunload", onBeforeUnload);
}

/**
 * Fin de l'envoi : garde de la page retirée. La marque n'est retirée que si l'envoi a fini proprement (keep: false) ;
 * TrueGlide (contre-audit de 0829b0a1, E1) : envoi arrêté après des écritures (liaison coupée, refus, « save » pas
 * confirmé) : la marque reste, la carte est redémarrée sans enregistrer à sa prochaine connexion. Sans effet si cet
 * onglet n'envoyait pas.
 */
export function markSendEnded({ keep = false }: { keep?: boolean } = {}): void {
    if (!sending) {
        return;
    }
    sending = false;
    if (!keep) {
        try {
            sendStorage()?.removeItem(SEND_KEY);
        } catch {
            // rien
        }
    }
    globalThis.removeEventListener?.("beforeunload", onBeforeUnload);
}

/** Vrai si un envoi a commencé sans finir proprement (dans cet onglet ou un onglet disparu), pour cette carte. */
export function interruptedSendPending(board: ConnectingBoard = {}): boolean {
    try {
        const raw = sendStorage()?.getItem(SEND_KEY);
        if (sending || !raw || board.offline) {
            return false;
        }
        const uid = markUid(raw);
        return !uid || board.uid === undefined || board.uid === uid;
    } catch {
        return false;
    }
}

/**
 * À la connexion d'une carte : si un envoi vers elle a été coupé, retire la marque, la redémarre (rien n'est
 * enregistré) et rend true ; la connexion qui suit relit la carte. Sinon false (la marque reste pour sa carte).
 */
export function rebootAfterInterruptedSend(reboot: () => void, board: ConnectingBoard = {}): boolean {
    if (!interruptedSendPending(board)) {
        return false;
    }
    try {
        sendStorage()?.removeItem(SEND_KEY);
    } catch {
        // rien
    }
    reboot();
    return true;
}
