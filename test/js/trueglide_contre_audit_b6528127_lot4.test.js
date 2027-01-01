// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : contre-audit de b6528127, lot 4 (D8, D9, D10, D11). Chaque test échoue sur 921e973e.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30000 });
import fs from "node:fs";
import { createPinia, setActivePinia } from "pinia";
import { useFlightControllerStore } from "../../src/stores/fc";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { OfflineBoard, Recorder, emptyRecording, key, writeCodes } from "../../src/js/trueglide/offline/board.js";
import { FrameReader, encodeCli, encodeResponse, hex } from "../../src/js/trueglide/offline/frames.js";

const C = MSPCodes;
const source = (f) => fs.readFileSync(`${process.cwd()}/${f}`, "utf8");
const bodyOf = (src, start) => {
    const i = src.indexOf(start);
    expect(i).toBeGreaterThan(-1);
    return src.slice(i, i + 4000);
};

function ask(b, code, payload = []) {
    const { reply, event } = b.msp({ version: 1, code, payload: Uint8Array.from(payload) });
    const [m] = new FrameReader("response").feed(reply);
    return { payload: hex(m.payload), error: m.error, event };
}

describe("D8 : hors ligne, jamais « réussi » pour une action qui n'a pas eu lieu", () => {
    it("garde hors ligne : étalonnages, effacement, DShot, usine, police OSD, appairage bloqués ; réglages et lectures non", async () => {
        const { makeOfflineActionGuard } = await import("../../src/js/trueglide/api_guard");
        const guard = makeOfflineActionGuard(MSPCodes);
        for (const n of [
            "MSP_ACC_CALIBRATION",
            "MSP_MAG_CALIBRATION",
            "MSP_DATAFLASH_ERASE",
            "MSP2_SEND_DSHOT_COMMAND",
            "MSP_RESET_CONF",
            "MSP_OSD_CHAR_WRITE",
            "MSP2_BETAFLIGHT_BIND",
        ]) {
            expect(guard(C[n], false)).toBe(n);
        }
        for (const n of ["MSP_SET_PID", "MSP_PID", "MSP_STATUS", "MSP_EEPROM_WRITE", "MSP_SET_MOTOR"]) {
            expect(guard(C[n], false)).toBeNull();
        }
    });

    it("la garde est posée à la connexion de la carte hors ligne, avec un message", () => {
        const src = source("src/js/serial_backend.ts");
        // la garde elle-même est vérifiée par une vraie connexion dans serial_backend.test.ts (0829b0a1, F1)
        expect(src).toMatch(/tfOfflineActionRefused/);
        for (const lang of ["en", "fr"]) {
            const m = JSON.parse(source(`locales/${lang}/messages.json`));
            expect(m.tfOfflineActionRefused?.message).toMatch(/\$1/);
        }
    });

    it("étalonnage de l'accéléromètre pas parti : arrêt avant le délai qui dirait « terminé »", () => {
        const b = bodyOf(source("src/components/tabs/SensorsTab.vue"), "function onCalibrateAccel()");
        expect(b.indexOf("if (!sent)")).toBeGreaterThan(-1);
        expect(b.indexOf("if (!sent)")).toBeLessThan(b.indexOf("addTimeout("));
        expect(source("src/composables/sensors/useSensorsData.ts")).toMatch(
            /startAccCalibration = \(onSent: MspCallback\): boolean =>/,
        );
    });

    it("effacement de la mémoire de vol pas parti : erreur, jamais « effacé »", () => {
        const b = bodyOf(
            source("src/composables/useDataflashErase.ts"),
            "MSP.send_message(MSPCodes.MSP_DATAFLASH_ERASE",
        );
        expect(b).toMatch(/if \(sent === false\) \{\s*finish\(sequence, "error"/);
    });

    it("dialogues des moteurs (ordre, sens) refusés hors ligne", () => {
        const b = bodyOf(source("src/components/tabs/MotorsTab.vue"), "const motorDialogAllowed = () => {");
        expect(b.slice(0, 400)).toMatch(
            /connectedTo === OFFLINE_PATH[\s\S]*tfOfflineMotorsDialogRefused[\s\S]*return false/,
        );
    });

    it("ordre des moteurs jamais préparé hors ligne : ni par l'assistant (MSP), ni par le CLI", () => {
        const rec = emptyRecording();
        rec.cli["dump all"] = ["set motor_output_reordering = 0,1,2,3,4,5,6,7"];
        const b = new OfflineBoard(rec, writeCodes(MSPCodes));
        const r = ask(b, C.MSP2_SET_MOTOR_OUTPUT_REORDERING, [4, 1, 0, 2, 3]);
        expect(r.error).toBe(true);
        expect(r.event?.refus).toMatch(/ordre des moteurs/);
        expect(b.cli("set motor_output_reordering = 1,0,2,3,4,5,6,7").join("\n")).toMatch(/refusée hors ligne/);
        expect(rec.writes).toEqual([]);
    });
});

describe("D9 : mémoire du navigateur pleine à la fin d'un envoi", () => {
    beforeEach(() => {
        vi.resetModules();
        setActivePinia(createPinia());
        localStorage.clear();
    });

    it("envoi réussi, carte hors ligne pas mise à jour : pas d'exception, la raison revient à l'écran", async () => {
        vi.doMock("../../src/composables/useMspCliSession", () => ({
            send: async (c) => {
                if (c === "status") {
                    return ["System Uptime: 0 seconds"];
                }
                const m = c.match(/^set\s+(\w+)\s*=\s*(.*)$/i);
                return m ? [`${m[1]} set to ${m[2]}`] : [];
            },
            isConnectionClosedError: () => false,
            isMspCliSupported: () => true,
            MIN_FC_VERSION_FOR_MSP_CLI: "4.5.4",
        }));
        vi.doMock("../../src/js/trueglide/write_guard.js", async (orig) => ({
            ...(await orig()),
            backupBeforeWrite: async () => ({ ok: true, file: "f.txt", lines: ["set p_roll = 45"] }),
            saveAndVerify: async () => ({ ok: true, verified: true, lost: false, mismatches: [], after: [] }),
        }));
        const board = {
            carte: { uid: "u", profil: 0, profilRate: 0 },
            writes: [{ cli: "set p_roll = 50" }],
            cli: { "diff all": ["set p_roll = 45"], "dump all": ["set p_roll = 45"] },
        };
        vi.doMock("../../src/js/trueglide/offline/store.js", async (orig) => ({
            ...(await orig()),
            findBoardIndex: () => 0,
            setActiveBoard: () => {},
            loadBoard: () => board,
            saveBoard: () => {
                throw new Error("Cartes hors ligne non enregistrées (mémoire du navigateur pleine ?) : QuotaExceeded");
            },
        }));
        vi.doMock("../../src/js/trueglide/offline/identity.js", async (orig) => ({
            ...(await orig()),
            sameBoard: () => ({ ok: true }),
        }));
        vi.doMock("../../src/js/serial_backend", () => ({ reinitializeConnection: () => {} }));
        vi.doMock("../../src/js/serial", () => ({ serial: { recorder: { data: { msp: {}, unsupported: {} } } } }));
        vi.doMock("../../src/js/tab_switch", () => ({ switchTab: vi.fn() }));
        const { connectionOpened, requestCleanReboot } = await import("../../src/js/trueglide/clean_boot");
        requestCleanReboot(() => {});
        connectionOpened();
        const { sendPrepared } = await import("../../src/js/trueglide/offline/send.js");
        Object.assign(useFlightControllerStore().config, { apiVersion: "1.49.0" });
        const r = await sendPrepared({ force: true, risksOk: true });
        expect(r.ok).toBe(true);
        expect(r.storageError).toMatch(/mémoire du navigateur pleine/);
    });

    it("boîte hors ligne : une erreur imprévue de l'envoi est dite, l'écran ne reste pas sur « envoi »", () => {
        const src = source("src/components/trueglide/TrueGlideOfflineBox.vue");
        expect(src).toMatch(
            /async function sendNow\(\) \{\s*try \{\s*await sendSteps\(\);\s*\} catch \(e\) \{\s*showResult\(/,
        );
        expect(bodyOf(src, "function showResult(r)")).toMatch(/r\.storageError[\s\S]*tfOfflineSendStorageError/);
    });
});

describe("D10 : la récolte ne garde que ce qu'elle a lu", () => {
    it("début de récolte : vieilles réponses et vieux « get » oubliés, lectures de la connexion gardées", () => {
        const r = new Recorder();
        r.data.msp[key(C.MSP_API_VERSION, "")] = "002f01";
        r.data.msp[key(C.MSP_PID, "")] = "2d5000";
        r.data.unsupported[key(C.MSP_VTX_CONFIG, "")] = true;
        r.data.cli["get p_roll"] = ["p_roll = 45"];
        r.requested.add("1:");
        r.startHarvest([C.MSP_API_VERSION]);
        expect(r.data.msp).toEqual({ [key(C.MSP_API_VERSION, "")]: "002f01" });
        expect(r.data.unsupported).toEqual({});
        expect(r.data.cli).toEqual({});
        expect(r.requested.size).toBe(0);
    });

    it("la récolte commence par startHarvest, avec les lectures de la connexion", async () => {
        const { CONNECTION_READ_NAMES } = await import("../../src/js/trueglide/offline/harvest.js");
        expect(CONNECTION_READ_NAMES).toEqual(expect.arrayContaining(["MSP_API_VERSION", "MSP_UID", "MSP_BOARD_INFO"]));
        expect(source("src/js/trueglide/offline/harvest.js")).toMatch(/serial\.recorder\.startHarvest\(/);
    });

    // demande MSP (sens logiciel -> carte) : même trame que la réponse, « < » au lieu de « > »
    const request = (code, payload = []) => {
        const f = encodeResponse(1, code, Uint8Array.from(payload));
        f[2] = 0x3c;
        return f;
    };

    it("lecture de la mémoire de vol jamais gardée ; demandes gardées bornées", async () => {
        const { MAX_REQUESTED } = await import("../../src/js/trueglide/offline/board.js");
        const r = new Recorder();
        r.sent(request(C.MSP_DATAFLASH_READ, [0, 0, 0, 0]));
        r.received(encodeResponse(1, C.MSP_DATAFLASH_READ, Uint8Array.from([0, 0, 0, 0, 1, 2, 3])));
        expect(Object.keys(r.data.msp).some((k) => k.startsWith(`${C.MSP_DATAFLASH_READ}:`))).toBe(false);
        expect([...r.requested].some((k) => k.startsWith(`${C.MSP_DATAFLASH_READ}:`))).toBe(false);
        for (let i = 0; i < MAX_REQUESTED + 20; i++) {
            r.sent(request(C.MSP2_GET_TEXT, [i & 0xff, i >> 8]));
        }
        expect(r.requested.size).toBe(MAX_REQUESTED);
    });
});

describe("D11 : carte simulée", () => {
    it("« defaults » et « motor » tapés au CLI ne vont jamais au firmware simulé, la raison est dite", async () => {
        const { default: OfflineBoardSerial } = await import("../../src/js/protocols/OfflineBoardSerial.js");
        for (const command of ["defaults", "defaults nosave", "motor 0 1500", "bl", "flash_erase"]) {
            const port = new OfflineBoardSerial();
            port.carte = { envoyer: vi.fn(), arreter: vi.fn() };
            port.reader = new FrameReader("request");
            const replies = [];
            port.addEventListener("receive", (e) => replies.push(e.detail));
            await port.send(encodeCli([command]));
            await new Promise((resolve) => setTimeout(resolve, 10));
            expect(port.carte.envoyer).not.toHaveBeenCalled();
            const [m] = new FrameReader("response").feed(replies[0]);
            expect(m.lines.join("\n")).toMatch(/refusée sur la carte simulée/);
        }
    });

    it("« Sauvegarder » d'onglet puis déconnexion avant la relecture : la mémoire est relue d'abord", async () => {
        const { default: OfflineBoardSerial } = await import("../../src/js/protocols/OfflineBoardSerial.js");
        const port = new OfflineBoardSerial();
        port.connectionId = "offline";
        port.carte = { lireMemoire: vi.fn(async () => new Uint8Array([1, 2])), arreter: vi.fn() };
        port.memoireEnregistree = vi.fn(async () => {});
        port.ecritureFinie = async () => true;
        port.enregistrementSansRedemarrage();
        await port.disconnect();
        expect(port.carte).toBeNull();
        expect(port.memoireEnregistree).toHaveBeenCalledTimes(1);
    });

    it("contrôle des ports aussi pour la carte simulée (règle 5)", () => {
        const src = source("src/js/trueglide/offline/send.js");
        expect(src).not.toMatch(/rec\.simulee\?\.commandes\?\.length \? null : recordingSerialProblem/);
        expect(src).toMatch(/writes: commandesSimulees\(rec\)\.map\(\(cli\) => \(\{ cli \}\)\)/);
    });
});
