// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : onglet Studio. Il affiche TrueGlide Studio, livré avec le logiciel (dossier studio/, copié depuis le
// dépôt du firmware par scripts/sync-trueglide-studio.mjs), qui prépare un drone sans la carte. Carte branchée :
//  - « Lire la configuration de la carte » lit son « diff all » par le CLI sur MSP et le donne à Studio ;
//  - Studio peut demander l'envoi d'un bloc de commandes : après confirmation, elles partent une par une ; à la
//    première refusée, rien n'est enregistré (la carte redémarre sans sauvegarder) ; sinon « save ».
// Avec la carte hors ligne, Studio n'envoie rien : on règle alors avec les onglets du logiciel.

// Page de Studio livrée avec le logiciel, à côté de index.html
export function studioTabUrl(base = globalThis.location?.href ?? "http://localhost/") {
    return new URL("studio/index.html", base).href;
}

export function studioOrigin(base = globalThis.location?.href ?? "http://localhost/") {
    return new URL(base).origin;
}

// Message venant de Studio : { source: "trueglide-studio", event: "ready" } ou
// { source: "trueglide-studio", command: "envoyer", id, texte }. Rend le message, ou null pour un message étranger.
export function readStudioMessage(event, origin = studioOrigin()) {
    if (!event || event.origin !== origin || !event.data || event.data.source !== "trueglide-studio") {
        return null;
    }
    const d = event.data;
    if (d.command === "envoyer") {
        return typeof d.texte === "string" ? { command: "envoyer", id: String(d.id ?? ""), texte: d.texte } : null;
    }
    return typeof d.event === "string" ? { event: d.event } : null;
}

// Message qui donne à Studio la configuration lue sur la carte (lignes renvoyées par « diff all »).
export function configurationMessage(lines) {
    const texte = (Array.isArray(lines) ? lines : []).map((line) => String(line).replace(/\r$/, "")).join("\n");
    return { source: "trueglide-configurator", command: "configuration", texte };
}

// État de la connexion, pour que Studio montre ou cache son bouton d'envoi.
export function stateMessage({ connected, offline, board }) {
    return {
        source: "trueglide-configurator",
        command: "etat",
        connecte: !!connected,
        horsLigne: !!offline,
        carte: board ?? "",
    };
}

export function resultMessage(id, ok, message) {
    return { source: "trueglide-configurator", command: "resultat", id, ok: !!ok, message: String(message ?? "") };
}

// Une réponse de « diff all » utilisable : au moins une ligne de réglage, sans erreur du CLI.
export function isUsableDiff(lines) {
    if (!Array.isArray(lines) || lines.some((line) => String(line).startsWith("###ERROR"))) {
        return false;
    }
    return lines.some((line) => /^\s*(set|board_name|serial|resource|feature)\s/.test(String(line)));
}

// Commandes à envoyer : sans commentaires ni lignes vides, jamais « save », « exit » ni « defaults » (l'enregistrement
// est fait à la fin, l'effacement jamais).
export function commandsToSend(texte) {
    return String(texte ?? "")
        .replace(/\r/g, "")
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#") && !/^(save|exit|defaults)\b/i.test(l));
}

// Réponse du CLI qui refuse la commande (mêmes contrôles que l'onglet Protections).
// TrueGlide (28/12/2026) : pour un « set nom = valeur », la carte doit aussi confirmer « nom set to … » (cliSet du
// firmware) ; sans cette ligne, la commande compte comme refusée (avant : seuls quelques mots d'erreur étaient cherchés).
export function cliRefused(lines, command = "") {
    const all = lines ?? [];
    const error = all.find((l) => /^###ERROR/.test(l) || /Invalid|out of range|Unknown command/i.test(l));
    if (error) {
        return error;
    }
    const set = String(command)
        .trim()
        .match(/^set\s+(\w+)\s*=/i);
    if (set && !all.some((l) => String(l).trim().toLowerCase().startsWith(`${set[1].toLowerCase()} set to `))) {
        return `pas de confirmation « ${set[1]} set to … » de la carte`;
    }
    return echoRefused(
        all.map((l) => String(l).trim()),
        String(command).trim(),
    );
}

// TrueGlide (28/12/2026, audit du protocole hors ligne) : commandes que le firmware peut refuser SANS « ###ERROR »
// (src/main/cli/cli.c) : une réponse précise est exigée.
// - profile / rateprofile / battery_profile N : la carte répond « profile N ».
// - feature X / -X : « Enabled X », « AlreadyEnabled X », « Disabled X », « AlreadyDisabled X » ; « Unavailable X »
//   (fonction absente du firmware) est un refus sans « ###ERROR ».
// - aux : avec de mauvais arguments, la carte EFFACE la ligne et répond la ligne effacée : la réponse doit être la
//   commande envoyée.
// - map : la carte répond « map » et l'ordre en place.
function echoRefused(lines, command) {
    const words = command.split(/\s+/);
    const head = words[0].toLowerCase();
    const has = (test) => lines.some(test);
    if (/^(profile|rateprofile|battery_profile)$/.test(head) && words.length === 2) {
        return has((l) => l.toLowerCase() === `${head} ${Number(words[1])}`)
            ? null
            : `pas de confirmation « ${head} ${words[1]} » de la carte`;
    }
    if (head === "feature" && words.length === 2) {
        const remove = words[1].startsWith("-");
        const name = words[1].replace(/^-/, "").toLowerCase();
        const ok = remove ? /^(Already)?Disabled\s+\S+$/i : /^(Already)?Enabled\s+\S+$/i;
        return has((l) => ok.test(l) && l.split(/\s+/)[1].toLowerCase().startsWith(name))
            ? null
            : `pas de confirmation de la carte pour « ${command} » (fonction absente de ce firmware ?)`;
    }
    if (head === "aux" && words.length > 1) {
        const sent = words.map((w) => (/^-?\d+$/.test(w) ? String(Number(w)) : w.toLowerCase())).join(" ");
        return has((l) => l.toLowerCase().replace(/\s+/g, " ") === sent)
            ? null
            : `la carte n'a pas pris « ${command} » tel quel (ligne effacée ou modifiée)`;
    }
    if (head === "map" && words.length === 2) {
        return has((l) => l.toLowerCase() === `map ${words[1].toLowerCase()}`)
            ? null
            : `pas de confirmation « map ${words[1]} » de la carte`;
    }
    return null;
}

// TrueGlide (29/12/2026, défaut 6) : commandes que le firmware ne confirme pas par une réponse précise (serial,
// resource, rxfail, rxrange, adjrange, mmix, smix, servo, led, color, mode_color, vtx, vtxtable, timer, dma…) : après
// l'envoi, la liste de cette commande est relue (la commande seule) et la ligne envoyée doit y être telle quelle
// (nombres comparés en valeur : « 1.000 » = « 1 »). Beeper et beacon : le nom doit être dans « Disabled: » (-NOM) ou
// pas (NOM). Commande sans contrôle connu : refusée. Rend le texte du problème, ou null.
const CONFIRMED_BY_REPLY = new Set([
    "set",
    "profile",
    "rateprofile",
    "battery_profile",
    // « osd_profile » retiré (audit du 29/12, point 7) : sa réponse n'est pas contrôlée par echoRefused ; sans contrôle
    // connu, il est refusé (listingRefused)
    "feature",
    "aux",
    "map",
]);
const LISTED = new Set([
    "serial",
    "resource",
    "rxfail",
    "rxrange",
    "adjrange",
    "mmix",
    "smix",
    "servo",
    "led",
    "color",
    "mode_color",
    "vtx",
    "vtxtable",
    "timer",
    "dma",
]);

// (contre-audit de b6528127, D7) vrai si listingRefused sait contrôler cette commande après l'envoi. Hors ligne, une
// commande sans contrôle (name, osd_profile, waypoint…) est refusée dès la préparation, pas seulement à l'envoi.
export function hasSendCheck(command) {
    const text = String(command).trim();
    const head = text.split(/\s+/)[0].toLowerCase();
    return (
        CONFIRMED_BY_REPLY.has(head) ||
        LISTED.has(head) ||
        ["beeper", "beacon", "mixer"].includes(head) ||
        /^batch\s+(start|end)$/i.test(text)
    );
}

function sameTokens(a, b) {
    const ta = a.trim().split(/\s+/);
    const tb = b.trim().split(/\s+/);
    if (ta.length !== tb.length) {
        return false;
    }
    return ta.every((x, i) => {
        const y = tb[i];
        const nx = Number(x);
        const ny = Number(y);
        if (x !== "" && y !== "" && !Number.isNaN(nx) && !Number.isNaN(ny)) {
            return nx === ny;
        }
        return x.toLowerCase() === y.toLowerCase();
    });
}

export async function listingRefused(command, sendFn) {
    const text = String(command).trim();
    const head = text.split(/\s+/)[0].toLowerCase();
    if (CONFIRMED_BY_REPLY.has(head) || /^batch\s+(start|end)$/i.test(text)) {
        return null;
    }
    let lines;
    try {
        if (head === "beeper" || head === "beacon") {
            lines = (await sendFn(head)).map((l) => String(l).trim());
            const disabled = lines.find((l) => /^Disabled:/i.test(l));
            if (!disabled) {
                return `pas de relecture de « ${head} » sur la carte`;
            }
            const name = text.split(/\s+/)[1] ?? "";
            const off = name.startsWith("-");
            const listed = disabled
                .replace(/^Disabled:/i, " ")
                .split(/\s+/)
                .some((w) => w.toLowerCase() === name.replace(/^-/, "").toLowerCase());
            return off === listed ? null : `« ${text} » pas en place après relecture`;
        }
        if (head === "mixer") {
            lines = (await sendFn("mixer")).map((l) => String(l).trim());
            const want = (text.split(/\s+/)[1] ?? "").toLowerCase();
            return lines.some((l) => l.toLowerCase() === `mixer: ${want}`)
                ? null
                : `« ${text} » pas en place après relecture`;
        }
        if (!LISTED.has(head)) {
            return `« ${head} » : pas de contrôle connu de la réponse de la carte, refusé`;
        }
        lines = (await sendFn(head)).map((l) => String(l).trim());
    } catch (e) {
        return `relecture de « ${head} » impossible (${e?.message ?? e})`;
    }
    // « resource NOM N none » : la ressource n'est plus listée
    const none = text.match(/^resource\s+(\w+)\s+(\d+)\s+none$/i);
    if (none) {
        const still = lines.some((l) => new RegExp(`^resource\\s+${none[1]}\\s+${none[2]}\\s+(?!none)`, "i").test(l));
        return still ? `« ${text} » pas en place après relecture` : null;
    }
    return lines.some((l) => sameTokens(l, text)) ? null : `« ${text} » pas en place après relecture`;
}
