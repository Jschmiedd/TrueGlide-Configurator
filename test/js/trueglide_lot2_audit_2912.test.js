// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : audit du lot II (29/12/2026), défauts D1 à D8. Chaque test échoue sur le lot II d'avant la correction.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30000 });
import MSPCodes from "../../src/js/msp/MSPCodes";
import {
    escCoherenceProblems,
    escPendingCount,
    escUidOf,
    readEscDrone,
    touchesEscLinked,
} from "../../src/js/trueglide/offline/esc_link.js";

const NOW = Date.parse("2026-12-29T10:00:00Z");
const UID = "0000002500000a000000003f";
const memory = (value) => ({ getItem: () => (typeof value === "string" ? value : JSON.stringify(value)) });
const esc = (index, firmwareName = "Bluejay", settings = {}) => ({
    index,
    firmwareName,
    settings: { MOTOR_DIRECTION: 1, ...settings },
});
const drone = (over = {}) => ({
    uid: "025a003f",
    fcUid: UID,
    date: "2026-12-28T10:00:00Z",
    board: "B",
    backup: { date: "2026-12-28T10:00:00Z", escs: [0, 1, 2, 3].map((i) => esc(i)) },
    prepared: null,
    ...over,
});
const fc = (over = {}) => ({
    yawReversed: false,
    yawReversedBefore: false,
    dshotBidir: false,
    protocol: "DSHOT600",
    feature3d: false,
    mixer: "QUADX",
    ...over,
});
const escsOf = (...list) => ({ escs: list });

describe("D1 : mélangeur dont le nombre de moteurs n'est pas connu : refus", () => {
    it("CUSTOM, avion, inconnu ou absent : « non vérifiable »", () => {
        for (const mixer of ["CUSTOM", "AIRPLANE", "DUALCOPTER", "BICOPTER", "", null]) {
            const p = escCoherenceProblems(fc({ mixer }), escsOf(esc(0), esc(1), esc(2), esc(3)));
            expect(p.join(" "), String(mixer)).toMatch(/non vérifiable/);
        }
    });
    it("BI (nom du firmware) : 2 moteurs", () => {
        expect(escCoherenceProblems(fc({ mixer: "BI" }), escsOf(esc(0), esc(1)))).toEqual([]);
        expect(escCoherenceProblems(fc({ mixer: "BI" }), escsOf(esc(0), esc(1), esc(2), esc(3)))).toHaveLength(1);
    });
});

describe("D2 : liste fermée des firmwares d'ESC", () => {
    it("UNKNOWN, JESC, BLHeli_M, BLHeli_32, AM32-PIN, nom vide de sens : refus", () => {
        const cases = [
            esc(0, "UNKNOWN"),
            esc(0, "JESC"),
            esc(0, "BLHeli_M"),
            esc(0, "BLHeli_32"),
            esc(0, "AM32-PIN"),
            esc(0, "bluejay"),
            esc(0, "TGlide_8"),
            esc(0, "constructor"),
            // reconnus par l'ESC Configurator au réglage NAME seulement
            esc(0, "BLHeli_S", { NAME: "JESC" }),
            esc(0, "BLHeli_S", { NAME: "BLHeli_M" }),
            esc(0, "AM32", { NAME: "AM32-PIN" }),
        ];
        for (const e of cases) {
            const p = escCoherenceProblems(fc({ mixer: "QUADX" }), escsOf(e, esc(1), esc(2), esc(3)));
            expect(p.join(" "), `${e.firmwareName} ${e.settings.NAME ?? ""}`).toMatch(/firmware d'ESC inconnu/);
        }
    });
    it("Bluejay, AM32, BLHeli_S, BLHeli : connus", () => {
        for (const name of ["Bluejay", "AM32", "BLHeli_S", "BLHeli"]) {
            const all = [0, 1, 2, 3].map((i) => esc(i, name));
            expect(escCoherenceProblems(fc(), escsOf(...all)), name).toEqual([]);
        }
    });
    it("DShot bidirectionnel avec un firmware inconnu : jamais accepté", () => {
        const all = [0, 1, 2, 3].map((i) => esc(i, "BLHeli_32"));
        expect(escCoherenceProblems(fc({ dshotBidir: true }), escsOf(...all)).length).toBeGreaterThan(0);
    });
});

describe("D3 : câblage et ordre des sorties moteur liés aux ESC", () => {
    it("mmix, resource MOTOR, timer, dma, ordre des sorties : contrôlés", () => {
        for (const cli of [
            "mmix 0 1.000 -1.000 1.000 -1.000",
            "mmix reset",
            "resource MOTOR 1 B00",
            "resource motor 2 none",
            "timer B00 AF2",
            "dma pin B00 0",
            "mixer QUADX",
        ]) {
            expect(touchesEscLinked([{ cli }], MSPCodes), cli).toBe(true);
        }
        expect(touchesEscLinked([{ code: MSPCodes.MSP2_SET_MOTOR_OUTPUT_REORDERING, payload: "" }], MSPCodes)).toBe(
            true,
        );
    });
    it("sans lien : non", () => {
        for (const cli of ["resource LED_STRIP 1 A08", "set motor_poles = 14", "set mmix_x = 1", "timerx"]) {
            expect(touchesEscLinked([{ cli }], MSPCodes), cli).toBe(false);
        }
    });
});

describe("D4 : changements ESC préparés comptés même si la lecture des ESC est inconnue", () => {
    it("lecture trop vieille ou ESC changés depuis : la lecture est inconnue, les changements sont comptés", () => {
        const prepared = {
            escs: [
                { index: 0, settings: {} },
                { index: 1, settings: {} },
            ],
        };
        const old = drone({ backup: { date: "2026-10-01T10:00:00Z", escs: [esc(0)] }, prepared });
        expect(readEscDrone(UID, memory([old]), NOW)).toBeNull();
        expect(escPendingCount(UID, memory([old]))).toBe(2);
        const changed = drone({ escChangedAt: "2026-12-29T09:00:00Z", prepared });
        expect(readEscDrone(UID, memory([changed]), NOW)).toBeNull();
        expect(escPendingCount(UID, memory([changed]))).toBe(2);
        expect(escPendingCount(UID, memory("{pas du json"))).toBe(0);
        expect(escPendingCount("", memory([changed]))).toBe(0);
    });
});

describe("D6 : lecture des ESC stricte", () => {
    it("numéros de sortie en double ou négatifs : inconnus", () => {
        const date = "2026-12-28T10:00:00Z";
        // témoin : la même lecture, bien formée, est trouvée
        expect(readEscDrone(UID, memory([drone({ uid: UID })]), NOW)).not.toBeNull();
        expect(
            readEscDrone(
                UID,
                memory([drone({ uid: UID, backup: { date, escs: [0, 0, 0, 0].map((i) => esc(i)) } })]),
                NOW,
            ),
        ).toBeNull();
        expect(
            readEscDrone(UID, memory([drone({ uid: UID, backup: { date, escs: [esc(-1), esc(1)] } })]), NOW),
        ).toBeNull();
    });
    it("date de la lecture absente ou pas au format ISO complet : inconnus (pas de repli sur la date du drone)", () => {
        const escs = [esc(0), esc(1)];
        expect(readEscDrone(UID, memory([drone({ uid: UID, backup: { escs } })]), NOW)).toBeNull();
        for (const date of [
            "2026-12-28",
            "28/12/2026",
            "Mon Dec 28 2026",
            1766916000000,
            "2026-12-28T10:00:00+01:00",
        ]) {
            expect(
                readEscDrone(UID, memory([drone({ uid: UID, backup: { date, escs } })]), NOW),
                String(date),
            ).toBeNull();
        }
    });
    it("date des ESC changés illisible : inconnus", () => {
        for (const escChangedAt of ["n'importe quoi", null, 12, "2026-12-29"]) {
            expect(
                readEscDrone(UID, memory([drone({ uid: UID, escChangedAt })]), NOW),
                String(escChangedAt),
            ).toBeNull();
        }
        expect(
            readEscDrone(UID, memory([drone({ uid: UID, escChangedAt: "2026-12-27T10:00:00Z" })]), NOW),
        ).not.toBeNull();
    });
});

describe("D8 : le numéro unique au format de la carte, partout", () => {
    it("8 chiffres par mot", () => {
        expect(escUidOf([0x25, 0xa00, 0x3f])).toBe(UID);
    });
    it("seul fcUid relie un drone gardé ; l'ancienne forme (ambiguë) ne relie jamais", () => {
        expect(readEscDrone(UID, memory([drone()]), NOW)).not.toBeNull();
        const legacy = drone({ fcUid: undefined, uid: UID });
        expect(readEscDrone(UID, memory([legacy]), NOW)).toBeNull();
        // deux cartes différentes, même ancienne forme « 0 » + mots sans zéros devant
        expect(escUidOf([0x1, 0x23])).not.toBe(escUidOf([0x12, 0x3]));
    });
});

describe("D5 : la carte redémarre sans enregistrer avant chaque envoi", () => {
    let clean;
    beforeEach(async () => {
        vi.resetModules();
        clean = await import("../../src/js/trueglide/clean_boot");
    });

    it("connexion sans redémarrage demandé : pas propre ; après le redémarrage demandé : propre", () => {
        clean.connectionOpened();
        expect(clean.isCleanBoot()).toBe(false);
        const reboot = vi.fn();
        clean.requestCleanReboot(reboot);
        expect(reboot).toHaveBeenCalledTimes(1);
        expect(clean.isCleanBoot()).toBe(false);
        clean.connectionOpened();
        expect(clean.isCleanBoot()).toBe(true);
        // une 2e connexion (sans nouveau redémarrage demandé) n'est plus propre
        clean.connectionOpened();
        expect(clean.isCleanBoot()).toBe(false);
    });

    it("lecture : reste propre ; écriture MSP ou CLI, ligne du CLI, déconnexion, envoi : plus propre", () => {
        const fresh = () => {
            clean.requestCleanReboot(() => {});
            clean.connectionOpened();
        };
        fresh();
        clean.noteMsp(MSPCodes.MSP_STATUS, false);
        clean.noteMsp(MSPCodes.MSP_SET_RTC, [1, 2, 3]);
        clean.noteCli("diff all");
        clean.noteCli("get dshot_bidir");
        clean.noteMsp(MSPCodes.MSP2_CLI_SETTING, [0x61, 0x62]);
        expect(clean.isCleanBoot()).toBe(true);
        for (const write of [
            () => clean.noteMsp(MSPCodes.MSP_SET_PID, [1]),
            () => clean.noteMsp(MSPCodes.MSP2_CLI_SETTING, [0x61, 0x3d, 0x31]),
            () => clean.noteMsp(MSPCodes.MSP_EEPROM_WRITE, false),
            () => clean.noteCli("set dshot_bidir = ON"),
            () => clean.noteCli("aux 0 0 0 900 2100"),
            () => clean.noteRawCli(),
            () => clean.connectionClosed(),
            () => clean.consumeCleanBoot(),
        ]) {
            fresh();
            write();
            expect(clean.isCleanBoot(), String(write)).toBe(false);
        }
    });

    it("audit du 29/12 (1) : redémarrage pas prouvé, trop tard ou après une 2e coupure : pas propre", async () => {
        const status = (s) => async () => [`System Uptime: ${s} seconds, Current Time: 2026-12-29T10:00:00.000+00:00`];
        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date("2026-12-29T10:00:00Z"));
            // la demande n'a rien fait (carte sur batterie, UART, BLE) : elle tourne depuis une heure
            clean.requestCleanReboot(() => {});
            vi.advanceTimersByTime(5000);
            clean.connectionOpened();
            expect(await clean.proveCleanBoot(status(3600))).toBe(false);
            // vraiment redémarrée : 3 s de fonctionnement, 5 s après la demande
            clean.requestCleanReboot(() => {});
            clean.connectionClosed();
            vi.advanceTimersByTime(5000);
            clean.connectionOpened();
            expect(await clean.proveCleanBoot(status(3))).toBe(true);
            // « status » illisible ou refusé : pas propre
            expect(await clean.proveCleanBoot(async () => ["###ERROR IN status###"])).toBe(false);
            expect(
                await clean.proveCleanBoot(async () => {
                    throw new Error("coupure");
                }),
            ).toBe(false);
            // reconnectée plus de 60 s après la demande (réglages changés ailleurs entre-temps ?) : pas propre
            clean.requestCleanReboot(() => {});
            clean.connectionClosed();
            vi.advanceTimersByTime(61000);
            clean.connectionOpened();
            expect(clean.isCleanBoot()).toBe(false);
            expect(await clean.proveCleanBoot(status(1))).toBe(false);
            // 2 coupures après la demande : la connexion ne suit plus le redémarrage
            clean.requestCleanReboot(() => {});
            clean.connectionClosed();
            clean.connectionOpened();
            clean.connectionClosed();
            clean.connectionOpened();
            expect(clean.isCleanBoot()).toBe(false);
            // une même coupure signalée deux fois (finishClose puis onClosed) : comptée une fois, propre
            clean.requestCleanReboot(() => {});
            clean.connectionClosed();
            clean.connectionClosed();
            clean.connectionOpened();
            expect(clean.isCleanBoot()).toBe(true);
        } finally {
            vi.useRealTimers();
        }
    });

    it("MSP : une écriture vraiment envoyée par la liaison compte", async () => {
        const MSP = (await import("../../src/js/msp")).default;
        const { serial } = await import("../../src/js/serial");
        const sent = vi.spyOn(serial, "send").mockImplementation(() => {});
        clean.requestCleanReboot(() => {});
        clean.connectionOpened();
        MSP._transmit(MSPCodes.MSP_STATUS, false, false, false, false);
        expect(clean.isCleanBoot()).toBe(true);
        MSP._transmit(MSPCodes.MSP_SET_MOTOR_CONFIG, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], false, false, false);
        expect(clean.isCleanBoot()).toBe(false);
        clean.requestCleanReboot(() => {});
        clean.connectionOpened();
        MSP.send_cli_command("set motor_pwm_protocol = DSHOT300");
        expect(clean.isCleanBoot()).toBe(false);
        sent.mockRestore();
        MSP.cli_queue.length = 0;
        MSP.cli_in_flight = null;
        MSP.callbacks.length = 0;
    });
});
