// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : transport « carte hors ligne ». Il se comporte comme un port branché sur une carte. Deux façons :
//  - carte simulée : pour les cartes livrées dans simulee/ (même firmware que la carte récoltée), c'est le firmware
//    TrueGlide exact de la carte qui répond, dans un Web Worker (src/js/trueglide/offline/simulation.js) ;
//  - récolte : sinon, il répond avec ce que la carte a répondu pendant la récolte (src/js/trueglide/offline/board.js).

import { MOTOR_ORDER_REASON, OfflineBoard, writeCodes } from "../trueglide/offline/board.js";
import { FrameReader, encodeCli, encodeResponse } from "../trueglide/offline/frames.js";
import {
    CarteSimulee,
    cartesSimulees,
    commandesPreparees,
    depuisBase64,
    preparer,
    simulationPour,
    uidNombres,
    versBase64,
} from "../trueglide/offline/simulation.js";
import {
    STALE_BOARD_MESSAGE,
    boardId,
    listBoards,
    loadBoard,
    loadBoardById,
    saveBoard,
} from "../trueglide/offline/store.js";
import { boardChanged, offlineState } from "../trueglide/offline/harvest_state.js";
import MSPCodes from "../msp/MSPCodes";
import { gui_log } from "../gui_log";

export const OFFLINE_PATH = "offline";

// Carte simulée : demandes qui n'ont de sens que sur la vraie carte. Les étalonnages sont refusés (ils écriraient
// des valeurs mesurées sur une carte simulée immobile) ; les moteurs et le passage vers les ESC ne font rien.
const REFUSEES = new Set([
    MSPCodes.MSP_ACC_CALIBRATION,
    MSPCodes.MSP_MAG_CALIBRATION,
    // TrueGlide (audit du lot 4 de b6528127, P1) : ordre des moteurs, comme sur la carte récoltée
    MSPCodes.MSP2_SET_MOTOR_OUTPUT_REORDERING,
    // remise d'usine et effacement de la mémoire de vol : déjà bloqués avant l'envoi (MSP.offlineActionGuard), ici aussi
    MSPCodes.MSP_RESET_CONF,
    MSPCodes.MSP_DATAFLASH_ERASE,
]);
const SANS_EFFET = new Set([MSPCodes.MSP_SET_MOTOR, MSPCodes.MSP_SET_PASSTHROUGH, MSPCodes.MSP2_SEND_DSHOT_COMMAND]);
// TrueGlide (contre-audit de b6528127, D11) : commandes du CLI jamais passées au firmware simulé : remise d'usine
// (« defaults » puis « save » préparerait une remise à zéro complète), moteurs, bootloader, effacement de la mémoire de
// vol. « save » reste permis : il enregistre la mémoire de la carte simulée, d'où sont tirées les commandes à envoyer
// (un « set » tapé n'est préparé qu'après « save », comme sur une vraie carte).
const CLI_REFUSEES = /^(defaults|motor|bl|dfu|flash_erase|msc)\b|^set\s+motor_output_reordering\s*=/i;
const ORDRE_MOTEURS = /^set\s+motor_output_reordering\s*=/i;
const HASH = 0x23;
const TAB = 9;
const LF = 10;
const CR = 13;
// Raison du refus d'une commande du CLI (une seule ligne, ASCII imprimable), ou null si elle peut aller au firmware simulé.
function refusCli(commande) {
    const c = String(commande).trim();
    if (!/^[\x20-\x7e]*$/.test(c)) {
        return "###ERROR commande refusée sur la carte simulée (caractère non permis)";
    }
    if (!CLI_REFUSEES.test(c)) {
        return null;
    }
    const why = ORDRE_MOTEURS.test(c) ? MOTOR_ORDER_REASON : "sans effet hors ligne, jamais envoyée";
    return `###ERROR ${c} : refusée sur la carte simulée (${why})`;
}

class OfflineBoardSerial extends EventTarget {
    constructor() {
        super();
        this.connected = false;
        this.connectionId = false;
        this.bitrate = 0;
        this.bytesReceived = 0;
        this.bytesSent = 0;
        this.failed = 0;
        this.board = null;
        this.carte = null;
        this.logHead = "[OFFLINE]";
        this.viderEntree();
        this.boardId = null;
        this.onStorage = (e) => this.storageChanged(e);
    }

    // TrueGlide (contre-audit de b6528127, D2) : un autre onglet du navigateur a changé ou retiré la carte hors ligne
    // ouverte ici : elle est fermée, avec la raison (sinon ses prochaines écritures seraient refusées sans contexte)
    storageChanged(e) {
        if (!this.connectionId || (e?.key !== null && e?.key !== "trueglide-cartes-hors-ligne")) {
            return;
        }
        const mine = this.boardId ? loadBoardById(this.boardId) : null;
        const rev = this.board?.rec?.rev ?? this.rev ?? 0;
        if (!mine || (mine.rev ?? 0) !== rev) {
            gui_log(`Carte hors ligne : ${STALE_BOARD_MESSAGE}`);
            this.disconnect();
        }
    }

    // garde la carte ouverte ; false (raison dite, carte fermée) si c'est impossible : autre onglet, mémoire pleine
    garder(rec) {
        try {
            saveBoard(rec);
            this.boardId = boardId(rec);
            this.rev = rec.rev;
            return true;
        } catch (e) {
            gui_log(`Carte hors ligne : ${e?.message ?? e}`);
            setTimeout(() => this.disconnect(), 0);
            return false;
        }
    }

    async connect() {
        const recording = loadBoard();
        if (!recording) {
            console.warn(`${this.logHead} no harvested board`);
            this.dispatchEvent(new CustomEvent("connect", { detail: false }));
            return false;
        }
        this.boardId = boardId(recording);
        this.rev = recording.rev ?? 0;
        globalThis.addEventListener?.("storage", this.onStorage);
        let simulation = simulationPour(recording.carte, await cartesSimulees());
        // TrueGlide (contre-audit de 0829b0a1, E7 et E6) : la carte simulée n'envoie que ses propres commandes : pas de
        // carte simulée tant que des écritures de la carte récoltée sont préparées (elles ne partiraient jamais), ni
        // pendant qu'un envoi attend sa relecture (un nouveau changement serait effacé par elle). La raison est dite.
        if (simulation && !recording.simulee?.erreur && (recording.writes?.length || recording.enAttenteRelecture)) {
            gui_log(
                `Carte hors ligne : ${
                    recording.enAttenteRelecture
                        ? "un envoi attend d'être relu sur la vraie carte : la carte simulée n'est pas ouverte (branchez la vraie carte d'abord)."
                        : "des changements sont déjà préparés sur la carte récoltée : la carte simulée n'est pas ouverte (envoyez-les d'abord, ou supprimez cette carte hors ligne et refaites une récolte)."
                }`,
            );
            simulation = null;
        }
        // (contre-audit de 0829b0a1, E10) un envoi fait depuis la carte récoltée (aussi par une version d'avant : envoyé,
        // sans mémoire simulée) : la carte simulée partirait des anciennes valeurs
        const depassee = recording.recolteDepassee || (recording.envoye && !recording.simulee?.eeprom);
        if (simulation && !recording.simulee?.erreur && depassee) {
            gui_log(
                "Carte hors ligne : un envoi a eu lieu depuis cette récolte : la carte simulée montrerait les anciennes valeurs, elle n'est pas ouverte. Refaites une récolte de la vraie carte.",
            );
            simulation = null;
        }
        if (simulation && !recording.simulee?.erreur) {
            try {
                await this.connecterSimulee(recording, simulation);
                return true;
            } catch (e) {
                // la carte simulée n'est pas utilisable : la carte hors ligne rejoue la récolte, comme avant
                console.warn(`${this.logHead} carte simulée inutilisable :`, e);
                this.carte?.arreter();
                this.carte = null;
                if (recording.simulee?.commandes?.length) {
                    // (contre-audit de 0829b0a1, E7) ses changements préparés restent, à envoyer ; rien d'autre n'est
                    // préparé avant (board.js)
                    gui_log("Carte hors ligne : carte simulée inutilisable, ses changements préparés sont gardés.");
                } else {
                    recording.simulee = { erreur: String(e?.message ?? e) };
                    if (!this.garder(recording)) {
                        return false;
                    }
                    boardChanged();
                }
            }
        }
        this.board = new OfflineBoard(recording, writeCodes(MSPCodes));
        this.annoncer();
        return true;
    }

    annoncer() {
        this.connected = true;
        this.connectionId = OFFLINE_PATH;
        this.bitrate = 115200;
        this.dispatchEvent(new CustomEvent("connect", { detail: { connectionId: OFFLINE_PATH } }));
    }

    async connecterSimulee(recording, simulation) {
        if (!recording.simulee?.eeprom) {
            offlineState.preparing = true;
            try {
                const { eeprom, base } = await preparer(recording, simulation);
                recording.simulee = { eeprom: versBase64(eeprom), base, commandes: [], date: new Date().toISOString() };
                if (!this.garder(recording)) {
                    throw new Error(STALE_BOARD_MESSAGE);
                }
                boardChanged();
            } finally {
                offlineState.preparing = false;
            }
        }
        const uid = uidNombres(recording.carte?.uid);
        this.carte = new CarteSimulee(simulation);
        this.carte.addEventListener("sortie", (e) => {
            // relance en cours : réponses aux essais de démarrage, pas à une demande du logiciel
            if (this.enRelance) {
                return;
            }
            this.bytesReceived += e.detail.byteLength;
            this.dispatchEvent(new CustomEvent("receive", { detail: e.detail }));
        });
        this.carte.addEventListener("redemarrage", (e) => this.redemarrage(e.detail, simulation, uid));
        this.simulation = simulation;
        this.uid = uid;
        await this.carte.demarrer(depuisBase64(recording.simulee.eeprom), uid);
        this.reader = new FrameReader("request");
        this.viderEntree();
        this.annoncer();
    }

    // la carte simulée a enregistré et redémarre : sa mémoire est gardée, le port se ferme (comme une vraie carte),
    // puis les commandes à envoyer sont recalculées
    async redemarrage(eeprom, simulation, uid) {
        // la mémoire arrive avec le redémarrage : la relecture en attente n'a plus d'objet
        clearTimeout(this.relectureEnAttente?.timer);
        this.relectureEnAttente = null;
        this.carte?.arreter();
        this.carte = null;
        setTimeout(() => this.disconnect(), 50);
        await this.memoireEnregistree(eeprom, simulation, uid);
    }

    // enregistrement sans redémarrage (bouton « Sauvegarder » d'un onglet : MSP_EEPROM_WRITE) : la carte reste
    // connectée ; sa mémoire est relue un peu après, quand le firmware a fini d'écrire
    // TrueGlide (contre-audit de b6528127, D11) : déconnexion avant cette relecture : elle est faite d'abord (avant :
    // l'enregistrement de l'onglet était perdu)
    enregistrementSansRedemarrage() {
        const carte = this.carte;
        const lire = async () => {
            if (this.relectureEnAttente !== lire) {
                return;
            }
            this.relectureEnAttente = null;
            const eeprom = await carte.lireMemoire();
            if (eeprom) {
                await this.memoireEnregistree(eeprom, this.simulation, this.uid);
            }
        };
        this.relectureEnAttente = lire;
        lire.timer = setTimeout(lire, 1000);
    }

    // mémoire des réglages de la carte simulée gardée, et commandes à envoyer recalculées
    async memoireEnregistree(eeprom, simulation, uid) {
        // TrueGlide (contre-audit de b6528127, D2) : la carte ouverte (son identifiant), pas la carte active
        const rec = loadBoardById(this.boardId);
        if (!rec?.simulee || (rec.rev ?? 0) !== (this.rev ?? 0)) {
            gui_log(`Carte hors ligne : ${STALE_BOARD_MESSAGE}`);
            return;
        }
        rec.simulee.eeprom = versBase64(eeprom);
        if (!this.garder(rec)) {
            return;
        }
        try {
            const { commandes, dump } = await commandesPreparees(rec.simulee, simulation, uid);
            const now = loadBoardById(this.boardId);
            if (now?.simulee && now.simulee.eeprom === rec.simulee.eeprom) {
                now.simulee.commandes = commandes;
                now.simulee.baseApres = dump;
                if (this.garder(now)) {
                    boardChanged();
                }
            }
        } catch (e) {
            // (contre-audit de 4ba9f86f, G12) dit à l'écran : les réglages sont gardés sur la carte simulée, mais la liste à
            // envoyer est celle d'avant
            console.warn(`${this.logHead} commandes non recalculées :`, e);
            gui_log(
                `Carte hors ligne : vos derniers réglages sont enregistrés sur la carte simulée, mais la liste à envoyer n'a pas pu être mise à jour (${e?.message ?? e}). Enregistrez de nouveau avant d'envoyer.`,
            );
        }
    }

    async disconnect() {
        if (!this.connectionId) {
            return false;
        }
        const enAttente = this.relectureEnAttente;
        if (enAttente) {
            clearTimeout(enAttente.timer);
            // le firmware simulé finit d'écrire sa mémoire (comme l'attente d'une seconde ci-dessus)
            await new Promise((resolve) => setTimeout(resolve, 1000));
            await enAttente().catch((e) => console.warn(`${this.logHead} mémoire non relue :`, e));
        }
        this.connected = false;
        this.connectionId = false;
        this.bitrate = 0;
        this.board = null;
        this.carte?.arreter();
        this.carte = null;
        globalThis.removeEventListener?.("storage", this.onStorage);
        this.dispatchEvent(new CustomEvent("disconnect", { detail: true }));
        return true;
    }

    async send(data) {
        const octets = new Uint8Array(data);
        if (this.carte) {
            return this.envoyerSimulee(octets);
        }
        if (!this.board) {
            return { bytesSent: 0 };
        }
        this.bytesSent += octets.byteLength;
        const avant = JSON.stringify(this.board.rec.writes);
        const { replies, events } = this.board.handle(octets);
        if (JSON.stringify(this.board.rec.writes) !== avant) {
            // les écritures gardées restent dans la carte hors ligne, même après une fermeture du logiciel ;
            // impossible (autre onglet, mémoire pleine) : pas de réponse, la raison est dite et la carte fermée
            if (!this.garder(this.board.rec)) {
                return { bytesSent: octets.byteLength };
            }
            boardChanged();
        }
        // réponse un peu plus tard, comme une vraie carte
        setTimeout(() => {
            for (const reply of replies) {
                this.bytesReceived += reply.byteLength;
                this.dispatchEvent(new CustomEvent("receive", { detail: reply }));
            }
            // TrueGlide (audit du 29/12, point 9) : écriture refusée dès la préparation : la raison est dite
            for (const e of events) {
                if (e && typeof e === "object" && e.refus) {
                    gui_log(`Carte hors ligne : ${e.refus}`);
                }
            }
            if (events.includes("reboot")) {
                // une vraie carte redémarre : le port se ferme
                setTimeout(() => this.disconnect(), 50);
            }
        }, 2);
        return { bytesSent: octets.byteLength };
    }

    // « exit » : le firmware simulé redémarrerait et la liaison tomberait. TrueGlide (contre-audit de 4ba9f86f, G13) : il
    // est relancé ici avec sa mémoire enregistrée, liaison gardée ; les réglages tapés sans « save » sont perdus, comme
    // sur une vraie carte, et c'est dit. Les demandes reçues pendant la relance attendent.
    quitterCli(reponses) {
        this.cliBrut = false;
        const perdus = this.nonEnregistres;
        this.nonEnregistres = 0;
        reponses.push(Uint8Array.from("exit\r\nLeaving CLI mode (carte simulée)\r\n", (c) => c.charCodeAt(0) & 0xff));
        if (perdus) {
            gui_log(
                `Carte hors ligne : ${perdus} réglage(s) tapé(s) dans le CLI sans « save » : oubliés, comme sur une vraie carte.`,
            );
        }
        const carte = this.carte;
        const eeprom = loadBoardById(this.boardId)?.simulee?.eeprom;
        this.enRelance = [];
        carte
            .demarrer(eeprom ? depuisBase64(eeprom) : null, this.uid)
            .then(() => {
                const attente = this.enRelance ?? [];
                this.enRelance = null;
                if (this.carte === carte && attente.length) {
                    carte.envoyer(Uint8Array.from(attente));
                }
            })
            .catch((e) => {
                this.enRelance = null;
                gui_log(`Carte hors ligne : la carte simulée n'a pas redémarré (${e?.message ?? e}).`);
                this.disconnect();
            });
    }

    viderEntree() {
        this.nonEnregistres = 0;
        this.enRelance = null;
        this.cliBrut = false;
        this.ligneBrute = [];
        this.trame = [];
    }

    // Octets du logiciel vers la carte simulée. TrueGlide (contre-audit de 0829b0a1, F2) : rien ne passe sans être
    // compris : une trame MSP ou CLI complète est jugée une par une ; le texte brut de l'onglet CLI est retenu jusqu'à la
    // fin de la ligne, puis jugé (avant : il partait tel quel au firmware simulé, « defaults » compris) ; tout autre
    // octet est jeté (le firmware lit aussi des octets seuls, comme « R » : redémarrage vers le bootloader).
    envoyerSimulee(octets) {
        this.bytesSent += octets.byteLength;
        const passe = [];
        const reponses = [];
        for (const o of octets) {
            if (this.cliBrut) {
                this.octetCliBrut(o, passe, reponses);
                continue;
            }
            if (this.reader.state === "idle") {
                this.trame = [];
                if (o === HASH) {
                    this.cliBrut = true;
                    this.ligneBrute = [];
                    passe.push(o);
                    continue;
                }
            }
            this.trame.push(o);
            for (const m of this.reader.feed([o])) {
                const reponse = this.jugerMessage(m);
                if (reponse) {
                    reponses.push(reponse);
                } else {
                    passe.push(...this.trame);
                }
            }
        }
        if (passe.length && this.enRelance) {
            this.enRelance.push(...passe);
        } else if (passe.length) {
            this.carte.envoyer(Uint8Array.from(passe));
        }
        if (reponses.length) {
            setTimeout(() => {
                for (const reponse of reponses) {
                    this.bytesReceived += reponse.byteLength;
                    this.dispatchEvent(new CustomEvent("receive", { detail: reponse }));
                }
            }, 2);
        }
        return { bytesSent: octets.byteLength };
    }

    // réponse faite ici, à la place du firmware simulé ; null : le message lui est transmis
    jugerMessage(m) {
        if (m.type === "cli") {
            const refus = refusCli(m.command);
            return refus ? encodeCli([refus]) : null;
        }
        if (m.code === MSPCodes.MSP_EEPROM_WRITE) {
            this.enregistrementSansRedemarrage();
        }
        if (!REFUSEES.has(m.code) && !SANS_EFFET.has(m.code)) {
            return null;
        }
        if (m.code === MSPCodes.MSP2_SET_MOTOR_OUTPUT_REORDERING) {
            gui_log(`Carte hors ligne : ${MOTOR_ORDER_REASON}`);
        }
        return encodeResponse(m.version, m.code, new Uint8Array(0), REFUSEES.has(m.code));
    }

    // Texte brut du CLI, lu comme le firmware (cli.c) : caractères hors ASCII imprimable ignorés, retour arrière compris.
    // Tab (complétion) : la ligne en cours est oubliée, le logiciel renvoie la ligne entière (rien n'a été réaffiché).
    octetCliBrut(o, passe, reponses) {
        if (o === TAB) {
            this.ligneBrute = [];
        } else if (o === 8 || o === 127) {
            this.ligneBrute.pop();
        } else if (o === CR || o === LF) {
            const texte = String.fromCharCode(...this.ligneBrute).trim();
            // « ? » demande aussi une complétion au firmware : « def? » deviendrait « defaults »
            const commentaire = texte.startsWith("#");
            const ligne = commentaire ? texte.replaceAll("?", "") : texte;
            const refus = ligne.includes("?")
                ? `###ERROR ${ligne} : refusée sur la carte simulée (« ? » n'est pas permis dans le CLI)`
                : refusCli(ligne);
            this.ligneBrute = [];
            if (refus) {
                const reponse = `${ligne}\r\n${refus}\r\n# `;
                reponses.push(Uint8Array.from(reponse, (c) => c.charCodeAt(0) & 0xff));
                return;
            }
            if (/^exit\b/i.test(ligne)) {
                this.quitterCli(reponses);
                return;
            }
            if (/^set\s+\w+\s*=/i.test(ligne)) {
                this.nonEnregistres++;
            }
            passe.push(...Array.from(ligne, (c) => c.charCodeAt(0)), o);
        } else if (o >= 32 && o <= 126) {
            this.ligneBrute.push(o);
        }
    }

    getConnectedDevice() {
        return this.connectionId ? { path: OFFLINE_PATH, displayName: "Carte hors ligne" } : null;
    }

    async getDevices() {
        return listBoards().length ? [{ path: OFFLINE_PATH, displayName: "Carte hors ligne" }] : [];
    }
}

export default OfflineBoardSerial;
