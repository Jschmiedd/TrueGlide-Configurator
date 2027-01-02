// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : carte gardée par une version d'avant le 30/12/2026 (ni « id » ni « rev »), déjà ouverte comme carte simulée.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { emptyRecording } from "../../src/js/trueglide/offline/board.js";
import { encodeRequest } from "../../src/js/trueglide/offline/frames.js";
import { CarteSimulee, actualiserListe } from "../../src/js/trueglide/offline/simulation.js";
import {
    addBoard,
    boardId,
    listBoards,
    loadBoard,
    openBoard,
    setActiveBoard,
} from "../../src/js/trueglide/offline/store.js";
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

    const texte = (x) => new TextEncoder().encode(x);

    it.each([
        ["bouton d'un onglet", [encodeRequest(MSPCodes.MSP_EEPROM_WRITE)]],
        ["« save » tapé dans le CLI", [texte("#"), texte("save\n")]],
    ])("page fermée juste après l'enregistrement (%s) : c'est noté", async (_, envois) => {
        const port = new OfflineBoardSerial();
        await port.connect();
        for (const octets of envois) {
            await port.send(octets);
        }
        clearTimeout(port.relectureEnAttente?.timer);
        expect(loadBoard().simulee.enregistrementEnCours).toBe(true);
    });

    it("« exit » sans « save » : la carte simulée repart de sa mémoire gardée, pas des réglages d'usine", async () => {
        const port = new OfflineBoardSerial();
        await port.connect();
        CarteSimulee.prototype.demarrer.mockClear();
        port.quitterCli([]);
        await vi.waitFor(() => expect(CarteSimulee.prototype.demarrer).toHaveBeenCalled());
        expect(CarteSimulee.prototype.demarrer.mock.calls[0][0]).toEqual(new Uint8Array([0, 0, 0]));
    });

    it("toutes les cartes gardées reçoivent un identifiant une fois pour toutes, et rien d'autre ne change", () => {
        const avant = garde();
        openBoard();
        const ids = listBoards().map((b) => boardId(b.rec));
        expect(ids.every(Boolean)).toBe(true);
        expect(new Set(ids).size).toBe(2);
        openBoard();
        expect(listBoards().map((b) => boardId(b.rec))).toEqual(ids);
        const apres = garde();
        for (const rec of apres.slots.filter(Boolean)) {
            delete rec.id;
        }
        expect(apres).toEqual(avant);
    });

    it("deux onglets du navigateur : un seul identifiant par carte", async () => {
        const [a, b] = [new OfflineBoardSerial(), new OfflineBoardSerial()];
        await a.connect();
        await b.connect();
        expect(a.boardId).toBeTruthy();
        expect(b.boardId).toBe(a.boardId);
    });

    it("carte pas active, puis choisie : ses enregistrements sont gardés, l'autre carte ne change pas", async () => {
        const autre = listBoards().find((x) => !x.active);
        const active = loadBoard().carte.uid;
        setActiveBoard(autre.index);
        const etat = garde();
        etat.slots[autre.index].simulee = { eeprom: "AAAA", base: BASE, commandes: [] };
        localStorage.setItem(KEY, JSON.stringify(etat));
        const port = new OfflineBoardSerial();
        await port.connect();
        await port.memoireEnregistree(new Uint8Array([1, 2, 3]), cartes.x, null);
        const [x, y] = [autre.rec.carte.uid, active].map((uid) => listBoards().find((z) => z.rec.carte.uid === uid));
        expect(x.rec.simulee.eeprom).toBe("AQID");
        expect(y.rec.simulee.eeprom).toBe("AAAA");
    });

    it("carte unique d'avant le 02/11/2026 (ancienne clé) : ouverte, et ses enregistrements sont gardés", async () => {
        const rec = garde().slots[garde().active];
        localStorage.clear();
        localStorage.setItem("trueglide-carte-hors-ligne", JSON.stringify(rec));
        const port = new OfflineBoardSerial();
        await port.connect();
        await port.memoireEnregistree(new Uint8Array([1, 2, 3]), cartes.x, null);
        expect(loadBoard().simulee.eeprom).toBe("AQID");
        expect(loadBoard().carte).toEqual(rec.carte);
    });

    it("mémoire du navigateur pleine : la carte ne s'ouvre pas, au lieu de perdre les changements", async () => {
        const avant = localStorage.getItem(KEY);
        vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
            throw new Error("quota");
        });
        const port = new OfflineBoardSerial();
        const etats = [];
        port.addEventListener("connect", (e) => etats.push(e.detail));
        expect(await port.connect()).toBe(false);
        expect(etats).toEqual([false]);
        expect(localStorage.getItem(KEY)).toBe(avant);
    });

    it("aucune carte gardée : null", () => {
        localStorage.clear();
        expect(openBoard()).toBeNull();
    });
});
