// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// « Déconnecter » depuis l'onglet CLI : l'écran revient à l'accueil (29/11/2026).
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

const sent = [];
vi.mock("../../src/js/serial", () => ({
    serial: { send: (data, cb) => (sent.push(new TextDecoder().decode(data)), cb?.()) },
}));
const reinit = vi.fn();
vi.mock("../../src/js/serial_backend", () => ({ reinitializeConnection: (...a) => reinit(...a) }));

import { useCli } from "../../src/composables/useCli";
import CONFIGURATOR from "../../src/js/data_storage";
import { getConnectionState, __resetConnectionStateForTests } from "../../src/js/connection_state";
import { createPinia, setActivePinia } from "pinia";
import { useConnectionStore } from "../../src/stores/connection";
import { OFFLINE_PATH } from "../../src/js/protocols/OfflineBoardSerial.js";

describe("Onglet CLI : nettoyage à la sortie", () => {
    beforeEach(() => {
        sent.length = 0;
        reinit.mockClear();
        __resetConnectionStateForTests();
        setActivePinia(createPinia());
        CONFIGURATOR.connectionValid = true;
        CONFIGURATOR.cliValid = true;
        CONFIGURATOR.cliActive = true;
    });
    afterEach(() => {
        CONFIGURATOR.connectionValid = false;
        CONFIGURATOR.cliValid = false;
        CONFIGURATOR.cliActive = false;
    });

    it("« Déconnecter » : exit envoyé, pas de redémarrage relancé, l'onglet suivant peut s'ouvrir", () => {
        getConnectionState().markIntentionalDisconnect();
        expect(useCli().cleanup()).toBe(false);
        expect(sent.join("")).toContain("exit");
        expect(reinit).not.toHaveBeenCalled();
    });

    it("changement d'onglet : exit puis redémarrage, comme avant", () => {
        expect(useCli().cleanup()).toBe(true);
        expect(sent.join("")).toContain("exit");
        expect(reinit).toHaveBeenCalledTimes(1);
    });

    it("carte hors ligne (défaut D2, 04/12/2026) : exit pour quitter le mode texte, mais ni redémarrage ni reconnexion", () => {
        useConnectionStore().connectedTo = OFFLINE_PATH;
        expect(useCli().cleanup()).toBe(false);
        expect(sent.join("")).toContain("exit");
        expect(reinit).not.toHaveBeenCalled();
    });
});
