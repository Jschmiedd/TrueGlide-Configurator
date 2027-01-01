// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : mode debug et choix du gyroscope seuls dans un envoi : la question dit ce qu'ils touchent, par le CLI et
// par l'onglet. Un autre réglage à risque dans l'envoi : la question d'avant.
import fs from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30000 });
import { createPinia, setActivePinia } from "pinia";
import { useFlightControllerStore } from "../../src/stores/fc";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { fromHex } from "../../src/js/trueglide/offline/frames.js";

let board;
let sauvegarde;
const lectures = {};
const ecrites = [];

vi.mock("../../src/composables/useMspCliSession", () => ({
    send: async (c) => {
        if (c === "status") {
            return ["System Uptime: 0 seconds, Current Time: 2026-12-29T10:00:00.000+00:00"];
        }
        ecrites.push(c);
        return [];
    },
    isConnectionClosedError: () => false,
    isMspCliSupported: () => true,
    MIN_FC_VERSION_FOR_MSP_CLI: "4.5.4",
}));
vi.mock("../../src/js/msp", () => ({
    default: {
        promise: async (code) => {
            if (!(code in lectures)) {
                ecrites.push(code);
                return { unsupported: 1 };
            }
            return { data: new DataView(fromHex(lectures[code]).slice().buffer) };
        },
    },
}));
vi.mock("../../src/js/trueglide/write_guard.js", async (orig) => ({
    ...(await orig()),
    backupBeforeWrite: async () => ({ ok: true, file: "f.txt", lines: sauvegarde }),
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
vi.mock("../../src/js/serial_backend", () => ({ reinitializeConnection: vi.fn() }));
vi.mock("../../src/js/serial", () => ({ serial: { recorder: { data: { msp: {}, unsupported: {} } } } }));
vi.mock("../../src/js/tab_switch", () => ({ switchTab: vi.fn() }));

const textes = Object.fromEntries(
    ["fr", "en"].map((l) => [l, JSON.parse(fs.readFileSync(`${process.cwd()}/locales/${l}/messages.json`, "utf8"))]),
);
const msg = (langue) => (cle, args) =>
    args.reduce((t, a, i) => t.replaceAll(`$${i + 1}`, a), textes[langue][cle].message);
const dire = (langue) => (cle, args) => msg(langue)(cle, args ?? []);

// question posée à l'envoi, en entier
async function question(writes, { api = "1.49.0", lignes = [], langue = "fr" } = {}) {
    setActivePinia(createPinia());
    sauvegarde = ["set craft_name = X", ...lignes];
    board = {
        carte: { uid: "u", profil: 0, profilRate: 0 },
        writes,
        cli: {
            "diff all": sauvegarde,
            "dump all": ["debug_mode = NONE", "gyro_to_use = FIRST", "motor_poles = 14"].map((l) => `set ${l}`),
        },
        // lectures récoltées : sans elles, une écriture d'onglet est refusée avant la question
        msp: Object.fromEntries(Object.entries({ ...recoltees, ...lectures }).map(([k, v]) => [`${k}:`, v])),
    };
    Object.assign(useFlightControllerStore().config, { apiVersion: api });
    const { connectionOpened, requestCleanReboot } = await import("../../src/js/trueglide/clean_boot");
    requestCleanReboot(() => {});
    connectionOpened();
    const { sendPrepared } = await import("../../src/js/trueglide/offline/send.js");
    const { riskyQuestion } = await import("../../src/js/trueglide/write_guard.js");
    const r = await sendPrepared({ force: true });
    expect(r, JSON.stringify(r)).toMatchObject({ ok: false, reason: "risque" });
    expect(ecrites).toEqual([]);
    return { texte: riskyQuestion(r.risky, dire(langue)), lignes: r.risky };
}

const MOTEURS = { fr: /moteurs, le mélangeur, le failsafe/, en: /motors, mixer, failsafe/ };
const DEBUG = { fr: /données de mise au point/, en: /tuning data/ };
const GYRO = { fr: /choisit le gyroscope/, en: /selects the gyro/ };

// MSP_ADVANCED_CONFIG : 20 octets ; 6-7 ralenti moteur, 10 gyro_to_use, 18 mode debug, 19 nombre de modes
const AVANCE = [1, 1, 0, 6, 0xe0, 1, 0x2c, 2, 0, 0, 0, 0, 48, 125, 0, 0, 0, 1, 0, 98];
const hexa = (b) => b.map((x) => x.toString(16).padStart(2, "0")).join("");
const avec = (base, c) => base.map((x, i) => c[i] ?? x);
const page = (c) => ({ code: MSPCodes.MSP_SET_ADVANCED_CONFIG, payload: hexa(avec(AVANCE, c).slice(0, 19)) });
// MSP_SENSOR_ALIGNMENT d'un firmware 4.5 (API 1.46) : 3 gyroscopes détectés, 4 gyro_to_use, 5 et 6 orientations
const CAPTEURS = [1, 1, 1, 3, 0, 1, 1];
const capteurs = (c) => ({ code: MSPCodes.MSP_SET_SENSOR_ALIGNMENT, payload: hexa(avec([1, 1, 1, 0, 1, 1], c)) });
const recoltees = {
    [MSPCodes.MSP_ADVANCED_CONFIG]: hexa(AVANCE),
    [MSPCodes.MSP_SENSOR_ALIGNMENT]: hexa(CAPTEURS),
};

beforeEach(() => {
    ecrites.length = 0;
    for (const k of Object.keys(lectures)) {
        delete lectures[k];
    }
    Object.assign(lectures, recoltees);
});

describe.each(["fr", "en"])("question, langue %s", (langue) => {
    it("mode debug seul : même question par le CLI et par l'onglet, sans parler des moteurs", async () => {
        const cli = await question([{ cli: "set debug_mode = CYCLETIME" }], {
            langue,
            lignes: ["set debug_mode = NONE"],
        });
        const onglet = await question([page({ 18: 1 })], { langue });
        expect(onglet.texte).toBe(cli.texte);
        expect(cli.texte).toMatch(DEBUG[langue]);
        expect(cli.texte).not.toMatch(MOTEURS[langue]);
        expect(cli.texte).not.toMatch(GYRO[langue]);
        expect(cli.texte).toMatch(/set debug_mode = CYCLETIME\n.*set debug_mode = NONE/);
        expect(cli.texte).not.toMatch(/\$\d/);
    });

    it("choix du gyroscope seul (firmware 4.5) : toujours à risque, même question par le CLI et les deux onglets", async () => {
        const options = { api: "1.46.0", langue };
        const cli = await question([{ cli: "set gyro_to_use = SECOND" }], {
            ...options,
            lignes: ["set gyro_to_use = FIRST"],
        });
        expect((await question([capteurs({ 3: 1 })], options)).texte).toBe(cli.texte);
        expect((await question([page({ 10: 1 })], options)).texte).toBe(cli.texte);
        expect(cli.texte).toMatch(GYRO[langue]);
        expect(cli.texte).not.toMatch(MOTEURS[langue]);
        expect(cli.texte).toMatch(/set gyro_to_use = SECOND\n.*set gyro_to_use = FIRST/);
    });

    it("les deux ensemble : les deux phrases, les deux lignes", async () => {
        const { texte } = await question([{ cli: "set debug_mode = BARO" }, { cli: "set gyro_to_use = BOTH" }], {
            langue,
        });
        expect(texte).toMatch(DEBUG[langue]);
        expect(texte).toMatch(GYRO[langue]);
        expect(texte).toMatch(/debug_mode = BARO[^]*gyro_to_use = BOTH/);
    });
});

describe("question d'avant gardée", () => {
    it.each([
        ["CLI : mode debug et pôles du moteur", [{ cli: "set debug_mode = BARO" }, { cli: "set motor_poles = 12" }]],
        ["onglet : mode debug et ralenti moteur", [page({ 18: 1, 6: 0x90 })]],
        ["onglet : mode debug, et pôles du moteur par le CLI", [{ cli: "set motor_poles = 12" }, page({ 18: 1 })]],
        ["onglet : mode debug, puis ralenti moteur", [page({ 18: 1 }), page({ 18: 1, 6: 0x90 })]],
    ])("%s", async (_, writes) => {
        const { texte } = await question(writes);
        expect(texte).toMatch(MOTEURS.fr);
        expect(texte).not.toMatch(DEBUG.fr);
    });

    it("gyroscope et son orientation changés ensemble dans l'onglet Capteurs", async () => {
        const { texte } = await question([capteurs({ 3: 1, 4: 2 })], { api: "1.46.0" });
        expect(texte).toMatch(MOTEURS.fr);
    });

    it("API 1.47 et plus : cet octet de l'onglet Capteurs n'est plus gyro_to_use", async () => {
        const { tabWriteOwnText } = await import("../../src/js/trueglide/write_guard.js");
        const octets = [1, 1, 1, 1, 0, 0, 0, 0, 0, 0];
        expect(
            tabWriteOwnText("MSP_SET_SENSOR_ALIGNMENT", octets, [1, 1, 1, 3, 0, 0, 0, 0, 0, 0, 0], "1.47.0", []),
        ).toBe(null);
    });

    it("onglet : lecture de la vraie carte absente ou trop courte", async () => {
        const { tabWriteOwnText } = await import("../../src/js/trueglide/write_guard.js");
        const ecrit = avec(AVANCE, { 18: 1 }).slice(0, 19);
        const lire = (lu) => tabWriteOwnText("MSP_SET_ADVANCED_CONFIG", ecrit, lu, "1.49.0", ["NONE", "CYCLETIME"]);
        expect(lire(AVANCE)).toEqual([{ command: "set debug_mode = CYCLETIME", before: "set debug_mode = NONE" }]);
        expect(lire(null)).toBe(null);
        expect(lire(AVANCE.slice(0, 18))).toBe(null);
    });
});

it("la même page enregistrée deux fois : une seule ligne", async () => {
    const { lignes } = await question([page({ 18: 1 }), page({ 18: 1 })]);
    expect(lignes).toEqual([{ command: "set debug_mode = CYCLETIME", before: "set debug_mode = NONE" }]);
});
