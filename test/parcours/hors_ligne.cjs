// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Parcours complet du réglage hors ligne dans l'application montée (Chromium), avec le vrai firmware compilé pour le
// navigateur comme « vraie carte » : connexion, récolte, chaque onglet ouvert, modifié et enregistré, CLI, preset,
// onglets TrueGlide, puis envoi et relecture. Sur la carte récoltée et sur la carte simulée.
// Usage : node test/parcours/hors_ligne.cjs [dossier du logiciel] [--api 1.48.0 | 1.47.0 | 1.49.0 (récolte fabriquée, sans envoi)] [--carte recoltee|simulee] [--onglets a,b]
//   [--auto non] (« Connexion automatique » éteinte : le pilote reconnecte à la main, scénarios de reconnexion en plus)
//   [--expert oui] [--reglages '{"cliOnlyMode":true}'] (options du logiciel) [--langue en] [--cartes fichier.json] (autre liste de vraies cartes, jamais montrée au logiciel : permet l'envoi en 1.49)
//   [--ancienne oui] (carte gardée par une version d'avant les identifiants)
//   [--scenarios a,b] (« aucun » : pas de scénario) [--nom NOM] (nom du drone donné à la vraie carte avant la récolte)
// Playwright n'est pas une dépendance du projet : NODE_PATH doit le contenir.
const path = require("node:path");
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { chromium } = require("playwright");

const args = process.argv.slice(2);
const option = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const RACINE = path.resolve(args[0] && !args[0].startsWith("--") ? args[0] : path.join(__dirname, "../.."));
const API = option("--api", "1.48.0");
const CARTES = option("--carte", API === "1.49.0" ? "recoltee" : "recoltee,simulee").split(",");
const PORT = Number(option("--port", 5210));
const RAPPORT = option("--rapport", null);
// aucun firmware simulé n'a l'API 1.49 : la récolte d'une carte 1.48 est annoncée comme 1.49. Moins fidèle : seulement la
// carte récoltée, et rien n'est envoyé (la vraie carte n'est plus la même)
const LISTE = option("--cartes", null);
const FABRIQUEE = API === "1.49.0" && !LISTE;
const AUTO = option("--auto", "oui") !== "non";
const EXPERT = option("--expert", "non") === "oui";
const LANGUE = option("--langue", "fr");
const REGLAGES = {
    ...JSON.parse(option("--reglages", "{}")),
    ...(LANGUE === "fr" ? {} : { userLanguageSelect: LANGUE }),
};
const API_FIRMWARE = FABRIQUEE ? "1.48.0" : API;
const ANCIENNE = option("--ancienne", "non") === "oui";
const ENVOI = !args.includes("--sans-envoi") && !FABRIQUEE;
const TOUS =
    "setup,ports,configuration,receiver,auxiliary,power,motors,servos,failsafe,tf_protections,tf_speeder,tf_navigation,tf_camera,tf_radio,pid_tuning,trueglide_tune,adjustments,gps,osd,vtx,led_strip,sensors,onboard_logging";
const ONGLETS = option("--onglets", TOUS)
    .split(",")
    .filter((x) => x !== "aucun");
const NOM = option("--nom", "");
const textes = (l) => JSON.parse(fs.readFileSync(path.join(RACINE, `locales/${l}/messages.json`), "utf8"));
// textes du logiciel : l'anglais pour ceux qu'une langue n'a pas
const fr = { ...textes("en"), ...textes(LANGUE) };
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

const sidebarDe = (nom) => ({ servos: fr.tabServos.message })[nom];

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
            aCorriger: (rec?.aCorriger ?? []).map((l) => l.reglage),
        };
    });

// logiciel dans une autre langue que le français : tout texte français vu à l'écran est un défaut
const ACCENTS = /[àâçèêëîïôùûœ«»]|é(?!tablissement)/i;
const MOTS =
    /\b(aucune?|avec|cette|changements?|dans|erreur|fichier|hors|ligne|les|des|pas|pour|relecture|onglet|profil|sans|sur|une|valeur|carte)\b/i;
const francais = new Map();
function relever(texte, ou) {
    for (const t of LANGUE !== "en" ? [] : String(texte).split("\n")) {
        if (ACCENTS.test(t) || MOTS.test(t)) {
            francais.set(t.trim().slice(0, 200), ou);
        }
    }
}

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

// une connexion automatique en cours (carte qui redémarre) finit d'abord ; puis c'est bien l'appareil demandé qui est
// branché, sinon il est débranché et l'essai recommence
async function brancher(p, appareil) {
    for (let essai = 0; essai < 3; essai++) {
        if (await essayerBrancher(p, appareil)) {
            const { port } = await etat(p);
            if ((port === "offline") === (appareil === "offline")) {
                return true;
            }
        }
        await debrancher(p);
    }
    return false;
}

async function essayerBrancher(p, appareil) {
    await p.evaluate(
        async ({ appareil, auto }) => {
            const d = await import("/js/device_handler.ts");
            const H = d.default ?? d.DeviceHandler;
            H.devicePicker.selectedDevice = appareil === "offline" ? "offline" : "manual";
            H.devicePicker.portOverride = "ws://real-board/";
            H.devicePicker.autoConnect = auto;
            (await import("/js/serial_backend.ts")).connectDisconnect();
        },
        { appareil, auto: AUTO },
    );
    return jusqua(async () => (await etat(p)).valide);
}

async function debrancher(p) {
    await jusqua(
        () =>
            p.evaluate(async () => {
                const cs = (await import("/stores/connection.ts")).useConnectionStore();
                const { getConnectionState } = await import("/js/connection_state.ts");
                return !cs.connectingTo && !getConnectionState().isRebootWindowOpen;
            }),
        20000,
    );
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
        // une fenêtre qui se ferme toute seule (redémarrage) peut disparaître avant d'être lue
        const lu = await w.innerText({ timeout: 2000 }).catch(() => null);
        if (lu === null) {
            continue;
        }
        relever(lu, "fenêtre");
        notes.push(lu.replace(/\s+/g, " ").trim().slice(0, 400));
        const boutons = w.getByRole("button");
        const n = await boutons.count();
        const textes = [];
        for (let k = 0; k < n; k++) {
            textes.push(
                (
                    await boutons
                        .nth(k)
                        .innerText({ timeout: 2000 })
                        .catch(() => "")
                ).trim(),
            );
        }
        const non = /annuler|^non|^no$|cancel|fermer|close|revenir|go back/i;
        // la sauvegarde n'est pas remise : c'est l'envoi qu'on juge
        const accord = oui && !/^Confirmation (Remettre la sauvegarde|Put back the backup)/.test(notes.at(-1));
        let k = textes.findIndex((t) => t && (accord ? !non.test(t) : non.test(t)));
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

// page entière (menu, onglet, barre du haut) lue avant d'en changer
const relevePage = async (p) =>
    LANGUE === "en" && relever(await p.evaluate(() => document.body.innerText).catch(() => ""), "page");

async function onglet(p, nom) {
    await relevePage(p);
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
// Ports : lecture seule à partir de l'API 1.49 (usePortsReadOnly.ts)
const SANS_ENREGISTRER = new Set(FABRIQUEE ? ["setup", "ports"] : ["setup"]);
const ESC_PAS_LUS = fr.tfOfflineSendEscUnknown.message;

// champ : { role, i } ; valeur affichée, ou null s'il n'est pas là
async function valeurChamp(p, champ) {
    const c = p.locator("#content, main").first().getByRole(champ.role).nth(champ.i);
    if (!(await c.isVisible().catch(() => false))) {
        return null;
    }
    if (champ.role === "switch" || champ.role === "slider") {
        return c.getAttribute(champ.role === "switch" ? "aria-checked" : "aria-valuenow");
    }
    return c.inputValue({ timeout: 1000 }).catch(() => c.innerText());
}

// geste d'un onglet dont les réglages ne sont pas des champs : { geste, apres } (relu dans le dump seulement)
const GESTES = {
    auxiliary: async (p, contenu) => {
        await contenu.getByRole("button", { name: fr.auxiliaryAddRange.message }).first().click({ timeout: 5000 });
        // la voie « auto » n'est pas une commande que le CLI accepte : AUX 1 est choisie
        await contenu.getByRole("combobox").first().click({ timeout: 15000 });
        await p.getByRole("option", { name: "AUX 1", exact: true }).click({ timeout: 15000 });
        return { geste: `${fr.auxiliaryAddRange.message}, AUX 1` };
    },
};

// un réglage changé (premier champ numérique qui change vraiment, sinon premier interrupteur), puis « Enregistrer »
async function modifierEtEnregistrer(p, nom, notes) {
    const contenu = p.locator("#content, main").first();
    let champ = GESTES[nom] ? await GESTES[nom](p, contenu) : null;
    for (const role of champ ? [] : ["spinbutton", "switch", "slider", "combobox"]) {
        const n = Math.min(await contenu.getByRole(role).count(), 40);
        for (let i = 0; i < n && !champ; i++) {
            const c = contenu.getByRole(role).nth(i);
            if (!(await c.isVisible()) || !(await c.isEnabled())) {
                continue;
            }
            const avant = await valeurChamp(p, { role, i });
            const touches = { switch: ["clic"], combobox: ["choix"] }[role] ?? ["ArrowUp", "ArrowDown"];
            for (const t of touches) {
                if (t === "clic") {
                    await c.click({ timeout: 2000 }).catch(() => {});
                } else if (t === "choix") {
                    await c.click({ timeout: 2000 }).catch(() => {});
                    await attendre(300);
                    const autre = p.locator('[role="option"][aria-selected="false"]:not([data-disabled])').first();
                    await autre.click({ timeout: 2000 }).catch(() => p.keyboard.press("Escape"));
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
    if (nom === "trueglide_tune") {
        // le bouton n'est actif qu'après « ces choix sont les miens »
        await contenu
            .getByRole("switch")
            .last()
            .click({ timeout: 2000 })
            .catch(() => {});
        await attendre(500);
    }
    const boutons = contenu.getByRole("button", {
        name: /^(Enregistrer|Sauvegarder|Save|Appliquer|Apply)(?! sous| to File)/i,
    });
    for (let i = 0; i < (await boutons.count()); i++) {
        const b = boutons.nth(i);
        if ((await b.isVisible()) && (await b.isEnabled())) {
            const texte = (await b.innerText()).trim();
            // valeur au moment d'enregistrer : l'onglet peut l'avoir arrondie
            if (champ) {
                champ.apres = await valeurChamp(p, champ);
            }
            await b.click({ timeout: 3000 }).catch((e) => notes.push(`clic impossible : ${String(e).slice(0, 80)}`));
            if (nom === "trueglide_tune") {
                // réglages absents de cette carte : le logiciel les nomme et demande s'il applique les autres
                const autres = contenu.getByRole("button", { name: fr.tftuneApplyWithout.message, exact: true });
                await autres.click({ timeout: 8000 }).catch(() => {});
            }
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

const cliReel = (p, commandes) =>
    p.evaluate(async (commandes) => {
        const { send } = await import("/composables/useMspCliSession.ts");
        for (const c of commandes) {
            await send(c, { timeoutMs: 5000 }).catch(() => null);
        }
    }, commandes);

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

// connexion automatique éteinte : la relecture se fait à l'ouverture du Tableau de bord
async function relire(p, attendues = 0) {
    await onglet(p, "dashboard");
    await jusqua(async () => (await etat(p)).attente.length === attendues, 30000);
    await attendre(1500);
}
async function messageEnvoi(p) {
    const t = await p.evaluate(async () => (await import("/js/trueglide/offline/harvest_state.js")).offlineState.sent);
    relever(t, "message d'envoi");
    return t;
}

// la vraie carte est branchée et l'envoi est fait par le bouton du Tableau de bord ; toutes les questions acceptées
async function envoyer(p, origine, nom, champ, avantEnvoi = null) {
    const r = { questions: [] };
    await debrancher(p);
    await p.evaluate((e) => {
        window.__carteReelle.debrancher();
        window.__carteReelle.eeprom = e ? Uint8Array.from(e) : null;
    }, origine);
    r.branchee = Boolean(await brancher(p, "reelle"));
    await fenetres(p, false, []);
    const avant = parProfil(await dumpReel(p));
    r.defauts = avantEnvoi ? await avantEnvoi(p) : [];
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
            r.resultat = `bouton d'envoi absent : ${(await p.locator("#content, main").first().innerText()).replace(/\s+/g, " ").slice(0, 1500)}`;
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
        r.resultat = await messageEnvoi(p);
        await relevePage(p);
        // 1er essai : la carte redémarre d'abord sans rien enregistrer, le pilote renvoie après la reconnexion
        if (!r.resultat.startsWith(fr.tfOfflineSendRebootFirst.message)) {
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
    if (!AUTO) {
        await relire(p);
        r.relecture = await messageEnvoi(p);
    }
    r.attente = (await etat(p)).attente.length;
    await fenetres(p, false, []);
    const apres = parProfil(await dumpReel(p));
    r.changees = [
        ...apres.filter((l) => !avant.includes(l)),
        ...avant.filter((l) => !apres.includes(l)).map((l) => `(avant) ${l}`),
    ];
    const e = await etat(p);
    r.restent = e.gardes.length + (e.commandes?.length ?? 0);
    r.aCorriger = e.aCorriger;
    if (champ && !champ.geste) {
        await onglet(p, nom);
        await attendre(2500);
        await fenetres(p, false, []);
        // l'onglet montre 0 tant que la carte n'a pas répondu
        await jusqua(async () => {
            r.relu = await valeurChamp(p, champ);
            return r.relu === champ.apres;
        }, 10000);
    }
    return r;
}

// ce que le pilote tape dans l'onglet CLI ; « save » et « exit » ferment la liaison, qui revient toute seule
async function taper(p, lignes) {
    await onglet(p, "cli");
    await attendre(2500);
    const champ = p.locator('textarea[name="commands"]').first();
    for (const l of lignes) {
        await champ.fill(l);
        await champ.press("Enter");
        await attendre(500);
    }
    await attendre(2500);
}
async function revenir(p) {
    await jusqua(async () => (await etat(p)).valide, 8000);
    if (!(await etat(p)).valide) {
        await brancher(p, "offline");
    }
    await fenetres(p, true, []);
}

// preset local : ses lignes sont choisies (le dépôt des presets n'est pas joignable ici), puis appliquées par le bouton
async function preset(p, lignes, { malgre = null } = {}) {
    await onglet(p, "presets");
    await attendre(2000);
    await p.evaluate(async (cli) => {
        const { usePresetsStore } = await import("/stores/presets.ts");
        const { default: PickedPreset } = await import("/components/tabs/presets/PickedPreset.ts");
        usePresetsStore().pickedPresetList = [new PickedPreset({ title: "essai" }, cli, undefined, undefined)];
    }, lignes);
    await attendre(300);
    await p.getByRole("button", { name: fr.saveAndReboot.message, exact: true }).first().click();
    if (malgre !== null) {
        const texte = malgre ? fr.presetsSaveAnyway.message : fr.cancel.message;
        await p.getByRole("button", { name: texte, exact: true }).last().click({ timeout: 20000 });
    }
    await attendre(4000);
    await revenir(p);
}

async function changerChamp(p, nom) {
    await onglet(p, nom);
    await attendre(1800);
    await fenetres(p, false, []);
    const notes = [];
    const g = await modifierEtEnregistrer(p, nom, notes);
    await attendre(4500);
    const e = await etat(p);
    await revenir(p);
    dire(`  ${nom} :`, { ...g, notes, gardes: e.gardes, commandes: e.commandes }, await journal(p));
    return g.champ;
}

// carte simulée : la liste à envoyer est recalculée après l'enregistrement
const listeCalculee = (p) =>
    jusqua(
        () =>
            p.evaluate(() => {
                const o = JSON.parse(localStorage.getItem("trueglide-cartes-hors-ligne"));
                return !o.slots[o.active].simulee?.listePerimee;
            }),
        40000,
    );

// début d'une phrase du logiciel (paragraphe : 0, 1…), telle qu'elle s'affiche dans une question
const debutDe = (cle, paragraphe = 0) =>
    new RegExp(
        fr[cle].message
            .split("\n\n")
            [paragraphe].slice(0, 40)
            .replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    );
const QUESTION_MOTEURS = debutDe("tfRiskyConfirm");
const QUESTION_DEBUG = debutDe("tfRiskyTouchesDebug");

// onglet Journal de vol : une liste changée (choix : texte, ou null : la valeur 1/2), puis « Enregistrer »
async function journalDeVol(p, titre, choix) {
    await onglet(p, "onboard_logging");
    await attendre(1800);
    await fenetres(p, false, []);
    const contenu = p.locator("#content, main").first();
    const ligne = contenu.locator("div", { hasText: titre }).filter({ has: p.locator("button") });
    await ligne.last().locator("button").last().click({ timeout: 8000 });
    await attendre(400);
    await p
        .getByRole("option", choix ? { name: choix, exact: true } : {})
        .nth(choix ? 0 : 1)
        .click({ timeout: 8000 });
    await attendre(500);
    await contenu
        .getByRole("button", { name: /^(Enregistrer|Sauvegarder|Save)(?! sous| to File)/i, disabled: false })
        .first()
        .click({ timeout: 8000 });
    await attendre(4500);
    await revenir(p);
}

// Le CLI, les onglets et un preset ensemble, comme sur une carte branchée. attendues : lignes du dump de la vraie carte
// après l'envoi ; absentes : lignes qui ne doivent pas y être.
const SCENARIOS = {
    cli: async (p) => {
        await taper(p, ["set min_check = 1077", "save"]);
        await revenir(p);
        await taper(p, ["set max_check = 1950", "save noreboot", "exit"]);
        await revenir(p);
        await taper(p, ["set deadband = 9", "exit"]);
        await revenir(p);
        return { attendues: [" | set min_check = 1077", " | set max_check = 1950"], absentes: [" | set deadband = 9"] };
    },
    melange: async (p) => {
        // même page : l'onglet Récepteur change min_check, le CLI max_check, puis l'onglet encore
        const a = await changerChamp(p, "receiver");
        await taper(p, ["set max_check = 1960", "save"]);
        await revenir(p);
        await preset(p, [
            "set motor_kv = 2000",
            "aux 5 1 2 1300 1700 0 0",
            "profile 1",
            "set p_roll = 51",
            "profile 0",
            "set i_roll = 88",
        ]);
        const c = await changerChamp(p, "receiver");
        const d = await changerChamp(p, "pid_tuning");
        const e = await changerChamp(p, "tf_radio");
        return {
            champs: [a, c, d, e],
            attendues: [
                ` | set min_check = ${c.apres.replace(/\D/g, "")}`,
                " | set max_check = 1960",
                " | set motor_kv = 2000",
                " | aux 5 1 2 1300 1700 0 0",
                "profile 1 | set p_roll = 51",
                "profile 0 | set i_roll = 88",
                `profile 0 | set p_roll = ${d.apres}`,
                // réglage TrueGlide, absent du firmware 2025.12.2 (API 1.47)
                ...(e ? [" | set crsf_tlm_esc_temp = ON"] : []),
            ],
        };
    },
    // le même texte dans deux profils, puis l'onglet PID qui renvoie toute sa page ; deux réglages sont retirés à l'écran, la
    // vraie carte branchée, puis le reste part
    retirer: async (p) => {
        await taper(p, [
            "profile 1",
            "set p_roll = 60",
            "set i_roll = 61",
            "profile 0",
            "set p_roll = 60",
            "set i_pitch = 77",
            "save",
        ]);
        await revenir(p);
        const d = await changerChamp(p, "pid_tuning");
        return {
            champs: [d],
            attendues: ["profile 1 | set i_roll = 61", `profile 0 | set p_roll = ${d.apres}`],
            absentes: ["profile 1 | set p_roll = 60", "profile 0 | set i_pitch = 77"],
            avantEnvoi: async (p) => {
                await onglet(p, "dashboard");
                await attendre(1500);
                const liste = p.getByTestId("prepared");
                await liste.locator("summary").click({ timeout: 10000 });
                const defauts = [];
                for (const debut of [/^profile 1 p_roll : \d+ → 60/, /^profile 0 i_pitch : \d+ → 77/]) {
                    const lignes = liste.locator("li");
                    const textes = (await lignes.allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
                    const n = textes.findIndex((t) => debut.test(t));
                    if (n < 0) {
                        defauts.push(`${debut} pas dans la liste : ${textes.join(" ; ")}`);
                        continue;
                    }
                    await lignes.nth(n).getByRole("button").click({ timeout: 5000 });
                    await attendre(800);
                }
                return defauts;
            },
        };
    },
    abandon: async (p) => {
        await preset(p, ["set motor_kv = 2100", "set zz_nexiste_pas = 1"], { malgre: false });
        const e = await etat(p);
        return { rien: e.gardes.length + (e.commandes?.length ?? 0) + e.aCorriger.length === 0 };
    },
    acorriger: async (p) => {
        await preset(p, ["set motor_kv = 1800", "set zz_nexiste_pas = 1"], { malgre: true });
        await onglet(p, "dashboard");
        await attendre(1000);
        const vue = await p
            .getByTestId("to-fix")
            .innerText({ timeout: 5000 })
            .catch(() => "");
        return {
            defauts: /zz_nexiste_pas/.test(vue) ? [] : ["le réglage refusé n'est pas dans « À corriger »"],
            attendues: [" | set motor_kv = 1800"],
            question: /à corriger ne partiront PAS|to fix will NOT be sent/,
        };
    },
    // question à risque : ce que le réglage touche vraiment, la même par le CLI et par l'onglet
    debugcli: async (p) => {
        await taper(p, ["set debug_mode = CYCLETIME", "save"]);
        await revenir(p);
        return {
            attendues: [" | set debug_mode = CYCLETIME"],
            question: QUESTION_DEBUG,
            sansQuestion: QUESTION_MOTEURS,
        };
    },
    debugonglet: async (p) => {
        await journalDeVol(p, fr.onboardLoggingDebugMode.message, "CYCLETIME");
        return {
            attendues: [" | set debug_mode = CYCLETIME"],
            question: QUESTION_DEBUG,
            sansQuestion: QUESTION_MOTEURS,
        };
    },
    // la page du protocole moteur part avec celle du journal : sans changement, elle n'est pas gardée
    frequence: async (p) => {
        await journalDeVol(p, fr.onboardLoggingRateOfLogging.message, null);
        const e = await etat(p);
        const gardees = [...e.gardes, ...(e.commandes ?? [])];
        return {
            defauts: gardees.length === 1 ? [] : [`un seul changement attendu : ${gardees.join(" ; ")}`],
            attendues: [" | set blackbox_sample_rate = 1/2"],
            sansQuestion: /ATTENTION|WARNING/,
        };
    },
    // essai sur une vraie carte du 01/01/2027 : accéléromètre étalonné après la récolte ; l'envoi garde cet étalonnage
    etalonnee: async (p) => {
        await taper(p, ["set min_check = 1077", "save"]);
        await revenir(p);
        return {
            attendues: [" | set min_check = 1077", " | set acc_calibration = 10,20,30,1"],
            question: debutDe("tfOfflineBoardMeasured", 1),
            sansQuestion: debutDe("tfOfflineBoardChanged", 1),
            avantEnvoi: async (p) => {
                await cliReel(p, ["set acc_calibration = 10,20,30,1", "save"]);
                await attendre(3000);
                await debrancher(p);
                await brancher(p, "reelle");
                await fenetres(p, false, []);
                return [];
            },
        };
    },
    moteurs: async (p) => {
        const c = await changerChamp(p, "motors");
        await jusqua(async () => (await etat(p)).valide, 15000);
        return {
            champs: [c],
            attendues: [` | set motor_idle = ${c.apres.replace(/\D/g, "")}0`],
            question: QUESTION_MOTEURS,
            sansQuestion: QUESTION_DEBUG,
        };
    },
    // refus du CLI hors ligne, profils, lecture sans réponse : rien ne part ; les textes sont relevés par l'onglet suivant
    refus: async (p) => {
        await taper(p, [
            "set zz_nexiste_pas = 1",
            "set min_check = 99999",
            "set min_check =",
            "set min_check 1050",
            "set motor_output_reordering = 0,1,2,3",
            "defaults",
            "motor 0 1000",
            "profile 9",
            "profile 1",
            "profile",
            "get p_roll",
            "profile 0",
            "name X",
            "set deadband = 9",
            "exit",
        ]);
        await revenir(p);
        await journal(p);
        const e = await etat(p);
        return { rien: e.gardes.length + (e.commandes?.length ?? 0) + e.aCorriger.length === 0 };
    },
    // API 1.49 (UART6 libre, UART4 pris par le MSP de la carte) : le port se choisit dans l'onglet de la fonction (l'onglet Ports est en lecture seule)
    port: async (p) => {
        await onglet(p, "gps");
        await attendre(1800);
        const contenu = p.locator("#content, main").first();
        await contenu.getByRole("switch").first().click({ timeout: 5000 });
        await attendre(500);
        const listes = contenu.getByRole("combobox");
        let port = null;
        for (let i = 0; i < (await listes.count()) && !port; i++) {
            if (!(await listes.nth(i).isVisible()) || !(await listes.nth(i).isEnabled())) {
                continue;
            }
            await listes.nth(i).click({ timeout: 5000 });
            await attendre(400);
            const choix = p.getByRole("option", { name: /^UART ?6/ });
            if (await choix.count()) {
                port = (await choix.first().innerText()).trim();
                await choix.first().click({ timeout: 5000 });
            } else {
                await p.keyboard.press("Escape");
            }
            await attendre(400);
        }
        await contenu
            .getByRole("button", { name: /^(Enregistrer|Sauvegarder|Save)/i })
            .first()
            .click({ timeout: 5000 });
        await attendre(1000);
        await fenetres(p, true, []);
        await attendre(4500);
        await revenir(p);
        return {
            defauts: port ? [] : ["aucune liste de ports dans l'onglet GPS"],
            attendues: [" | set gps_uart = UART6", " | feature GPS"],
        };
    },
};

// Connexion automatique éteinte : un réglage envoyé, puis ce que le pilote rebranche. « reste » : changements encore
// préparés ; « dit » : ce que l'écran doit montrer
const EN_PLACE = /tous en place|all in place/;
const RECONNEXIONS = {
    "reconnexion relue": async (p) => {
        await brancher(p, "reelle");
        await relire(p);
        return {
            reste: 0,
            dit: /1 (réglage\(s\) contrôlé\(s\) un par un, tous en|setting\(s\) checked one by one, all in) place/,
        };
    },
    "reconnexion pas prise": async (p, avant) => {
        // la carte revient avec sa mémoire d'avant l'envoi
        await p.evaluate((e) => {
            window.__carteReelle.debrancher();
            window.__carteReelle.eeprom = Uint8Array.from(e);
        }, avant);
        await brancher(p, "reelle");
        await relire(p);
        return { reste: 1, dit: /min_check/ };
    },
    // une autre carte du même modèle, branchée pendant que le logiciel attend encore la première
    "reconnexion autre carte pendant l'attente": null,
    "reconnexion autre carte": async (p, avant) => {
        const gardee = await p.evaluate((e) => {
            const c = window.__carteReelle;
            c.debrancher();
            const garde = { eeprom: [...c.eeprom], uid: c.uid };
            Object.assign(c, { eeprom: Uint8Array.from(e), uid: [7, 8, 9] });
            return garde;
        }, avant);
        await brancher(p, "reelle");
        await relire(p, 1);
        const e = await etat(p);
        const defauts = [];
        if (e.attente.length !== 1) {
            defauts.push("autre carte : la relecture de la première n'est plus attendue");
        }
        if (e.gardes.length + (e.commandes?.length ?? 0) !== 1) {
            defauts.push("autre carte : changements de la première effacés");
        }
        if (EN_PLACE.test(await messageEnvoi(p))) {
            defauts.push("autre carte : l'envoi est dit confirmé");
        }
        await debrancher(p);
        await p.evaluate((g) => {
            window.__carteReelle.debrancher();
            Object.assign(window.__carteReelle, { eeprom: Uint8Array.from(g.eeprom), uid: g.uid });
        }, gardee);
        await brancher(p, "reelle");
        await relire(p);
        return { reste: 0, dit: EN_PLACE, defauts };
    },
};

async function reconnexion(p, nom, origine, reelle) {
    await debrancher(p);
    await p.evaluate((o) => localStorage.setItem("trueglide-cartes-hors-ligne", o), origine);
    await brancher(p, "offline");
    await fenetres(p, false, []);
    await taper(p, ["set min_check = 1077", "save"]);
    await revenir(p);
    await listeCalculee(p);
    await debrancher(p);
    await p.evaluate((e) => {
        window.__carteReelle.debrancher();
        window.__carteReelle.eeprom = e ? Uint8Array.from(e) : null;
    }, reelle);
    const defauts = [];
    const clic = async (apresSave = null) => {
        await brancher(p, "reelle");
        await fenetres(p, false, []);
        await onglet(p, "dashboard");
        await p.getByRole("button", { name: fr.tfOfflineSend.message, exact: true }).first().click({ timeout: 15000 });
        await attendre(500);
        await jusqua(async () => {
            await fenetres(p, true, []);
            // « save » fait : la liaison est coupée, le logiciel attend encore
            if (apresSave && !(await etat(p)).port) {
                await apresSave();
                apresSave = null;
            }
            return p.evaluate(async () => {
                const { offlineState: s } = await import("/js/trueglide/offline/harvest_state.js");
                return !s.sending && Boolean(s.sent);
            });
        }, 120000);
        return messageEnvoi(p);
    };
    const premier = await clic();
    if (!premier.includes(fr.tfOfflineClickConnect?.message ?? "« Connecter »")) {
        defauts.push(`1er clic : « Connecter » n'est pas dit : ${premier}`);
    }
    await jusqua(async () => !(await etat(p)).port, 10000);
    const avant = await p.evaluate(() => [...window.__carteReelle.eeprom]);
    const pendant = RECONNEXIONS[nom] === null;
    let gardee = null;
    const second = await clic(
        pendant &&
            (async () => {
                gardee = await p.evaluate((e) => {
                    const c = window.__carteReelle;
                    c.debrancher();
                    const garde = { eeprom: [...c.eeprom], uid: c.uid };
                    Object.assign(c, { eeprom: Uint8Array.from(e), uid: [7, 8, 9] });
                    return garde;
                }, avant);
                await essayerBrancher(p, "reelle");
            }),
    );
    if (pendant && !second.includes(fr.tfVerifyPendingOther?.message.split(/ ?: /)[0] ?? "pas celle de cet envoi")) {
        defauts.push(`autre carte pendant l'attente : pas dit : ${second}`);
    }
    if (pendant) {
        await debrancher(p);
        await p.evaluate((g) => {
            window.__carteReelle.debrancher();
            Object.assign(window.__carteReelle, { eeprom: Uint8Array.from(g.eeprom), uid: g.uid });
        }, gardee);
    }
    if (!/« Connecter »|"Connect"/.test(second)) {
        defauts.push(`après l'envoi : « Connecter » n'est pas dit : ${second}`);
    }
    if (/ne les a pas confirmés|did not confirm/.test(second)) {
        defauts.push("après l'envoi : dit « pas confirmés » avant toute relecture");
    }
    const fin = await RECONNEXIONS[pendant ? "reconnexion relue" : nom](p, avant);
    const message = await messageEnvoi(p);
    const questions = [];
    await fenetres(p, false, questions);
    const e = await etat(p);
    defauts.push(...(fin.defauts ?? []));
    if (e.attente.length) {
        defauts.push("la relecture est encore attendue");
    }
    const reste = e.gardes.length + (e.commandes?.length ?? 0);
    if (reste !== fin.reste) {
        defauts.push(`${reste} changement(s) encore préparé(s), attendu ${fin.reste}`);
    }
    if (!fin.dit.test(`${message} ${questions.join(" ")}`)) {
        defauts.push(`pas dit à l'écran (${fin.dit}) : ${message}`);
    }
    dire(`${defauts.length ? "DÉFAUT" : "ok"} ${nom} :`, defauts, { premier, second, message, questions });
    return { nom, ouvert: true, defauts };
}
// toutes les cases de nombre de tous les onglets, tapées au clavier avec « , » puis « . », puis hors limites ; rien
// n'est enregistré. Long : demandé par --scenarios nombres (carte hors ligne) ou nombresbranchee (carte branchée)
async function cases(p) {
    const defauts = [];
    const parOnglet = {};
    const sautees = [];
    let n = 0;
    for (const nom of option("--cases", TOUS).split(",")) {
        await onglet(p, nom);
        await attendre(1500);
        await fenetres(p, false, []);
        const liste = p.locator("#content, main").first().getByRole("spinbutton");
        // page qui se remplit encore (lectures de la carte) : le nombre de cases doit être stable
        let total = -1;
        for (let k = 0; k < 20; k++) {
            const compte = await liste.count();
            if (compte === total) {
                break;
            }
            total = compte;
            await attendre(700);
        }
        const debut = n;
        for (let i = 0; i < total; i++) {
            const c = liste.nth(i);
            if (!(await c.isVisible().catch(() => false)) || !(await c.isEnabled().catch(() => false))) {
                continue;
            }
            const lire = async () => {
                const [v, min, max] = await Promise.all(
                    ["valuenow", "valuemin", "valuemax"].map((k) => c.getAttribute(`aria-${k}`)),
                );
                return {
                    v: v === null ? null : Number(v),
                    min: Number(min ?? -Infinity),
                    max: Number(max ?? Infinity),
                };
            };
            const frapper = async (texte) => {
                // pas un clic : le message d'avant peut être au-dessus de la case
                await c.focus({ timeout: 3000 });
                await p.keyboard.press("ControlOrMeta+A");
                await p.keyboard.type(texte);
                await p.keyboard.press("Tab");
                await attendre(120);
                return (await lire()).v;
            };
            const dit = (t) =>
                p.evaluate(
                    (t) => document.querySelector('ol[data-slot="viewport"]')?.innerText.includes(t) ?? false,
                    t,
                );
            const { v, min, max } = await lire();
            const but = [0.5, -0.5, 0.1, -0.1, 0.01]
                .map((x) => Number(((v ?? min) + x).toFixed(2)))
                .find((x) => x >= min && x <= max && x % 1);
            if (v === null || but === undefined) {
                sautees.push(`${nom} ${i} (${v === null ? "vide" : `${v}, ${min} à ${max}`})`);
                continue;
            }
            n++;
            try {
                await c.focus({ timeout: 3000 });
                await p.keyboard.press("Tab");
                await attendre(60);
                if ((await lire()).v !== v) {
                    defauts.push(`${nom} ${i} : rien de tapé, ${v} devenu ${(await lire()).v}`);
                }
                const lus = [];
                for (const sep of [",", "."]) {
                    const texte = String(but).replace(".", sep);
                    const lu = await frapper(texte);
                    const dite =
                        lu === but ||
                        lu === v ||
                        (await dit(texte)) ||
                        (await dit(texte.replace(/[,.]/, sep === "," ? "." : ",")));
                    lus.push(lu);
                    if (!dite || Math.abs(lu - but) > 100) {
                        defauts.push(
                            `${nom} ${i} : « ${texte} » tapé, ${lu} pris (avant ${v}, limites ${min} à ${max})`,
                        );
                    }
                }
                if (lus[0] !== lus[1]) {
                    defauts.push(`${nom} ${i} : « , » donne ${lus[0]}, « . » donne ${lus[1]}`);
                }
                if (Number.isFinite(max)) {
                    const trop = String(Math.trunc(max) + 1000);
                    const avant = (await lire()).v;
                    const lu = await frapper(trop);
                    if (lu !== avant || !(await dit(trop))) {
                        defauts.push(`${nom} ${i} : ${trop} tapé (maximum ${max}), ${lu} pris, avant ${avant}`);
                    }
                }
                await frapper(String(v));
            } catch (e) {
                defauts.push(`${nom} ${i} : ${String(e).slice(0, 120)}`);
            }
        }
        parOnglet[nom] = n - debut;
    }
    dire(`cases de nombre essayées : ${n}`, parOnglet, "sautées (vides, ou aucune décimale possible)", sautees);
    return { defauts: n ? defauts : ["aucune case essayée"] };
}
SCENARIOS.nombres = cases;
SCENARIOS.nombresbranchee = async (p) => {
    await debrancher(p);
    await brancher(p, "reelle");
    await fenetres(p, false, []);
    const r = await cases(p);
    await debrancher(p);
    await brancher(p, "offline");
    return r;
};
const A_LA_DEMANDE = ["nombres", "nombresbranchee"];
const PROPOSES = Object.keys(SCENARIOS).filter((n) => !A_LA_DEMANDE.includes(n) && (n !== "port" || API === "1.49.0"));
const CHOISIS = option("--scenarios", PROPOSES.join(","))
    .split(",")
    .filter((x) => x !== "aucun");

async function scenario(p, nom, origine, reelle) {
    await debrancher(p);
    await p.evaluate((o) => localStorage.setItem("trueglide-cartes-hors-ligne", o), origine);
    await brancher(p, "offline");
    await fenetres(p, false, []);
    await journal(p);
    const fait = await SCENARIOS[nom](p);
    await listeCalculee(p);
    const e = await etat(p);
    const o = { nom, ouvert: true, ...fait, apres: e, journal: await journal(p) };
    o.defauts = [...(fait.defauts ?? [])];
    if (fait.rien === false) {
        o.defauts.push(`il reste quelque chose : ${[...e.gardes, ...(e.commandes ?? []), ...e.aCorriger].join(" ; ")}`);
    }
    if (fait.attendues && !ENVOI) {
        o.pasEssaye = "préparé seulement, rien n'est envoyé";
        if (!e.gardes.length && !e.commandes?.length) {
            o.defauts.push("rien n'est préparé");
        }
    }
    if (fait.attendues && ENVOI) {
        o.envoi = await envoyer(p, reelle, null, null, fait.avantEnvoi);
        o.defauts.push(...o.envoi.defauts);
        const { changees = [], questions } = o.envoi;
        if (o.envoi.attente) {
            o.defauts.push("la relecture de l'envoi est encore attendue");
        }
        o.defauts.push(
            ...fait.attendues.filter((l) => !changees.includes(l)).map((l) => `pas sur la vraie carte : ${l}`),
            ...(fait.absentes ?? [])
                .filter((l) => changees.includes(l))
                .map((l) => `envoyé sans avoir été enregistré : ${l}`),
        );
        if (fait.question && !questions.some((q) => fait.question.test(q))) {
            o.defauts.push(`question pas posée : ${fait.question}`);
        }
        if (fait.sansQuestion && questions.some((q) => fait.sansQuestion.test(q))) {
            o.defauts.push(`question posée à tort : ${fait.sansQuestion}`);
        }
    }
    dire(`${o.defauts.length ? "DÉFAUT" : "ok"} scénario ${nom} :`, o.defauts, {
        gardes: e.gardes,
        commandes: e.commandes,
        aCorriger: e.aCorriger,
        envoi: o.envoi?.relecture ?? o.envoi?.resultat,
        changees: o.envoi?.changees?.filter((l) => !l.startsWith("(avant)")),
    });
    return o;
}

async function journal(p) {
    const lignes = await p.evaluate(() => (window.__journal ?? []).splice(0));
    lignes.forEach((t) => relever(t, "journal"));
    return lignes;
}

// défauts d'un onglet, en clair (vide : rien à redire)
function juger(o) {
    const d = [];
    const e = o.apres;
    const prepares = e.gardes.length + (e.commandes?.length ?? 0);
    const redemarre = /red[ée]marr|reboot/i.test(o.bouton ?? "");
    const texte = [...o.notes, ...o.journal].join(" ");
    if (!e.valide && !redemarre) {
        d.push("liaison perdue");
    }
    if (!e.valide && redemarre && !o.revenue) {
        d.push("la carte hors ligne n'est pas revenue après « Enregistrer et redémarrer »");
    }
    if (
        /rien n['’]est (enregistré|gardé)|rien n['’]a (donc )?été enregistré|nothing (is|was) (saved|kept)/i.test(
            texte,
        ) &&
        prepares
    ) {
        d.push("l'écran dit que rien n'est enregistré, mais des changements sont préparés");
    }
    // fonction GPS sans port série : le firmware la coupe en enregistrant (validateAndFixConfig). Le logiciel doit le dire :
    // tout de suite sur la carte simulée ; à l'envoi sur la carte récoltée, le reste partant à l'envoi suivant
    if (o.nom === "gps" && ENVOI) {
        if (![...e.aCorriger, ...(o.envoi?.aCorriger ?? [])].some((l) => /GPS|FEATURE_CONFIG/.test(l))) {
            d.push("fonction GPS coupée par la carte, sans le dire");
        }
        if (o.envoi && (o.envoi.restent || !o.envoi.changees || o.envoi.attente)) {
            d.push(`envoi pas fait : ${o.envoi.resultat}`);
        }
        return d;
    }
    if (o.bouton && o.champ && !prepares && !/refus|pas pris en charge|jamais préparé/i.test(texte)) {
        d.push("enregistré sans erreur à l'écran, mais rien n'est préparé");
    }
    if (e.attente.length) {
        d.push("une relecture attend la vraie carte alors que rien n'a été envoyé");
    }
    if (o.envoi) {
        const v = o.envoi;
        // protocole moteur ou DShot bidirectionnel changé sans lecture récente des ESC : arrêt voulu (règle carte / ESC)
        if (
            v.resultat === ESC_PAS_LUS &&
            /dshot_bidir|motor_pwm_protocol/.test([...e.gardes, ...(e.commandes ?? [])].join())
        ) {
            return d;
        }
        if (v.attente) {
            d.push("la relecture de l'envoi est encore attendue");
        }
        if (v.restent || !v.changees) {
            d.push(`envoi pas fait : ${v.resultat}`);
        } else if (o.champ && !o.champ.geste && v.relu !== o.champ.apres) {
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
    dire(
        `\n==== carte ${carte}, API ${API}, connexion automatique ${AUTO}, mode expert ${EXPERT}, langue ${LANGUE}, réglages ${JSON.stringify(REGLAGES)}`,
    );
    await p.goto(`http://localhost:${PORT}/`, { waitUntil: "load" });
    await p.evaluate(
        async ({ expert, auto, reglages }) => {
            localStorage.clear();
            const { set } = await import("/js/ConfigStorage.ts");
            set({ expertMode: expert, autoConnect: auto, ...reglages });
        },
        { expert: EXPERT, auto: AUTO, reglages: REGLAGES },
    );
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
    if (NOM) {
        await cliReel(p, [`set craft_name = ${NOM}`, "save"]);
        await attendre(3000);
        await debrancher(p);
        await brancher(p, "reelle");
        await fenetres(p, false, []);
    }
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
    if (FABRIQUEE) {
        await p.evaluate(() => {
            const o = JSON.parse(localStorage.getItem("trueglide-cartes-hors-ligne"));
            const rec = o.slots[o.active];
            rec.carte.api = "1.49.0";
            // réponse de MSP_API_VERSION : protocole, 1, 49
            rec.msp["1:"] = `${rec.msp["1:"].slice(0, 4)}31`;
            // ce que la récolte d'une carte 1.49 écrit : table CLI / MSP contrôlée, mais pas mesurée pour cette API
            rec.table.mesuree = false;
            localStorage.setItem("trueglide-cartes-hors-ligne", JSON.stringify(o));
        });
    }
    if (carte === "recoltee") {
        // la carte simulée est dite inutilisable : le logiciel rejoue alors la récolte
        await p.evaluate(() => {
            const o = JSON.parse(localStorage.getItem("trueglide-cartes-hors-ligne"));
            o.slots[o.active].simulee = { erreur: "parcours" };
            localStorage.setItem("trueglide-cartes-hors-ligne", JSON.stringify(o));
        });
    }
    if (ANCIENNE) {
        // carte gardée par une version d'avant le 30/12/2026, déjà ouverte hors ligne : ni identifiant, ni version
        await brancher(p, "offline");
        await listeCalculee(p);
        await debrancher(p);
        await p.evaluate(() => {
            const o = JSON.parse(localStorage.getItem("trueglide-cartes-hors-ligne"));
            for (const rec of o.slots.filter(Boolean)) {
                delete rec.id;
                delete rec.rev;
            }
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
            const entree = sidebarDe(nom);
            const cache = entree && !(await p.getByText(entree, { exact: true }).first().isVisible());
            if (cache) {
                // le firmware de cette carte est compilé sans cette fonction : le menu ne propose pas l'onglet
                o.pasEssaye = "onglet absent du menu pour ce firmware";
                o.ouvert = true;
            }
            dire(cache ? `pas essayé ${nom} : ${o.pasEssaye}` : `DÉFAUT ${nom} : pas ouvert`);
            continue;
        }
        await attendre(1800);
        // avertissements déjà là à l'ouverture (accéléromètre pas calibré…) : sans rapport avec le geste
        await fenetres(p, false, []);
        await journal(p);
        Object.assign(o, await modifierEtEnregistrer(p, nom, notes));
        await attendre(1500);
        await fenetres(p, true, notes);
        await attendre(3500);
        await fenetres(p, true, notes);
        // carte simulée : la liste à envoyer est recalculée après l'enregistrement (long pour l'OSD)
        if (o.champ && o.bouton) {
            await jusqua(async () => {
                const x = await etat(p);
                return x.gardes.length + (x.commandes?.length ?? 0) > 0;
            }, 25000);
        }
        const e = await etat(p);
        Object.assign(o, { apres: e, notes, journal: await journal(p) });
        if (!e.valide && !AUTO) {
            await debrancher(p);
            o.revenue = await brancher(p, "offline");
        } else if (!e.valide) {
            o.revenue = Boolean(await jusqua(async () => (await etat(p)).valide, 15000));
        }
        if (!o.champ || !o.bouton) {
            o.pasEssaye = SANS_ENREGISTRER.has(nom) ? "rien à enregistrer" : "aucun champ changé ou pas de bouton";
        }
        if (ENVOI && e.gardes.length + (e.commandes?.length ?? 0)) {
            o.envoi = await envoyer(p, reelle, nom, o.champ);
            if (nom === "gps" && o.envoi.restent) {
                o.envoi = await envoyer(p, reelle, nom, o.champ);
            }
        }
        o.defauts = juger(o);
        dire(
            `${o.defauts.length ? "DÉFAUT" : o.pasEssaye ? "pas essayé" : "ok"} ${nom} :`,
            o.defauts.length ? o.defauts : (o.pasEssaye ?? ""),
            { champ: o.champ, bouton: o.bouton, gardes: e.gardes, commandes: e.commandes },
            o.envoi
                ? {
                      envoi: o.envoi.relecture ?? o.envoi.resultat,
                      changees: o.envoi.changees?.slice(0, 12),
                      relu: o.envoi.relu,
                  }
                : "",
        );
    }
    if (FABRIQUEE) {
        await debrancher(p);
        await p.evaluate((o) => localStorage.setItem("trueglide-cartes-hors-ligne", o), origine);
        await brancher(p, "offline");
        await onglet(p, "dashboard");
        await attendre(1500);
        const texte = fr.tfTableNotMeasured.message.split("$1")[1].trim();
        const vue = await p.locator("#content, main").first().innerText();
        const defauts = vue.includes(texte) ? [] : ["l'écran ne dit pas que la table n'est pas mesurée pour cette API"];
        r.onglets["table pas mesurée"] = { nom: "table", ouvert: true, defauts };
        dire(`${defauts.length ? "DÉFAUT" : "ok"} table pas mesurée :`, defauts);
    }
    for (const nom of CHOISIS) {
        r.onglets[`scénario ${nom}`] = await scenario(p, nom, origine, reelle);
    }
    for (const nom of AUTO || !ENVOI ? [] : Object.keys(RECONNEXIONS)) {
        r.onglets[nom] = await reconnexion(p, nom, origine, reelle);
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
        const cartes = JSON.parse(fs.readFileSync(path.join(RACINE, LISTE ?? "simulee/cartes.json"), "utf8"));
        const s = Object.values(cartes).find((x) => x.api === API_FIRMWARE);
        for (const carte of CARTES) {
            const p = await ctx.newPage();
            const erreurs = [];
            p.on("pageerror", (e) => erreurs.push(String(e).slice(0, 200)));
            const console_ = [];
            p.on("console", (m) => m.type() === "error" && console_.push(m.text().slice(0, 300)));
            await parcours(p, carte, s.dossier);
            rapport.cartes[carte].erreurs = erreurs;
            rapport.cartes[carte].console = console_;
            const tous = Object.entries(rapport.cartes[carte].onglets);
            const defauts = tous.filter(([, o]) => o.defauts?.length || !o.ouvert).length + new Set(erreurs).size;
            total += defauts + (rapport.cartes[carte].recolte ? 0 : 1);
            dire("erreurs de page", [...new Set(erreurs)]);
            if (LANGUE === "en") {
                dire(`textes français à l'écran : ${francais.size}`);
                francais.forEach((ou, t) => dire(`DÉFAUT français (${ou}) : ${t}`));
                total += francais.size;
            }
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
