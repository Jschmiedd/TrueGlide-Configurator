// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : carte hors ligne. La récolte enregistre, carte branchée, chaque demande du logiciel et la réponse de la
// carte. Hors ligne, la carte hors ligne rend ces mêmes réponses : le logiciel affiche ses onglets exactement comme
// carte branchée. Les écritures sont gardées dans l'ordre, pour être envoyées plus tard à la vraie carte.
// Format du fichier carte : « trueglide-carte » (propre à TrueGlide).

import { isSettingCommand } from "../cli_safety.js";
import { hasSendCheck } from "../studio_tab.js";
import { FrameReader, encodeCli, encodeResponse, fromHex, hex, parametreRepete } from "./frames.js";
import { applyWrite } from "./writes.js";
import {
    accorde,
    apresCommande,
    apresEcriture,
    apresSet,
    commandesCopie,
    commandesCurseurs,
    avantChangement,
    controlerTable,
    ecrireCurseurs,
    lignesDe,
    lireCli,
    rejouerApresOnglets,
    repondreCurseurs,
    retourRecolte,
    valeurEnPlace,
    vueDe,
    contexteDe,
    curseursDemandes,
} from "./accord.js";
import { cleCommande, cleMsp, nomAffiche } from "./lignes.js";
import { currentProfiles, harvestedProfiles, knownSettings, profileSwitch, setName } from "./profiles.js";
import { applyToViewedProfile, profileResponse, selectProfile, shareCommonBytes } from "./profile_harvest.js";
import { plageMesuree, suiteFausse } from "./table.js";
import { nettoyer } from "./retirer.js";
import { readKeysOf } from "./tab_reread.js";
import { ajouterACorriger, commandeACorriger, ligneACorriger, lignesLisibles, retirerACorriger } from "./a_corriger.js";

export const FORMAT = "trueglide-carte";
export const VERSION = 1;

export function key(code, payload) {
    return `${code}:${typeof payload === "string" ? payload : hex(payload)}`;
}

export function emptyRecording() {
    return { format: FORMAT, version: VERSION, date: "", carte: {}, msp: {}, unsupported: {}, cli: {}, writes: [] };
}

// TrueGlide (contre-audit de b6528127, D10) : demandes gardées au plus (une récolte en fait quelques centaines) ;
// lecture de la mémoire de vol (MSP_DATAFLASH_READ, 71) jamais gardée : un téléchargement remplirait la mémoire du
// navigateur, et la carte hors ligne n'en a pas besoin.
export const MAX_REQUESTED = 5000;
const NOT_RECORDED = new Set([71]);

// Enregistreur : branché sur le port pendant que la carte est connectée.
export class Recorder {
    constructor() {
        this.requests = new FrameReader("request");
        this.responses = new FrameReader("response");
        this.lastRequest = new Map();
        // TrueGlide (DÉVELOPPEMENT, relecture de ed035187, défaut 9) : chaque demande MSP vue (« code:paramètres »),
        // pour contrôler à la récolte que chacune a reçu une réponse
        this.requested = new Set();
        // codes qui ont reçu au moins une réponse (ou un refus)
        this.answered = new Set();
        this.cliQueue = [];
        this.data = emptyRecording();
    }

    /**
     * TrueGlide (contre-audit de b6528127, D10) : début d'une récolte : tout ce qui a été vu avant est oublié (vieux
     * « get X », réponses d'avant un changement), sauf les lectures de la connexion (keepCodes : version, identité,
     * état), que les onglets ne relisent pas.
     */
    startHarvest(keepCodes = []) {
        const keep = new Set(keepCodes);
        const old = this.data;
        this.data = emptyRecording();
        for (const [k, v] of Object.entries(old.msp)) {
            if (keep.has(Number(k.split(":")[0]))) {
                this.data.msp[k] = v;
            }
        }
        for (const k of Object.keys(old.unsupported)) {
            if (keep.has(Number(k.split(":")[0]))) {
                this.data.unsupported[k] = true;
            }
        }
        this.requested.clear();
    }

    sent(octets) {
        for (const m of this.requests.feed(octets)) {
            if (m.type === "msp") {
                this.lastRequest.set(m.code, hex(m.payload));
                if (NOT_RECORDED.has(m.code)) {
                    continue;
                }
                this.requested.add(key(m.code, m.payload));
                if (this.requested.size > MAX_REQUESTED) {
                    this.requested.delete(this.requested.values().next().value);
                }
            } else {
                this.cliQueue.push(m.command);
            }
        }
    }

    received(octets) {
        for (const m of this.responses.feed(octets)) {
            if (m.type === "cli") {
                const command = this.cliQueue.shift();
                if (command !== undefined) {
                    this.data.cli[command] = m.lines;
                }
                continue;
            }
            this.answered.add(m.code);
            if (NOT_RECORDED.has(m.code)) {
                continue;
            }
            // réponse en retard (demande répétée sur une liaison lente) : rangée sous le numéro qu'elle porte
            const repete = m.error ? null : parametreRepete(m.code, m.payload);
            const k = key(m.code, repete ?? this.lastRequest.get(m.code) ?? "");
            if (m.error) {
                this.data.unsupported[k] = true;
                delete this.data.msp[k];
            } else {
                this.data.msp[k] = hex(m.payload);
                delete this.data.unsupported[k];
            }
        }
    }
}

// Commandes qui agissent tout de suite sur la carte (moteurs, voies radio, horloge, étalonnage, passerelle ESC,
// effacement de la mémoire) : jamais gardées pour l'envoi, ni exécutées hors ligne.
export const LIVE_CODE_NAMES = [
    "MSP_SET_MOTOR",
    "MSP_SET_RAW_RC",
    "MSP_SET_RTC",
    // les deux noms de chaque code : Betaflight App 2026.6 (MSP_ARMING_DISABLE, MSP_SET_REBOOT) puis 2026.12
    // (MSP_SET_ARMING_DISABLED, MSP_REBOOT) ; même numéro
    "MSP_ARMING_DISABLE",
    "MSP_SET_ARMING_DISABLED",
    "MSP_SET_REBOOT",
    "MSP_REBOOT",
    "MSP_EEPROM_WRITE",
    "MSP_ACC_CALIBRATION",
    "MSP_MAG_CALIBRATION",
    "MSP_SET_PASSTHROUGH",
    // TrueGlide (audit du 07/11/2026, F4) : autre nom possible du code 245 (passerelle ESC), absent du MSPCodes actuel ;
    // le 245 est de toute façon refusé par son numéro (safety.js). Identité de la carte (écrite pour toujours) et
    // GPS / cap / points de passage simulés.
    "MSP_SET_4WAY_IF",
    "MSP_SET_BOARD_INFO",
    "MSP_SET_SIGNATURE",
    "MSP_SET_RAW_GPS",
    "MSP_SET_HEADING",
    "MSP_SET_WP",
    "MSP_DATAFLASH_ERASE",
    "MSP2_SEND_DSHOT_COMMAND",
];

// Jamais gardés tels quels pour l'envoi : changement et copie de profil deviennent des commandes du CLI ; remise à zéro
// d'un profil : refusée (valeurs d'usine de cette carte pas connues ici).
export const OFFLINE_REFUSED_NAMES = ["MSP_SELECT_SETTING", "MSP_COPY_PROFILE", "MSP_SET_RESET_CURR_PID"];
// TrueGlide (contre-audit de b6528127, D8) : l'ordre des moteurs se trouve en faisant tourner chaque moteur : jamais
// préparé hors ligne (l'ordre cliqué serait au hasard), ni par l'assistant ni par le CLI
export const MOTOR_ORDER_REASON =
    "ordre des moteurs : jamais préparé hors ligne (les moteurs ne tournent pas, l'ordre serait au hasard). Faites-le carte branchée.";
// Écritures dont la carte refuse un rang ou une valeur hors limites (writes.js les refuse comme elle)
const CHECKED_WRITES = [
    "MSP_SET_OSD_CONFIG",
    "MSP_SET_LED_STRIP_CONFIG",
    "MSP_SET_LED_STRIP_MODECOLOR",
    "MSP_SET_VTX_CONFIG",
    "MSP_SET_VTXTABLE_BAND",
    "MSP_SET_VTXTABLE_POWERLEVEL",
    "MSP_SET_SERVO_CONFIGURATION",
    "MSP_SET_SERVO_MIX_RULE",
];
// TrueGlide (contre-audit de b6528127, D19) : actions refusées hors ligne qui ne sont pas des écritures de réglage :
// la raison est dite (avant : refus sans message).
const OFFLINE_ACTIONS = {
    MSP_RESET_CONF: "remise aux réglages d'usine : impossible hors ligne (rien n'est fait).",
    MSP2_BETAFLIGHT_BIND: "appairage du récepteur : impossible hors ligne (rien n'est fait).",
    MSP_OSD_CHAR_WRITE: "envoi de la police OSD : impossible hors ligne (rien n'est envoyé).",
};
// MSP_SET_SIMPLIFIED_TUNING : la carte recalcule les PID et les filtres ; la carte hors ligne aussi (curseurs.js), si la
// récolte a confirmé tous les réglages en jeu. Sinon : curseurs inchangés = accepté, rien n'est gardé ; changés = refusé.
export const SIMPLIFIED_REFUSAL =
    "curseurs du réglage simplifié changés : la carte recalculerait les PID, et cette récolte ne permet pas de le faire ici. Remettez les curseurs, et changez les PID un par un.";
// octets des curseurs dans MSP_SET_SIMPLIFIED_TUNING / MSP_SIMPLIFIED_TUNING (src/js/msp/MSPHelper.ts) : PID 0-8,
// filtre D 17-18, filtre gyro 35-36 ; le reste : fréquences des filtres et octets réservés
const SLIDER_BYTES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 17, 18, 35, 36];
// modes des curseurs (PID, filtre D, filtre gyro) : l'onglet les remet à 0 quand la carte dit qu'ils ne vont plus avec
// ses PID ou ses filtres (useTuningSliders.ts, validateTuningSliders). À 0, le firmware ne recalcule rien : c'est
// seulement le réglage « mode = OFF », gardé pour l'envoi par le CLI.
const SLIDER_MODE_OFF = { 0: "simplified_pids_mode", 17: "simplified_dterm_filter", 35: "simplified_gyro_filter" };
// Rend null (curseurs illisibles ou changés), ou la liste des réglages « mode = OFF » à garder (vide : inchangés).
function sliderChanges(payload, harvestedHex) {
    if (typeof harvestedHex !== "string" || !harvestedHex.length) {
        return null;
    }
    const before = fromHex(harvestedHex);
    const off = [];
    for (const i of SLIDER_BYTES) {
        if (i >= before.length || i >= payload.length) {
            return null;
        }
        if (before[i] === payload[i]) {
            continue;
        }
        if (SLIDER_MODE_OFF[i] && payload[i] === 0) {
            off.push(i);
            continue;
        }
        return null;
    }
    return off;
}
const HASH = 0x23;
const LF = 0x0a;
const CR = 0x0d;
const TAB = 0x09;

// Commandes du CLI qui ne changent pas la configuration : rendues depuis la récolte.
// « waypoint list » : lecture (contre-audit de b6528127, D15), rien n'est gardé
export const CLI_READ =
    /^(get|diff|dump|version|status|help|tasks|waypoint\s+list$|resource|serial$|feature$|map$|aux$|mmix$|smix$|vtxtable$|led$|color$|mode_color$|adjrange$|rxrange$|rxfail$|profile$|rateprofile$|batch\s+end|#)|^(mixer|feature|beeper|beacon|timer|dma|resource|mmix|smix|servo)\s+(list|show)\b|^(timer|dma|beeper|beacon|mixer)$/i;

// TrueGlide (contre-audit de b6528127, D14) : réponse d'une commande gardée, comme celle du firmware (cli.c), pour
// que les contrôles des onglets (cliRefused) la jugent comme sur la vraie carte (avant : « # commande », vu comme un
// refus : 1re ligne gardée, puis erreur). Une seule ligne (autocomplétion du CLI, 09/12/2026).
function firmwareReply(c, rec) {
    const set = c.match(/^set\s+(\w+)\s*=\s*(.*)$/i);
    if (set) {
        return `${set[1]} set to ${firmwareValue(rec, set[1], set[2].trim())}`;
    }
    const feature = c.match(/^feature\s+(-?)(\S+)$/i);
    if (feature) {
        return `${feature[1] ? "Disabled" : "Enabled"} ${feature[2].toUpperCase()}`;
    }
    // aux, map, serial, mmix… : le firmware répond la ligne en place, ici celle gardée
    return c.replace(/\s+/g, " ");
}

// TrueGlide (audit de d3ccc4b3, D14) : valeur telle que le firmware l'écrit : celle de la liste récoltée (« on » →
// « ON ») ou le nombre sans zéro devant (« 007 » → « 7 ») ; sinon telle que tapée (texte libre)
function firmwareValue(rec, name, value) {
    const wanted = String(name).toLowerCase();
    for (const lines of Object.values(rec?.cli ?? {})) {
        for (let i = 0; i < lines.length; i++) {
            const l = String(lines[i]).match(/^(\w+)\s*=/);
            if (!l || l[1].toLowerCase() !== wanted) {
                continue;
            }
            for (let j = i + 1; j < lines.length && lines[j] !== "" && !/^\w+\s*=/.test(lines[j]); j++) {
                const values = String(lines[j]).match(/^Allowed values:\s*(.*)$/i);
                if (values) {
                    const hit = values[1]
                        .split(",")
                        .map((v) => v.trim())
                        .find((v) => v.toLowerCase() === value.toLowerCase());
                    return hit ?? value;
                }
                if (/^Allowed range:/i.test(String(lines[j])) && /^-?\d+$/.test(value)) {
                    return String(Number(value));
                }
            }
        }
    }
    const mesuree = plageMesuree(wanted);
    if (mesuree && typeof mesuree[0] === "string") {
        return mesuree.find((v) => v.toLowerCase() === value.toLowerCase()) ?? value;
    }
    return mesuree && /^-?\d+$/.test(value) ? String(Number(value)) : value;
}

// TrueGlide (contre-audit de 0829b0a1, E6) : un envoi attend sa relecture (« save » pas confirmé) : rien de nouveau
// n'est préparé avant elle (la relecture réussie efface les changements préparés : un nouveau serait perdu)
export const PENDING_REREAD_REFUSAL =
    "un envoi attend d'être relu sur la vraie carte : branchez-la d'abord (elle est relue à la connexion), puis préparez d'autres changements.";
// (E7) changements déjà préparés sur la carte simulée, qui n'a pas pu s'ouvrir cette fois : l'envoi ne prend qu'eux
export const SIMULATED_FIRST_REFUSAL = "des changements sont déjà préparés sur la carte simulée : envoyez-les d'abord.";
// carte préparée par une version d'avant, puis écriture refusée par la vraie carte : ses lectures d'origine ne sont pas gardées
export const OLD_PREPARATION_REFUSAL =
    "la vraie carte a refusé un changement préparé par une version d'avant, et les onglets montrent encore sa valeur : refaites la récolte.";
/** Changements préparés par une version d'avant : les lectures de la récolte ont été changées sans être gardées. */
export const ancienneVersion = (rec) => Boolean(rec?.writes?.length && !rec.mspAvant);

/** Carte simulée enregistrée dont la liste à envoyer n'est pas faite, ou dont l'enregistrement a été coupé. */
export const enAttenteDeListe = (rec) => Boolean(rec?.simulee?.listePerimee || rec?.simulee?.enregistrementEnCours);

function preparationBlocked(rec) {
    if (rec.enAttenteRelecture) {
        return PENDING_REREAD_REFUSAL;
    }
    if (rec.recolteARefaire) {
        return OLD_PREPARATION_REFUSAL;
    }
    return rec.simulee?.commandes?.length || enAttenteDeListe(rec) ? SIMULATED_FIRST_REFUSAL : null;
}
// ce que « save » garde et que « exit » remet
const TRACKED = [
    "writes",
    "msp",
    "profils",
    "notReread",
    "lignes",
    "familles",
    "mspAvant",
    "profilsAvant",
    "aCorriger",
];
const ERROR_REPLY = 0x21; // « ! »

const refusee = (reponse) => /^###ERROR/.test(String(reponse?.[0] ?? ""));

const valeurs = (rec) => ({ lignes: { ...rec.lignes }, familles: { ...rec.familles } });
// clés de « À corriger » des réglages dont la valeur a changé depuis valeurs()
function clesChangees(rec, avant) {
    const [lignes, familles] = [rec.lignes ?? {}, rec.familles ?? {}];
    const cles = Object.keys({ ...avant.lignes, ...lignes })
        .filter((k) => avant.lignes[k] !== lignes[k])
        .map((k) => {
            const [contexte, nom] = k.split("|");
            return cleCommande(`set ${nom} = 0`, contexte);
        });
    for (const nom of Object.keys(familles).filter((n) => familles[n] !== avant.familles[n])) {
        const anciennes = new Set(avant.familles[nom] ?? lignesDe(rec, nom));
        cles.push(...familles[nom].filter((l) => !anciennes.has(l)).map((l) => cleCommande(l)));
    }
    return cles;
}

// Carte hors ligne. codes : { writes: Set des codes d'écriture, live: Set des codes immédiats, eepromWrite, reboot }.
export class OfflineBoard {
    constructor(recording, codes) {
        this.rec = recording;
        this.codes = codes;
        this.reader = new FrameReader("request");
        this.cliEvents = [];
        if (!Array.isArray(this.rec.writes)) {
            this.rec.writes = [];
        }
        // récolte pas encore contrôlée (avant tout changement seulement : après, ses lectures ne sont plus celles du dump)
        if (codes.names && this.rec.table === undefined && this.rec.cli?.["dump all"]) {
            if (this.rec.writes.length || this.rec.recolteDepassee) {
                this.rec.table = null;
            } else {
                controlerTable(this.rec, codes.names);
            }
        }
        this.keepState();
    }

    // Octets reçus du logiciel -> { replies: [Uint8Array], events: ["reboot" | "save"] }
    handle(octets) {
        const replies = [];
        const events = [];
        for (const o of octets) {
            // onglet CLI : texte brut (« # » pour entrer, puis des lignes), comme le CLI série de la vraie carte
            if (this.rawCli || (o === HASH && this.reader.state === "idle")) {
                const text = this.rawCliByte(o);
                if (text !== null) {
                    replies.push(Uint8Array.from(Array.from(text, (c) => c.charCodeAt(0) & 0xff)));
                }
                this.flushCliEvents(events);
                continue;
            }
            this.handleMessages(this.reader.feed([o]), replies, events);
        }
        return { replies, events };
    }

    // Onglet CLI hors ligne : mêmes réponses et même liste blanche que le CLI par MSP (cli()). « exit » quitte le mode
    // texte sans redémarrer (rien n'est enregistré sur une carte : les réglages restent gardés pour l'envoi).
    rawCliByte(o) {
        if (!this.rawCli) {
            this.rawCli = true;
            this.rawLine = [];
            this.rawAfterCr = false;
            return "\r\nEntering CLI Mode (carte hors ligne : les réglages tapés sont gardés pour l'envoi), type 'exit' to return\r\n\r\n# ";
        }
        // fin de ligne : CR ou LF, comme le firmware (« exit » + CR en quittant l'onglet CLI ; avant : CR ignoré, la carte
        // restait dans le CLI, ne répondait plus aux onglets et la liaison tombait) ; LF juste après CR : même fin de ligne
        const afterCr = this.rawAfterCr;
        this.rawAfterCr = o === CR;
        if (o === LF && afterCr) {
            return null;
        }
        // Tab (complétion du firmware) : rien n'est réaffiché, le logiciel renvoie donc la ligne entière : le début déjà
        // reçu est oublié (avant : il se collait devant elle)
        if (o === TAB) {
            this.rawLine = [];
            return null;
        }
        if (o !== LF && o !== CR) {
            this.rawLine.push(o);
            return null;
        }
        // TrueGlide (08/12/2026, essai SEQURE H743 V1) : octets UTF-8 décodés comme tels (avant : « é » devenait « Ã© »)
        const line = new TextDecoder().decode(Uint8Array.from(this.rawLine)).trim();
        this.rawLine = [];
        // TrueGlide (14/12/2026, essai TG-2612-L3) : la ligne tapée est réaffichée après l'invite « # », comme l'écho de la
        // vraie carte (avant : « get rx_uart » n'apparaissait pas, seulement « # # » puis la réponse) ; la réponse qui
        // répète déjà la ligne (« set … », commentaire) n'est pas écrite deux fois.
        if (/^exit(\s+noreboot)?$/i.test(line)) {
            this.rawCli = false;
            if (!/noreboot/i.test(line)) {
                this.exitCli();
            }
            return `${line}\r\nLeaving CLI mode (carte hors ligne)\r\n`;
        }
        const reply = line ? this.cli(line) : [];
        const lines = reply[0] === line || reply[0] === `# ${line}` ? reply.slice(1) : reply;
        return `${line}\r\n${lines.map((l) => `${l}\r\n`).join("")}# `;
    }

    // « save » et « exit » passés par le CLI : dits au transport (carte à garder, redémarrage)
    flushCliEvents(events) {
        for (const e of this.cliEvents.splice(0)) {
            events.push(e);
        }
    }

    handleMessages(messages, replies, events) {
        for (const m of messages) {
            if (m.type === "cli") {
                replies.push(encodeCli(this.cliFromTab(m.command)));
                this.flushCliEvents(events);
                continue;
            }
            const { reply, event } = this.msp(m);
            replies.push(reply);
            if (event) {
                events.push(event);
            }
        }
    }

    // Comme sur la vraie carte, un « Enregistrer » garde ce qui a été accepté. Ce qui a été refusé est dit, et va dans la
    // liste « À corriger » ; si rien n'a été accepté, l'enregistrement est refusé.
    msp(m) {
        const { writes, live, eepromWrite } = this.codes;
        const names = this.codes.names ?? {};
        const action = Object.keys(OFFLINE_ACTIONS).find((n) => names[n] !== undefined && names[n] === m.code);
        if (action) {
            return {
                reply: encodeResponse(m.version, m.code, new Uint8Array(0), true),
                event: { refus: OFFLINE_ACTIONS[action] },
            };
        }
        if (m.code === eepromWrite) {
            if (this.refused.length && !this.changedSinceSave()) {
                const n = this.refused.length;
                this.refused = [];
                return {
                    reply: encodeResponse(m.version, m.code, new Uint8Array(0), true),
                    event: {
                        refus: `enregistrement refusé : rien n'a été gardé, ${n} écriture(s) refusée(s) (voir plus haut).`,
                    },
                };
            }
            const note = this.save();
            return { reply: encodeResponse(m.version, m.code), event: note ? { save: true, note } : "save" };
        }
        const isWrite = writes.has(m.code) && !live.has(m.code);
        const avant = isWrite ? valeurs(this.rec) : null;
        const out = this.mspInner(m);
        if (isWrite && out.reply?.[2] === ERROR_REPLY && !out.event?.absente) {
            const raison = out.event?.refus ?? this.refusalReason(m.code);
            out.event = { ...(out.event ?? {}), refus: raison };
            if (m.code !== names.MSP_SELECT_SETTING) {
                this.noterRefusPage(m, raison);
            }
        } else if (isWrite) {
            this.noterAccord(this.cleEcriture(m).cle);
            // les réglages que cette page change ne sont plus à corriger
            clesChangees(this.rec, avant).forEach((cle) => this.noterAccord(cle));
        }
        return out;
    }

    cleEcriture(m) {
        return cleMsp(m.code, m.payload, this.codes.names, currentProfiles(this.rec));
    }

    // Le dernier résultat compte : un réglage accepté puis refusé est à corriger, refusé puis accepté ne l'est plus
    noterRefus(ligne) {
        this.accepted.delete(ligne.cle);
        this.accepted.delete(ligne.page);
        this.refused = [...this.refused.filter((x) => x.cle !== ligne.cle), ligne];
    }

    noterAccord(cle) {
        this.accepted.add(cle);
        this.refused = this.refused.filter((x) => x.cle !== cle && x.page !== cle);
    }

    // Page d'un onglet refusée : le réglage simplifié est dit curseur par curseur, les autres par leur nom d'écriture
    noterRefusPage(m, raison) {
        const names = this.codes.names;
        const { cle, precision } = this.cleEcriture(m);
        this.refused = this.refused.filter((x) => x.page !== cle);
        const curseurs =
            names && m.code === names.MSP_SET_SIMPLIFIED_TUNING ? curseursDemandes(this.rec, names, m.payload) : [];
        for (const { contexte, commande } of curseurs) {
            this.noterRefus(commandeACorriger(commande, contexte, { page: cle, raison }));
        }
        if (!curseurs.length) {
            this.noterRefus({ cle, reglage: `${this.nameOf(m.code)}${precision}`, raison });
        }
    }

    changedSinceSave() {
        return JSON.stringify(this.rec.writes) !== this.saved.ecritures;
    }

    // Mémoire vive et mémoire enregistrée : seul « save » (ou l'« Enregistrer » d'un onglet) garde les changements ;
    // « exit » et le redémarrage les oublient, comme sur la vraie carte.
    keepState() {
        const etat = {};
        for (const k of TRACKED) {
            if (this.rec[k] !== undefined) {
                etat[k] = structuredClone(this.rec[k]);
            }
        }
        this.saved = { etat, ecritures: JSON.stringify(this.rec.writes) };
        this.refused = [];
        this.accepted = new Set();
    }

    // rend le message à montrer, ou null
    save() {
        const names = this.codes.names;
        const notes = [];
        if (names) {
            const lectures = (w) => readKeysOf(Number(w.code), fromHex(w.payload ?? ""), names, this.rec.msp);
            const cachees = rejouerApresOnglets(this.rec, names, lectures);
            if (cachees.length) {
                notes.push(
                    `l'onglet ne sait pas montrer ${cachees.join(" ; ")} : c'est la valeur tapée au CLI qui sera envoyée.`,
                );
            }
        }
        if (names) {
            nettoyer(this.rec, this.codes);
        }
        retirerACorriger(this.rec, (cle, page) => this.accepted.has(cle) || this.accepted.has(page));
        const refusees = this.refused.map((x) => ligneACorriger(x));
        if (refusees.length) {
            for (const l of refusees) {
                l.onglet = this.onglet?.() ?? "";
            }
            ajouterACorriger(this.rec, refusees);
            notes.push(
                `${this.changedSinceSave() ? "Le reste est gardé, " : ""}${refusees.length} à corriger :\n${lignesLisibles(refusees).join("\n")}`,
            );
        }
        this.keepState();
        this.toStore = true;
        return notes.length ? notes.join("\n") : null;
    }

    // rend le nombre de changements oubliés
    forget() {
        const n = Math.abs(this.rec.writes.length - JSON.parse(this.saved.ecritures).length);
        if (this.changedSinceSave()) {
            for (const k of TRACKED) {
                delete this.rec[k];
            }
            Object.assign(this.rec, structuredClone(this.saved.etat));
        }
        this.refused = [];
        this.accepted = new Set();
        return n;
    }

    mspInner(m) {
        const k = key(m.code, m.payload);
        const { writes, live, reboot } = this.codes;
        const names = this.codes.names ?? {};
        // changement de profil dans l'onglet « Réglages de PID » : gardé pour l'envoi comme « profile N »
        if (m.code === this.codes.names?.MSP_SELECT_SETTING) {
            if (preparationBlocked(this.rec)) {
                return {
                    reply: encodeResponse(m.version, m.code, new Uint8Array(0), true),
                    event: { refus: `changement de profil refusé : ${preparationBlocked(this.rec)}` },
                };
            }
            const sel = selectProfile(this.rec, m.payload?.[0] ?? 0);
            if (sel.ok) {
                avantChangement(this.rec);
                this.rec.writes.push({ cli: sel.cli });
                return { reply: encodeResponse(m.version, m.code) };
            }
            return { reply: encodeResponse(m.version, m.code, new Uint8Array(0), true) };
        }
        // TrueGlide (28/12/2026) : réglage écrit par son nom (« nom = valeur », onglet DroneCAN) : mêmes contrôles et même
        // garde pour l'envoi qu'un « set » tapé dans le CLI ; refusé sinon (avant : perdu sans message). Sans « = »,
        // c'est une lecture : réponse récoltée, plus bas.
        if (m.code === this.codes.names?.MSP2_CLI_SETTING) {
            const text = new TextDecoder().decode(Uint8Array.from(m.payload ?? [])).trim();
            const set = text.match(/^(\w+)\s*=\s*(.*)$/);
            if (set) {
                const value = set[2].trim();
                // valeur vide : refusée par le CLI hors ligne, comme « set nom = »
                const kept = !refusee(this.cli(`set ${set[1]} = ${value}`));
                const echo = new TextEncoder().encode(`${set[1]} = ${value}`);
                return { reply: encodeResponse(m.version, m.code, kept ? echo : new Uint8Array(0), !kept) };
            }
            // lecture d'un réglage déjà changé hors ligne : la valeur gardée pour l'envoi, pas celle de la récolte
            const kept = /^\w+$/.test(text) ? keptSetValue(this.rec, text) : null;
            if (kept !== null) {
                const echo = new TextEncoder().encode(`${text} = ${kept}`);
                return { reply: encodeResponse(m.version, m.code, echo) };
            }
        }
        if (m.code === this.codes.names?.MSP_SET_SIMPLIFIED_TUNING) {
            const readKey = key(this.codes.names.MSP_SIMPLIFIED_TUNING, "");
            // (audit de 6c2baf81) firmware sans réglage simplifié : lecture récoltée « non gérée ». Il n'y a pas de
            // curseurs : rien n'est gardé, l'« Enregistrer » continue (comme en ligne, où cette écriture « non gérée »
            // ne l'arrête pas) ; ce n'est pas un refus
            if (readKey in (this.rec.unsupported ?? {}) && !(readKey in this.rec.msp)) {
                return { reply: encodeResponse(m.version, m.code) };
            }
            const harvested = profileResponse(this.rec, this.codes.names, readKey) ?? this.rec.msp[readKey];
            // lecture absente (récolte d'avant) : refus, avec la vraie raison
            if (typeof harvested !== "string") {
                return {
                    reply: encodeResponse(m.version, m.code, new Uint8Array(0), true),
                    event: { refus: "réglage simplifié non récolté : récoltez de nouveau la carte." },
                };
            }
            const blocked = preparationBlocked(this.rec);
            if (blocked) {
                return {
                    reply: encodeResponse(m.version, m.code, new Uint8Array(0), true),
                    event: { refus: `réglage simplifié refusé : ${blocked}` },
                };
            }
            const etat = () => JSON.stringify([this.rec.msp, this.rec.profils, this.rec.lignes]);
            const etatAvant = etat();
            if (!ecrireCurseurs(this.rec, names, m.payload ?? new Uint8Array(0))) {
                const off = sliderChanges(m.payload ?? new Uint8Array(0), harvested);
                if (off && off.every((i) => this.keepSliderOff(SLIDER_MODE_OFF[i]))) {
                    // la lecture hors ligne suit : modes remis à 0, dans la réponse du profil affiché (carte récoltée avec
                    // ses profils) ou dans celle du profil actif
                    if (off.length) {
                        const patch = (r) => {
                            if (typeof r.msp[readKey] !== "string") {
                                return false;
                            }
                            const b = fromHex(r.msp[readKey]);
                            for (const i of off) {
                                b[i] = 0;
                            }
                            r.msp[readKey] = hex(b);
                            return true;
                        };
                        if (applyToViewedProfile(this.rec, this.codes.names, patch) === null) {
                            patch(this.rec);
                        }
                    }
                    return { reply: encodeResponse(m.version, m.code) };
                }
                return {
                    reply: encodeResponse(m.version, m.code, new Uint8Array(0), true),
                    event: { refus: SIMPLIFIED_REFUSAL },
                };
            }
            if (etat() !== etatAvant) {
                this.rec.writes.push({ code: m.code, payload: hex(m.payload) });
            }
            return { reply: encodeResponse(m.version, m.code) };
        }
        const calcul = repondreCurseurs(this.rec, names, m.code, m.payload ?? new Uint8Array(0));
        if (calcul) {
            return { reply: encodeResponse(m.version, m.code, Uint8Array.from(calcul)) };
        }
        if (m.code === names.MSP_COPY_PROFILE) {
            const [sorte, dst, src] = m.payload ?? [];
            const commandes = preparationBlocked(this.rec) ? null : commandesCopie(this.rec, sorte, dst, src);
            const refusee = !commandes || commandes.some((c) => /^###ERROR/.test(this.cli(c)[0]));
            return {
                reply: encodeResponse(m.version, m.code, new Uint8Array(0), refusee),
                event: refusee ? { refus: "copie de profil impossible avec cette récolte." } : null,
            };
        }
        if (this.codes.refused?.has(m.code)) {
            return { reply: encodeResponse(m.version, m.code, new Uint8Array(0), true) };
        }
        if (m.code === names.MSP2_SET_MOTOR_OUTPUT_REORDERING) {
            return {
                reply: encodeResponse(m.version, m.code, new Uint8Array(0), true),
                event: { refus: MOTOR_ORDER_REASON },
            };
        }
        // écriture d'une fonction que la carte récoltée n'a pas (lecture refusée à la récolte) : refusée comme par la
        // vraie carte, qui garde le reste de l'« Enregistrer » (MSP_SET_COMPASS_CONFIG de l'onglet Capteurs, sans boussole)
        if (writes.has(m.code) && !live.has(m.code) && this.readRefused(m.code)) {
            return {
                reply: encodeResponse(m.version, m.code, new Uint8Array(0), true),
                event: { absente: true, refus: this.refusalReason(m.code) },
            };
        }
        if (writes.has(m.code) && !live.has(m.code) && preparationBlocked(this.rec)) {
            return {
                reply: encodeResponse(m.version, m.code, new Uint8Array(0), true),
                event: {
                    refus: `${this.refusalReason(m.code).replace(/ refusé hors ligne\.$/, "")} refusé : ${preparationBlocked(this.rec)}`,
                },
            };
        }
        if (writes.has(m.code) && !live.has(m.code)) {
            const write = { code: m.code, payload: hex(m.payload) };
            const names = this.codes.names;
            const cles = names ? readKeysOf(m.code, m.payload, names, this.rec.msp) : [];
            const avant = names ? vueDe(this.rec, names, cles) : {};
            avantChangement(this.rec);
            // la lecture correspondante rend la nouvelle valeur ; sinon, elle est notée (affichage pas à jour)
            const onProfile = names
                ? applyToViewedProfile(this.rec, names, (r) => applyWrite(r, names, m.code, m.payload))
                : null;
            const applied = !names || (onProfile ?? applyWrite(this.rec, names, m.code, m.payload));
            if (!applied && CHECKED_WRITES.some((n) => names[n] === m.code)) {
                return {
                    reply: encodeResponse(m.version, m.code, new Uint8Array(0), true),
                    event: { refus: `${this.nameOf(m.code)} refusé : valeur hors des limites de cette carte.` },
                };
            }
            this.rec.writes.push(write);
            if (!applied) {
                this.rec.notReread = [...new Set([...(this.rec.notReread ?? []), m.code])];
            }
            if (names) {
                shareCommonBytes(this.rec, names);
                apresEcriture(this.rec, names, avant);
                // page renvoyée sans rien changer : pas gardée (une écriture préparée est toujours montrée)
                const apres = vueDe(this.rec, names, cles);
                if (applied && cles.length && cles.every((k) => apres[k] === avant[k])) {
                    this.rec.writes.pop();
                }
            }
            return { reply: encodeResponse(m.version, m.code) };
        }
        if (live.has(m.code)) {
            const event = m.code === reboot ? "reboot" : null;
            return { reply: encodeResponse(m.version, m.code), event };
        }
        const shown = this.codes.names ? profileResponse(this.rec, this.codes.names, k) : undefined;
        if (shown !== undefined) {
            return { reply: encodeResponse(m.version, m.code, fromHex(shown)) };
        }
        if (k in this.rec.msp) {
            return { reply: encodeResponse(m.version, m.code, fromHex(this.rec.msp[k])) };
        }
        // TrueGlide (contre-audit de b6528127, D5) : lecture pas récoltée avec ces paramètres (ou refusée à la
        // récolte) : « non gérée ». Avant : la réponse d'un autre paramètre (nom du pilote = nom du drone, autre bande
        // VTX…), montrée puis réécrite par un « Enregistrer ».
        return { reply: encodeResponse(m.version, m.code, new Uint8Array(0), true) };
    }

    nameOf(code) {
        const names = this.codes.names ?? {};
        return Object.keys(names).find((n) => names[n] === code) ?? `MSP ${code}`;
    }

    // raison d'un refus d'écriture qui n'en donne pas déjà une (D4)
    refusalReason(code) {
        const names = this.codes.names ?? {};
        const name = this.nameOf(code);
        if (code === names.MSP_SELECT_SETTING) {
            return "changement de profil refusé hors ligne : la récolte ne connaît que les profils actifs (changez de profil carte branchée).";
        }
        if (code === names.MSP_SET_RESET_CURR_PID) {
            return "remise à zéro d'un profil : refusée hors ligne (les valeurs d'usine de cette carte ne sont pas connues ici).";
        }
        if (this.readRefused(code)) {
            return `${name} refusé : la carte récoltée n'a pas cette fonction (sa lecture a été refusée à la récolte). Le reste de l'« Enregistrer » n'est pas touché.`;
        }
        return `${name} refusé hors ligne.`;
    }

    // « set <mode> = OFF » gardé pour l'envoi (contrôles habituels du CLI hors ligne) ; true si gardé ou déjà gardé
    keepSliderOff(name) {
        const cmd = `set ${name} = OFF`;
        if (this.rec.writes.some((w) => String(w.cli ?? "").toLowerCase() === cmd.toLowerCase())) {
            return true;
        }
        return !refusee(this.cli(cmd));
    }

    readRefused(code) {
        const name = Object.keys(this.codes.names ?? {}).find((k) => this.codes.names[k] === code);
        const read = this.codes.names?.[name?.replace("_COMMON_SET_", "_COMMON_").replace("_SET_", "_")];
        return read !== undefined && `${read}:` in this.rec.unsupported;
    }

    // Commande venue d'un onglet ou d'un preset : un réglage refusé ira dans « À corriger » à l'enregistrement. Tapée dans
    // l'onglet CLI (rawCliByte), le pilote voit la réponse et la corrige lui-même.
    cliFromTab(command) {
        const c = String(command).trim().replace(/\s+/g, " ");
        const reply = this.cli(command);
        const set = c.match(/^set\s+(\w+)\s*=\s*(.*)$/i);
        const contexte = set ? contexteDe(this.rec, set[1].toLowerCase()) : "";
        const cle = cleCommande(c, contexte);
        if (/^###ERROR/.test(String(reply[0] ?? ""))) {
            if (isSettingCommand(c) && !setsMotorOrder(c)) {
                const raison = String(reply[0])
                    .replace(/^###ERROR\s*/, "")
                    .replace(c, "")
                    .replace(/^[\s:]+/, "");
                this.noterRefus({ cle, reglage: nomAffiche(c, contexte), valeur: set?.[2] ?? "", raison });
            }
        } else {
            this.noterAccord(cle);
            // refusé quand la carte ne connaissait pas ce réglage : son profil n'était pas connu non plus
            this.noterAccord(cleCommande(c));
        }
        return reply;
    }

    cli(command) {
        const c = command.trim();
        // TrueGlide (08/12/2026, essai SEQURE H743 V1) : ligne vide ignorée ; commentaire d'un diff all collé renvoyé
        // tel quel, comme l'écho de la carte (avant : « pas de réponse récoltée » après chaque commentaire). L'écho est
        // nécessaire : l'autocomplétion du CLI envoie un repère « # 0.123… » et attend de le relire (09/12 : « Failed! »).
        // TrueGlide (contre-audit de b6528127, D16) : chaque refus commence par « ###ERROR », comme ceux du firmware :
        // les presets, le Studio et les onglets TrueGlide le voient (avant : « # … refusée », pris pour un commentaire)
        if (!c) {
            return [];
        }
        if (c.startsWith("#")) {
            return [c];
        }
        const lu = lireCli(this.rec, c);
        if (lu) {
            return lu;
        }
        // changement de profil : gardé pour l'envoi, les « set » suivants vont dans ce profil
        const sw = profileSwitch(this.rec, c);
        if (sw && preparationBlocked(this.rec)) {
            return [`###ERROR ${c} : refusée hors ligne : ${preparationBlocked(this.rec)}`];
        }
        if (sw) {
            if (sw.ok) {
                avantChangement(this.rec);
                this.rec.writes.push({ cli: c.toLowerCase().replace(/\s+/g, " ") });
                return sw.reply;
            }
            return sw.reply.map((l) => String(l).replace(/^#\s*/, "###ERROR "));
        }
        // TrueGlide (09/12/2026, essai SEQURE H743 V1) : « profile » seul, hors ligne : le profil qui sera actif après
        // l'envoi (dernier choisi), et celui de la récolte
        const ask = c.match(/^(profile|rateprofile|battery_profile)$/i);
        if (ask) {
            const kind = ask[1].toLowerCase();
            const now = currentProfiles(this.rec)?.[kind];
            const before = harvestedProfiles(this.rec)?.[kind];
            if (Number.isInteger(now)) {
                return [
                    `# ${kind} ${now}`,
                    `# (carte hors ligne : actif après l'envoi ; à la récolte : ${Number.isInteger(before) ? before : "inconnu"})`,
                ];
            }
        }
        // une seule ligne (09/12/2026) : une réponse de deux lignes dont la première tombait encore dans l'autocomplétion
        // laissait une ligne grise seule après « Done! »
        if (CLI_READ.test(c)) {
            return [`# ${c} : pas de réponse récoltée (carte hors ligne)`];
        }
        if (/^save(\s+noreboot)?$/i.test(c)) {
            const note = this.save();
            this.cliEvents.push(note ? { save: true, note } : "save");
            return ["# saving : gardé hors ligne, rien n'est envoyé à la vraie carte (Tableau de bord pour l'envoi)"];
        }
        if (/^exit(\s+noreboot)?$/i.test(c)) {
            if (!/noreboot/i.test(c)) {
                this.exitCli();
            }
            return ["# leaving CLI mode"];
        }
        if (/^(defaults|bl|dfu|reboot|flash_erase)\b/i.test(c)) {
            return [`###ERROR ${c} : impossible hors ligne`];
        }
        // TrueGlide (28/12/2026) : « set nom » sans « = » est une lecture sur la vraie carte : réponse de « get nom »,
        // rien n'est gardé pour l'envoi (avant : la ligne était gardée comme changement préparé)
        const read = c.match(/^set\s+(\w+)$/i);
        if (read) {
            return this.cli(`get ${read[1]}`);
        }
        const curseurs = c.match(/^simplified_tuning\s+(apply|disable)$/i);
        if (curseurs) {
            return this.applySliders(c, curseurs[1].toLowerCase());
        }
        // seulement des réglages : jamais une commande qui agit tout de suite sur la carte (moteurs, passerelle…)
        if (!isSettingCommand(c)) {
            return [`###ERROR ${c} : refusée hors ligne (seuls les réglages sont gardés pour l'envoi)`];
        }
        if (setsMotorOrder(c)) {
            return [`###ERROR ${c} : refusée hors ligne : ${MOTOR_ORDER_REASON}`];
        }
        if (!hasSendCheck(c)) {
            return [
                `###ERROR ${c} : refusée hors ligne : l'envoi ne pourrait pas vérifier que la carte l'a prise (rien n'est gardé pour l'envoi)`,
            ];
        }
        // nom de réglage inconnu de la carte récoltée (faute de frappe) : refusé, rien n'est gardé pour l'envoi
        const name = setName(c);
        const known = knownSettings(this.rec);
        if (name !== null && !known.size) {
            return [`###ERROR ${c} : récolte incomplète (pas de dump all), refusé : refaire la récolte`];
        }
        if (name !== null && !known.has(name)) {
            return [`###ERROR ${c} : réglage inconnu de cette carte, refusé (rien n'est gardé pour l'envoi)`];
        }
        // « set nom valeur » sans « = » : la vraie carte le refuserait (nom invalide) ; rien n'est gardé
        if (/^set\s/i.test(c) && !/^set\s+\w+\s*=/i.test(c)) {
            return [`###ERROR ${c} : il manque « = » (set nom = valeur), refusé (rien n'est gardé pour l'envoi)`];
        }
        const set = c.match(/^set\s+(\w+)\s*=/i);
        // TrueGlide (15/12/2026, essai TG-2612-L4) : « set nom = » sans valeur, ou valeur hors de la liste ou de la plage
        // que la carte a donnée (« Allowed values » / « Allowed range » récoltés) : refusé comme sur la vraie carte, rien
        // n'est gardé pour l'envoi (avant : la ligne vide était gardée comme changement préparé)
        const bad = set ? invalidSetValue(this.rec, c) : null;
        if (bad) {
            return [`###ERROR ${c} : ${bad}, refusé (rien n'est gardé pour l'envoi)`];
        }
        if (preparationBlocked(this.rec)) {
            return [`###ERROR ${c} : refusée hors ligne : ${preparationBlocked(this.rec)}`];
        }
        const names = this.codes.names;
        const value = set ? firmwareValue(this.rec, name, c.replace(/^[^=]*=/, "").trim()) : null;
        if (set && suiteFausse(name, value)) {
            return [`###ERROR ${c} : nombre de valeurs faux, refusé (rien n'est gardé pour l'envoi)`];
        }
        // déjà la valeur en place (« 014 » pour 14) : pas gardé. Un onglet a pu changer un réglage qu'on ne relit pas : gardé
        const connue = accorde(this.rec, name) || this.rec.writes.every((w) => w.cli !== undefined);
        if (set && connue && value === valeurEnPlace(this.rec, name)) {
            return [firmwareReply(c, this.rec)];
        }
        avantChangement(this.rec);
        if (set) {
            apresSet(this.rec, names, name, value);
        } else if (!apresCommande(this.rec, names, c)) {
            return [
                `###ERROR ${c} : refusée comme par la carte (nom inconnu, valeur hors limites ou nombre de valeurs faux)`,
            ];
        }
        this.rec.writes.push({ cli: c });
        return [firmwareReply(c, this.rec)];
    }

    // « exit » : la carte redémarre, ce qui n'a pas été enregistré est oublié
    exitCli() {
        const n = this.forget();
        if (n) {
            this.cliEvents.push({
                note: `${n} commande(s) sans « save » : oubliée(s), comme sur une vraie carte.`,
            });
        }
    }

    // « simplified_tuning apply | disable » : gardé comme les « set » qui font la même chose
    applySliders(c, action) {
        const commandes = preparationBlocked(this.rec) ? null : commandesCurseurs(this.rec, action);
        const reply = commandes
            ? commandes.map((x) => this.cli(x)[0]).find((x) => /^###ERROR/.test(x))
            : `###ERROR ${c} : refusée hors ligne : ${preparationBlocked(this.rec) ?? "cette récolte ne permet pas de calculer les PID (changez-les un par un)"}`;
        return [reply ?? (action === "apply" ? "Applied simplified tuning." : "Disabled simplified tuning.")];
    }
}

const setsMotorOrder = (c) => /^set\s+motor_output_reordering\s*=/i.test(c);

/** Rejoue ces écritures sur la récolte, sans enregistrer. Rend la carte hors ligne. */
export function refaire(rec, codes, writes) {
    retourRecolte(rec);
    delete rec.aCorriger;
    const board = new OfflineBoard(rec, codes);
    for (const w of writes) {
        if (w.cli === undefined) {
            board.msp({ type: "msp", version: 2, code: Number(w.code), payload: fromHex(w.payload ?? "") });
        } else {
            board.cliFromTab(w.cli);
        }
    }
    return board;
}

/** Refait la préparation avec ces écritures seulement (une ligne retirée par le pilote, ou refusée par la vraie carte). */
export function refairePreparation(rec, codes, writes) {
    const aCorriger = rec.aCorriger;
    refaire(rec, codes, writes).save();
    // les lignes déjà à corriger restent ; une écriture que la carte hors ligne ne reprend pas s'y ajoute
    if (aCorriger?.length) {
        const nouvelles = rec.aCorriger ?? [];
        rec.aCorriger = aCorriger;
        ajouterACorriger(rec, nouvelles);
    }
}

// Dernière valeur gardée pour l'envoi par « set nom = valeur » (nom sans tenir compte des majuscules), ou null.
export function keptSetValue(rec, name) {
    const wanted = String(name).toLowerCase();
    let value = null;
    for (const w of rec?.writes ?? []) {
        const m = String(w.cli ?? "").match(/^set\s+(\w+)\s*=\s*(.*)$/i);
        if (m && m[1].toLowerCase() === wanted) {
            value = m[2].trim();
        }
    }
    return value;
}

// Valeur d'un « set » : vide, ou hors de ce que la carte a annoncé pour ce réglage (« Allowed values: A, B » ou
// « Allowed range: min - max » dans une réponse récoltée) -> raison du refus ; sinon null (rien de connu : accepté).
export function invalidSetValue(rec, command) {
    const m = String(command).match(/^set\s+(\w+)\s*=\s*(.*)$/i);
    if (!m) {
        return null;
    }
    const name = m[1].toLowerCase();
    const value = m[2].trim();
    if (!value) {
        return "valeur manquante";
    }
    for (const lines of Object.values(rec?.cli ?? {})) {
        for (let i = 0; i < lines.length; i++) {
            const l = String(lines[i]).match(/^(\w+)\s*=/);
            if (!l || l[1].toLowerCase() !== name) {
                continue;
            }
            for (let j = i + 1; j < lines.length && lines[j] !== "" && !/^\w+\s*=/.test(lines[j]); j++) {
                const values = String(lines[j]).match(/^Allowed values:\s*(.*)$/i);
                if (values) {
                    const list = values[1].split(",").map((v) => v.trim().toLowerCase());
                    return list.includes(value.toLowerCase())
                        ? null
                        : `valeur non permise (permises : ${values[1].trim()})`;
                }
                const range = String(lines[j]).match(/^Allowed range:\s*(-?\d+)\s*-\s*(-?\d+)/i);
                if (range) {
                    const n = Number(value);
                    const ok = /^-?\d+$/.test(value) && n >= Number(range[1]) && n <= Number(range[2]);
                    return ok ? null : `valeur hors plage (${range[1]} à ${range[2]})`;
                }
            }
        }
    }
    return null;
}

export function writeCodes(MSPCodes) {
    const writes = new Set();
    const live = new Set();
    const refused = new Set(OFFLINE_REFUSED_NAMES.map((n) => MSPCodes[n]).filter((c) => c !== undefined));
    for (const [name, code] of Object.entries(MSPCodes)) {
        if (/^MSP2?_(COMMON_)?SET_|^MSP2?_SET_|^MSP_COPY_PROFILE$|^MSP_SELECT_SETTING$|^MSP_EEPROM_WRITE$/.test(name)) {
            writes.add(code);
        }
        if (LIVE_CODE_NAMES.includes(name)) {
            live.add(code);
            writes.add(code);
        }
    }
    return {
        writes,
        live,
        eepromWrite: MSPCodes.MSP_EEPROM_WRITE,
        reboot: MSPCodes.MSP_REBOOT ?? MSPCodes.MSP_SET_REBOOT,
        names: MSPCodes,
        refused,
    };
}
