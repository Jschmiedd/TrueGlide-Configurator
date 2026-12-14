// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Essai TG-2612-L3 (14/12/2026) : le navigateur gardait l'ancienne page, et rien ne le montrait (« 2026.12.1 » des deux
// côtés). La version affichée garde son numéro de construction ; une page ouverte cherche une nouvelle version.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (p) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("Version de la page visible", () => {
    it("barre d'état : la version du logiciel est affichée entière (« 2026.12.1 (abc1234) »), hors mode expert aussi", () => {
        const src = read("src/components/status-bar/StatusBar.vue");
        expect(src).toMatch(/const displayedConfiguratorVersion = computed\(\(\) => props\.configuratorVersion\);/);
        expect(read("src/App.vue")).toMatch(/:configurator-version="appInfo\.displayVersion"/);
        expect(read("src/stores/appInfo.ts")).toMatch(/`\$\{version\.value\} \(\$\{gitRevision\.value\}\)`/);
    });
});

describe("Nouvelle version de la page", () => {
    it("une page ouverte cherche une nouvelle version toutes les 30 min", () => {
        const src = read("src/js/browserMain.ts");
        expect(src).toMatch(/const SW_UPDATE_CHECK_MS = 30 \* 60 \* 1000;/);
        expect(src).toMatch(/onRegisteredSW\(_swUrl, registration\)[\s\S]*registration\.update\(\)/);
    });
    it("le message dit qu'un simple rechargement garde l'ancienne version", () => {
        const fr = JSON.parse(read("locales/fr/messages.json"));
        expect(fr.pwaOnNeedRefreshText.message).toMatch(/fermé <b>tous<\/b> les onglets TrueGlide/);
        expect(fr.pwaOnNeedRefreshText.message).toMatch(/en bas à droite/);
    });
});
