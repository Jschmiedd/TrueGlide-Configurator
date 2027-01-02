// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : carte gardée par une version d'avant le 30/12/2026 (ni « id » ni « rev »), déjà ouverte comme carte simulée.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { emptyRecording } from "../../src/js/trueglide/offline/board.js";
import { CarteSimulee, actualiserListe } from "../../src/js/trueglide/offline/simulation.js";
import { addBoard, boardId, loadBoard, openBoard } from "../../src/js/trueglide/offline/store.js";
import OfflineBoardSerial from "../../src/js/protocols/OfflineBoardSerial.js";

const KEY = "trueglide-cartes-hors-ligne";
const BASE = "# version\nset osd_tim1 = 2560\nset p_roll = 45";
const DUMP = "# version\nset osd_tim1 = 2816\nset p_roll = 45";
const cartes = { x: { nom: "X", firmware: "F", api: "1.48.0", dossier: "simulee/x/" } };
const carte = (uid, simulee) =>
    Object.assign(emptyRecording(), { carte: { uid, nom: "X", firmware: "F", api: "1.48.0" }, ...simulee });
const garde = () => JSON.parse(localStorage.getItem(KEY));

beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    setActivePinia(createPinia());
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({ ok: true, json: async () => cartes })),
    );
    for (const f of ["demarrer", "entrerCli"]) {
        vi.spyOn(CarteSimulee.prototype, f).mockResolvedValue();
    }
    for (const f of ["arreter", "envoyer"]) {
        vi.spyOn(CarteSimulee.prototype, f).mockReturnValue();
    }
    vi.spyOn(CarteSimulee.prototype, "cli").mockImplementation(async () => DUMP);
    addBoard(carte("000000010000000200000009", {}));
    addBoard(
        carte("000000010000000200000003", {
            simulee: { eeprom: "AAAA", base: BASE, commandes: ["set p_roll = 50"], listePerimee: true },
        }),
    );
    const etat = garde();
    for (const rec of etat.slots.filter(Boolean)) {
        delete rec.id;
        delete rec.rev;
    }
    localStorage.setItem(KEY, JSON.stringify(etat));
});

describe("carte hors ligne sans identifiant, gardée par une version d'avant", { timeout: 30000 }, () => {
    it("un enregistrement fait après l'ouverture est gardé", async () => {
        expect(boardId(loadBoard())).toBeNull();
        const port = new OfflineBoardSerial();
        expect(await port.connect()).toBe(true);
        port.noterEnregistrement();
        expect(loadBoard().simulee.enregistrementEnCours).toBe(true);
        await port.memoireEnregistree(new Uint8Array([1, 2, 3]), cartes.x, null);
        expect(loadBoard().simulee.eeprom).toBe("AQID");
        expect(loadBoard().simulee.commandes).toEqual(["set osd_tim1 = 2816"]);
    });

    it("sa liste à envoyer se recalcule", async () => {
        expect(await actualiserListe(boardId(openBoard()))).toBe(true);
        expect(loadBoard().simulee.commandes).toEqual(["set osd_tim1 = 2816"]);
    });

    it("l'identifiant est gardé une fois pour toutes, et rien d'autre ne change", () => {
        const avant = garde();
        const id = boardId(openBoard());
        expect(id).toBeTruthy();
        expect(boardId(openBoard())).toBe(id);
        const apres = garde();
        expect(apres.slots[avant.active].id).toBe(id);
        delete apres.slots[avant.active].id;
        expect(apres).toEqual(avant);
    });

    it("mémoire du navigateur pleine : la carte ne s'ouvre pas, au lieu de perdre les changements", async () => {
        vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
            throw new Error("quota");
        });
        const port = new OfflineBoardSerial();
        const etats = [];
        port.addEventListener("connect", (e) => etats.push(e.detail));
        expect(await port.connect()).toBe(false);
        expect(etats).toEqual([false]);
    });

    it("aucune carte gardée : null", () => {
        localStorage.clear();
        expect(openBoard()).toBeNull();
    });
});
