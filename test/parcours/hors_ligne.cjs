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
const ENVOI = !args.includes("--sans-envoi");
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
        H.devicePicker.autoConnect = true;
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

// gestes propres à un onglet, quand « premier champ, puis Enregistrer » n'y change rien
const SANS_ENREGISTRER = new Set(["setup"]);
// ce que le FIRMWARE défait lui-même : la fonction GPS sans port série (validateAndFixConfig) ; le logiciel doit le dire
const DEFAIT_PAR_LA_CARTE = { gps: /MSP_FEATURE_CONFIG : octet 0 envoyé \d+, relu \d+/ };

// champ : { role, i } ; valeur affichée, ou null s'il n'est pas là
async function valeurChamp(p, champ) {
    const c = p.locator("#content, main").first().getByRole(champ.role).nth(champ.i);
    if (!(await c.isVisible().catch(() => false))) {
        return null;
    }
    return champ.role === "switch" ? c.getAttribute("aria-checked") : c.inputValue().catch(() => c.innerText());
}

// un réglage changé (premier champ numérique qui change vraiment, sinon premier interrupteur), puis « Enregistrer »
async function modifierEtEnregistrer(p, notes) {
    const contenu = p.locator("#content, main").first();
    let champ = null;
    for (const role of ["spinbutton", "switch"]) {
        const n = Math.min(await contenu.getByRole(role).count(), 40);
        for (let i = 0; i < n && !champ; i++) {
            const c = contenu.getByRole(role).nth(i);
            if (!(await c.isVisible()) || !(await c.isEnabled())) {
                continue;
            }
            const avant = await valeurChamp(p, { role, i });
            const touches = role === "switch" ? ["clic"] : ["ArrowUp", "ArrowDown"];
            for (const t of touches) {
                if (t === "clic") {
                    await c.click({ timeout: 2000 }).catch(() => {});
                } else {
                    await c.focus().catch(() => {});
                    await c.press(t).catch(() => {});
                    await c.press("Tab").catch(() => {});
                }
                await attendre(400);
                await fenetres(p, true, notes);
                const apres = await valeurChamp(p, { role, i });
                if (apres !== avant) {
                    champ = { role, i, avant, apres };
                    break;
                }
            }
        }
        if (champ) {
            break;
        }
    }
    await attendre(500);
    const boutons = contenu.getByRole("button", { name: /^(Enregistrer|Sauvegarder|Save|Appliquer)(?! sous)/i });
    for (let i = 0; i < (await boutons.count()); i++) {
        const b = boutons.nth(i);
        if ((await b.isVisible()) && (await b.isEnabled())) {
            const texte = (await b.innerText()).trim();
            // valeur au moment d'enregistrer : l'onglet peut l'avoir arrondie
            if (champ) {
                champ.apres = await valeurChamp(p, champ);
            }
            await b.click({ timeout: 3000 }).catch((e) => notes.push(`clic impossible : ${String(e).slice(0, 80)}`));
            return { champ, bouton: texte };
        }
    }
    return { champ, bouton: null };
}

const dumpReel = (p) =>
    p.evaluate(async () => {
        const { send } = await import("/composables/useMspCliSession.ts");
        return (await send("dump all", { timeoutMs: 30000 }))
            .map((l) => l.trim())
            .filter((l) => l && !l.startsWith("#"));
    });

// lignes du dump, chacune avec son profil
function parProfil(lignes) {
    let section = "";
    return lignes.map((l) => {
        if (/^(profile|rateprofile|battery_profile)\s+\d+$/.test(l)) {
            section = l;
            return l;
        }
        return `${section} | ${l}`;
    });
}

// la vraie carte est branchée et l'envoi est fait par le bouton du Tableau de bord ; toutes les questions acceptées
async function envoyer(p, origine, nom, champ) {
    const r = { questions: [] };
    await debrancher(p);
    await p.evaluate((e) => {
        window.__carteReelle.debrancher();
        window.__carteReelle.eeprom = e ? Uint8Array.from(e) : null;
    }, origine);
    r.branchee = Boolean(await brancher(p, "reelle"));
    await fenetres(p, false, []);
    const avant = parProfil(await dumpReel(p));
    const bouton = p.getByRole("button", { name: fr.tfOfflineSend.message, exact: true });
    for (let essai = 0; essai < 2; essai++) {
        await onglet(p, "dashboard");
        if (
            !(await bouton
                .first()
                .isVisible({ timeout: 5000 })
                .catch(() => false))
        ) {
            await attendre(3000);
        }
        if (
            !(await bouton
                .first()
                .isVisible()
                .catch(() => false))
        ) {
            r.resultat = "bouton d'envoi absent";
            return r;
        }
        await bouton.first().click();
        await jusqua(async () => {
            await fenetres(p, true, r.questions);
            return p.evaluate(async () => {
                const { offlineState: s } = await import("/js/trueglide/offline/harvest_state.js");
                return !s.sending && Boolean(s.sent);
            });
        }, 120000);
        r.resultat = await p.evaluate(
            async () => (await import("/js/trueglide/offline/harvest_state.js")).offlineState.sent,
        );
        // 1er essai : la carte redémarre d'abord sans rien enregistrer, le pilote renvoie après la reconnexion
        if (r.resultat !== fr.tfOfflineSendRebootFirst.message) {
            break;
        }
        await attendre(2500);
        if (!(await etat(p)).valide) {
            await brancher(p, "reelle");
        }
        await fenetres(p, false, []);
        await attendre(1000);
    }
    await attendre(2500);
    if (!(await etat(p)).valide) {
        await debrancher(p);
        await brancher(p, "reelle");
    }
    await fenetres(p, false, []);
    const apres = parProfil(await dumpReel(p));
    r.changees = [
        ...apres.filter((l) => !avant.includes(l)),
        ...avant.filter((l) => !apres.includes(l)).map((l) => `(avant) ${l}`),
    ];
    r.restent = (await etat(p)).gardes.length;
    if (champ) {
        await onglet(p, nom);
        await attendre(2500);
        await fenetres(p, false, []);
        r.relu = await valeurChamp(p, champ);
    }
    return r;
}

const journal = (p) => p.evaluate(() => (window.__journal ?? []).splice(0));

// défauts d'un onglet, en clair (vide : rien à redire)
function juger(o) {
    const d = [];
    const e = o.apres;
    const prepares = e.gardes.length + (e.commandes?.length ?? 0);
    const redemarre = /red[ée]marr/i.test(o.bouton ?? "");
    const texte = [...o.notes, ...o.journal].join(" ");
    if (!e.valide && !redemarre) {
        d.push("liaison perdue");
    }
    if (!e.valide && redemarre && !o.revenue) {
        d.push("la carte hors ligne n'est pas revenue après « Enregistrer et redémarrer »");
    }
    if (/rien n['’]est (enregistré|gardé)|rien n['’]a (donc )?été enregistré/i.test(texte) && prepares) {
        d.push("l'écran dit que rien n'est enregistré, mais des changements sont préparés");
    }
    if (o.bouton && o.champ && !prepares && !/refus|pas pris en charge|jamais préparé/i.test(texte)) {
        d.push("enregistré sans erreur à l'écran, mais rien n'est préparé");
    }
    if (e.attente.length) {
        d.push("une relecture attend la vraie carte alors que rien n'a été envoyé");
    }
    if (o.envoi) {
        const v = o.envoi;
        if (DEFAIT_PAR_LA_CARTE[o.nom]?.test(v.resultat ?? "")) {
            return d;
        }
        if (v.restent || !v.changees) {
            d.push(`envoi pas fait : ${v.resultat}`);
        } else if (o.champ && v.relu !== o.champ.apres) {
            d.push(`champ demandé ${o.champ.apres}, relu ${v.relu} sur la vraie carte`);
        }
        if (v.changees && !v.restent && !v.changees.length) {
            d.push("envoi annoncé, mais la vraie carte n'a pas changé");
        }
    }
    return d;
}

async function parcours(p, carte, dossier) {
    const r = (rapport.cartes[carte] = { onglets: {} });
    dire(`\n==== carte ${carte}, API ${API}`);
    await p.goto(`http://localhost:${PORT}/`, { waitUntil: "load" });
    await p.evaluate(() => localStorage.clear());
    await p.reload({ waitUntil: "load" });
    await attendre(2500);
    await p.evaluate(async (dossier) => {
        window.__carteReelle.dossier = dossier;
        // journal du logiciel (gui_log) noté au fur et à mesure
        window.__journal = [];
        const log = (await import("/stores/log.ts")).useLogStore();
        log.$onAction(({ name, args }) => name === "add" && window.__journal.push(String(args[0])));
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
    const reelle = await p.evaluate(() => (window.__carteReelle.eeprom ? [...window.__carteReelle.eeprom] : null));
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
        const o = (r.onglets[nom] = { nom, ouvert: Boolean(await onglet(p, nom)) });
        if (!o.ouvert) {
            dire(nom, "pas ouvert");
            continue;
        }
        await attendre(1800);
        // avertissements déjà là à l'ouverture (accéléromètre pas calibré…) : sans rapport avec le geste
        await fenetres(p, false, []);
        await journal(p);
        Object.assign(o, await modifierEtEnregistrer(p, notes));
        await attendre(1500);
        await fenetres(p, true, notes);
        await attendre(3500);
        await fenetres(p, true, notes);
        const e = await etat(p);
        Object.assign(o, { apres: e, notes, journal: await journal(p) });
        if (!e.valide) {
            o.revenue = Boolean(await jusqua(async () => (await etat(p)).valide, 15000));
        }
        if (!o.champ || !o.bouton) {
            o.pasEssaye = SANS_ENREGISTRER.has(nom) ? "rien à enregistrer" : "aucun champ changé ou pas de bouton";
        }
        if (ENVOI && e.gardes.length + (e.commandes?.length ?? 0)) {
            o.envoi = await envoyer(p, reelle, nom, o.champ);
        }
        o.defauts = juger(o);
        dire(
            `${o.defauts.length ? "DÉFAUT" : o.pasEssaye ? "pas essayé" : "ok"} ${nom} :`,
            o.defauts.length ? o.defauts : (o.pasEssaye ?? ""),
            { champ: o.champ, bouton: o.bouton, gardes: e.gardes, commandes: e.commandes },
            o.envoi ? { envoi: o.envoi.resultat, changees: o.envoi.changees?.slice(0, 12), relu: o.envoi.relu } : "",
        );
    }
}

(async () => {
    const vite = await serveur();
    let total = 0;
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
            // versions d'avant le correctif H2 seulement ; sans effet sur les autres
            const long = texte.replace("quietMs = 1200, minMs = 1500", "quietMs = 3000, minMs = 3500");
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
            const tous = Object.entries(rapport.cartes[carte].onglets);
            const defauts = tous.filter(([, o]) => o.defauts?.length || !o.ouvert).length + new Set(erreurs).size;
            total += defauts + (rapport.cartes[carte].recolte ? 0 : 1);
            dire("erreurs de page", [...new Set(erreurs)]);
            dire(
                `== ${carte} : ${defauts} défaut(s) ; pas essayés :`,
                tous.filter(([, o]) => o.pasEssaye).map(([n]) => n),
            );
            await p.close();
        }
    } finally {
        if (RAPPORT) {
            fs.writeFileSync(RAPPORT, JSON.stringify(rapport, null, 1));
        }
        await b.close();
        vite.kill();
    }
    // code de sortie : 0 seulement si tout est bon
    process.exitCode = total ? 2 : 0;
})().catch((e) => {
    console.error("PARCOURS ARRÊTÉ", e);
    process.exit(1);
});
