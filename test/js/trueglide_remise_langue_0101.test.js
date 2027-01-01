// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : sauvegarde faite dans une langue, remise proposée et faite après un passage dans l'autre.
import i18next from "i18next";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useFlightControllerStore } from "../../src/stores/fc";
import en from "../../locales/en/messages.json";

const DIFF = ["# version", "board_name CARTE", "set p_roll = 50", "set acc_calibration = 1,2,3,1", "batch end"];
vi.mock("../../src/composables/useMspCliSession", () => ({
    send: async () => DIFF,
    saveAndReconnect: vi.fn(),
    isMspCliSupported: () => true,
    MIN_FC_VERSION_FOR_MSP_CLI: "4.5.4",
}));

describe.each([
    ["fr", "en", "_sauvegarde_avant_envoi_"],
    ["en", "fr", "_backup_before_sending_"],
])("sauvegarde en %s, remise en %s", (avant, apres, nom) => {
    beforeEach(() => {
        setActivePinia(createPinia());
        i18next.addResourceBundle("en", "messages", { tfHlBackupName: en.tfHlBackupName.message });
        URL.createObjectURL = () => "blob:x";
        URL.revokeObjectURL = () => {};
    });

    it("retrouvée par carte et par nom, et remise ligne par ligne", async () => {
        const { backupBeforeWrite, boardBackupFor, keptBackups } =
            await import("../../src/js/trueglide/write_guard.js");
        const { restoreBackup } = await import("../../src/js/trueglide/offline/restore_backup.js");
        const { boardIdentity } = await import("../../src/js/trueglide/offline/identity.js");
        const config = Object.assign(useFlightControllerStore().config, { uid: [1, 2, 3], boardName: "CARTE" });
        const moi = boardIdentity(config);
        await i18next.changeLanguage(avant);
        const sauvegarde = await backupBeforeWrite("CARTE");
        expect(sauvegarde.file).toContain(nom);
        await i18next.changeLanguage(apres);
        expect(boardBackupFor(moi.uid, sauvegarde.file)).toBe(sauvegarde);
        expect(keptBackups().map((b) => b.file)).toContain(sauvegarde.file);
        const envoyees = [];
        const r = await restoreBackup(boardBackupFor(moi.uid, sauvegarde.file), moi, {
            send: async (c) => {
                envoyees.push(c);
                const set = c.match(/^set (\w+) = (.*)$/);
                return [set ? `${set[1]} set to ${set[2]}` : "# resetting to defaults"];
            },
            reboot: vi.fn(),
            save: async () => ({ ok: true, verified: true, after: DIFF }),
        });
        expect(r).toEqual({ ok: true });
        expect(envoyees).toEqual(["defaults nosave", "set p_roll = 50", "set acc_calibration = 1,2,3,1"]);
    });
});
