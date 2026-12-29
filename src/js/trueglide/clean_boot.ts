// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide (29/12/2026, audit du lot II, D5) : avant CHAQUE envoi hors ligne, la carte est redémarrée sans rien
// enregistrer, puis relue. Sa mémoire vive est alors celle de sa mémoire enregistrée : rien de laissé par l'onglet ESC
// (passerelle, essai des moteurs), le CLI ou un onglet. Gardé en mémoire du logiciel seulement (pas dans le navigateur,
// qui peut perdre ou garder une marque à tort) : la carte est « propre » seulement si la connexion en cours suit un
// redémarrage demandé ici, et si rien n'a été écrit depuis (MSP, CLI). Un envoi consomme ce redémarrage.
import MSPCodes from "../msp/MSPCodes";
import { cliWriteRefused, makeWriteGuard, type WriteGuard } from "./api_guard";

let isWrite: WriteGuard | null = null;
let writes = 0;
let requested = false;
let cleanAt: number | null = null;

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
    requested = true;
    cleanAt = null;
    reboot();
}

/** À chaque connexion terminée (finishOpen). */
export function connectionOpened(): void {
    cleanAt = requested ? writes : null;
    requested = false;
}

/** Déconnexion : plus rien n'est sûr. */
export function connectionClosed(): void {
    cleanAt = null;
}

export function isCleanBoot(): boolean {
    return cleanAt !== null && cleanAt === writes;
}

/** Un envoi commence à écrire : le redémarrage est utilisé, le suivant en demandera un autre. */
export function consumeCleanBoot(): void {
    cleanAt = null;
}
