// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide (29/11/2026) : profils PID et rates en carte hors ligne. La récolte lit « dump all », qui contient les
// valeurs de chaque profil : le CLI hors ligne peut donc changer de profil (« profile N », « rateprofile N »), régler
// ce profil. TrueGlide (08/12/2026, essai BLACK HORNET V1) : à l'envoi, comme dans le CLI de la vraie carte, le dernier
// profil choisi de chaque sorte reste actif (un diff all collé finit par ses profils actifs : ils sont gardés).

// TrueGlide (02/12/2026) : profils batterie aussi (firmware TRUEGLIDE ; Betaflight n'en a pas)
const SWITCH = /^(profile|rateprofile|battery_profile)\s+(\d+)$/i;
// autre profil du dump all (OSD) : il ferme la section précédente, ses réglages ne sont d'aucun profil géré ici
const OTHER_PROFILE = /^(osd_profile)\s+\d+$/i;
const KIND_LABEL = { profile: "profil PID", rateprofile: "profil de rates", battery_profile: "profil batterie" };
// sans dump all récolté : 4 profils, comme le firmware (PID_PROFILE_COUNT, CONTROL_RATE_PROFILE_COUNT)
export const PROFILE_COUNT = 4;

// Profils actifs de la carte récoltée : ceux lus à la récolte, sinon la dernière ligne « profile N » / « rateprofile N » du diff all (« restore original
// profile selection »), sinon du dump all. null si la récolte ne les donne pas.
export function harvestedProfiles(rec) {
    // profils lus par MSP à la récolte (les mêmes que l'envoi contrôle sur la vraie carte)
    // profil batterie : lu à la récolte (firmware avec profils batterie), sinon absent
    if (Number.isInteger(rec?.carte?.profil) && Number.isInteger(rec?.carte?.profilRate)) {
        const out = { profile: rec.carte.profil, rateprofile: rec.carte.profilRate };
        if (Number.isInteger(rec.carte.profilBatterie)) {
            out.battery_profile = rec.carte.profilBatterie;
        }
        return out;
    }
    const found = {};
    for (const name of ["diff all", "dump all"]) {
        const lines = rec?.cli?.[name];
        if (!Array.isArray(lines)) {
            continue;
        }
        const last = {};
        for (const raw of lines) {
            const m = String(raw).trim().match(SWITCH);
            if (m) {
                last[m[1].toLowerCase()] = Number(m[2]);
            }
        }
        found.profile ??= last.profile;
        found.rateprofile ??= last.rateprofile;
        found.battery_profile ??= last.battery_profile;
    }
    if (found.battery_profile === undefined) {
        delete found.battery_profile;
    }
    return found.profile === undefined || found.rateprofile === undefined ? null : found;
}

// Profils où vont les prochains réglages : ceux de la récolte, puis chaque « profile N » gardé pour l'envoi.
export function currentProfiles(rec) {
    const current = harvestedProfiles(rec);
    if (!current) {
        return null;
    }
    for (const w of rec?.writes ?? []) {
        const m = String(w.cli ?? "")
            .trim()
            .match(SWITCH);
        if (m) {
            current[m[1].toLowerCase()] = Number(m[2]);
        }
    }
    return current;
}

// Réglages de chaque profil d'après le dump all récolté : { scope: { nom: "profile" | "rateprofile" },
// values: { "profile 3": { p_roll: "45" } } }.
export function profileSections(rec) {
    const scope = {};
    const values = {};
    let section = null;
    for (const raw of rec?.cli?.["dump all"] ?? []) {
        const line = String(raw).trim();
        const sw = line.match(SWITCH);
        if (sw) {
            section = `${sw[1].toLowerCase()} ${sw[2]}`;
            values[section] ??= {};
            continue;
        }
        if (OTHER_PROFILE.test(line)) {
            section = null;
            continue;
        }
        const set = line.match(/^set\s+(\w+)\s*=\s*(.*)$/i);
        if (set && section) {
            const name = set[1].toLowerCase();
            scope[name] = section.split(" ")[0];
            values[section][name] = set[2].trim();
        }
    }
    return { scope, values };
}

// Nombre de profils de la carte : sections du dump all récolté (4 dans Betaflight, plus si le firmware en a plus).
// Profils batterie : 0 si le dump all n'en a pas (Betaflight).
export function profileCount(rec, kind) {
    const numbers = Object.keys(profileSections(rec).values)
        .filter((k) => k.startsWith(`${kind} `))
        .map((k) => Number(k.split(" ")[1]));
    if (numbers.length) {
        return Math.max(...numbers) + 1;
    }
    return kind === "battery_profile" ? 0 : PROFILE_COUNT;
}

// Commande « profile N » / « rateprofile N » tapée hors ligne : { ok, reply } (reply : lignes du CLI).
export function profileSwitch(rec, command) {
    const m = String(command).trim().match(SWITCH);
    if (!m) {
        return null;
    }
    const kind = m[1].toLowerCase();
    const n = Number(m[2]);
    const active = harvestedProfiles(rec);
    if (!active || !Number.isInteger(active[kind])) {
        return {
            ok: false,
            reply: [`# ${command} : impossible hors ligne (profils actifs absents de la récolte : refaire la récolte)`],
        };
    }
    const count = profileCount(rec, kind);
    if (count === 0) {
        return { ok: false, reply: [`# ${command} : ce firmware n'a pas de profils batterie`] };
    }
    if (n >= count) {
        return { ok: false, reply: [`# ${command} : profil inexistant (0 à ${count - 1})`] };
    }
    return {
        ok: true,
        kind,
        reply: [
            `# ${kind} ${n}`,
            `# (carte hors ligne : les réglages suivants vont dans le ${KIND_LABEL[kind]} ${n} ; à l'envoi, le dernier profil choisi reste actif, comme sur la carte)`,
        ],
    };
}

// Le réglage « set nom = … » touche-t-il un profil autre que celui affiché par les onglets (profil actif récolté) ?
export function setOutsideActive(rec, name) {
    const kind = profileSections(rec).scope[String(name).toLowerCase()];
    if (!kind) {
        return false;
    }
    return currentProfiles(rec)?.[kind] !== harvestedProfiles(rec)?.[kind];
}

// « get nom » d'un réglage de profil, hors du profil actif : valeur du dump all récolté, puis les « set » gardés pour
// ce profil. null si ce n'est pas le cas (réponse habituelle).
export function profileGet(rec, command) {
    const m = String(command)
        .trim()
        .match(/^get\s+(\w+)$/i);
    if (!m) {
        return null;
    }
    const name = m[1].toLowerCase();
    const { scope, values } = profileSections(rec);
    const kind = scope[name];
    const current = currentProfiles(rec);
    if (!kind || !current || current[kind] === harvestedProfiles(rec)[kind]) {
        return null;
    }
    const section = `${kind} ${current[kind]}`;
    let value = values[section]?.[name];
    // réglages gardés pour ce profil, dans l'ordre
    const run = { ...harvestedProfiles(rec) };
    for (const w of rec.writes ?? []) {
        const c = String(w.cli ?? "").trim();
        const sw = c.match(SWITCH);
        if (sw) {
            run[sw[1].toLowerCase()] = Number(sw[2]);
            continue;
        }
        const set = c.match(/^set\s+(\w+)\s*=\s*(.*)$/i);
        if (set && set[1].toLowerCase() === name && run[kind] === current[kind]) {
            value = set[2].trim();
        }
    }
    if (value === undefined) {
        return null;
    }
    return [`${name} = ${value}`, `# (${KIND_LABEL[kind]} ${current[kind]}, d'après la récolte)`];
}

// Profils actifs de la vraie carte après l'envoi de ces écritures : la dernière sélection de chaque sorte, comme le CLI
// de la carte ({} si les écritures ne changent pas de profil).
export function finalProfiles(writes) {
    const out = {};
    for (const w of writes ?? []) {
        const m = String(typeof w === "string" ? w : (w?.cli ?? ""))
            .trim()
            .match(SWITCH);
        if (m) {
            out[m[1].toLowerCase()] = Number(m[2]);
        }
    }
    return out;
}

// TrueGlide (04/12/2026, essai TG-HL-PROFILS, défaut D1) : noms des réglages que la carte récoltée connaît (« set nom = »
// du dump all et du diff all récoltés). Vide si la récolte n'a pas de dump all.
export function knownSettings(rec) {
    const names = new Set();
    for (const key of ["dump all", "diff all"]) {
        for (const raw of rec?.cli?.[key] ?? []) {
            const m = String(raw)
                .trim()
                .match(/^set\s+(\w+)\s*=/i);
            if (m) {
                names.add(m[1].toLowerCase());
            }
        }
    }
    return names;
}

// Nom du réglage de « set … » (tel que tapé, même mal formé), sinon null.
export function setName(command) {
    const m = String(command ?? "")
        .trim()
        .match(/^set\s+([^\s=]+)/i);
    return m ? m[1].toLowerCase() : null;
}

// Première écriture « set » dont le nom n'existe pas sur la carte récoltée (faute de frappe…), sinon null. Noms comparés
// en minuscules (le CLI accepte « set ROLL_RC_RATE = 9 »). Sans dump all récolté (récolte incomplète), on ne peut pas
// contrôler : tout « set » est refusé (audit f0bde84).
export function unknownSettingWrite(rec, writes) {
    const known = knownSettings(rec);
    return (
        (writes ?? []).find((w) => {
            const name = setName(w.cli);
            return name !== null && !known.has(name);
        }) ?? null
    );
}
