// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Essai TG-2612-U1 (15/12/2026) : la sauvegarde d'avant flash prend plusieurs secondes ; Chrome refuse alors la
// fenêtre « Enregistrer sous » (« Must be handling a user gesture »). Le fichier doit être téléchargé, pas perdu.
import { afterEach, describe, expect, it, vi } from "vitest";
import FileSystem from "../../src/js/FileSystem";

const g = globalThis as typeof globalThis & { showSaveFilePicker?: unknown };

function setActivation(isActive: boolean | undefined) {
    vi.stubGlobal("navigator", isActive === undefined ? {} : { userActivation: { isActive } });
}

describe("fichier à enregistrer sans clic récent", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        delete g.showSaveFilePicker;
    });

    it("plus de clic récent : téléchargement direct, la fenêtre n'est pas demandée", async () => {
        const picker = vi.fn();
        g.showSaveFilePicker = picker;
        setActivation(false);
        const file = await FileSystem.pickSaveFile("cli_backup.txt", "TXT", ".txt", "auto-backup-file");
        expect(picker).not.toHaveBeenCalled();
        expect(file).toMatchObject({ name: "cli_backup.txt", _download: { name: "cli_backup.txt" } });
    });

    it.each(["SecurityError", "NotAllowedError"])(
        "fenêtre refusée par le navigateur (%s) : téléchargement",
        async (name) => {
            g.showSaveFilePicker = vi.fn(async () => {
                throw Object.assign(new Error("Must be handling a user gesture to show a file picker."), { name });
            });
            setActivation(true);
            const file = await FileSystem.pickSaveFile("cli_backup.txt", "TXT", ".txt");
            expect(file).toMatchObject({ _download: { name: "cli_backup.txt" } });
        },
    );

    it("annulation par le pilote : reste une annulation, jamais un téléchargement", async () => {
        g.showSaveFilePicker = vi.fn(async () => {
            throw Object.assign(new Error("The user aborted a request."), { name: "AbortError" });
        });
        setActivation(true);
        await expect(FileSystem.pickSaveFile("cli_backup.txt", "TXT", ".txt")).rejects.toMatchObject({
            name: "AbortError",
        });
    });

    it("clic récent : la fenêtre est bien ouverte", async () => {
        const handle = { name: "a.txt", queryPermission: async () => "granted" };
        const picker = vi.fn(async () => handle);
        g.showSaveFilePicker = picker;
        setActivation(true);
        const file = await FileSystem.pickSaveFile("a.txt", "TXT", ".txt");
        expect(picker).toHaveBeenCalledOnce();
        expect(file?.name).toBe("a.txt");
    });
});
