// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : après l'onglet CLI d'une carte hors ligne, les onglets reçoivent encore leurs réponses ; un groupe de
// réglages jamais lu n'est pas écrit (il partirait à zéro) ; fonction coupée par le firmware pendant l'enregistrement.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import MSP from "../../src/js/msp";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { serial } from "../../src/js/serial";
import { read_serial } from "../../src/js/serial_backend";
import { useConnectionStore } from "../../src/stores/connection";
import { encodeResponse } from "../../src/js/trueglide/offline/frames.js";
import { fonctionsCoupees } from "../../src/js/trueglide/offline/a_corriger.js";
import { OFFLINE_PATH } from "../../src/js/protocols/OfflineBoardSerial.js";
import { makeUnreadGuard } from "../../src/js/trueglide/unread_guard";

beforeEach(() => setActivePinia(createPinia()));
afterEach(() => {
    MSP.clearListeners();
    MSP.answered.clear();
    MSP.unreadGuard = null;
    MSP.onUnreadRefused = null;
    vi.restoreAllMocks();
});

describe("sortie du CLI sans redémarrage", () => {
    const apresCli = (chemin) => {
        const vu = vi.fn();
        const store = useConnectionStore();
        store.connectedTo = chemin;
        MSP.listen(vu);
        store.cliActive = true;
        read_serial({ data: new TextEncoder().encode("exit\r\n") });
        store.cliActive = false;
        read_serial({ data: encodeResponse(1, MSPCodes.MSP_PID, Uint8Array.of(45, 80, 30)) });
        return vu;
    };

    it("carte hors ligne : les réponses MSP arrivent encore", () => {
        expect(apresCli(OFFLINE_PATH)).toHaveBeenCalledTimes(1);
    });

    it("vraie carte : comme avant, l'écoute revient avec la reconnexion", () => {
        expect(apresCli("/dev/ttyACM0")).not.toHaveBeenCalled();
    });
});

describe("groupe de réglages jamais lu", () => {
    it("chaque écriture gardée a sa lecture dans la table des codes", () => {
        const garde = makeUnreadGuard(MSPCodes);
        const refusees = Object.entries(MSPCodes).filter(([, c]) => garde(Number(c), new Set()));
        expect(refusees.length).toBe(26);
        for (const [nom] of refusees) {
            const lecture = MSPCodes[nom.replace("SET_", "")];
            expect(lecture, nom).toBeTypeOf("number");
            expect(garde(MSPCodes[nom], new Set([lecture]))).toBeNull();
        }
    });

    it("PID jamais reçus : rien n'est envoyé, l'enregistrement échoue et c'est dit ; reçus : envoyé", async () => {
        const envoi = vi.spyOn(serial, "send").mockImplementation(() => Promise.resolve({ bytesSent: 0 }));
        vi.spyOn(serial, "connected", "get").mockReturnValue(true);
        const dit = vi.fn();
        MSP.unreadGuard = makeUnreadGuard(MSPCodes);
        MSP.onUnreadRefused = dit;
        await expect(MSP.promise(MSPCodes.MSP_SET_PID, [0, 0, 0])).rejects.toThrow(/jamais lus/);
        expect(envoi).not.toHaveBeenCalled();
        expect(dit).toHaveBeenCalledWith("MSP_SET_PID");
        MSP.read({ data: encodeResponse(1, MSPCodes.MSP_PID, Uint8Array.of(45, 80, 30)) });
        MSP.promise(MSPCodes.MSP_SET_PID, [46, 80, 30]).catch(() => {});
        expect(envoi).toHaveBeenCalledTimes(1);
        MSP.callbacks_cleanup();
    });
});

describe("fonction coupée par le firmware en enregistrant", () => {
    const K = `${MSPCodes.MSP_FEATURE_CONFIG}:`;
    const [avecGps, sansGps, avecGpsEtLed] = ["88000000", "08000000", "88000100"];

    it("GPS demandé par l'onglet : une ligne, avec la raison, et rien d'autre à vérifier", () => {
        const { lignes, seules } = fonctionsCoupees(K, avecGps, sansGps);
        expect(lignes).toMatchObject([{ reglage: "fonction GPS", valeur: "ON" }]);
        expect(lignes[0].raison).toMatch(/port série/);
        expect(seules).toBe(true);
    });

    it("une autre fonction diffère aussi : l'écart reste signalé", () => {
        expect(fonctionsCoupees(K, avecGpsEtLed, sansGps).seules).toBe(false);
    });

    it("demandé au CLI : la dernière commande compte", () => {
        expect(fonctionsCoupees(K, null, sansGps, ["feature GPS"]).lignes).toHaveLength(1);
        expect(fonctionsCoupees(K, null, sansGps, ["feature GPS", "feature -GPS"]).lignes).toEqual([]);
        expect(fonctionsCoupees(K, null, avecGps, ["feature GPS"]).lignes).toEqual([]);
    });
});
