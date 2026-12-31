// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : page fermée entre l'enregistrement de la carte simulée et le calcul de la liste à envoyer.
import { beforeEach, describe, expect, it, vi } from "vitest";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { createPinia, setActivePinia } from "pinia";
import { OfflineBoard, emptyRecording, writeCodes } from "../../src/js/trueglide/offline/board.js";
import { encodeRequest } from "../../src/js/trueglide/offline/frames.js";
import { i18n } from "../../src/js/localization";
import { CarteSimulee, actualiserListe } from "../../src/js/trueglide/offline/simulation.js";
import { dumpDelta } from "../../src/js/trueglide/offline/delta.js";
import { addBoard, loadBoard } from "../../src/js/trueglide/offline/store.js";
import { pendingCount } from "../../src/js/trueglide/offline/nombre.js";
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
    // le module de la carte simulée se charge à la demande : plus d'une seconde sur une machine occupée
    await vi.waitFor(() => expect(CarteSimulee.prototype.cli).toHaveBeenCalled(), { timeout: 20000 });
}

describe("liste à envoyer de la carte simulée pas encore calculée", { timeout: 30000 }, () => {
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

describe("page fermée juste après « Enregistrer », avant la lecture de la mémoire", { timeout: 30000 }, () => {
    const EEPROM_WRITE = encodeRequest(MSPCodes.MSP_EEPROM_WRITE);
    const texte = (t) => new TextEncoder().encode(t);
    const ouvrir = async () => {
        vi.spyOn(CarteSimulee.prototype, "envoyer").mockReturnValue();
        const port = new OfflineBoardSerial();
        await port.connect();
        return port;
    };

    it.each([
        ["bouton d'un onglet", [EEPROM_WRITE]],
        ["« save » d'un preset", [texte("\u0002save\n\u0003")]],
        ["« save » tapé dans le CLI", [texte("#"), texte("save\n")]],
        ["« save noreboot » tapé dans le CLI", [texte("#"), texte("save noreboot\n")]],
    ])("%s : noté tout de suite, compté comme pas envoyé", async (_, envois) => {
        const port = await ouvrir();
        for (const octets of envois) {
            await port.send(octets);
        }
        clearTimeout(port.relectureEnAttente?.timer);
        expect(loadBoard().simulee).toMatchObject({ enregistrementEnCours: true, commandes: [] });
        expect(pendingCount(loadBoard())).toBe(1);
        // page rouverte : dit au pilote, et toujours noté jusqu'au prochain enregistrement complet
        const dit = vi.spyOn(i18n, "getMessage");
        await ouvrir();
        expect(dit).toHaveBeenCalledWith("tfOfflineSaveLost");
        expect(loadBoard().simulee.enregistrementEnCours).toBe(true);
    });

    it("mémoire lue : la note est retirée et la liste est faite", async () => {
        const port = await ouvrir();
        await port.send(EEPROM_WRITE);
        clearTimeout(port.relectureEnAttente.timer);
        await port.memoireEnregistree(new Uint8Array([1, 2, 3]), cartes.x, null);
        expect(loadBoard().simulee.enregistrementEnCours).toBeUndefined();
        expect(loadBoard().simulee.commandes).toEqual(["set osd_tim1 = 2816"]);
    });

    it("lecture ou réglage sans enregistrement : rien n'est noté", async () => {
        const port = await ouvrir();
        await port.send(encodeRequest(MSPCodes.MSP_PID));
        await port.send(texte("#"));
        await port.send(texte("set p_roll = 50\n"));
        expect(loadBoard().simulee.enregistrementEnCours).toBeUndefined();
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
