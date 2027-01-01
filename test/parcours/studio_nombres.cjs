// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Toutes les cases de nombre de TrueGlide Studio, tapées au clavier dans Chromium en anglais, en français et en allemand, avec
// « , » puis « . » : même nombre, jamais un autre ; puis un texte qui n'est pas un nombre.
// Usage : node test/parcours/studio_nombres.cjs [dossier du logiciel]. NODE_PATH doit contenir Playwright.
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");

const PAGE = pathToFileURL(path.resolve(process.argv[2] ?? path.join(__dirname, "../.."), "studio/index.html")).href;

(async () => {
    let defauts = 0;
    const essayer = async (locale) => {
        const b = await chromium.launch({ args: [`--lang=${locale}`], env: { ...process.env, LANGUAGE: locale } });
        const p = await (await b.newContext({ locale })).newPage();
        const erreurs = [];
        p.on("pageerror", (e) => erreurs.push(String(e)));
        await p.goto(PAGE, { waitUntil: "domcontentloaded" });
        await p.evaluate(() => {
            document.querySelectorAll("section.page, [hidden]").forEach((s) => {
                s.classList?.add("active");
                s.hidden = false;
            });
            document.getElementById("ajouter-point").click();
        });
        const restent = await p.locator("input[type=number]").count();
        const cases = p.locator("input[data-nombre]");
        const n = await cases.count();
        const dire = (t) => {
            defauts++;
            console.log(`DÉFAUT ${locale} ${t}`);
        };
        if (restent || !n) {
            dire(`${restent} case(s) du navigateur, ${n} case(s) contrôlée(s)`);
        }
        for (let i = 0; i < n; i++) {
            const c = cases.nth(i);
            const nom = (await c.getAttribute("id")) ?? (await c.getAttribute("data-k"));
            const frapper = async (texte) => {
                await c.focus();
                await p.keyboard.press("ControlOrMeta+A");
                await p.keyboard.type(texte);
                await p.keyboard.press("Tab");
                return c.inputValue();
            };
            for (const texte of ["7,5", "7.5"]) {
                const lu = await frapper(texte);
                if (Number(lu) !== 7.5) {
                    dire(`${nom} : « ${texte} » tapé, ${lu} pris`);
                }
            }
            const lu = await frapper("7,5,1");
            const message = await c.evaluate((e) => e.validationMessage);
            if (Number(lu) !== 7.5 || !message.includes("7,5,1")) {
                dire(`${nom} : « 7,5,1 » tapé, ${lu} pris, message « ${message} »`);
            }
        }
        // ce que Studio calcule avec une virgule
        const point = await p.evaluate(() => {
            const lat = document.querySelector('#table-points input[data-k="lat"]');
            lat.focus();
            lat.value = "46,2044";
            lat.dispatchEvent(new Event("change", { bubbles: true }));
            return document.querySelector('#table-points input[data-k="lat"]').value;
        });
        if (point !== "46.2044") {
            dire(`latitude « 46,2044 » : ${point}`);
        }
        erreurs.filter((e) => !/\bL\b is not defined/.test(e)).forEach((e) => dire(`erreur de page ${e}`));
        console.log(`${locale} : ${n} cases essayées`);
        await b.close();
    };
    await Promise.all(["en-US", "fr-FR", "de-DE"].map(essayer));
    console.log(`${defauts} défaut(s)`);
    process.exit(defauts ? 2 : 0);
})();
