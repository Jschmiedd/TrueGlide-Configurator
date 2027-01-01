// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : mode hors ligne dans la langue du logiciel. Aucun texte français écrit dans le code, mêmes clés et mêmes
// variables en français et en anglais, et une carte préparée dans une langue se lit dans l'autre.
import fs from "node:fs";
import path from "node:path";
import i18next from "i18next";
import ts from "typescript";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { OfflineBoard, writeCodes } from "../../src/js/trueglide/offline/board.js";
import {
    ajouterACorriger,
    cleChamp,
    ecartsApresEnregistrement,
    estRadio,
    ligneACorriger,
    lignesLisibles,
} from "../../src/js/trueglide/offline/a_corriger.js";
import { backupFileName, keepBackup, keptBackups } from "../../src/js/trueglide/write_guard.js";
import { dire } from "../../src/js/trueglide/offline/textes.js";

const RACINE = process.cwd();
const messages = Object.fromEntries(
    ["fr", "en"].map((l) => [l, JSON.parse(fs.readFileSync(path.join(RACINE, `locales/${l}/messages.json`), "utf8"))]),
);
const DOSSIER = "src/js/trueglide/offline";
const FICHIERS = [
    ...fs
        .readdirSync(path.join(RACINE, DOSSIER))
        .filter((f) => f.endsWith(".js"))
        .map((f) => `${DOSSIER}/${f}`),
    "src/js/protocols/OfflineBoardSerial.js",
    "src/js/trueglide/studio_tab.js",
    "src/js/trueglide/write_guard.js",
    "src/components/trueglide/TrueGlidePreparedLists.vue",
    "src/components/trueglide/TrueGlideOfflineBox.vue",
    "src/components/trueglide/TrueGlideOfflineBar.vue",
];
const ACCENTS = /[àâçéèêëîïôùûœ«»]/i;
const MOTS =
    /\b(aucun|aucune|avec|carte|cette|changements?|dans|est|erreur|fichier|hors|ligne|les|des|pas|par|pour|relecture|onglet|profil|sans|sur|une|valeur|vide)\b/i;
// clé interne, et extension du fichier carte (la même dans toutes les langues)
const PAS_MONTRES = new Set(["profil actif  ", " _ .trueglide-carte.json"]);
const francais = (t) => ACCENTS.test(t) || (/\s/.test(t) && MOTS.test(t));

// textes du code : chaînes et gabarits, sans les commentaires ni les expressions régulières
function chaines(fichier) {
    let source = fs.readFileSync(path.join(RACINE, fichier), "utf8");
    if (fichier.endsWith(".vue")) {
        source = source.match(/<script setup[^>]*>([^]*)<\/script>/)[1];
    }
    const out = [];
    const visiter = (n) => {
        if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
            out.push(n.text);
        } else if (ts.isTemplateExpression(n)) {
            out.push([n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join(" "));
        }
        ts.forEachChild(n, visiter);
    };
    visiter(ts.createSourceFile(fichier, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS));
    return out;
}

const langue = (l) => i18next.changeLanguage(l);
beforeAll(() => {
    const textes = Object.entries(messages.en).filter(([cle]) => cle.startsWith("tfHl"));
    i18next.addResourceBundle(
        "en",
        "messages",
        Object.fromEntries(textes.map(([c, v]) => [c, v.message.replaceAll(/\$([1-9])/g, "{{$1}}")])),
    );
});
afterEach(() => langue("fr"));

describe("textes du code", () => {
    it.each(FICHIERS)("%s : aucun texte français écrit en dur", (f) => {
        expect(chaines(f).filter((t) => francais(t) && !PAS_MONTRES.has(t))).toEqual([]);
    });

    it("chaque clé utilisée existe en français et en anglais, avec les mêmes variables ; aucune en trop", () => {
        const source = FICHIERS.map((f) => fs.readFileSync(path.join(RACINE, f), "utf8")).join("\n");
        const utilisees = [...new Set(source.match(/\btfHl\w+/g))].sort();
        const definies = (l) =>
            Object.keys(messages[l])
                .filter((c) => c.startsWith("tfHl"))
                .sort();
        expect(definies("fr")).toEqual(utilisees);
        expect(definies("en")).toEqual(utilisees);
        const variables = (l, c) => [...new Set(messages[l][c].message.match(/\$\d/g) ?? [])].sort();
        for (const c of utilisees) {
            expect(variables("en", c), c).toEqual(variables("fr", c));
            expect(francais(messages.en[c].message), `${c} : ${messages.en[c].message}`).toBe(false);
        }
    });

    it("le refus du CLI commence par « ###ERROR » dans les deux langues", async () => {
        for (const l of ["fr", "en"]) {
            await langue(l);
            expect(dire("tfHlCliError", "set x = 1", "y")).toMatch(/^###ERROR set x = 1 ?: y$/);
        }
    });

    it("une valeur avec « $2 », « & », « < » ou « {{1}} » est rendue telle quelle", () => {
        expect(dire("tfHlLog", "a & b < c / $2 'd' $t(tfHlBoard)")).toBe(
            "Carte hors ligne : a & b < c / $2 'd' $t(tfHlBoard)",
        );
    });
});

const carte = () => ({
    carte: { uid: "u", profil: 0, profilRate: 0 },
    msp: {},
    unsupported: {},
    writes: [],
    cli: {
        "diff all": ["batch end"],
        "dump all": ["set min_check = 1050", "profile 0", "set p_roll = 45"],
        "get min_check": ["min_check = 1050", "Allowed range: 750 - 2250"],
    },
});
const ouvrir = (rec) => new OfflineBoard(rec, writeCodes(MSPCodes));
const MSP = (code, payload = []) => ({ version: 1, code, payload: Uint8Array.from(payload) });

describe("textes relus par le code", () => {
    it.each([
        ["fr", "MSP_SET_RX_MAP refusé : un envoi attend"],
        ["en", "MSP_SET_RX_MAP refused: sent changes are waiting"],
    ])("%s : écriture bloquée par une relecture en attente : une seule raison", async (l, debut) => {
        await langue(l);
        const rec = { ...carte(), enAttenteRelecture: true };
        const { event } = ouvrir(rec).msp(MSP(MSPCodes.MSP_SET_RX_MAP, [0, 1, 2, 3, 4, 5, 6, 7]));
        expect(event.refus.startsWith(debut), event.refus).toBe(true);
        expect(event.refus).not.toMatch(/hors ligne\. refusé|refused offline/);
    });

    it.each([
        ["fr", /^min_check = 9999 : valeur hors plage \(750 à 2250\), refusé/],
        ["en", /^min_check = 9999 : value out of range \(750 to 2250\), refused/],
    ])("%s : réglage refusé d'un preset : la raison sans « ###ERROR »", async (l, attendu) => {
        await langue(l);
        const rec = carte();
        const b = ouvrir(rec);
        b.cliFromTab("set min_check = 9999");
        b.cliFromTab("set p_roll = 46");
        b.save();
        expect(rec.aCorriger).toHaveLength(1);
        expect(lignesLisibles(rec.aCorriger)[0].replace(/^• /, "")).toMatch(attendu);
    });

    it.each([
        ["fr", "en", /valeur hors plage \(750 à 2250\)/, /value out of range \(750 to 2250\), refused/],
        ["en", "fr", /value out of range \(750 to 2250\)/, /valeur hors plage \(750 à 2250\), refusé/],
    ])("carte préparée en %s, gardée, ouverte en %s", async (avant, apres, ecrit, relu) => {
        await langue(avant);
        const rec = carte();
        const b = ouvrir(rec);
        b.cliFromTab("set min_check = 9999");
        b.cliFromTab("set p_roll = 46");
        b.save();
        ajouterACorriger(rec, [
            ligneACorriger({ cle: "msp:36::GPS", reglage: dire("tfHlFeature", "GPS"), raison: dire("tfHlFeatureCut") }),
        ]);
        const gardee = JSON.parse(JSON.stringify(rec));
        expect(lignesLisibles(gardee.aCorriger).join("\n")).toMatch(ecrit);
        await langue(apres);
        const texte = lignesLisibles(gardee.aCorriger).join("\n");
        expect(texte).toMatch(relu);
        expect(texte).toMatch(apres === "en" ? /feature GPS : the board turned it off/ : /fonction GPS : la carte l'a/);
        // corrigé dans l'autre langue : la ligne part
        const b2 = ouvrir(gardee);
        b2.cliFromTab("set min_check = 1060");
        b2.save();
        expect(gardee.aCorriger.map((x) => x.cle)).toEqual(["msp:36::gps"]);
    });

    it("carte gardée par une version d'avant (sans l'origine du texte) : texte montré tel quel", async () => {
        await langue("en");
        expect(lignesLisibles([{ cle: "x", onglet: "Ports", reglage: "a", valeur: "1", raison: "refusé" }])).toEqual([
            "• Ports : a = 1 : refusé",
        ]);
    });

    it("octet inconnu : même clé dans les deux langues, et la même que les versions d'avant", async () => {
        const cles = [];
        for (const l of ["fr", "en"]) {
            await langue(l);
            const k = `${MSPCodes.MSP_RX_MAP}:`;
            const { lignes } = await ecartsApresEnregistrement({ [k]: "0102" }, { [k]: "0103" }, MSPCodes, () => null);
            cles.push(lignes[0].cle);
            expect(lignes[0].reglage).toBe(l === "fr" ? "MSP_RX_MAP octet 1" : "MSP_RX_MAP byte 1");
            expect(estRadio(lignes[0])).toBe(true);
        }
        expect(cles).toEqual([`msp:${MSPCodes.MSP_RX_MAP}::octet 1`, `msp:${MSPCodes.MSP_RX_MAP}::octet 1`]);
        expect(cleChamp("rcmap.0")).toBe("rcmap.0");
    });

    it("sauvegardes d'une même carte faites dans deux langues : toujours une seule carte", async () => {
        const m = new Map();
        const storage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
        for (let i = 0; i < 12; i++) {
            await langue(i % 2 ? "fr" : "en");
            keepBackup(backupFileName("Carte A", new Date(2027, 0, 1, 12, i)), ["set a = 1"], storage);
        }
        const noms = keptBackups(storage).map((b) => b.file);
        expect(noms).toHaveLength(10);
        expect(noms[0]).toBe("Carte_A_sauvegarde_avant_envoi_2027-01-01-12-11-00.txt");
        expect(noms[1]).toBe("Carte_A_backup_before_sending_2027-01-01-12-10-00.txt");
    });
});
