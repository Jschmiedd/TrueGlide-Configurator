// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide (28/12/2026, audit du protocole hors ligne) : relecture des écritures d'onglet (MSP) après l'enregistrement.
// Avant l'envoi, les lectures que chaque écriture change sont lues sur la vraie carte ; les écritures y sont
// appliquées comme le fait la carte hors ligne (applyWrite, même règle que le firmware) : c'est la réponse attendue.
// Après « save » et la reconnexion, ces lectures sont refaites et comparées octet par octet. Lecture impossible, ou
// écriture sans lecture connue : « non relue », jamais « OK ».

import { dire } from "./textes.js";
import { applyWrite } from "./writes.js";
import { fromHex, hex, parametreRepete } from "./frames.js";
import { READS } from "./profile_harvest.js";

// Octets calculés par la carte au démarrage, pas enregistrés : ils changent d'eux-mêmes après « save »
const COMPUTED_AT_BOOT = { MSP_BLACKBOX_CONFIG: [3, 4, 5] };

// Réponse utilisable. Vide : seulement le nom du drone, que la carte rend vide quand il n'y en a pas.
const readable = (v, code, names) => typeof v === "string" && (v.length > 0 || code === names.MSP_NAME);

const PROFILE_SWITCH = /^(profile|rateprofile|battery_profile)\s+\d+$/i;

// Clés « code:paramètres » des lectures qu'une écriture change (celles que applyWrite consulte).
export function readKeysOf(code, payload, names, msp) {
    const touched = new Set();
    const tracked = new Proxy(structuredClone(msp ?? {}), {
        get(target, key) {
            if (typeof key === "string") {
                touched.add(key);
            }
            return target[key];
        },
    });
    applyWrite({ msp: tracked }, names, code, Uint8Array.from(payload));
    return [...touched].filter((k) => /^\d+:[0-9a-f]*$/.test(k));
}

// Préparation, avant toute écriture. writes : écritures dans l'ordre ; names : MSPCodes ; harvested : rec.msp (pour
// trouver les lectures) ; read(code, paramHex) -> hex | null : lecture sur la vraie carte.
// Rend { expected: { clé: hex }, unchecked: nombre d'écritures d'onglet sans relecture possible, total }.
// Plan, sans rien lire : pour chaque écriture d'onglet (dans l'ordre), { write, code, payload, keys, checkable }.
// checkable : la carte peut la relire (lecture connue). autreProfil : lecture d'un profil, quand l'envoi en change : relue
// au moment de l'écriture et après « save », mais pas prévisible avant (l'aperçu le dit).
export function planTabWrites(writes, names, harvested) {
    const switched = writes.some((w) => PROFILE_SWITCH.test(String(w.cli ?? "").trim()));
    const profileCodes = new Set(
        Object.values(READS)
            .flat()
            .map((n) => names[n])
            .filter((c) => c !== undefined),
    );
    return writes
        .filter((w) => w.cli === undefined)
        .map((w) => {
            const payload = fromHex(w.payload ?? "");
            const keys = readKeysOf(Number(w.code), payload, names, harvested);
            const autreProfil = switched && keys.some((k) => profileCodes.has(Number(k.split(":")[0])));
            return { write: w, code: Number(w.code), payload, keys, checkable: keys.length > 0, autreProfil };
        });
}

async function readKeys(keys, names, read) {
    const out = {};
    for (const k of keys) {
        const [code, param] = k.split(":");
        let v = null;
        try {
            v = await read(Number(code), param);
        } catch {
            v = null;
        }
        if (readable(v, Number(code), names)) {
            out[k] = v;
        }
    }
    return out;
}

// TrueGlide (28/12/2026, audit N5) : une écriture d'onglet contrôlée par la carte juste avant et juste après elle
// (les commandes du CLI envoyées avant ou après ne faussent plus la réponse attendue). send(write) l'écrit.
// Rend { ok: true, after } ou { ok: false, unreadable: true } (lecture impossible, rien écrit) ou
// { ok: false, mismatches } (écrite, pas prise telle quelle).
export async function writeAndCheck(p, names, read, send) {
    const before = await readKeys(p.keys, names, read);
    const fake = { msp: { ...before } };
    if (p.keys.some((k) => !(k in before)) || !applyWrite(fake, names, p.code, p.payload)) {
        return { ok: false, unreadable: true };
    }
    await send(p.write);
    const after = await readKeys(p.keys, names, read);
    const check = await checkTabReread(
        Object.fromEntries(p.keys.map((k) => [k, fake.msp[k]])),
        names,
        async (code, param) => after[`${code}:${param}`] ?? null,
    );
    if (check.mismatches.length || check.unchecked) {
        return { ok: false, mismatches: check.mismatches.length ? check.mismatches : [dire("tfHlNoReread")] };
    }
    return { ok: true, after };
}

// Lecture des clés, après toutes les écritures : la réponse attendue après « save ».
export async function readExpected(keys, names, read) {
    return readKeys(keys, names, read);
}

export async function prepareTabReread(writes, names, harvested, read) {
    const plan = planTabWrites(writes, names, harvested).map((p) => ({
        ...p,
        checkable: p.checkable && !p.autreProfil,
    }));
    const tab = plan;
    const before = {};
    for (const k of new Set(plan.filter((p) => p.checkable).flatMap((p) => p.keys))) {
        const [code, param] = k.split(":");
        let v = null;
        try {
            v = await read(Number(code), param);
        } catch {
            v = null;
        }
        if (readable(v, Number(code), names)) {
            before[k] = v;
        }
    }
    const fake = { msp: { ...before } };
    let unchecked = 0;
    const uncheckedCodes = [];
    for (const p of plan) {
        if (!p.checkable || p.keys.some((k) => !(k in before)) || !applyWrite(fake, names, p.code, p.payload)) {
            unchecked++;
            uncheckedCodes.push(p.code);
            p.checkable = false;
        }
    }
    const keys = new Set(plan.filter((p) => p.checkable).flatMap((p) => p.keys));
    const expected = Object.fromEntries([...keys].map((k) => [k, fake.msp[k]]));
    return { expected, before, unchecked, uncheckedCodes, total: tab.length };
}

// Feuilles d'un objet décodé : { « chemin.du.champ » : valeur }.
function leaves(o, prefix = "", out = {}) {
    if (o !== null && typeof o === "object") {
        for (const [k, v] of Object.entries(o)) {
            leaves(v, prefix ? `${prefix}.${k}` : k, out);
        }
    } else {
        out[prefix] = o;
    }
    return out;
}

// TrueGlide (28/12/2026, audit du protocole hors ligne) : ce que les écritures d'onglet changent, champ par champ,
// « nom : avant → après », avec les décodeurs du logiciel (decode(code, octets) -> état décodé, ou null). Une lecture
// que le logiciel ne sait pas décoder est montrée octet par octet.
export function describeTabChanges(plan, names, decode, max = 30) {
    const nameOf = (code) => Object.keys(names).find((n) => names[n] === code) ?? `MSP ${code}`;
    const lines = [];
    for (const [k, after] of Object.entries(plan.expected ?? {})) {
        const was = plan.before?.[k];
        if (was === undefined || was === after) {
            continue;
        }
        const code = Number(k.split(":")[0]);
        const label = nameOf(code);
        const a = decode(code, fromHex(was));
        const b = decode(code, fromHex(after));
        if (a && b) {
            const la = leaves(a);
            const lb = leaves(b);
            // pidsActive : copie de pids faite par le décodeur, le même réglage serait dit deux fois
            for (const path of Object.keys(lb).filter((x) => !x.startsWith("pidsActive."))) {
                if (la[path] !== lb[path]) {
                    lines.push(`${label} : ${path} ${la[path] ?? "?"} → ${lb[path]}`);
                }
            }
        } else {
            const x = fromHex(was);
            const y = fromHex(after);
            for (let i = 0; i < Math.max(x.length, y.length); i++) {
                if (x[i] !== y[i]) {
                    lines.push(`${label} : ${dire("tfHlByte", i)} ${x[i] ?? "-"} → ${y[i] ?? "-"}`);
                }
            }
        }
    }
    return lines.length > max ? [...lines.slice(0, max), dire("tfHlMore", lines.length - max)] : lines;
}

// Après « save » : chaque lecture attendue est refaite. Rend { checked, mismatches, unchecked } (en lectures).
export async function checkTabReread(expected, names, read) {
    const nameOf = (code) => Object.keys(names).find((n) => names[n] === code) ?? `MSP ${code}`;
    const out = { checked: 0, mismatches: [], unchecked: 0 };
    for (const [k, want] of Object.entries(expected)) {
        const [code, param] = k.split(":");
        let got = null;
        try {
            got = await read(Number(code), param);
        } catch {
            got = null;
        }
        if (!readable(got, Number(code), names)) {
            out.unchecked++;
            continue;
        }
        out.checked++;
        if (got !== want) {
            const a = fromHex(want);
            const b = fromHex(got);
            const computed = COMPUTED_AT_BOOT[nameOf(Number(code))] ?? [];
            const size = Math.max(a.length, b.length);
            let i = 0;
            while (i < size && (a[i] === b[i] || computed.includes(i))) {
                i++;
            }
            if (i === size) {
                continue;
            }
            out.mismatches.push(
                dire(
                    "tfHlByteSentRead",
                    `${nameOf(Number(code))}${param ? ` (${param})` : ""}`,
                    i,
                    a[i] ?? "-",
                    b[i] ?? "-",
                ),
            );
        }
    }
    return out;
}

// Lecture MSP sur la vraie carte, en hex (null si refusée ou sans réponse, « » si la carte répond vide). Réponse d'un
// autre numéro (une demande répétée sur une liaison lente a deux réponses, la 2e arrive à la lecture suivante) : relue.
const ESSAIS = 5;
export function mspReader(MSP) {
    return async (code, param) => {
        for (let i = 0; i < ESSAIS; i++) {
            const response = await MSP.promise(code, param ? fromHex(param) : undefined);
            const view = response?.data;
            if (!view || response.unsupported || response.crcError) {
                return null;
            }
            const octets = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
            const repete = param ? parametreRepete(code, octets) : null;
            if (repete === null || repete === param) {
                return hex(octets);
            }
        }
        return null;
    };
}
