// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Essai TG-2612-U1 et revue de la PR Betaflight #5957 (15/12/2026) : Chrome refuse « Enregistrer sous » quelques
// secondes après le clic. Le fichier de sauvegarde est donc choisi AVANT de lire la carte ; sans fichier, la carte
// n'est pas touchée et le flash ne part pas.
import { beforeEach, describe, expect, it, vi } from "vitest";

const { handler, serialConnect, pickSaveFile, writeFile } = vi.hoisted(() => ({
    handler: { devicePicker: { selectedDevice: "serial_1", selectedBauds: 115200 } },
    serialConnect: vi.fn(async () => true),
    pickSaveFile: vi.fn(),
    writeFile: vi.fn(async () => {}),
}));

vi.mock("../../src/js/device_handler", () => ({ default: handler }));
vi.mock("../../src/js/serial", () => ({
    serial: { connect: serialConnect, addEventListener: vi.fn(), removeEventListener: vi.fn(), send: vi.fn() },
}));
vi.mock("../../src/js/gui_log", () => ({ gui_log: vi.fn() }));
vi.mock("../../src/js/localization", () => ({ i18n: { getMessage: (key: string) => key } }));
vi.mock("../../src/js/FileSystem", () => ({ default: { pickSaveFile, writeFile } }));
vi.mock("../../src/js/utils/generate_filename", () => ({ generateFilename: () => "cli_backup.txt" }));

import AutoBackup, { backupFilename } from "../../src/js/utils/AutoBackup";

describe("sauvegarde avant flash : fichier choisi avant de lire la carte", () => {
    beforeEach(() => {
        serialConnect.mockClear();
        writeFile.mockClear();
        pickSaveFile.mockReset();
        pickSaveFile.mockResolvedValue({ name: "cli_backup.txt" });
    });

    it("la fenêtre « Enregistrer sous » s'ouvre avant la connexion à la carte", async () => {
        await AutoBackup.execute(vi.fn());
        expect(pickSaveFile).toHaveBeenCalledOnce();
        expect(pickSaveFile.mock.invocationCallOrder[0]).toBeLessThan(serialConnect.mock.invocationCallOrder[0]);
    });

    it.each([
        ["annulée", () => pickSaveFile.mockRejectedValue(Object.assign(new Error("aborted"), { name: "AbortError" }))],
        ["refusée", () => pickSaveFile.mockResolvedValue(null)],
    ])("fenêtre %s : la carte n'est pas touchée et le flash ne part pas", async (_, setUp) => {
        setUp();
        const callback = vi.fn();
        await AutoBackup.execute(callback);
        expect(serialConnect).not.toHaveBeenCalled();
        expect(callback).toHaveBeenCalledWith(false);
    });

    it("à la fin de la lecture, la sauvegarde est écrite dans le fichier choisi au début", async () => {
        const callback = vi.fn();
        await AutoBackup.execute(callback);
        await AutoBackup.save("# diff all");
        expect(pickSaveFile).toHaveBeenCalledOnce();
        expect(writeFile).toHaveBeenCalledWith({ name: "cli_backup.txt" }, "# diff all");
        expect(callback).toHaveBeenCalledWith(true);
    });

    it("port qui n'est pas un port série : message, rien n'est touché, le flash ne reste pas bloqué", async () => {
        handler.devicePicker.selectedDevice = "usb_316B387E3331";
        const callback = vi.fn();
        await AutoBackup.execute(callback);
        handler.devicePicker.selectedDevice = "serial_1";
        expect(pickSaveFile).not.toHaveBeenCalled();
        expect(serialConnect).not.toHaveBeenCalled();
        expect(callback).toHaveBeenCalledWith(false);
    });

    it("carte déconnectée au choix du fichier : le nom prend le modèle et la carte vus en dernier, pas UNKNOWN", () => {
        localStorage.setItem("tf_last_board", JSON.stringify({ board: "SPEEDYBEEF405MINI", model: "TRUEGLIDE" }));
        expect(backupFilename("UNKNOWN_cli_backup_20261215_202242.txt")).toBe(
            "TRUEGLIDE_cli_backup_20261215_202242_SPEEDYBEEF405MINI.txt",
        );
        expect(backupFilename("TRUE_cli_backup_20261215_202242_SPEEDYBEEF405MINI.txt")).toBe(
            "TRUE_cli_backup_20261215_202242_SPEEDYBEEF405MINI.txt",
        );
        localStorage.setItem(
            "tf_last_board",
            JSON.stringify({ board: "SPEEDYBEEF405MINI", model: "STANDARD", isTrueGlide: true }),
        );
        expect(backupFilename("UNKNOWN_cli_backup_20261215_212152.txt")).toBe(
            "TRUEGLIDE_cli_backup_20261215_212152_SPEEDYBEEF405MINI.txt",
        );
        localStorage.setItem(
            "tf_last_board",
            JSON.stringify({ board: "SPEEDYBEEF405MINI", model: "STANDARD", isTrueGlide: false }),
        );
        expect(backupFilename("UNKNOWN_cli_backup_20261215_212152.txt")).toBe(
            "BTFL_cli_backup_20261215_212152_SPEEDYBEEF405MINI.txt",
        );
        localStorage.removeItem("tf_last_board");
        expect(backupFilename("UNKNOWN_cli_backup_20261215_202242.txt")).toBe("UNKNOWN_cli_backup_20261215_202242.txt");
    });
});
