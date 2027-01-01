// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : essai du 01/01/2027 sur une vraie carte, « Connexion automatique » éteinte. Chaque test échoue sur acd7c3c1.
import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import { createPinia, setActivePinia } from "pinia";
import { useFlightControllerStore } from "../../src/stores/fc";

vi.setConfig({ testTimeout: 30000 });
const connection = vi.hoisted(() => ({ state: "CONNECTED" }));
vi.mock("../../src/js/connection_state", () => ({
    State: { CONNECTED: "CONNECTED", IDLE: "IDLE", FAILED: "FAILED" },
    getConnectionState: () => ({ state: connection.state }),
}));
const cli = vi.hoisted(() => ({ sent: [] }));
vi.mock("../../src/composables/useMspCliSession", () => ({
    send: vi.fn(async (c) => {
        cli.sent.push(c);
        return ["# diff all", "board_name X", "set p_roll = 45"];
    }),
    saveAndReconnect: vi.fn(async () => ({ ok: true, error: null })),
    isConnectionClosedError: () => false,
    isMspCliSupported: () => true,
    MIN_FC_VERSION_FOR_MSP_CLI: "4.5.4",
}));
const UID = "000000010000000200000003";

describe("une autre carte branchée juste après l'envoi", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        Object.assign(useFlightControllerStore().config, { uid: [1, 2, 3] });
        localStorage.clear();
        cli.sent = [];
        connection.state = "CONNECTED";
    });

    const sendThenConnect = async (uid) => {
        const { saveAndVerify } = await import("../../src/js/trueglide/write_guard.js");
        vi.useFakeTimers();
        try {
            const p = saveAndVerify(["board_name X", "set p_roll = 50"], {
                commands: ["set p_roll = 45"],
                file: "f.txt",
            });
            await vi.advanceTimersByTimeAsync(500);
            connection.state = "IDLE";
            await vi.advanceTimersByTimeAsync(2000);
            Object.assign(useFlightControllerStore().config, { uid });
            connection.state = "CONNECTED";
            await vi.advanceTimersByTimeAsync(20000);
            return await p;
        } finally {
            vi.useRealTimers();
        }
    };

    it("ni relue, ni comparée : la relecture attend la carte de l'envoi", async () => {
        const r = await sendThenConnect([9, 9, 9]);
        expect(r).toMatchObject({ ok: true, verified: false, pending: true, otherBoard: true });
        expect(cli.sent).toEqual([]);
        const { hasPendingVerification, runPendingVerification, verificationMessage } =
            await import("../../src/js/trueglide/write_guard.js");
        expect(hasPendingVerification(UID)).toBe(true);
        expect(await runPendingVerification("000000090000000900000009")).toBe(null);
        expect(hasPendingVerification(UID)).toBe(true);
        expect(verificationMessage(r, "f.txt", (k) => k)).toBe("tfVerifyPendingOther");
    });
});

describe("date d'un nom de fichier : celle de la montre", () => {
    it.each(["fr", "en"])("bouton nommé comme à l'écran (%s)", (l) => {
        const t = JSON.parse(fs.readFileSync(`${process.cwd()}/locales/${l}/messages.json`, "utf8"));
        expect(t.tfVerifyPending.message).toMatch(new RegExp(`[«"] ?${t.connect.message} ?[»"]`));
        expect(t.tfOfflineClickConnect.message).toMatch(new RegExp(`[«"] ?${t.connect.message} ?[»"]`));
        expect(t.tfOfflineClickConnect.message).toContain(t.autoConnect.message);
    });

    it("sauvegarde avant envoi, fichier carte, sauvegarde du Tableau de bord", async () => {
        const { backupFileName } = await import("../../src/js/trueglide/write_guard.js");
        const noon = new Date(2027, 0, 1, 12, 12, 16);
        // une montre en avance d'une heure sur le temps universel
        const late = new Date(2027, 0, 2, 0, 30, 0);
        for (const d of [noon, late]) {
            d.toISOString = () => "2026-12-31T00:00:00.000Z";
        }
        expect(backupFileName("Drone", noon)).toBe("Drone_sauvegarde_avant_envoi_2027-01-01-12-12-16.txt");
        const { dayStamp, timeStamp } = await import("../../src/js/trueglide/horodatage.js");
        expect(dayStamp(late)).toBe("2027-01-02");
        expect(timeStamp(late)).toBe("2027-01-02-00-30-00");
        expect(dayStamp("pas une date")).toBe("");
        for (const f of ["tabs/TrueGlideDashboardTab", "trueglide/TrueGlideOfflineBox", "tabs/SensorsTab"]) {
            const src = fs.readFileSync(`${process.cwd()}/src/components/${f}.vue`, "utf8");
            expect(src).not.toMatch(/toISOString\(\)|\.date \|\| ""\)\.slice/);
        }
    });
});
