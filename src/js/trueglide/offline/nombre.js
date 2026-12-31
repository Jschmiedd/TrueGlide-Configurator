// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : nombre de changements préparés d'une carte hors ligne, le même partout à l'écran : celui de la liste
// « Changements préparés » (des réglages ; ni les lignes « profile N », ni les pages d'onglet).

import MSPCodes from "../../msp/MSPCodes";
import { decodeIsolated } from "../../msp/MSPHelper";
import { enAttenteDeListe, writeCodes } from "./board.js";
import { lignesPreparees, remises } from "./retirer.js";
import { findBoardIndex, listBoards } from "./store.js";

/** Lignes de « Changements préparés » : [{ contexte, texte, retirable }]. */
export const changementsPrepares = (rec) => lignesPreparees(rec, writeCodes(MSPCodes), decodeIsolated);

/** Commandes envoyées sans être un changement : valeur d'avant remise après une page d'onglet. */
export const remisesPreparees = (rec) => remises(rec, writeCodes(MSPCodes));

/** Changements préparés pas encore envoyés d'une carte gardée. */
export function pendingCount(rec) {
    // liste pas encore recalculée : au moins un changement
    return changementsPrepares(rec).length || (enAttenteDeListe(rec) ? 1 : 0);
}

/**
 * TrueGlide (28/12/2026) : changements préparés de la carte que addBoard(recording) remplacerait (même drone), 0 sinon.
 * Avant, ouvrir un fichier carte du même drone les effaçait sans rien demander.
 */
export function pendingReplacedBy(recording, storage = globalThis.localStorage) {
    const index = findBoardIndex(recording?.carte?.uid, storage);
    return index >= 0 ? pendingCount(listBoards(storage).find((b) => b.index === index)?.rec) : 0;
}
