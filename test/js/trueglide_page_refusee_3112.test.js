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
import { describePrepared } from "../../src/js/trueglide/offline/describe.js";
import { retirerLigne } from "../../src/js/trueglide/offline/retirer.js";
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

    it("« Retirer » garde une page dont les valeurs ne se relisent pas", () => {
        const b = ouvrir(board);
        delete board.msp[`${C.MSP_BOARD_ALIGNMENT_CONFIG}:`];
        ["set p_roll = 50", "set osd_rssi_alarm = 21"].forEach((c) => b.cliFromTab(c));
        ecrire(b, "MSP_SET_BOARD_ALIGNMENT_CONFIG", [1, 0, 0, 0, 0, 0]);
        enregistrer(b);
        const avant = nombre();
        const n = changementsPrepares(board).findIndex((l) => /osd_rssi/.test(l.texte));
        expect(retirerLigne(board, writeCodes(C), n)).toBe(true);
        expect(nombre()).toEqual(avant.filter((t) => !/osd_rssi/.test(t)));
        expect(board.writes.some((w) => w.code === C.MSP_SET_BOARD_ALIGNMENT_CONFIG)).toBe(true);
    });

    it("profil changé puis remis : rien à envoyer, la carte n'est pas bloquée", () => {
        const b = ouvrir(board);
        ["profile 1", "profile 0"].forEach((c) => b.cliFromTab(c));
        enregistrer(b);
        expect([nombre(), board.writes]).toEqual([[], []]);
    });

    it("à côté d'un vrai changement : ni les réglages remis, ni leurs « profile N », ni les valeurs refaites", () => {
        const b = ouvrir(board);
        for (const c of [
            ...["profile 1", "set p_roll = 50", "set p_roll = 45", "set motor_poles = 014", "profile 0"],
            ...["set i_roll = 81", "set i_roll = 82"],
        ]) {
            b.cliFromTab(c);
        }
        enregistrer(b);
        page(b, "MSP_SET_PID", PID, { 2: 61 });
        page(b, "MSP_SET_PID", PID, { 2: 62 });
        expect(board.writes.filter((w) => w.cli)).toEqual([{ cli: "set i_roll = 82" }]);
        expect(board.writes).toHaveLength(2);
        expect(nombre()).toEqual(["profile 0 d_roll : 30 → 62", "profile 0 i_roll : 80 → 82"]);
        expect(describePrepared(board).lignes.toSorted()).toEqual(nombre());
    });

    it("plus de 80 écritures, toutes remises : rien à envoyer ; une seule reste : elle seule part", () => {
        const b = ouvrir(board);
        for (let i = 0; i < 45; i++) {
            b.cliFromTab(`set p_roll = ${50 + i}`);
            b.cliFromTab(`set i_roll = ${90 + i}`);
        }
        b.cliFromTab("set p_roll = 45");
        enregistrer(b);
        expect(board.writes).toEqual([{ cli: "set i_roll = 134" }]);
        b.cliFromTab("set i_roll = 80");
        enregistrer(b);
        expect([nombre(), board.writes]).toEqual([[], []]);
    });

    it("une remise nécessaire ne garde pas les autres commandes sans effet ; la question la dit, sans la compter", () => {
        const b = ouvrir(board);
        const DEADBAND = `${C.MSP_RC_DEADBAND}:`;
        ["set i_roll = 37", "set motor_poles = 9"].forEach((c) => b.cliFromTab(c));
        ecrire(b, "MSP_SET_RC_DEADBAND", fromHex(board.msp[DEADBAND]).with(0, 5).with(1, 6));
        for (const c of [
            ...["rateprofile 0", "set p_roll = 22", "set motor_poles = 14", "set deadband = 3", "set deadband = 0"],
            ...[
                "profile 0",
                "set p_roll = 45",
                "profile 1",
                "profile 1",
                "profile 2",
                "profile 2",
                "profile 3",
                "profile 3",
            ],
        ]) {
            b.cliFromTab(c);
        }
        enregistrer(b);
        expect(board.writes.map((w) => w.cli ?? "page")).toEqual([
            "set i_roll = 37",
            "page",
            "set deadband = 0",
            "profile 3",
        ]);
        expect(nombre()).toEqual(["profile 0 i_roll : 80 → 37", "profile : 0 → 3", "yaw_deadband : 0 → 6"]);
        const d = describePrepared(board);
        expect(d.lignes).toHaveLength(3);
        expect(d.remises).toEqual(["deadband = 0"]);
    });

    // au hasard, toujours le même tirage : la liste vide veut dire rien à envoyer, et ce qui part donne ce que l'écran montre
    it("au hasard : nombre 0 si et seulement si rien n'est gardé ; rejoué sur la récolte, même résultat", () => {
        let graine = 20261231;
        const hasard = (n) => {
            graine = (graine * 1103515245 + 12345) % 2147483648;
            return Math.floor((graine / 2147483648) * n);
        };
        const vue = (rec) => [
            ouvrir(rec).cli("dump all"),
            rec.msp[PID],
            rec.msp[`${C.MSP_FEATURE_CONFIG}:`],
            rec.msp[`${C.MSP_RC_DEADBAND}:`],
        ];
        const DEADBAND = `${C.MSP_RC_DEADBAND}:`;
        const FEATURE = `${C.MSP_FEATURE_CONFIG}:`;
        const gestes = [
            (b) => b.cliFromTab(`set p_roll = ${45 + hasard(2)}`),
            (b) => b.cliFromTab(`set i_roll = ${80 + hasard(2)}`),
            (b) => b.cliFromTab(`set motor_poles = 0${14 - hasard(2)}`),
            (b) => b.cliFromTab(`set osd_rssi_alarm = ${20 + hasard(2)}`),
            (b) => b.cliFromTab(`profile ${hasard(2)}`),
            (b) => b.cliFromTab(`rateprofile ${hasard(2)}`),
            (b) => b.cliFromTab(`set deadband = ${hasard(2)}`),
            (b) => page(b, "MSP_SET_RC_DEADBAND", DEADBAND, { [hasard(2)]: hasard(3) }),
            (b) => b.cliFromTab(`feature ${hasard(2) ? "" : "-"}GPS`),
            (b) => page(b, "MSP_SET_PID", PID, { [hasard(3)]: 30 + hasard(3) }),
            (b) =>
                page(b, "MSP_SET_FEATURE_CONFIG", FEATURE, {
                    0: fromHex(recolte().msp[FEATURE])[0] ^ (hasard(2) * 0x80),
                }),
        ];
        let vides = 0;
        for (let essai = 0; essai < 40; essai++) {
            board = recolte();
            const b = ouvrir(board);
            for (let i = 0, n = 1 + hasard(10); i < n; i++) {
                gestes[hasard(gestes.length)](b);
            }
            enregistrer(b);
            expect(nombre().length === 0, JSON.stringify(board.writes)).toBe(board.writes.length === 0);
            vides += board.writes.length ? 0 : 1;
            const rejouer = (writes) => {
                const reelle = ouvrir(recolte());
                for (const w of writes) {
                    if (w.cli === undefined) {
                        reelle.msp({ type: "msp", version: 2, code: w.code, payload: fromHex(w.payload) });
                    } else {
                        reelle.cli(w.cli);
                    }
                }
                return vue(reelle.rec);
            };
            const dit = JSON.stringify(board.writes);
            expect(rejouer(board.writes), dit).toEqual(vue(board));
            // chaque commande envoyée vise un réglage de la liste, ou est une remise dite dans la question, et nécessaire
            const { lignes, remises } = describePrepared(board);
            const commandes = board.writes.filter((w) => /^set |^feature /.test(w.cli ?? ""));
            const nom = (c) => c.match(/^(?:set|feature) -?(\w+)/)[1];
            for (const w of commandes) {
                const remise = remises.some((x) => x.startsWith(nom(w.cli)) || x === w.cli);
                expect(remise || lignes.some((l) => l.includes(nom(w.cli))), `${w.cli} dans ${dit}`).toBe(true);
                if (remise && !lignes.some((l) => l.includes(nom(w.cli)))) {
                    expect(rejouer(board.writes.filter((x) => x !== w)), `${w.cli} inutile dans ${dit}`).not.toEqual(
                        vue(board),
                    );
                }
            }
            // une seule commande par réglage et par profil
            const parProfil = new Set();
            let profil = "";
            for (const { cli } of board.writes) {
                profil = /^profile/.test(cli ?? "") ? cli : profil;
                if (/^set /.test(cli ?? "")) {
                    expect(parProfil.has(`${profil} ${nom(cli)}`), `deux fois ${cli} dans ${dit}`).toBe(false);
                    parProfil.add(`${profil} ${nom(cli)}`);
                }
            }
        }
        expect(vides).toBeGreaterThan(0);
    });
});
