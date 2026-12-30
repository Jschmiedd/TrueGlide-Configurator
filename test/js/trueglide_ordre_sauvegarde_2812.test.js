// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : même ordre partout avant d'écrire dans la carte : contrôles, sauvegarde lue, puis questions ; et le même
// contrôle des réponses du CLI (audit du 28/12/2026). Contrôle du texte source : l'ordre des appels dans chaque envoi.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const source = (f) => readFileSync(resolve(process.cwd(), f), "utf8");
// texte de la fonction name (jusqu'à la fonction suivante)
function body(text, name) {
    const start = text.indexOf(`function ${name}(`);
    expect(start, name).toBeGreaterThan(-1);
    const next = text.indexOf("\nfunction ", start + 1);
    const nextAsync = text.indexOf("\nasync function ", start + 1);
    const ends = [next, nextAsync].filter((i) => i > 0);
    return text.slice(start, ends.length ? Math.min(...ends) : undefined);
}

describe("sauvegarde avant la première question", () => {
    it.each([
        ["src/components/tabs/TrueGlideStudioTab.vue", "sendCommands"],
        ["src/components/tabs/TrueGlideTuneTab.vue", "appliquer"],
        ["src/components/tabs/TrueGlideTab.vue", "save"],
        ["src/components/tabs/TrueGlideTab.vue", "applyCameraPower"],
        ["src/components/trueglide/TrueGlideOfflineBox.vue", "sendSteps"],
    ])("%s (%s)", (file, fn) => {
        const b = body(source(file), fn);
        const backup = b.indexOf("backupBeforeWrite(");
        const question = b.indexOf("askConfirm(");
        expect(backup).toBeGreaterThan(-1);
        expect(question).toBeGreaterThan(backup);
    });
    it("boîte hors ligne : les contrôles avant la sauvegarde", () => {
        const b = body(source("src/components/trueglide/TrueGlideOfflineBox.vue"), "sendSteps");
        expect(b.indexOf("checkBeforeSend(")).toBeGreaterThan(-1);
        expect(b.indexOf("checkBeforeSend(")).toBeLessThan(b.indexOf("backupBeforeWrite("));
    });
});

it("onglet TrueGlide : question générale avec la liste (comme Studio et Réglage)", () => {
    const b = body(source("src/components/tabs/TrueGlideTab.vue"), "save");
    expect(b).toMatch(/askConfirm\(i18n\.getMessage\("tfTrueglideSendConfirmList"/);
});

describe("réponses du CLI : le même contrôle partout (cliRefused)", () => {
    it.each([
        "src/components/tabs/TrueGlideStudioTab.vue",
        "src/components/tabs/TrueGlideTuneTab.vue",
        "src/components/tabs/TrueGlideTab.vue",
        "src/js/trueglide/offline/send.js",
    ])("%s", (file) => {
        const text = source(file);
        expect(text).toMatch(/cliRefused\(await send\(/);
        // plus l'ancien contrôle par mots, où une réponse vide comptait comme acceptée
        expect(text).not.toMatch(/\.find\(\(l(ine)?\) => l(ine)?\.startsWith\("###ERROR"\)/);
    });
});

describe("lot II (29/12) : retour de la passerelle ESC", () => {
    it("à la connexion, la carte passée par l'onglet ESC redémarre avant d'être marquée connectée", () => {
        const b = body(source("src/js/serial_backend.ts"), "finishOpen");
        const reboot = b.indexOf("rebootAfterEscPassthrough(() => reinitializeConnection(), connecting)");
        expect(reboot).toBeGreaterThan(-1);
        expect(reboot).toBeLessThan(b.indexOf("connectionValid = true"));
    });
});
