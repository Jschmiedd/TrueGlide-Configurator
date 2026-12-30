// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Parcours complet du réglage hors ligne dans l'application montée (Chromium), avec le vrai firmware compilé pour le
// navigateur comme « vraie carte » : connexion, récolte, chaque onglet ouvert, modifié et enregistré, CLI, preset,
// onglets TrueGlide, puis envoi et relecture. Sur la carte récoltée et sur la carte simulée.
// Usage : node test/parcours/hors_ligne.cjs [dossier du logiciel] [--api 1.48.0] [--carte recoltee|simulee] [--onglets a,b]
// Playwright n'est pas une dépendance du projet : NODE_PATH doit le contenir.
const path = require("node:path");
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { chromium } = require("playwright");

const args = process.argv.slice(2);
const option = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const RACINE = path.resolve(args[0] && !args[0].startsWith("--") ? args[0] : path.join(__dirname, "../.."));
const API = option("--api", "1.48.0");
const CARTES = option("--carte", "recoltee,simulee").split(",");
const PORT = Number(option("--port", 5210));
const RAPPORT = option("--rapport", null);
const TOUS =
    "setup,ports,configuration,receiver,auxiliary,power,motors,servos,failsafe,tf_protections,tf_speeder,tf_navigation,tf_camera,tf_radio,pid_tuning,trueglide_tune,adjustments,gps,osd,vtx,led_strip,sensors,onboard_logging";
const ONGLETS = option("--onglets", TOUS).split(",");
const fr = JSON.parse(fs.readFileSync(path.join(RACINE, "locales/fr/messages.json"), "utf8"));
const attendre = (ms) => new Promise((r) => setTimeout(r, ms));
const rapport = { racine: RACINE, api: API, cartes: {} };
const dire = (...a) => console.log(...a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))));

async function serveur() {
    const vite = spawn(
        process.execPath,
        [path.join(RACINE, "node_modules/vite/bin/vite.js"), "--port", String(PORT), "--strictPort"],
        { cwd: RACINE },
    );
    await new Promise((resolve, reject) => {
        vite.stdout.on("data", (d) => /Local/.test(String(d)) && resolve());
        vite.on("exit", (c) => reject(new Error(`vite arrêté (${c})`)));
        setTimeout(() => reject(new Error("vite ne démarre pas")), 60000);
    });
    return vite;
}

// lecture de l'état du logiciel, sans rien changer
const etat = (p) =>
    p.evaluate(async () => {
        const { useConnectionStore } = await import("/stores/connection.ts");
        const cs = useConnectionStore();
        const o = JSON.parse(localStorage.getItem("trueglide-cartes-hors-ligne") ?? "null");
        const rec = o?.slots?.[o.active] ?? null;
        return {
            valide: cs.connectionValid,
            port: cs.connectedTo,
            gardes: (rec?.writes ?? []).map((w) => w.cli ?? `MSP ${w.code}`),
            commandes: rec?.simulee?.commandes ?? null,
            attente: Object.keys(JSON.parse(localStorage.getItem("trueglide-relecture-en-attente") ?? "{}")),
            relecture: Boolean(rec?.enAttenteRelecture),
        };
    });

async function jusqua(f, ms = 60000) {
    const t = Date.now();
    for (;;) {
        const r = await f().catch(() => false);
        if (r || Date.now() - t > ms) {
            return r;
        }
        await attendre(200);
    }
}

async function brancher(p, appareil) {
    await p.evaluate(async (appareil) => {
        const d = await import("/js/device_handler.ts");
        const H = d.default ?? d.DeviceHandler;
        H.devicePicker.selectedDevice = appareil === "offline" ? "offline" : "manual";
        H.devicePicker.portOverride = "ws://carte-reelle/";
        (await import("/js/serial_backend.ts")).connectDisconnect();
    }, appareil);
    return jusqua(async () => (await etat(p)).valide);
}

async function debrancher(p) {
    if ((await etat(p)).port) {
        await p.evaluate(async () => (await import("/js/serial_backend.ts")).connectDisconnect());
        await jusqua(async () => !(await etat(p)).port, 10000);
    }
    await attendre(1500);
}

// fenêtres du logiciel : texte noté, puis réponse (« oui » : le bouton d'action, sinon fermer)
async function fenetres(p, oui, notes) {
    for (let i = 0; i < 6; i++) {
        const w = p.getByRole("dialog").last();
        if (!(await w.isVisible().catch(() => false))) {
            return;
        }
        notes.push((await w.innerText()).replace(/\s+/g, " ").trim().slice(0, 400));
        const boutons = w.getByRole("button");
        const n = await boutons.count();
        const textes = [];
        for (let k = 0; k < n; k++) {
            textes.push((await boutons.nth(k).innerText()).trim());
        }
        const non = /annuler|non|cancel|fermer|close/i;
        let k = textes.findIndex((t) => t && (oui ? !non.test(t) : non.test(t)));
        k = k < 0 ? textes.findIndex((t) => t) : k;
        if (k < 0) {
            await p.keyboard.press("Escape");
        } else {
            await boutons
                .nth(k)
                .click({ timeout: 3000 })
                .catch(() => p.keyboard.press("Escape"));
        }
        await attendre(700);
    }
}

async function onglet(p, nom) {
    await p.evaluate(async (nom) => (await import("/js/tab_switch.ts")).switchTab(nom), nom);
    return jusqua(
        () =>
            p.evaluate(
                async (nom) => (await import("/stores/navigation.ts")).useNavigationStore().activeTab === nom,
                nom,
            ),
        8000,
    );
}

// un réglage changé (premier champ numérique, sinon premier interrupteur), puis « Enregistrer »
async function modifierEtEnregistrer(p, notes) {
    const contenu = p.locator("#content, main").first();
    let geste = null;
    for (const [role, faire] of [
        [
            "spinbutton",
            async (c) => {
                await c.focus();
                await c.press("ArrowUp");
                await c.press("Tab");
            },
        ],
        ["switch", (c) => c.click({ timeout: 2000 })],
    ]) {
        const liste = contenu.getByRole(role);
        const n = Math.min(await liste.count(), 40);
        for (let i = 0; i < n && !geste; i++) {
            const c = liste.nth(i);
            if ((await c.isVisible()) && (await c.isEnabled())) {
                await faire(c)
                    .then(() => (geste = `${role} ${i}`))
                    .catch(() => {});
            }
        }
        if (geste) {
            break;
        }
    }
    await attendre(500);
    await fenetres(p, true, notes);
    const boutons = contenu.getByRole("button", { name: /^(Enregistrer|Sauvegarder|Save|Appliquer)/i });
    for (let i = 0; i < (await boutons.count()); i++) {
        const b = boutons.nth(i);
        if ((await b.isVisible()) && (await b.isEnabled())) {
            const texte = (await b.innerText()).trim();
            await b.click({ timeout: 3000 }).catch((e) => notes.push(`clic impossible : ${String(e).slice(0, 80)}`));
            return { geste, bouton: texte };
        }
    }
    return { geste, bouton: null };
}

const journal = (p) => p.evaluate(() => (window.__journal ?? []).splice(0));

async function parcours(p, carte, dossier) {
    const r = (rapport.cartes[carte] = { onglets: {} });
    dire(`\n==== carte ${carte}, API ${API}`);
    await p.goto(`http://localhost:${PORT}/`, { waitUntil: "load" });
    await p.evaluate(() => localStorage.clear());
    await p.reload({ waitUntil: "load" });
    await attendre(2500);
    await p.evaluate(async (dossier) => {
        window.__carteReelle.dossier = dossier;
        window.__journal = [];
        const { useLogStore } = await import("/stores/log.ts").catch(() => ({}));
        window.__log = Boolean(useLogStore);
    }, dossier);
    r.connexion = await brancher(p, "reelle");
    await fenetres(p, false, []);
    // récolte par son bouton, au Tableau de bord
    const recolter = async () => {
        await onglet(p, "dashboard");
        await p.getByRole("button", { name: fr.tfOfflineHarvest.message }).first().click();
        await attendre(1000);
        const fin = await jusqua(
            () =>
                p.evaluate(async () => {
                    const { offlineState: s } = await import("/js/trueglide/offline/harvest_state.js");
                    return s.running
                        ? null
                        : { erreur: s.error, gardee: Boolean(localStorage.getItem("trueglide-cartes-hors-ligne")) };
                }),
            240000,
        );
        return fin || { erreur: "pas finie en 240 s", gardee: false };
    };
    const recolte = await recolter();
    r.recolte = recolte.gardee;
    r.erreurRecolte = recolte.erreur;
    dire("connexion", r.connexion, "récolte", r.recolte);
    if (!r.recolte) {
        dire(await p.evaluate(async () => (await import("/js/trueglide/offline/harvest_state.js")).offlineState.error));
        return;
    }
    await attendre(1500);
    await debrancher(p);
    if (carte === "recoltee") {
        // la carte simulée est dite inutilisable : le logiciel rejoue alors la récolte
        await p.evaluate(() => {
            const o = JSON.parse(localStorage.getItem("trueglide-cartes-hors-ligne"));
            o.slots[o.active].simulee = { erreur: "parcours" };
            localStorage.setItem("trueglide-cartes-hors-ligne", JSON.stringify(o));
        });
    }
    const origine = await p.evaluate(() => localStorage.getItem("trueglide-cartes-hors-ligne"));
    for (const nom of ONGLETS) {
        // chaque onglet part d'une carte sans rien de préparé
        await debrancher(p);
        await p.evaluate((o) => localStorage.setItem("trueglide-cartes-hors-ligne", o), origine);
        await brancher(p, "offline");
        const notes = [];
        const o = (r.onglets[nom] = { ouvert: Boolean(await onglet(p, nom)) });
        if (!o.ouvert) {
            dire(nom, "pas ouvert");
            continue;
        }
        await attendre(1800);
        await fenetres(p, false, notes);
        Object.assign(o, await modifierEtEnregistrer(p, notes));
        await attendre(1500);
        await fenetres(p, true, notes);
        await attendre(3500);
        await fenetres(p, true, notes);
        const e = await etat(p);
        Object.assign(o, { apres: e, notes, journal: await journal(p) });
        dire(nom, {
            geste: o.geste,
            bouton: o.bouton,
            valide: e.valide,
            gardes: e.gardes,
            commandes: e.commandes,
            attente: e.attente,
            notes,
        });
    }
}

(async () => {
    const vite = await serveur();
    const b = await chromium.launch();
    try {
        const ctx = await b.newContext({ locale: "fr-FR", viewport: { width: 1500, height: 1100 } });
        await ctx.route("**/simulee/**", (route) =>
            route.fulfill({
                path: path.join(
                    RACINE,
                    "simulee",
                    decodeURIComponent(new URL(route.request().url()).pathname.split("/simulee/")[1]),
                ),
            }),
        );
        if (args.includes("--corrige-led")) {
            // défaut du 28 au 30/12/2026 : l'onglet s'annonçait « led-strip », la récolte s'arrêtait toujours ; nom corrigé
            // à la volée pour parcourir la suite dans ces versions
            await ctx.route("**/tabs/LedStripTab.vue*", async (route) => {
                const reponse = await route.fetch();
                await route.fulfill({
                    response: reponse,
                    body: (await reponse.text()).replaceAll('"tab-name": "led-strip"', '"tab-name": "led_strip"'),
                });
            });
        }
        // le serveur de développement affiche l'onglet Servos en figeant la page 2 s : la récolte le croit calme et s'arrête
        // (défaut noté le 30/12/2026 ; rien n'est gardé). Attente allongée pour ce parcours seulement.
        await ctx.route("**/offline/harvest.js*", async (route) => {
            const reponse = await route.fetch();
            const texte = await reponse.text();
            const long = texte.replace("quietMs = 1200, minMs = 1500", "quietMs = 3000, minMs = 3500");
            if (long === texte) {
                console.error("attente de la récolte introuvable : parcours à mettre à jour");
            }
            await route.fulfill({ response: reponse, body: long });
        });
        await ctx.addInitScript({ path: path.join(__dirname, "carte_reelle.js") });
        const cartes = JSON.parse(fs.readFileSync(path.join(RACINE, "simulee/cartes.json"), "utf8"));
        const s = Object.values(cartes).find((x) => x.api === API);
        for (const carte of CARTES) {
            const p = await ctx.newPage();
            const erreurs = [];
            p.on("pageerror", (e) => erreurs.push(String(e).slice(0, 200)));
            await parcours(p, carte, s.dossier);
            rapport.cartes[carte].erreurs = erreurs;
            dire("erreurs de page", [...new Set(erreurs)]);
            await p.close();
        }
    } finally {
        if (RAPPORT) {
            fs.writeFileSync(RAPPORT, JSON.stringify(rapport, null, 1));
        }
        await b.close();
        vite.kill();
    }
})().catch((e) => {
    console.error("PARCOURS ARRÊTÉ", e);
    process.exit(1);
});
