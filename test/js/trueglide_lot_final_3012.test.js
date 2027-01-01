// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : carte hors ligne utilisée comme une carte branchée : CLI, onglets et presets ensemble (G3, G4, G5, G7, G9),
// liste « À corriger », et « save noreboot » / « exit » sur la carte simulée (P1).
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { OfflineBoard, emptyRecording, refairePreparation, writeCodes } from "../../src/js/trueglide/offline/board.js";
import {
    ecartsApresEnregistrement,
    estRadio,
    lecturesAttendues,
    listeACorriger,
} from "../../src/js/trueglide/offline/a_corriger.js";
import { addBoard, loadBoard, parseBoardFile } from "../../src/js/trueglide/offline/store.js";
import { FrameReader, fromHex, hex } from "../../src/js/trueglide/offline/frames.js";

const log = vi.hoisted(() => []);
vi.mock("../../src/js/gui_log", () => ({ gui_log: (t) => log.push(t) }));

const C = MSPCodes;
const E = JSON.parse(readFileSync("test/js/fixtures/table_msp_essais_1.48.0.json", "utf8"));
const cle = (lecture) => {
    const [nom, param = ""] = lecture.split(":");
    return `${C[nom]}:${param}`;
};
const PID = `${C.MSP_PID}:`;

function recolte() {
    const rec = emptyRecording();
    rec.carte = {
        profil: 0,
        profilRate: 0,
        profilBatterie: 0,
        api: "1.48.0",
        nom: "X",
        uid: "000000010000000200000003",
    };
    for (const [lecture, v] of Object.entries(E.depart.lu)) {
        rec.msp[cle(lecture)] = v;
    }
    rec.cli["dump all"] = E.depart.dump;
    rec.cli["diff all"] = ["batch start", "profile 0", "rateprofile 0", "save"];
    return rec;
}
const ouvrir = (rec = recolte()) => ({ rec, b: new OfflineBoard(rec, writeCodes(MSPCodes)) });
const msp = (b, nom, payload = "") => b.msp({ type: "msp", version: 2, code: C[nom], payload: fromHex(payload) });
// l'onglet Réglages de PID : lit la page, change un octet, renvoie toute la page
function onglet(b, lecture, ecriture, octet, valeur) {
    const page = new FrameReader("response").feed(msp(b, lecture).reply)[0].payload;
    const p = Uint8Array.from(page);
    p[octet] = valeur;
    return msp(b, ecriture, hex(p));
}
const envoi = (rec) => rec.writes.map((w) => w.cli ?? Object.keys(C).find((k) => C[k] === w.code));

beforeEach(() => {
    log.length = 0;
    localStorage.clear();
    setActivePinia(createPinia());
});

describe("G5 / D18 : CLI et onglets sur la même page", () => {
    it("CLI puis onglet : l'onglet montre la valeur tapée, et sa page la renvoie", () => {
        const { rec, b } = ouvrir();
        b.cli("set p_roll = 60");
        expect(onglet(b, "MSP_PID", "MSP_SET_PID", 1, 99).event).toBeUndefined();
        expect(rec.msp[PID].slice(0, 4)).toBe("3c63");
        expect(b.cli("get p_roll")).toContain("p_roll = 60");
        expect(b.cli("get i_roll")).toContain("i_roll = 99");
    });

    it("onglet puis CLI sur le même réglage : la dernière valeur gagne, partout", () => {
        const { rec, b } = ouvrir();
        onglet(b, "MSP_PID", "MSP_SET_PID", 0, 60);
        expect(b.cli("get p_roll")).toContain("p_roll = 60");
        b.cli("set p_roll = 70");
        expect(rec.msp[PID].slice(0, 2)).toBe("46");
        expect(envoi(rec)).toEqual(["MSP_SET_PID", "set p_roll = 70"]);
        expect(b.cli("dump all")).toContain("set p_roll = 70");
        expect(b.cli("diff all")).toContain("set p_roll = 70");
    });

    it("réglage écarté de la table : gardé, dit, et envoyé APRÈS la page de l'onglet, dans son profil", () => {
        const { rec, b } = ouvrir();
        rec.table.ecartes.push("p_roll");
        b.cli("set p_roll = 60");
        b.cli("profile 1");
        // la page de l'onglet a encore l'ancienne valeur
        onglet(b, "MSP_FILTER_CONFIG", "MSP_SET_FILTER_CONFIG", 1, 0x51);
        onglet(b, "MSP_PID", "MSP_SET_PID", 1, 99);
        const { event } = msp(b, "MSP_EEPROM_WRITE");
        expect(event.note).toMatch(/ne sait pas montrer set p_roll = 60/);
        expect(envoi(rec)).toEqual([
            "profile 1",
            "MSP_SET_FILTER_CONFIG",
            "MSP_SET_PID",
            "profile 0",
            "set p_roll = 60",
            "profile 1",
        ]);
    });

    it("réglage que le firmware mesuré n'a pas : envoyé après les onglets ; jamais lu par un onglet : reste à sa place", () => {
        const rec = recolte();
        rec.cli["dump all"] = ["set zz_nouveau = 1", ...rec.cli["dump all"]];
        const { b } = ouvrir(rec);
        b.cli("set zz_nouveau = 2");
        b.cli("set motor_kv = 1000");
        onglet(b, "MSP_PID", "MSP_SET_PID", 1, 99);
        msp(b, "MSP_EEPROM_WRITE");
        expect(envoi(rec)).toEqual(["set motor_kv = 1000", "MSP_SET_PID", "set zz_nouveau = 2"]);
    });

    it("récolte qui ne correspond pas à la table : réglage écarté, l'onglet n'est pas faussé", () => {
        const rec = recolte();
        rec.msp[PID] = `11${rec.msp[PID].slice(2)}`;
        const { b } = ouvrir(rec);
        expect(rec.table.ecartes).toEqual(["p_roll"]);
        b.cli("set p_roll = 60");
        expect(rec.msp[PID].slice(0, 2)).toBe("11");
    });
});

describe("enregistrer, quitter : comme une vraie carte", () => {
    it("G3 : « set » et écritures MSP dans le même « Enregistrer » d'un onglet : tout est gardé", () => {
        const { rec, b } = ouvrir();
        msp(b, "MSP2_CLI_SETTING", hex(new TextEncoder().encode("motor_kv = 1000")));
        onglet(b, "MSP_PID", "MSP_SET_PID", 1, 99);
        expect(msp(b, "MSP_EEPROM_WRITE").event).toBe("save");
        expect(envoi(rec)).toEqual(["set motor_kv = 1000", "MSP_SET_PID"]);
    });

    it("G4 : preset fermé sans enregistrer (« exit ») : aucune de ses lignes ne reste, ce qui était enregistré reste", () => {
        const { rec, b } = ouvrir();
        b.cli("set motor_kv = 1000");
        b.cliFromTab("save");
        const avant = JSON.stringify([rec.msp, rec.writes]);
        b.cliFromTab("set p_roll = 60");
        b.cliFromTab("feature GPS");
        b.cliFromTab("set zz_inconnu = 1");
        b.cliFromTab("exit");
        expect(JSON.stringify([rec.msp, rec.writes])).toBe(avant);
        expect(b.cli("get p_roll")).toContain("p_roll = 45");
        b.cliFromTab("save");
        expect(listeACorriger(rec)).toEqual([]);
    });

    it("preset enregistré quand même : les lignes refusées sont nommées dans « À corriger », et en sortent une fois corrigées", () => {
        const { rec, b } = ouvrir();
        b.cliFromTab("set p_roll = 60");
        b.cliFromTab("set zz_inconnu = 1");
        b.cliFromTab("feature NIMPORTE");
        const { event } = { event: (b.cliFromTab("save"), b.cliEvents.pop()) };
        expect(event.note).toMatch(/Le reste est gardé, 2 à corriger/);
        expect(rec.aCorriger.map((l) => l.reglage)).toEqual(["zz_inconnu", "feature NIMPORTE"]);
        // gardée dans le fichier de la carte
        expect(parseBoardFile(JSON.stringify(rec)).aCorriger).toHaveLength(2);
        rec.cli["dump all"] = [...rec.cli["dump all"], "set zz_inconnu = 0"];
        b.cliFromTab("set zz_inconnu = 1");
        b.cliFromTab("save");
        expect(rec.aCorriger.map((l) => l.reglage)).toEqual(["feature NIMPORTE"]);
    });

    it("lien radio : reconnu dans la liste, pour l'avertissement de l'envoi", () => {
        const ligne = (reglage) => ({ cle: `cli:${reglage}`, reglage });
        expect(
            ["serialrx_provider", "serial UART1 64 115200 57600 0 115200", "map AETR1234"].map((r) =>
                estRadio(ligne(r)),
            ),
        ).toEqual([true, true, true]);
        expect(estRadio(ligne("p_roll"))).toBe(false);
    });
});

describe("G7, G9 : noms et valeurs", () => {
    it("fonction inconnue : refusée tout de suite, comme par la carte", () => {
        const { rec, b } = ouvrir();
        expect(b.cli("feature NIMPORTE")[0]).toMatch(/^###ERROR/);
        expect(rec.writes).toEqual([]);
    });

    it("« get nom » : valeur récoltée, puis préparée, même si « get nom » n'a pas été lu à la récolte", () => {
        const rec = recolte();
        rec.cli.get = [
            "motor_kv = 1960",
            "Allowed range: 1 - 40000",
            "",
            "motor_poles = 14",
            "Allowed range: 4 - 255",
            "",
        ];
        const { b } = ouvrir(rec);
        expect(b.cli("get motor_kv")).toEqual(["motor_kv = 1960", "Allowed range: 1 - 40000", ""]);
        b.cli("set motor_kv = 1000");
        expect(b.cli("get motor_kv")[0]).toBe("motor_kv = 1000");
        expect(b.cli("get motor_")).toContain("motor_poles = 14");
    });

    it("une ligne préparée retirée : tout le reste est refait à partir de la récolte", () => {
        const { rec, b } = ouvrir();
        b.cli("set p_roll = 60");
        b.cli("feature GPS");
        onglet(b, "MSP_PID", "MSP_SET_PID", 1, 99);
        msp(b, "MSP_EEPROM_WRITE");
        refairePreparation(
            rec,
            writeCodes(MSPCodes),
            rec.writes.filter((w) => w.cli !== "feature GPS"),
        );
        expect(envoi(rec)).toEqual(["set p_roll = 60", "MSP_SET_PID"]);
        expect(rec.msp[cle("MSP_FEATURE_CONFIG")]).toBe(E.depart.lu.MSP_FEATURE_CONFIG);
        expect(rec.msp[PID].slice(0, 4)).toBe("3c63");
    });
});

describe("P3 : ce que la carte simulée n'a pas gardé", () => {
    const F = cle("MSP_FEATURE_CONFIG");
    it("GPS coupé par le firmware (pas de port série) : nommé, avec la raison", async () => {
        const avant = { [F]: "08044510" };
        const lectures = lecturesAttendues(
            [{ code: C.MSP_SET_FEATURE_CONFIG, payload: fromHex("88044510") }],
            avant,
            C,
        );
        expect(lectures).toEqual({ [F]: "88044510" });
        const { lignes } = await ecartsApresEnregistrement(lectures, { [F]: "08044510" }, C, () => null);
        expect(lignes).toHaveLength(1);
        expect(lignes[0]).toMatchObject({ reglage: "fonction GPS", valeur: "ON" });
        expect(lignes[0].raison).toMatch(/aucun port série/);
        expect((await ecartsApresEnregistrement(lectures, { [F]: "88044510" }, C, () => null)).lignes).toEqual([]);
    });
});

describe("P1 : carte simulée, CLI tapé dans son onglet", () => {
    async function port() {
        const { default: Port } = await import("../../src/js/protocols/OfflineBoardSerial.js");
        addBoard(Object.assign(recolte(), { simulee: { eeprom: "AAAA", base: "", commandes: [] } }));
        const p = new Port();
        const { id, rev } = loadBoard();
        Object.assign(p, { boardId: id, rev, connectionId: "offline", reader: new FrameReader("request") });
        p.carte = {
            envoyer: vi.fn(),
            arreter: vi.fn(),
            demarrer: vi.fn(async () => {}),
            lireMemoire: vi.fn(async () => new Uint8Array([9, 9, 9])),
        };
        p.ecritureFinie = async () => true;
        p.memoireEnregistree = vi.fn(async (eeprom) => {
            const rec = loadBoard();
            rec.simulee.eeprom = btoa(String.fromCharCode(...eeprom));
            p.garder(rec);
        });
        const taper = (t) => p.send(new TextEncoder().encode(t));
        return { p, taper };
    }

    it("« save noreboot » puis « exit » tout de suite : la mémoire enregistrée est relue avant de relancer la carte", async () => {
        const { p, taper } = await port();
        await taper("#set min_check = 1077\nsave noreboot\nexit\n");
        await vi.waitFor(() => expect(p.carte.demarrer).toHaveBeenCalled(), { timeout: 5000 });
        expect(p.memoireEnregistree).toHaveBeenCalledTimes(1);
        expect([...p.carte.demarrer.mock.calls[0][0]]).toEqual([9, 9, 9]);
        expect(log.join()).not.toMatch(/oublié/);
    });

    it("« Enregistrer » d'un onglet, puis « exit » moins d'une seconde après : même attente", async () => {
        const { p, taper } = await port();
        p.enregistrementSansRedemarrage();
        await taper("#exit\n");
        await vi.waitFor(() => expect(p.carte.demarrer).toHaveBeenCalled(), { timeout: 5000 });
        expect([...p.carte.demarrer.mock.calls[0][0]]).toEqual([9, 9, 9]);
    });

    it("« feature », « aux », « serial » sans « save », puis « exit » : comptés, et dits", async () => {
        const { taper } = await port();
        await taper("#feature GPS\naux 0 0 0 1300 1700\nserial UART1 1 115200 57600 0 115200\nget p_roll\nexit\n");
        expect(log.join()).toMatch(/3 commande\(s\) tapée\(s\) dans le CLI sans « save » : oubliées/);
    });

    it("« exit noreboot » : la carte n'est pas relancée, rien n'est oublié", async () => {
        const { p, taper } = await port();
        await taper("#feature GPS\nexit noreboot\n");
        await new Promise((r) => setTimeout(r, 50));
        expect(p.carte.demarrer).not.toHaveBeenCalled();
        expect(log.join()).not.toMatch(/oublié/);
        expect(p.cliBrut).toBe(false);
    });
});
