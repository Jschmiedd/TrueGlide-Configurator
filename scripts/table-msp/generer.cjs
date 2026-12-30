// TrueGlide : produit src/js/trueglide/offline/table_msp.json : pour chaque réglage du CLI, sa place dans les lectures
// MSP des onglets. Mesuré sur le firmware simulé (simulee/), jamais écrit à la main : chaque réglage est changé, et toutes
// les lectures sont comparées octet par octet.
// Usage : node scripts/table-msp/generer.cjs [--api 1.48.0] [--processus 4] [--seuls nom,nom]
// --seuls : ces réglages seulement, le reste de la table est gardé.
const { fork } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { RACINE, cartes, codesMsp, demarrer } = require("./carte.cjs");
const { deduire } = require("./codage.cjs");

const option = (nom, defaut) => {
    const i = process.argv.indexOf(nom);
    return i < 0 ? defaut : process.argv[i + 1];
};
const API = option("--api", "1.48.0");
const SEULS = option("--seuls", "").split(",").filter(Boolean);
const PROCESSUS = Number(option("--processus", SEULS.length ? 1 : 4));
const SORTIE = path.join(RACINE, "src/js/trueglide/offline/table_msp.json");
// lectures d'état ou de mesure, qui bougent sans qu'un réglage change, et demandes qui ne sont pas des lectures
const PAS_LUES =
    /STATUS|ANALOG|BATTERY_STATE|ATTITUDE|RAW_|ALTITUDE|MOTOR$|MOTOR_TELEMETRY|SERVO$|MSP_RC$|RTC|DEBUG|UID|RESET|ERASE|BIND|WRITE|SEND|_CALIBRATION|DISPLAYPORT|REBOOT|PASSTHROUGH|_READ|_SET_|EEPROM|COPY|SELECT|TX_INFO|ARMING_DISABLE|SDCARD|DATAFLASH|COMP_GPS|GPSSVINFO|MULTIPLE|BUILD|VALIDATE|CALCULATE|CLI_SETTING|GET_TEXT|VTXTABLE_|OSD_WARNINGS|_METERS$|BOARD_INFO/;

const texte = (v) => [Number(v)];
const lectures = (codes) => [
    ...Object.entries(codes)
        .filter(([n]) => !PAS_LUES.test(n))
        .map(([n, c]) => [n, c, []]),
    ...[1, 2, 3, 4, 11].map((t) => [`MSP2_GET_TEXT:0${t.toString(16)}`, codes.MSP2_GET_TEXT, texte(t)]),
];

// réglages lus dans « get » : { nom, v, range, liste }
function reglagesDe(lignes) {
    const out = [];
    for (const l of lignes) {
        const cur = out.at(-1);
        let m = l.match(/^(\w+) = (.*)$/);
        if (m) {
            out.push({ nom: m[1], v: m[2].trim() });
        } else if ((m = l.match(/^Allowed range: (-?\d+) - (-?\d+)/))) {
            cur.range = [Number(m[1]), Number(m[2])];
        } else if ((m = l.match(/^Allowed values: (.*)$/))) {
            cur.liste = m[1].split(",").map((x) => x.trim());
        }
    }
    return out;
}

function valeurs(r) {
    if (r.liste) {
        return r.liste.filter((x) => x !== r.v);
    }
    if (r.range) {
        const v = Number(r.v);
        const [a, b] = r.range;
        const milieu = Math.round((a + b) / 2);
        const tiers = Math.round(a + (b - a) / 3);
        return [...new Set([v + 1, v - 1, tiers, milieu, a, b])].filter((x) => x >= a && x <= b && x !== v).map(String);
    }
    // texte ou suite de nombres : une valeur suffit pour savoir si un onglet le lit
    return [/,/.test(r.v) ? r.v.replace(/^[^,]*/, (x) => (x.trim() === "1" ? "2" : "1")) : "ABC"];
}

async function mesurer(partie, sortie) {
    const codes = codesMsp();
    const carte = cartes().find((c) => c.api === API);
    const { cli, msp } = await demarrer(carte.dossier);
    const demandes = lectures(codes);
    const lire = async () => {
        const lues = await msp(demandes.map(([, c, p]) => [c, p]));
        return Object.fromEntries(demandes.map(([n], i) => [n, lues[i]]).filter(([, v]) => v !== null));
    };
    let base = await lire();
    const encore = await lire();
    const stables = Object.keys(base).filter((n) => base[n] === encore[n]);
    const tous = reglagesDe(await cli("get"));
    const reglages = SEULS.length ? tous.filter((r) => SEULS.includes(r.nom)) : tous;
    const osd = Buffer.from(base.MSP_OSD_CONFIG, "hex");
    const out = {
        osd: { elements: osd[7], stats: osd[10 + 2 * osd[7]] },
        plages: Object.fromEntries(tous.map((r) => [r.nom, r.range ?? r.liste]).filter(([, p]) => p)),
        version: (await cli("version")).join(" ").trim(),
        lectures: stables,
        reglages: {},
        sansForme: [],
    };
    for (const r of reglages.filter((_, i) => i % PROCESSUS === partie)) {
        const essais = [];
        const vus = new Set();
        for (const v of valeurs(r)) {
            if (!(await cli(`set ${r.nom} = ${v}`)).join(" ").includes(" set to ")) {
                continue;
            }
            const lu = await lire();
            essais.push([v, lu]);
            for (const n of stables) {
                if (lu[n] !== base[n]) {
                    vus.add(n);
                }
            }
        }
        await cli(`set ${r.nom} = ${r.v}`);
        const places = vus.size
            ? deduire(
                  [[r.v, base], ...essais].map(([v, lu]) => [
                      v,
                      Object.fromEntries([...vus].map((n) => [n, Buffer.from(lu[n] ?? "", "hex")])),
                  ]),
                  Boolean(r.liste),
              )
            : [];
        out.reglages[r.nom] = places ?? [];
        if (!places || (places.length && !r.liste && !r.range)) {
            out.sansForme.push(r.nom);
        }
        base = await lire();
    }
    fs.writeFileSync(sortie, JSON.stringify(out));
    process.exit(0);
}

async function principal() {
    const fichiers = [];
    await Promise.all(
        Array.from({ length: PROCESSUS }, (_, k) => {
            const f = path.join(require("node:os").tmpdir(), `table-msp-${process.pid}-${k}.json`);
            fichiers.push(f);
            return new Promise((ok, non) =>
                fork(__filename, [...process.argv.slice(2), "--partie", String(k), "--sortie", f]).on("exit", (c) =>
                    c ? non(new Error(`mesure ${k} arrêtée (${c})`)) : ok(),
                ),
            );
        }),
    );
    const parties = fichiers.map((f) => JSON.parse(fs.readFileSync(f, "utf8")));
    fichiers.forEach((f) => fs.unlinkSync(f));
    const mesures = Object.assign({}, ...parties.map((p) => p.reglages));
    const sansForme = parties.flatMap((p) => p.sansForme);
    const avant = SEULS.length ? JSON.parse(fs.readFileSync(SORTIE, "utf8")) : null;
    const garde = (noms) => noms.filter((n) => !(n in mesures));
    const visibles = { ...avant?.visibles };
    SEULS.forEach((n) => delete visibles[n]);
    for (const [n, places] of Object.entries(mesures)) {
        if (places.length) {
            visibles[n] = places;
        }
    }
    const table = {
        api: API,
        firmware: parties[0].version.match(/(\d{4}\.\d+\.\d+)/)[1],
        osd: parties[0].osd,
        // « Allowed range » [min, max] ou « Allowed values » [noms] de ce firmware
        plages: parties[0].plages,
        visibles: Object.fromEntries(Object.entries(visibles).sort(([a], [b]) => (a < b ? -1 : 1))),
        invisibles: [
            ...garde(avant?.invisibles ?? []),
            ...Object.keys(mesures).filter((n) => !mesures[n].length && !sansForme.includes(n)),
        ].sort(),
        // lus par un onglet, mais aucune forme connue (ou texte) : codage écrit dans table.js, avec son essai
        aLaMain: [...garde(avant?.aLaMain ?? []), ...sansForme].sort(),
    };
    fs.writeFileSync(SORTIE, `${JSON.stringify(table)}\n`);
    console.log(
        `${Object.keys(table.visibles).length} visibles, ${table.invisibles.length} jamais visibles, à la main : ${table.aLaMain.join(" ")}`,
    );
}

if (option("--partie", null) === null) {
    principal();
} else {
    mesurer(Number(option("--partie")), option("--sortie"));
}
