// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : audit de a0f32903 (R1 à R4) : une ligne préparée est reconnue avec son profil ; le dernier résultat d'un
// réglage compte ; une commande mise de côté garde le réglage d'avant.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { mount } from "@vue/test-utils";
import MSPCodes from "../../src/js/msp/MSPCodes";
import Listes from "../../src/components/trueglide/TrueGlidePreparedLists.vue";
import { OfflineBoard, emptyRecording, writeCodes } from "../../src/js/trueglide/offline/board.js";
import { listeACorriger } from "../../src/js/trueglide/offline/a_corriger.js";
import { dumpApresEnvoi, dumpDelta } from "../../src/js/trueglide/offline/delta.js";
import { fromHex } from "../../src/js/trueglide/offline/frames.js";
import { nouveauDepart } from "../../src/js/trueglide/offline/accord.js";
import { mettreDeCote } from "../../src/js/trueglide/offline/retirer.js";
import { i18n } from "../../src/js/localization";
import { noterListe } from "../../src/js/trueglide/offline/simulation.js";
import { addBoard, commandesSimulees, loadBoard } from "../../src/js/trueglide/offline/store.js";

vi.mock("../../src/js/gui_log", () => ({ gui_log: () => {} }));

const C = MSPCodes;
const E = JSON.parse(readFileSync("test/js/fixtures/table_msp_essais_1.48.0.json", "utf8"));

function recolte(extra = {}) {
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
        const [nom, param = ""] = lecture.split(":");
        rec.msp[`${C[nom]}:${param}`] = v;
    }
    rec.cli["dump all"] = E.depart.dump;
    rec.cli["diff all"] = ["batch start", "profile 0", "rateprofile 0", "save"];
    // plage donnée par la carte
    rec.cli["get p_roll"] = ["p_roll = 45", "Allowed range: 0 - 250"];
    return Object.assign(rec, extra);
}
const ouvrir = (rec = recolte()) => new OfflineBoard(rec, writeCodes(MSPCodes));
const taper = (b, ...lignes) => lignes.map((l) => b.cliFromTab(l));
const enregistrer = (b) => b.msp({ type: "msp", version: 2, code: C.MSP_EEPROM_WRITE, payload: new Uint8Array() });
const ecrire = (b, nom, octets) => b.msp({ type: "msp", version: 2, code: C[nom], payload: Uint8Array.from(octets) });
// valeur de p_roll dans chaque profil du dump de la carte hors ligne
function pRoll(rec) {
    const out = {};
    let profil = null;
    for (const l of ouvrir(structuredClone(rec)).cli("dump all")) {
        profil = /^profile (\d)$/.exec(l)?.[1] ?? profil;
        const v = /^set p_roll = (\d+)$/.exec(l)?.[1];
        if (v) {
            out[profil] ??= v;
        }
    }
    return out;
}

const BASE = ["set motor_kv = 1000", "profile 0", "set p_roll = 45", "profile 1", "set p_roll = 45", "profile 0"];
const simulee = (commandes, extra = {}) =>
    recolte({ simulee: { eeprom: "AAAA", base: BASE.join("\n"), commandes, ...extra } });

// l'écran « Changements préparés » de cette carte, et « Retirer » sur la ligne qui contient ce texte
function ecran(rec) {
    addBoard(rec);
    const w = mount(Listes, {
        props: { rec: loadBoard() },
        global: { stubs: { UButton: { template: "<button @click=\"$emit('click')\"><slot /></button>" } } },
    });
    const lignes = () => w.find("[data-testid=prepared]").findAll("li");
    return {
        textes: () => lignes().map((l) => l.text()),
        bouton: (n) => lignes()[n].find("button"),
        // la ligne qui commence par ce texte
        ligne: (debut) => lignes().find((l) => nettoyer(l.text()).startsWith(debut)),
        wrapper: w,
    };
}
// préparation enregistrée sur la carte récoltée
function preparee(...lignes) {
    const b = ouvrir();
    taper(b, ...lignes);
    enregistrer(b);
    return b.rec;
}
const nettoyer = (t) =>
    t
        .replace(/\s+/g, " ")
        .replace(/ ?(tfToFixRemove|Retirer|Remove|undefined)$/, "")
        .trim();

let getMessage;
beforeEach(() => {
    getMessage = vi.spyOn(i18n, "getMessage");
    localStorage.clear();
    setActivePinia(createPinia());
});

describe("R1 : « profile N » ne se retire pas seul", () => {
    const COMMANDES = ["profile 1", "set p_roll = 60", "profile 0"];

    it.each([
        ["simulée", () => simulee(COMMANDES)],
        ["récoltée", () => preparee(...COMMANDES)],
    ])("carte %s : le profil est dit à côté du réglage, pas proposé à part", (_, faire) => {
        const e = ecran(faire());
        expect(e.textes().map(nettoyer)).toEqual(["profile 1p_roll : 45 → 60"]);
        expect(e.bouton(0).exists()).toBe(true);
    });

    it("carte récoltée : un « set » retiré, les autres restent dans leur profil", async () => {
        const rec = preparee("profile 1", "set p_roll = 60", "set i_roll = 61", "profile 0", "set p_roll = 62");
        await ecran(rec).ligne("profile 1p_roll").find("button").trigger("click");
        expect(loadBoard().writes.map((w) => w.cli)).toEqual([
            "profile 1",
            "set i_roll = 61",
            "profile 0",
            "set p_roll = 62",
        ]);
        expect(pRoll(loadBoard())).toMatchObject({ 0: "62", 1: "45" });
    });

    it.each([
        ["simulée", () => simulee(COMMANDES), (rec) => commandesSimulees(rec)],
        ["récoltée", () => preparee(...COMMANDES), (rec) => rec.writes.map((w) => w.cli)],
    ])("carte %s : dernier réglage retiré, plus aucun changement de profil ne reste", async (_, faire, lignes) => {
        await ecran(faire()).bouton(0).trigger("click");
        expect(lignes(loadBoard())).toEqual([]);
    });

    it("changement de profil voulu, sans réglage : il se retire", async () => {
        await ecran(simulee(["profile 1"]))
            .bouton(0)
            .trigger("click");
        expect(commandesSimulees(loadBoard())).toEqual([]);
        const b = ouvrir();
        taper(b, "profile 1");
        enregistrer(b);
        localStorage.clear();
        await ecran(b.rec).bouton(0).trigger("click");
        expect(loadBoard().writes).toEqual([]);
    });

    it("carte récoltée, onglet PID après un changement de profil : le profil ne se retire pas", () => {
        const b = ouvrir();
        ecrire(b, "MSP_SELECT_SETTING", [1]);
        const page = fromHex(b.rec.msp[`${C.MSP_PID}:`]);
        page[0] = 60;
        ecrire(b, "MSP_SET_PID", page);
        enregistrer(b);
        // en clair, dans son profil ; le profil 1 reste actif après l'envoi : dit aussi
        expect(ecran(b.rec).textes().map(nettoyer)).toEqual(["profile 1p_roll : 45 → 60", "profile : 0 → 1"]);
    });

    it("une ligne retirée ne perd pas la liste « À corriger »", async () => {
        const rec = preparee("set p_roll = 60", "set i_roll = 61", "set p_roll = 9999");
        await ecran(rec).ligne("profile 0i_roll").find("button").trigger("click");
        expect(listeACorriger(loadBoard()).map((l) => l.valeur)).toEqual(["9999"]);
    });
});

describe("R2 : même texte dans deux profils", () => {
    const DEUX = ["profile 0", "set p_roll = 60", "profile 1", "set p_roll = 60", "profile 0"];

    it.each([
        [0, ["profile 1", "set p_roll = 60", "profile 0"]],
        [1, ["profile 0", "set p_roll = 60"]],
    ])("ligne %i retirée : l'autre reste, dans son profil", async (n, reste) => {
        await ecran(simulee(DEUX)).bouton(n).trigger("click");
        expect(commandesSimulees(loadBoard())).toEqual(reste);
    });

    it("liste recalculée : seule la ligne retirée reste de côté", async () => {
        await ecran(simulee(DEUX)).bouton(1).trigger("click");
        const rec = loadBoard();
        noterListe(rec, DEUX, "");
        expect(commandesSimulees(rec)).toEqual(["profile 0", "set p_roll = 60"]);
        // corrigée hors ligne dans le profil 1 : la nouvelle valeur part
        noterListe(rec, ["profile 0", "set p_roll = 60", "profile 1", "set p_roll = 61", "profile 0"], "");
        expect(commandesSimulees(rec)).toEqual([
            "profile 0",
            "set p_roll = 60",
            "profile 1",
            "set p_roll = 61",
            "profile 0",
        ]);
    });

    it("après l'envoi du reste : la base garde l'ancienne valeur du profil mis de côté, et lui seul", async () => {
        await ecran(simulee(DEUX)).bouton(1).trigger("click");
        const apres = BASE.map((l) => l.replace("p_roll = 45", "p_roll = 60")).join("\n");
        const base = dumpApresEnvoi(BASE.join("\n"), apres, loadBoard().simulee.exclues);
        expect(dumpDelta(BASE.join("\n"), base)).toEqual(["profile 0", "set p_roll = 60"]);
        expect(dumpDelta(base, apres)).toEqual(["profile 1", "set p_roll = 60", "profile 0"]);
    });

    it("changement de profil retiré, puis un réglage fait dans ce profil : le profil part avec lui", async () => {
        await ecran(simulee(["profile 1"]))
            .bouton(0)
            .trigger("click");
        const rec = loadBoard();
        noterListe(rec, ["profile 1", "set p_roll = 60"], "");
        expect(commandesSimulees(rec)).toEqual(["profile 1", "set p_roll = 60"]);
    });
});

describe("R3 : le dernier résultat compte", () => {
    it("accepté puis refusé : la valeur acceptée est préparée, le refus est à corriger", () => {
        const b = ouvrir();
        taper(b, "set p_roll = 60", "set p_roll = 9999");
        expect(enregistrer(b).event.note).toMatch(/9999/);
        expect(b.rec.writes.map((w) => w.cli)).toEqual(["set p_roll = 60"]);
        expect(listeACorriger(b.rec).map((l) => l.valeur)).toEqual(["9999"]);
    });

    it("refusé puis accepté : rien à corriger", () => {
        const b = ouvrir();
        taper(b, "set p_roll = 9999", "set p_roll = 60");
        enregistrer(b);
        expect(listeACorriger(b.rec)).toEqual([]);
    });

    it("refusé dans un profil, accepté dans un autre : le refus reste, avec son profil", () => {
        const b = ouvrir();
        taper(b, "profile 1", "set p_roll = 9999", "profile 0", "set p_roll = 60");
        enregistrer(b);
        expect(listeACorriger(b.rec).map((l) => l.reglage)).toEqual(["p_roll (profile 1)"]);
    });

    it("onglet : une LED acceptée, une autre refusée (même code) : la refusée est dite", () => {
        const b = ouvrir();
        ecrire(b, "MSP_SET_LED_STRIP_CONFIG", [0, 1, 0, 0, 0]);
        ecrire(b, "MSP_SET_LED_STRIP_CONFIG", [200, 1, 0, 0, 0]);
        enregistrer(b);
        expect(listeACorriger(b.rec)).toHaveLength(1);
        expect(listeACorriger(b.rec)[0].reglage).toMatch(/LED.*200/);
        // dans l'autre ordre aussi
        const c = ouvrir();
        ecrire(c, "MSP_SET_LED_STRIP_CONFIG", [200, 1, 0, 0, 0]);
        ecrire(c, "MSP_SET_LED_STRIP_CONFIG", [0, 1, 0, 0, 0]);
        enregistrer(c);
        expect(listeACorriger(c.rec)).toHaveLength(1);
    });
});

describe("R4 : une commande mise de côté garde le réglage d'avant", () => {
    const cas = [
        [
            "fonction allumée",
            ["feature -GPS", "feature -OSD", "feature OSD"],
            ["feature -GPS", "feature -OSD", "feature GPS", "feature OSD"],
            "feature GPS",
        ],
        ["fonction coupée", ["feature -GPS", "feature GPS"], ["feature -GPS"], "feature -GPS"],
        ["bip coupé", ["beeper RX_LOST", "beeper ARMING"], ["beeper -RX_LOST", "beeper ARMING"], "beeper -RX_LOST"],
        ["balise", ["beacon -RX_LOST"], ["beacon RX_LOST"], "beacon RX_LOST"],
        [
            "broche d'un moteur",
            ["resource MOTOR 1 B06", "resource MOTOR 2 B07"],
            ["resource MOTOR 1 A01", "resource MOTOR 2 A02"],
            "resource MOTOR 2 A02",
        ],
        [
            "bande VTX",
            ["vtxtable band 1 A A CUSTOM 1", "vtxtable band 2 B B CUSTOM 2"],
            ["vtxtable band 1 C C CUSTOM 3", "vtxtable band 2 D D CUSTOM 4"],
            "vtxtable band 2 D D CUSTOM 4",
        ],
        [
            "couleur de mode",
            ["mode_color 0 0 1", "mode_color 0 1 11"],
            ["mode_color 0 0 2", "mode_color 0 1 3"],
            "mode_color 0 1 3",
        ],
        ["DMA", ["dma ADC 1 0", "dma ADC 2 0"], ["dma ADC 1 1", "dma ADC 2 1"], "dma ADC 2 1"],
        ["minuterie", ["timer B06 AF2", "timer B07 AF2"], ["timer B06 AF1", "timer B07 AF1"], "timer B07 AF1"],
        ["mélangeur", ["mixer QUADX"], ["mixer QUADP"], "mixer QUADP"],
    ];

    it.each(cas)("%s", async (_, avant, apres, refusee) => {
        const commandes = dumpDelta(avant.join("\n"), apres.join("\n"));
        const n = commandes.indexOf(refusee);
        expect(n).toBeGreaterThanOrEqual(0);
        await ecran(simulee(commandes, { base: avant.join("\n") }))
            .bouton(n)
            .trigger("click");
        const base = dumpApresEnvoi(avant.join("\n"), apres.join("\n"), loadBoard().simulee.exclues);
        // la vraie carte n'a reçu que le reste ; la commande mise de côté est toujours à faire
        expect(dumpDelta(avant.join("\n"), base)).toEqual(commandes.filter((c) => c !== refusee));
        expect(dumpDelta(base, apres.join("\n"))).toEqual([refusee]);
    });
});

describe("R5 : le réglage retiré redevient celui de la récolte, même si un onglet a renvoyé sa page", () => {
    const PID = `${C.MSP_PID}:`;
    // l'onglet PID lit sa page, change des octets, renvoie toute la page, enregistre
    function ongletPid(b, changes) {
        const page = fromHex(b.rec.msp[PID]);
        for (const [o, v] of Object.entries(changes)) {
            page[o] = v;
        }
        ecrire(b, "MSP_SET_PID", page);
        enregistrer(b);
    }
    // ce que la vraie carte tiendrait : les écritures rejouées sur la récolte
    function apresEnvoi(rec) {
        const b = ouvrir();
        for (const w of rec.writes) {
            if (w.cli === undefined) {
                b.msp({ type: "msp", version: 2, code: w.code, payload: fromHex(w.payload) });
            } else {
                b.cli(w.cli);
            }
        }
        return [b.cli("get p_roll")[0], b.cli("get i_roll")[0], b.rec.msp[PID].slice(0, 4)];
    }
    const recoltee = () => apresEnvoi({ writes: [] });

    it("« set », puis page de l'onglet : le « set » retiré, seul l'autre changement part", async () => {
        const b = ouvrir();
        taper(b, "set p_roll = 60");
        enregistrer(b);
        ongletPid(b, { 1: 99 });
        const e = ecran(b.rec);
        expect(e.textes().map(nettoyer).sort()).toEqual(["profile 0i_roll : 80 → 99", "profile 0p_roll : 45 → 60"]);
        await e.ligne("profile 0p_roll").find("button").trigger("click");
        const rec = loadBoard();
        expect(apresEnvoi(rec)).toEqual(["p_roll = 45", "i_roll = 99", "2d63"]);
        // ce que l'onglet et le CLI montrent
        expect(rec.msp[PID].slice(0, 4)).toBe("2d63");
        expect(ouvrir(rec).cli("get p_roll")[0]).toBe("p_roll = 45");
        expect(ecran(rec).textes().map(nettoyer)).toEqual(["profile 0i_roll : 80 → 99"]);
    });

    it("tout retiré, un par un : plus rien à envoyer, comme à la récolte", async () => {
        const b = ouvrir();
        taper(b, "set p_roll = 60");
        enregistrer(b);
        ongletPid(b, { 1: 99 });
        await ecran(b.rec).bouton(0).trigger("click");
        localStorage.clear();
        const reste = structuredClone(JSON.parse(JSON.stringify(b.rec)));
        expect(reste.writes.length).toBeGreaterThan(0);
        let rec = b.rec;
        for (let i = 0; i < 2; i++) {
            localStorage.clear();
            await ecran(rec).bouton(0).trigger("click");
            rec = loadBoard();
        }
        expect(rec.writes).toEqual([]);
        expect(rec.msp[PID]).toBe(recolte().msp[PID]);
    });

    it("deux pages du même onglet à la suite", async () => {
        const b = ouvrir();
        ongletPid(b, { 0: 60 });
        ongletPid(b, { 1: 99 });
        await ecran(b.rec).ligne("profile 0p_roll").find("button").trigger("click");
        expect(apresEnvoi(loadBoard())).toEqual(["p_roll = 45", "i_roll = 99", "2d63"]);
    });

    it("page de l'onglet dans le profil 1, profil 0 actif : seul le profil 1 change", async () => {
        const b = ouvrir();
        taper(b, "profile 1", "set p_roll = 60");
        ecrire(b, "MSP_SELECT_SETTING", [1]);
        const page = fromHex(b.rec.msp[PID]);
        page[0] = 60;
        page[1] = 99;
        ecrire(b, "MSP_SET_PID", page);
        taper(b, "profile 0", "set p_roll = 61");
        enregistrer(b);
        await ecran(b.rec).ligne("profile 1p_roll").find("button").trigger("click");
        const rec = loadBoard();
        expect(pRoll(rec)).toMatchObject({ 0: "61", 1: "45" });
        expect(ecran(rec).textes().map(nettoyer).sort()).toEqual([
            "profile 0p_roll : 45 → 61",
            "profile 1i_roll : 80 → 99",
        ]);
    });

    it("après un envoi réussi : la valeur redevient celle envoyée, pas celle de la récolte", async () => {
        const rec = preparee("set p_roll = 60");
        nouveauDepart(rec);
        const b = ouvrir(rec);
        taper(b, "set p_roll = 70");
        ongletPid(b, { 1: 99 });
        const e = ecran(b.rec);
        expect(e.textes().map(nettoyer)).toContain("profile 0p_roll : 60 → 70");
        await e.ligne("profile 0p_roll").find("button").trigger("click");
        expect(ouvrir(loadBoard()).cli("get p_roll")[0]).toBe("p_roll = 60");
        expect(loadBoard().msp[PID].slice(0, 4)).toBe("3c63");
    });

    it("fonction allumée au CLI, puis page de l'onglet : elle s'éteint, l'autre reste", async () => {
        const b = ouvrir();
        taper(b, "feature SOFTSERIAL");
        const page = fromHex(b.rec.msp[`${C.MSP_FEATURE_CONFIG}:`]);
        page[0] |= 1 << 7;
        ecrire(b, "MSP_SET_FEATURE_CONFIG", page);
        enregistrer(b);
        const e = ecran(b.rec);
        expect(e.textes().map(nettoyer).sort()).toEqual([
            "feature -GPS → feature GPS",
            "feature -SOFTSERIAL → feature SOFTSERIAL",
        ]);
        await e.ligne("feature -SOFTSERIAL").find("button").trigger("click");
        expect(ecran(loadBoard()).textes().map(nettoyer)).toEqual(["feature -GPS → feature GPS"]);
        const lu = fromHex(loadBoard().msp[`${C.MSP_FEATURE_CONFIG}:`]);
        expect([lu[0] >> 7, (lu[0] >> 6) & 1]).toEqual([1, 0]);
    });
});

describe("R6 : carte préparée par une version d'avant", () => {
    const vieille = () => {
        const rec = recolte({
            table: null,
            writes: [{ cli: "set i_roll = 90" }, { code: C.MSP_SET_PID, payload: "3c50" }],
        });
        rec.msp[`${C.MSP_PID}:`] = `3c${rec.msp[`${C.MSP_PID}:`].slice(2)}`;
        return rec;
    };

    it("pas de retrait ligne à ligne, et c'est dit", () => {
        const e = ecran(vieille());
        expect([0, 1].map((n) => e.bouton(n).exists())).toEqual([false, false]);
        expect(getMessage.mock.calls.map((c) => c[0])).toContain("tfPreparedOld");
    });

    it("écriture refusée par la vraie carte : plus rien ne se prépare avant une nouvelle récolte, le reste part encore", () => {
        const rec = vieille();
        expect(mettreDeCote(rec, writeCodes(MSPCodes), 1)).not.toBeNull();
        expect(rec.writes).toEqual([{ cli: "set i_roll = 90" }]);
        const b = ouvrir(rec);
        expect(b.cli("set p_roll = 50")[0]).toMatch(/###ERROR.*refaites la récolte/);
        expect(ecrire(b, "MSP_SET_PID", fromHex(rec.msp[`${C.MSP_PID}:`])).event.refus).toMatch(/refaites la récolte/);
        expect(rec.writes).toEqual([{ cli: "set i_roll = 90" }]);
    });
});

it("changement d'onglet qu'aucun réglage du CLI ne dit : montré, retiré seulement avec tout le reste", async () => {
    const rec = preparee("set p_roll = 60");
    const k = `${C.MSP_PID}:`;
    // dernier octet de la page : pas relié au CLI sur cette carte
    rec.table.ecartes.push("d_yaw");
    const b = ouvrir(rec);
    const page = fromHex(rec.msp[k]);
    page[8] = 33;
    ecrire(b, "MSP_SET_PID", page);
    enregistrer(b);
    const e = ecran(b.rec);
    const sans = e.textes().findIndex((t) => /MSP_PID/.test(t));
    expect(e.textes()[sans]).toMatch(/→ 33/);
    expect(e.bouton(sans).exists()).toBe(false);
    await e.wrapper.findAll("button").at(-1).trigger("click");
    expect(loadBoard().writes).toEqual([]);
    expect(loadBoard().msp[k]).toBe(recolte().msp[k]);
});
