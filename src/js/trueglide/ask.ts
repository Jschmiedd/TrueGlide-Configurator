// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide (28/12/2026, audit du protocole hors ligne) : questions et messages dans l'application
// (TrueGlideConfirmDialog), à la place de confirm() et alert() du navigateur.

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

function show(text: string, options: AskOptions, info: boolean): Promise<boolean> {
    return queued(
        () =>
            new Promise<boolean>((resolve) => {
                const dialogStore = useDialogStore(pinia);
                const done = (answer: boolean) => {
                    dialogStore.close();
                    resolve(answer);
                };
                dialogStore.open(
                    "TrueGlideConfirmDialog",
                    { ...options, text, info },
                    { yes: () => done(true), no: () => done(false) },
                );
            }),
    );
}

/** Question : true seulement si le pilote clique le bouton d'accord ; Annuler, Échap ou clic à côté : false. */
export function askConfirm(text: string, options: AskOptions = {}): Promise<boolean> {
    return show(text, options, false);
}

/** Message seul, bouton « Fermer ». */
export async function tellUser(text: string, options: AskOptions = {}): Promise<void> {
    await show(text, options, true);
}
