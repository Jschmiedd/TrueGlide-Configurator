// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : carte simulée (vrai firmware dans le navigateur). Ce qui a changé entre la vraie carte récoltée et la
// carte simulée réglée hors ligne se lit en comparant leurs « dump all » : chaque ligne de la carte simulée qui n'est
// pas dans la vraie carte est une commande à envoyer, dans l'ordre du dump, précédée du profil où elle s'applique.

import { cleReglage, estProfil, identites } from "./lignes.js";

// lignes jamais envoyées : identité de la puce et de la carte, commandes d'enchaînement, et ce que seule la vraie
// carte peut mesurer (étalonnages des capteurs, compteurs de vol) : la carte simulée ne doit jamais l'écraser
// TrueGlide (audit du lot 4 de b6528127, P1) : l'ordre des moteurs non plus (jamais préparé hors ligne : les moteurs ne
// tournent pas), même s'il a changé sur la carte simulée
const IGNOREES =
    /^(mcu_id|signature|board_name|manufacturer_id|batch|defaults|save|dump|diff|version)\b|^set (acc_calibration|mag_calibration|gyro_calibration\w*|stats_\w+|motor_output_reordering) =/;
// sélection d'un profil (le dump les écrit avant les réglages de ce profil)
const PROFIL = /^(profile|rateprofile|battery_profile|osd_profile)\s+\d+$/;

// Lignes d'un « dump all » ou « diff all » : sans commentaires, sans lignes vides ni invite du CLI.
export function dumpLines(text) {
    return String(text ?? "")
        .replace(/\r/g, "")
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#") && l !== "#");
}

// Chaque ligne avec le profil où elle s'applique (le dernier profil choisi avant elle) : { line, context }.
function withContext(lines) {
    const out = [];
    let current = "";
    for (const line of lines) {
        if (PROFIL.test(line)) {
            current = line;
            continue;
        }
        out.push({ line, context: line.startsWith("set ") ? current : "" });
    }
    return out;
}

// Profil choisi à la fin du dump pour chaque sorte (profil actif de la carte) : { profile: "profile 3", … }.
function finalSelection(lines) {
    const selection = {};
    for (const line of lines) {
        if (PROFIL.test(line)) {
            selection[line.split(/\s+/)[0]] = line;
        }
    }
    return selection;
}

// Bande VTX ajoutée mais pas remplie : « vtxtable bands N » suffit à la créer vide. Le CLI refuse la ligne d'une bande sans
// nom, l'envoi entier s'arrêterait. Une bande qui existait et a été vidée reste dans la liste : la carte la refusera, et
// le pilote le saura (« À corriger »).
function bandeVide(line, realLines) {
    const m = /^vtxtable band (\d+)\s+(?:CUSTOM|FACTORY)$/.exec(line);
    return Boolean(m) && !realLines.some((l) => l.startsWith(`vtxtable band ${m[1]} `));
}

// Commandes qui font passer la vraie carte de `realDump` à `simDump` (textes des « dump all »).
export function dumpDelta(realDump, simDump) {
    const realLines = dumpLines(realDump);
    const simLines = dumpLines(simDump);
    const real = new Set(withContext(realLines).map((e) => `${e.context}\n${e.line}`));
    const commands = [];
    const active = {};
    for (const { line, context } of withContext(simLines)) {
        if (IGNOREES.test(line) || real.has(`${context}\n${line}`) || bandeVide(line, realLines)) {
            continue;
        }
        // le profil de ce réglage d'abord, s'il n'est pas déjà choisi
        if (context) {
            const kind = context.split(/\s+/)[0];
            if (active[kind] !== context) {
                commands.push(context);
                active[kind] = context;
            }
        }
        commands.push(line);
    }
    // fonctions (feature) coupées : le « dump all » liste toutes les fonctions coupées (« feature -X ») puis les
    // fonctions en marche (« feature X ») ; une fonction en marche sur la vraie carte et plus sur la carte simulée
    // n'apparaît donc pas ci-dessus
    const simSet = new Set(simLines);
    for (const line of realLines) {
        const m = /^feature\s+([A-Z0-9_]+)$/.exec(line);
        if (m && !simSet.has(line)) {
            commands.push(`feature -${m[1]}`);
        }
    }
    // profils actifs à la fin : ceux de la carte simulée (rétablis, ou changés hors ligne)
    const realFinal = finalSelection(realLines);
    for (const [kind, sel] of Object.entries(finalSelection(simLines))) {
        if (active[kind] ? active[kind] !== sel : realFinal[kind] !== sel) {
            commands.push(sel);
        }
    }
    return commands;
}

/** Profils actifs à la fin d'un dump : { profile: 0, rateprofile: 0, … }. */
export function profilsActifs(dump) {
    const actifs = finalSelection(dumpLines(dump));
    return Object.fromEntries(Object.entries(actifs).map(([genre, l]) => [genre, Number(l.split(/\s+/)[1])]));
}

/**
 * « dump all » de la vraie carte après l'envoi : celui de la carte simulée, sauf les commandes pas envoyées (exclues, leurs
 * identités : lignes.js), dont le réglage garde ses lignes d'avant.
 */
export function dumpApresEnvoi(avant, apres, exclues) {
    if (!exclues.length) {
        return apres;
    }
    const avantLignes = dumpLines(avant);
    const cles = (lignes) => identites(lignes).map((id, n) => `${id.split("|")[0]}|${cleReglage(lignes[n])}`);
    const anciennes = new Map();
    for (const [n, cle] of cles(avantLignes).entries()) {
        anciennes.set(cle, [...(anciennes.get(cle) ?? []), avantLignes[n]]);
    }
    const pasEnvoyees = new Set(exclues);
    const profilsGardes = new Map(
        Object.entries(finalSelection(avantLignes)).filter(([genre]) =>
            exclues.some((id) => estProfil(id.slice(1)) && id.slice(1).startsWith(`${genre} `)),
        ),
    );
    const lignes = dumpLines(apres);
    const ids = identites(lignes);
    const cle = cles(lignes);
    const aRemettre = new Set(cle.filter((_, n) => !estProfil(lignes[n]) && pasEnvoyees.has(ids[n])));
    // fonction coupée (« feature -GPS ») : le dump simulé n'a que la ligne « feature -GPS », déjà dans l'ancien
    const out = [];
    for (const [n, l] of lignes.entries()) {
        if (!aRemettre.has(cle[n])) {
            out.push(l);
        } else if (cle.indexOf(cle[n]) === n) {
            out.push(...(anciennes.get(cle[n]) ?? []));
        }
    }
    for (const [genre, l] of profilsGardes) {
        const at = out.findLastIndex((x) => x.startsWith(`${genre} `));
        if (at >= 0) {
            out[at] = l;
        }
    }
    return out.join("\n");
}
