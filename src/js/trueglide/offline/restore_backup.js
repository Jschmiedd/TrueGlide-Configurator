// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide (29/12/2026, défaut 12 et conditions a à f de l'audit) : après un envoi enregistré qui ne se relit pas
// comme prévu (configuration perdue, ou écarts), la sauvegarde faite juste avant l'envoi peut être remise
// automatiquement :
// a) seulement la sauvegarde de CET envoi (gardée en mémoire du logiciel, pas une copie du navigateur), lisible, et sur
//    la même carte (numéro unique, nom, cible, firmware) ;
// b) chaque ligne passe la liste fermée des réglages ; jamais mcu_id, signature, board_name, manufacturer_id ; une
//    seule ligne refusée et rien n'est proposé. Écart voulu : les réglages que seule la carte mesure (étalonnages,
//    compteurs) SONT renvoyés, nombres seulement : « defaults nosave » les efface, et ce sont les valeurs mesurées par
//    cette même carte, lues juste avant l'envoi (sans eux, l'accéléromètre ne serait plus étalonné) ;
// c) question à part, « Annuler » par défaut, « Hélices retirées », date de la sauvegarde ;
// d) arrêt à la première ligne refusée : la carte redémarre sans enregistrer ;
// e) après « save », « diff all » relu et comparé ligne par ligne : un écart, « Ne volez pas » ;
// f) « defaults nosave » n'est envoyé que par ce chemin (refusé partout ailleurs : cli_safety.js).
import { isSettingCommand } from "../cli_safety.js";
import { isPrintableCli } from "../api_guard";
import { cliRefused, isUsableDiff, listingRefused } from "../studio_tab.js";
import { compareDiffsByProfile, isBoardBackup, saveAndVerify } from "../write_guard.js";
import { send } from "../../../composables/useMspCliSession";
import { useFlightControllerStore } from "../../../stores/fc";
import { boardIdentity } from "./identity.js";

// lignes du « diff all » jamais renvoyées : commentaires, lot, remise aux défauts et enregistrement (faits ici),
// identité de la carte
const SKIPPED = /^(#|batch\s+(start|end)$|defaults(\s+nosave)?$|save$)/i;
const IDENTITY = /^(board_name|manufacturer_id|mcu_id|signature)\b/i;
// réglages mesurés par la carte (mêmes que cli_safety.js) : renvoyés tels que lus, nombres seulement
const MEASURED = /^set\s+(acc_calibration|mag_calibration|gyro_calibration\w*|stats_\w+)\s*=\s*(.*)$/i;
const NUMBERS = /^-?\d+(\s*,\s*-?\d+)*$/;

/**
 * Lignes à renvoyer, ou le refus. { ok: true, lines } ou { ok: false, line, reason }.
 */
export function restoreLines(backupLines) {
    if (!isUsableDiff(backupLines)) {
        return { ok: false, line: "", reason: "sauvegarde illisible" };
    }
    const lines = [];
    for (const raw of backupLines) {
        const line = String(raw).trim();
        if (!line || SKIPPED.test(line) || IDENTITY.test(line)) {
            continue;
        }
        const measured = line.match(MEASURED);
        if (measured) {
            if (!NUMBERS.test(measured[2].trim())) {
                return { ok: false, line, reason: "valeur mesurée illisible" };
            }
            lines.push(line);
            continue;
        }
        if (!isPrintableCli(line) || !isSettingCommand(line)) {
            return { ok: false, line, reason: "ligne hors de la liste des réglages" };
        }
        lines.push(line);
    }
    if (!lines.length) {
        return { ok: false, line: "", reason: "aucun réglage dans la sauvegarde" };
    }
    return { ok: true, lines };
}

const sameIdentity = (a, b) =>
    Boolean(a?.uid) && a.uid === b?.uid && a.nom === b.nom && a.cible === b.cible && a.firmware === b.firmware;

/**
 * La remise peut-elle être proposée ? backup : la sauvegarde de cet envoi ({ ok, lines, file, date, identity }) ;
 * connected : identité de la carte branchée. { ok: true, lines } ou { ok: false, reason }.
 */
export function restoreOffer(backup, connected) {
    if (!isBoardBackup(backup) || !backup.ok || !Array.isArray(backup.lines) || typeof backup.date !== "string") {
        return { ok: false, reason: "pas de sauvegarde contrôlée de cet envoi" };
    }
    if (!sameIdentity(backup.identity, connected)) {
        return { ok: false, reason: "ce n'est plus la même carte" };
    }
    const r = restoreLines(backup.lines);
    return r.ok ? r : { ok: false, reason: r.line ? `${r.reason} : « ${r.line} »` : r.reason };
}

/**
 * Remise de la sauvegarde sur la carte branchée. io : { send(commande) -> lignes, reboot(), save(lignes) ->
 * { ok, verified, after, error } }. Rend { ok: true } (relue identique), { ok: false, reason: "refus", line, reply }
 * (arrêt, la carte redémarre sans enregistrer), { ok: false, reason: "save", error }, { ok: false, reason: "nonRelue" }
 * ou { ok: false, reason: "ecart", lignes }.
 */
export async function restoreBackup(backup, connected, io) {
    const offer = restoreOffer(backup, connected);
    if (!offer.ok) {
        return { ok: false, reason: "impossible", reply: offer.reason };
    }
    const stop = (line, reply) => {
        io.reboot();
        return { ok: false, reason: "refus", line, reply };
    };
    // liaison perdue en cours de remise : la carte est peut-être aux réglages d'usine en mémoire (rien n'est
    // enregistré) ; le redémarrage ne peut pas être demandé : le pilote débranche batterie et USB (audit, point 5)
    const cut = (line, e) => {
        try {
            io.reboot();
        } catch {
            // liaison perdue
        }
        return { ok: false, reason: "coupure", line, reply: String(e?.message ?? e) };
    };
    let reply;
    try {
        reply = (await io.send("defaults nosave")).map(String);
    } catch (e) {
        return cut("defaults nosave", e);
    }
    // le firmware confirme « # resetting to defaults » (src/main/cli/cli.c, cliDefaults)
    if (cliRefused(reply, "defaults nosave") || !reply.some((l) => /resetting to defaults/i.test(l))) {
        return stop("defaults nosave", cliRefused(reply, "defaults nosave") ?? "pas de confirmation de la carte");
    }
    for (const line of offer.lines) {
        try {
            reply = (await io.send(line)).map(String);
        } catch (e) {
            return cut(line, e);
        }
        // serial, resource, mmix… : la carte relit la liste (refus sans mot d'erreur)
        const refused =
            cliRefused(reply, line) ?? (await listingRefused(line, (c) => io.send(c)).catch((e) => String(e)));
        if (refused) {
            return stop(line, refused);
        }
    }
    const saved = await io.save(backup.lines);
    if (!saved.ok) {
        // « save » refusé ou sans réponse : la carte redémarre (sans enregistrer de plus) ; incertain : elle a peut-être
        // enregistré la remise (audit, point 5)
        io.reboot();
        return { ok: false, reason: "save", uncertain: saved.uncertain !== false, error: saved.error };
    }
    if (!saved.verified || !isUsableDiff(saved.after)) {
        return { ok: false, reason: "nonRelue" };
    }
    // profil par profil (audit du 29/12, point 4)
    const diff = compareDiffsByProfile(backup.lines, saved.after);
    const lignes = [...diff.missing.map((l) => `- ${l}`), ...diff.added.map((l) => `+ ${l}`)];
    return lignes.length ? { ok: false, reason: "ecart", lignes } : { ok: true };
}

/** Identité de la carte branchée. */
export function connectedIdentity() {
    return boardIdentity(useFlightControllerStore().config ?? {});
}

/** Remise sur la carte branchée, par le CLI (MSP), « save » puis relecture comme après un envoi. */
export async function restoreOnBoard(backup) {
    const { reinitializeConnection } = await import("../../serial_backend");
    return restoreBackup(backup, connectedIdentity(), {
        send: (c) => send(c, { timeoutMs: 5000 }),
        reboot: () => reinitializeConnection(),
        // pas de relecture remise à plus tard : celle d'un envoi ne compare pas ligne par ligne (condition e)
        save: (lines) => saveAndVerify(lines, { file: backup.file, pending: false }),
    });
}

/** La remise n'est proposée qu'après un envoi enregistré qui ne se relit pas comme prévu (perdu ou écarts). */
export function restoreWanted(result) {
    return Boolean(result?.ok && (result.lost || result.mismatches?.length));
}

/**
 * Écran de remise (c) : question à part (askConfirm : « Annuler » par défaut, Échap = non), avec la date de la
 * sauvegarde et « Hélices retirées ». Rend { offered: false[, impossible] }, { offered: true, accepted: false } ou
 * { offered: true, accepted: true, result }.
 */
export async function offerRestore(
    sendResult,
    backup,
    { ask, msg, connected = connectedIdentity, restore = restoreOnBoard },
) {
    if (!restoreWanted(sendResult)) {
        return { offered: false };
    }
    const offer = restoreOffer(backup, connected());
    if (!offer.ok) {
        return { offered: false, impossible: offer.reason };
    }
    if (!(await ask(msg("tfOfflineRestoreAsk", [new Date(backup.date).toLocaleString(), backup.file])))) {
        return { offered: true, accepted: false };
    }
    return { offered: true, accepted: true, result: await restore(backup) };
}
