// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : page d'un onglet refusée par la vraie carte (audit de ac903fe6, R7) : « À corriger » dit chaque réglage
// perdu, avec sa valeur et son profil.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import MSP from "../../src/js/msp";
import C from "../../src/js/msp/MSPCodes";
import { useFlightControllerStore } from "../../src/stores/fc";
import { OfflineBoard, emptyRecording, writeCodes } from "../../src/js/trueglide/offline/board.js";
import { lignesLisibles, listeACorriger } from "../../src/js/trueglide/offline/a_corriger.js";
import { fromHex } from "../../src/js/trueglide/offline/frames.js";
import { changementsPrepares, pendingCount } from "../../src/js/trueglide/offline/nombre.js";

vi.setConfig({ testTimeout: 60000 });

const cliSend = vi.fn(async (c) => {
    if (c === "status") {
        return ["System Uptime: 0 seconds, Current Time: 2026-12-29T10:00:00.000+00:00"];
    }
    const m = c.match(/^set\s+(\w+)\s*=\s*(.*)$/i);
    return m ? [`${m[1]} set to ${m[2]}`] : [c];
});
let board;

vi.mock("../../src/composables/useMspCliSession", () => ({
    send: (...a) => cliSend(...a),
    isConnectionClosedError: () => false,
    isMspCliSupported: () => true,
    MIN_FC_VERSION_FOR_MSP_CLI: "4.5.4",
}));
vi.mock("../../src/js/trueglide/write_guard.js", async (orig) => ({
    ...(await orig()),
    backupBeforeWrite: async () => ({ ok: true, file: "f.txt", lines: ["set p_roll = 45"] }),
    saveAndVerify: async () => ({
        ok: true,
        verified: true,
        lost: false,
        after: [],
        checked: 1,
        mismatches: [],
        unchecked: 0,
    }),
}));
vi.mock("../../src/js/trueglide/offline/store.js", async (orig) => ({
    ...(await orig()),
    findBoardIndex: () => 0,
    setActiveBoard: () => {},
    loadBoard: () => board,
    saveBoard: () => {},
}));
vi.mock("../../src/js/trueglide/offline/identity.js", async (orig) => ({
    ...(await orig()),
    sameBoard: () => ({ ok: true }),
}));
vi.mock("../../src/js/serial_backend", () => ({ reinitializeConnection: () => {} }));
vi.mock("../../src/js/serial", () => ({ serial: { recorder: { data: { msp: {}, unsupported: {} } } } }));
vi.mock("../../src/js/tab_switch", () => ({ switchTab: vi.fn() }));

const E = JSON.parse(readFileSync("test/js/fixtures/table_msp_essais_1.48.0.json", "utf8"));
const PID = `${C.MSP_PID}:`;

function recolte() {
    const rec = emptyRecording();
    rec.carte = { profil: 0, profilRate: 0, profilBatterie: 0, api: "1.48.0", nom: "X", uid: "u" };
    for (const [lecture, v] of Object.entries(E.depart.lu)) {
        const [nom, param = ""] = lecture.split(":");
        rec.msp[`${C[nom]}:${param}`] = v;
    }
    rec.cli["dump all"] = E.depart.dump;
    rec.cli["diff all"] = ["batch start", "profile 0", "rateprofile 0", "save"];
    return rec;
}
const ouvrir = (rec) => new OfflineBoard(rec, writeCodes(C));
const ecrire = (b, nom, octets) => b.msp({ type: "msp", version: 2, code: C[nom], payload: Uint8Array.from(octets) });
const enregistrer = (b) => ecrire(b, "MSP_EEPROM_WRITE", []);
function page(b, nom, cle, changes) {
    const octets = fromHex(b.rec.msp[cle]);
    for (const [o, v] of Object.entries(changes)) {
        octets[o] = v;
    }
    ecrire(b, nom, octets);
    enregistrer(b);
}
const aCorriger = () => listeACorriger(board).map((l) => `${l.reglage}${l.valeur ? ` = ${l.valeur}` : ""}`);

// la vraie carte : comme à la récolte ; elle prend tout sauf l'écriture refusee
async function envoyer(refusee) {
    const reelle = recolte();
    const carte = ouvrir(reelle);
    const lire = (code, data = []) =>
        reelle.msp[`${code}:${[...data].map((x) => x.toString(16).padStart(2, "0")).join("")}`];
    cliSend.mockImplementation(async (c) => {
        if (c === "status") {
            return ["System Uptime: 0 seconds, Current Time: 2026-12-29T10:00:00.000+00:00"];
        }
        const reponse = carte.cli(c);
        // la vraie carte répond « profile 1 »
        return /profile \d+$/.test(c) ? [c] : reponse;
    });
    vi.spyOn(MSP, "promise").mockImplementation(async (code, data) => {
        const lu = lire(code, data);
        if (lu !== undefined) {
            return { data: new DataView(Uint8Array.from(fromHex(lu)).buffer) };
        }
        if (code !== C[refusee]) {
            carte.msp({ type: "msp", version: 2, code, payload: Uint8Array.from(data ?? []) });
        }
        return {};
    });
    const { connectionOpened, requestCleanReboot } = await import("../../src/js/trueglide/clean_boot");
    const { sendPrepared } = await import("../../src/js/trueglide/offline/send.js");
    Object.assign(useFlightControllerStore().config, { apiVersion: "1.48.0" });
    requestCleanReboot(() => {});
    connectionOpened();
    return sendPrepared({ force: true, risksOk: true });
}
async function refuser(ecriture) {
    expect(await envoyer(ecriture)).toMatchObject({ ok: false, reason: "refus", aside: true });
}

beforeEach(() => {
    setActivePinia(createPinia());
    board = recolte();
});
afterEach(() => vi.restoreAllMocks());

describe("page d'un onglet refusée par la vraie carte", () => {
    it("onglet PID : une ligne par réglage, avec sa valeur, son profil et la raison", async () => {
        page(ouvrir(board), "MSP_SET_PID", PID, { 0: 60, 1: 99 });
        await refuser("MSP_SET_PID");
        expect(aCorriger().sort()).toEqual(["i_roll (profile 0) = 99", "p_roll (profile 0) = 60"]);
        expect(lignesLisibles(listeACorriger(board)).join("\n")).toMatch(/refusé par la vraie carte/);
        expect(board.writes).toEqual([]);
        expect(board.msp[PID]).toBe(recolte().msp[PID]);
    });

    it("réglage tapé avant la page et changé par elle : l'ancien reste préparé, la valeur voulue est notée", async () => {
        const b = ouvrir(board);
        b.cliFromTab("set p_roll = 50");
        enregistrer(b);
        page(b, "MSP_SET_PID", PID, { 0: 55, 1: 99 });
        await refuser("MSP_SET_PID");
        expect(board.writes).toEqual([{ cli: "set p_roll = 50" }]);
        expect(aCorriger().sort()).toEqual(["i_roll (profile 0) = 99", "p_roll (profile 0) = 55"]);
    });

    it("réglage que le CLI prépare aussi : pas perdu, pas noté", async () => {
        const b = ouvrir(board);
        b.cliFromTab("set p_roll = 50");
        enregistrer(b);
        page(b, "MSP_SET_PID", PID, { 1: 99 });
        await refuser("MSP_SET_PID");
        expect(aCorriger()).toEqual(["i_roll (profile 0) = 99"]);
    });

    it("fonction allumée dans un onglet : nommée", async () => {
        const cle = `${C.MSP_FEATURE_CONFIG}:`;
        const octets = fromHex(board.msp[cle]);
        page(ouvrir(board), "MSP_SET_FEATURE_CONFIG", cle, { 0: octets[0] ^ 0x80 });
        await refuser("MSP_SET_FEATURE_CONFIG");
        expect(aCorriger()).toEqual(["feature GPS"]);
    });

    it("octet qu'aucun réglage du CLI ne dit : montré par sa lecture, avec les réglages connus", async () => {
        const b = ouvrir(board);
        board.table.ecartes.push("d_yaw");
        page(b, "MSP_SET_PID", PID, { 0: 60, 8: 33 });
        await refuser("MSP_SET_PID");
        expect(aCorriger()).toHaveLength(2);
        expect(aCorriger()).toContain("p_roll (profile 0) = 60");
        expect(aCorriger().find((l) => /^MSP_PID /.test(l))).toMatch(/ = 33$/);
    });

    it("une ligne part quand son réglage est refait dans l'onglet ; les autres restent", async () => {
        page(ouvrir(board), "MSP_SET_PID", PID, { 0: 60, 1: 99 });
        await refuser("MSP_SET_PID");
        const b = ouvrir(board);
        page(b, "MSP_SET_PID", PID, { 1: 98 });
        expect(aCorriger()).toEqual(["p_roll (profile 0) = 60"]);
        b.cliFromTab("set p_roll = 60");
        enregistrer(b);
        expect(aCorriger()).toEqual([]);
    });
});

it("réglage simplifié refusé à la préparation : le curseur et sa valeur, puis plus rien une fois la page acceptée", () => {
    const b = ouvrir(board);
    board.table.ecartes.push("p_roll");
    const cle = `${C.MSP_SIMPLIFIED_TUNING}:`;
    b.cliFromTab("set motor_kv = 1500");
    const avant = fromHex(board.msp[cle]);
    page(b, "MSP_SET_SIMPLIFIED_TUNING", cle, { 1: avant[1] + 10 });
    expect(aCorriger()).toEqual([`simplified_master_multiplier (profile 0) = ${avant[1] + 10}`]);
    page(b, "MSP_SET_SIMPLIFIED_TUNING", cle, {});
    expect(aCorriger()).toEqual([]);
});

// audit de d8e56527, R8 : la liste, la ligne de la carte, la question et le résultat disaient trois nombres
describe("nombre de changements préparés : des réglages, le même partout", () => {
    const nombre = () => {
        const textes = changementsPrepares(board).map((l) => `${l.contexte} ${l.texte}`.trim());
        expect(pendingCount(board)).toBe(textes.length);
        return textes.sort();
    };

    it("carte récoltée : ni les pages d'onglet ni les « profile N » ne comptent", async () => {
        const b = ouvrir(board);
        for (const c of ["set osd_rssi_alarm = 21", "profile 1", "set p_roll = 47", "profile 0", "set p_roll = 50"]) {
            b.cliFromTab(c);
        }
        enregistrer(b);
        page(b, "MSP_SET_PID", PID, { 0: 60 });
        page(b, "MSP_SET_PID", PID, { 0: 61 });
        expect(board.writes.length).toBeGreaterThan(3);
        expect(nombre()).toEqual([
            "osd_rssi_alarm : 20 → 21",
            "profile 0 p_roll : 45 → 61",
            "profile 1 p_roll : 45 → 47",
        ]);
        expect(await envoyer("")).toMatchObject({ ok: true, count: 3 });
        expect(pendingCount(board)).toBe(0);
    });

    it("carte simulée : même règle, et le résultat de l'envoi aussi", async () => {
        board.simulee = {
            eeprom: "AAAA",
            base: board.cli["dump all"].join("\n"),
            commandes: ["set osd_rssi_alarm = 21", "profile 1", "set p_roll = 47", "battery_profile 0", "profile 0"],
        };
        expect(nombre()).toHaveLength(2);
        expect(await envoyer("")).toMatchObject({ ok: true, count: 2 });
    });

    it.each(["récoltée", "simulée"])("carte %s : un changement de profil actif voulu compte pour un", (carte) => {
        if (carte === "simulée") {
            board.simulee = { eeprom: "AAAA", base: board.cli["dump all"].join("\n"), commandes: ["profile 1"] };
        } else {
            const b = ouvrir(board);
            b.cliFromTab("profile 1");
            enregistrer(b);
        }
        expect(nombre()).toEqual(["profile : 0 → 1"]);
    });

    it("réglage changé puis remis : rien à envoyer", () => {
        const b = ouvrir(board);
        b.cliFromTab("set p_roll = 50");
        b.cliFromTab("set p_roll = 45");
        enregistrer(b);
        expect(nombre()).toEqual([]);
        expect(board.writes).toEqual([]);
    });

    // jamais une écriture gardée que la liste ne montre pas : le bouton d'envoi manquerait, et une récolte l'effacerait
    it("déjà la valeur de la carte, écrite autrement (« 014 » pour 14) : pas gardée", () => {
        const b = ouvrir(board);
        expect(b.cliFromTab("set motor_poles = 014")[0]).toMatch(/^motor_poles set to 0?14/);
        enregistrer(b);
        expect(nombre()).toEqual([]);
        expect(board.writes).toEqual([]);
    });

    it("page enregistrée sans rien changer : pas gardée ; avec un changement : gardée", () => {
        const b = ouvrir(board);
        page(b, "MSP_SET_PID", PID, {});
        page(b, "MSP_SET_SIMPLIFIED_TUNING", `${C.MSP_SIMPLIFIED_TUNING}:`, {});
        expect(board.writes).toEqual([]);
        expect(nombre()).toEqual([]);
        page(b, "MSP_SET_PID", PID, { 0: 60 });
        expect(board.writes).toHaveLength(1);
        expect(nombre()).toEqual(["profile 0 p_roll : 45 → 60"]);
    });

    it("réglage remis comme avant, à côté d'un autre : seul l'autre part", () => {
        const b = ouvrir(board);
        ["set p_roll = 50", "set osd_rssi_alarm = 21", "set p_roll = 45"].forEach((c) => b.cliFromTab(c));
        enregistrer(b);
        expect(board.writes).toEqual([{ cli: "set osd_rssi_alarm = 21" }]);
        expect(nombre()).toEqual(["osd_rssi_alarm : 20 → 21"]);
    });

    it("page qui change un réglage remis ensuite au CLI à la valeur de la carte : le retour part aussi", () => {
        const b = ouvrir(board);
        page(b, "MSP_SET_PID", PID, { 0: 60, 1: 99 });
        b.cliFromTab("set p_roll = 45");
        enregistrer(b);
        expect(board.writes.at(-1)).toEqual({ cli: "set p_roll = 45" });
        expect(nombre()).toEqual(["profile 0 i_roll : 80 → 99"]);
    });

    it("réglage que l'onglet a changé sans qu'on puisse le relire : la commande du pilote est gardée", () => {
        const b = ouvrir(board);
        board.table.ecartes.push("d_yaw");
        page(b, "MSP_SET_PID", PID, { 8: 33 });
        const avant = board.cli["dump all"].find((l) => /^set d_yaw = /.test(l));
        b.cliFromTab(avant);
        enregistrer(b);
        expect(board.writes.at(-1)).toEqual({ cli: avant });
    });

    it("carte gardée avec des écritures sans aucun changement : montrées et comptées", () => {
        board.writes = [{ cli: "set motor_poles = 014" }];
        board.mspAvant = { ...board.msp };
        expect(nombre()).toEqual(["set motor_poles = 014"]);
    });

    it("page qu'aucune lecture ne rend : comptée et nommée, jamais cachée", () => {
        board.writes = [{ code: C.MSP_SET_BOARD_ALIGNMENT_CONFIG, payload: "00" }];
        board.mspAvant = { ...board.msp };
        board.notReread = [C.MSP_SET_BOARD_ALIGNMENT_CONFIG];
        expect(nombre()).toEqual(["MSP_SET_BOARD_ALIGNMENT_CONFIG"]);
    });

    it("carte d'une version d'avant : les « profile N » ne comptent pas", () => {
        board.writes = [{ cli: "profile 1" }, { cli: "set p_roll = 47" }, { cli: "profile 0" }];
        expect(nombre()).toEqual(["set p_roll = 47"]);
    });
});
