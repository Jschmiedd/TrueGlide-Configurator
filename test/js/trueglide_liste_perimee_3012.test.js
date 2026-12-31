// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : page fermée entre l'enregistrement de la carte simulée et le calcul de la liste à envoyer.
import { beforeEach, describe, expect, it, vi } from "vitest";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { createPinia, setActivePinia } from "pinia";
import { OfflineBoard, emptyRecording, writeCodes } from "../../src/js/trueglide/offline/board.js";
import { CarteSimulee, actualiserListe } from "../../src/js/trueglide/offline/simulation.js";
import { dumpDelta } from "../../src/js/trueglide/offline/delta.js";
import { addBoard, loadBoard, pendingCount } from "../../src/js/trueglide/offline/store.js";
import OfflineBoardSerial from "../../src/js/protocols/OfflineBoardSerial.js";

const BASE = "# version\nset osd_tim1 = 2560\nset p_roll = 45";
const cartes = { x: { nom: "X", firmware: "F", api: "1.48.0", dossier: "simulee/x/" } };
let dump;

beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    setActivePinia(createPinia());
    dump = "# version\nset osd_tim1 = 2816\nset p_roll = 45";
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({ ok: true, json: async () => cartes })),
    );
    vi.spyOn(CarteSimulee.prototype, "demarrer").mockResolvedValue();
    vi.spyOn(CarteSimulee.prototype, "entrerCli").mockResolvedValue();
    vi.spyOn(CarteSimulee.prototype, "arreter").mockReturnValue();
    vi.spyOn(CarteSimulee.prototype, "cli").mockImplementation(async () => dump);
    addBoard(
        Object.assign(emptyRecording(), {
            carte: { uid: "000000010000000200000003", nom: "X", firmware: "F", api: "1.48.0" },
            simulee: { eeprom: "AAAA", base: BASE, commandes: [] },
        }),
    );
});

// l'onglet enregistre, et la page est fermée avant la fin du calcul
async function enregistrerPuisFermer() {
    const port = new OfflineBoardSerial();
    const rec = loadBoard();
    Object.assign(port, { boardId: rec.id, rev: rec.rev ?? 0 });
    CarteSimulee.prototype.cli.mockImplementationOnce(() => new Promise(() => {}));
    void port.memoireEnregistree(new Uint8Array([1, 2, 3]), cartes.x, null);
    await vi.waitFor(() => expect(CarteSimulee.prototype.cli).toHaveBeenCalled());
}

describe("liste à envoyer de la carte simulée pas encore calculée", () => {
    it("les réglages comptent comme pas envoyés, et la liste est refaite avant l'envoi", async () => {
        await enregistrerPuisFermer();
        expect(pendingCount(loadBoard())).toBe(1);
        // rien d'autre n'est préparé avant, sur la carte récoltée
        const recoltee = loadBoard();
        new OfflineBoard(recoltee, writeCodes(MSPCodes)).cli("set p_roll = 50");
        expect(recoltee.writes).toEqual([]);
        expect(await actualiserListe(loadBoard().id)).toBe(true);
        expect(loadBoard().simulee.commandes).toEqual(["set osd_tim1 = 2816"]);
        expect(loadBoard().simulee.listePerimee).toBeUndefined();
        expect(loadBoard().simulee.eeprom).toBe("AQID");
    });

    it("calcul impossible : pas à jour, rien n'est perdu", async () => {
        await enregistrerPuisFermer();
        CarteSimulee.prototype.demarrer.mockRejectedValueOnce(new Error("panne"));
        expect(await actualiserListe(loadBoard().id)).toBe(false);
        expect(loadBoard().simulee.listePerimee).toBe(true);
        expect(pendingCount(loadBoard())).toBe(1);
    });

    it("liste déjà à jour : rien n'est recalculé", async () => {
        expect(await actualiserListe(loadBoard().id)).toBe(true);
        expect(CarteSimulee.prototype.cli).not.toHaveBeenCalled();
    });
});

describe("bande VTX ajoutée sans être remplie", () => {
    const vide = "vtxtable band 1            CUSTOM";

    it("seul le nombre de bandes part : la carte refuserait la ligne vide", () => {
        expect(dumpDelta("vtxtable bands 0", `vtxtable bands 1\n${vide}`)).toEqual(["vtxtable bands 1"]);
    });

    it("bande qui existait, puis vidée : la ligne reste, rien n'est caché", () => {
        const avant = "vtxtable bands 1\nvtxtable band 1 BOSCAM_A A CUSTOM 5865";
        expect(dumpDelta(avant, `vtxtable bands 1\n${vide}`)).toEqual([vide]);
    });
});
