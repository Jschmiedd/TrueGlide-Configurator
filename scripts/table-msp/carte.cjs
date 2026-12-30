// TrueGlide : la carte simulée (simulee/) lancée dans Node, pour l'outil de la table CLI <-> MSP et ses contrôles.
// Une seule carte par processus : le firmware simulé ne s'arrête pas de lui-même.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const RACINE = path.join(__dirname, "../..");
// Le firmware divise par le temps écoulé entre deux tours de boucle : machine chargée, deux lectures de l'heure peuvent
// être égales et il s'arrête (« divide by zero »). L'heure avance ici d'au moins 2 microsecondes à chaque lecture.
const heure = performance.now.bind(performance);
let derniere = 0;
performance.now = () => (derniere = Math.max(heure(), derniere + 0.002));

const attendre = (ms) => new Promise((r) => setTimeout(r, ms));

function codesMsp() {
    const texte = fs.readFileSync(path.join(RACINE, "src/js/msp/MSPCodes.ts"), "utf8");
    const codes = {};
    for (const m of texte.matchAll(/^\s+(MSP2?_\w+) = (0x[0-9a-fA-F]+|\d+)/gm)) {
        codes[m[1]] = Number(m[2]);
    }
    return codes;
}

const crc8 = (crc, octet) => {
    let c = crc ^ octet;
    for (let i = 0; i < 8; i++) {
        c = c & 0x80 ? ((c << 1) ^ 0xd5) & 0xff : (c << 1) & 0xff;
    }
    return c;
};

function trame(code, payload = []) {
    const corps = [0, code & 255, code >> 8, payload.length & 255, payload.length >> 8, ...payload];
    return Buffer.from([0x24, 0x58, 0x3c, ...corps, corps.reduce(crc8, 0)]);
}

// Le dépôt est en modules ES, carte.js est un script : il est chargé depuis une copie rangée hors du dépôt.
function charger(dossier) {
    const copie = fs.mkdtempSync(path.join(os.tmpdir(), "carte-"));
    for (const f of ["carte.js", "carte.wasm"]) {
        fs.copyFileSync(path.join(RACINE, dossier, f), path.join(copie, f));
    }
    return require(path.join(copie, "carte.js"));
}

async function demarrer(dossier, eeprom = null) {
    const recus = [];
    const carte = await charger(dossier)({
        print() {},
        printErr() {},
        arguments: [],
        preRun: [(M) => eeprom && M.FS.writeFile("/eeprom.bin", eeprom)],
        tgSortie: (port, octets) => port === 0 && recus.push(Buffer.from(octets)),
        tgRedemarrage: () => {
            throw new Error("la carte simulée a redémarré");
        },
    });
    const envoyer = (octets) => {
        const p = carte._malloc(octets.length);
        carte.HEAPU8.set(octets, p);
        carte._tg_entree(0, p, octets.length);
        carte._free(p);
    };
    const vider = () => (recus.length = 0);
    await attendre(1800);
    vider();

    // une commande du CLI passée sur MSP (STX … ETX) : ses lignes
    async function cli(commande, delaiMs = 30000) {
        vider();
        envoyer(Buffer.from(`\x02${commande}\n\x03`, "latin1"));
        const debut = Date.now();
        while (Date.now() - debut < delaiMs) {
            const b = Buffer.concat(recus);
            if (b.includes(3)) {
                return b
                    .subarray(b.indexOf(2) + 1, b.indexOf(3))
                    .toString("latin1")
                    .split(/\r?\n/);
            }
            await attendre(1);
        }
        throw new Error(`pas de réponse à « ${commande} »`);
    }

    // demandes MSP [[code, payload]…] : leurs réponses en hexadécimal, null si la carte refuse
    async function msp(demandes, delaiMs = 5000) {
        vider();
        envoyer(Buffer.concat(demandes.map(([code, payload]) => trame(code, payload ?? []))));
        const debut = Date.now();
        const out = [];
        let i = 0;
        while (out.length < demandes.length) {
            const b = Buffer.concat(recus);
            while (b.length >= i + 9 && b.length >= i + 9 + b.readUInt16LE(i + 6)) {
                const longueur = b.readUInt16LE(i + 6);
                if (b.readUInt16LE(i + 4) !== demandes[out.length][0]) {
                    throw new Error(`réponse ${b.readUInt16LE(i + 4)} au lieu de ${demandes[out.length][0]}`);
                }
                out.push(b[i + 2] === 0x3e ? b.subarray(i + 8, i + 8 + longueur).toString("hex") : null);
                i += 9 + longueur;
            }
            if (out.length < demandes.length) {
                if (Date.now() - debut > delaiMs) {
                    throw new Error(`${out.length} réponses sur ${demandes.length}`);
                }
                await attendre(0);
            }
        }
        return out;
    }

    async function enregistrer(codes) {
        await msp([[codes.MSP_EEPROM_WRITE]]);
        await attendre(400);
        return carte.FS.readFile("/eeprom.bin");
    }

    return { cli, msp, enregistrer };
}

const cartes = () => Object.values(JSON.parse(fs.readFileSync(path.join(RACINE, "simulee/cartes.json"), "utf8")));

module.exports = { RACINE, cartes, codesMsp, demarrer };
