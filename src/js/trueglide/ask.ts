// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide (28/12/2026, audit du protocole hors ligne) : questions et messages dans l'application
// (TrueGlideConfirmDialog), à la place de confirm() et alert() du navigateur.

import { watch } from "vue";
import { useDialogStore } from "../../stores/dialog";
import { pinia } from "../pinia_instance";

export interface AskOptions {
    title?: string;
    yesText?: string;
    noText?: string;
}

let chain: Promise<unknown> = Promise.resolve();

// Une seule fenêtre à la fois : une question posée pendant une autre attend son tour.
function queued<T>(run: () => Promise<T>): Promise<T> {
    const next = chain.then(run, run);
    chain = next.catch(() => undefined);
    return next;
}

// TrueGlide (29/12/2026, audit) : attente au plus de 60 s qu'une autre fenêtre se ferme ; au-delà, la question est
// abandonnée (réponse « non ») : l'envoi en attente ne reste pas bloqué.
export const WAIT_OTHER_DIALOG_MS = 60000;

// Attend que l'autre fenêtre se ferme ; false au bout du temps.
function closed(dialogStore: ReturnType<typeof useDialogStore>): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
            stop();
            resolve(false);
        }, WAIT_OTHER_DIALOG_MS);
        const stop = watch(
            () => dialogStore.activeDialog,
            (now) => {
                if (!now) {
                    clearTimeout(timer);
                    stop();
                    resolve(true);
                }
            },
            { flush: "sync" },
        );
    });
}

function show(text: string, options: AskOptions, info: boolean): Promise<boolean> {
    return queued(async () => {
        const dialogStore = useDialogStore(pinia);
        // TrueGlide (28/12/2026, audit) : jamais par-dessus une autre fenêtre (elle disparaissait sans appeler ses
        // boutons). Revérifié juste avant d'ouvrir (29/12) : une fenêtre fermée puis une autre ouverte dans le même geste.
        while (dialogStore.activeDialog) {
            if (!(await closed(dialogStore))) {
                return false;
            }
        }
        return new Promise<boolean>((resolve) => {
            let stop: (() => void) | null = null;
            let settled = false;
            const done = (answer: boolean, close = true) => {
                if (settled) {
                    return;
                }
                settled = true;
                stop?.();
                if (close) {
                    dialogStore.close();
                }
                resolve(answer);
            };
            dialogStore.open(
                "TrueGlideConfirmDialog",
                { ...options, text, info },
                { yes: () => done(true), no: () => done(false) },
            );
            // TrueGlide (28/12/2026, audit) : une autre fenêtre prend la place (connexion perdue, redémarrage…) ou la
            // fenêtre est fermée sans réponse : « Annuler », sans fermer l'autre fenêtre
            const mine = dialogStore.activeDialog;
            stop = watch(
                () => dialogStore.activeDialog,
                (now) => {
                    if (now !== mine) {
                        done(false, false);
                    }
                },
                { flush: "sync" },
            );
        });
    });
}

/** Question : true seulement si le pilote clique le bouton d'accord ; Annuler, Échap ou clic à côté : false. */
export function askConfirm(text: string, options: AskOptions = {}): Promise<boolean> {
    return show(text, options, false);
}

/** Message seul, bouton « Fermer ». */
export async function tellUser(text: string, options: AskOptions = {}): Promise<void> {
    await show(text, options, true);
}
