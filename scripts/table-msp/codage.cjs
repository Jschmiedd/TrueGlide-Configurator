// TrueGlide : codage d'un réglage du CLI dans une lecture MSP, déduit des valeurs essayées sur le firmware simulé.
// Rend des places : { l: lecture, o: octet, t: type, f?: forme } (nombre) ou { l, o, n: octets, m: masque, v: { texte: bits } }
// (liste) ; null si aucune forme connue n'explique toutes les valeurs.
const TYPES = [
    ["u8", 1, false],
    ["i8", 1, true],
    ["u16", 2, false],
    ["i16", 2, true],
    ["u32", 4, false],
];
const FORMES = {
    // valeur telle quelle
    "": (v) => v,
    // ancien champ de tension en dixièmes, arrondi (msp.c : (x + 5) / 10)
    dixieme: (v) => Math.floor((v + 5) / 10),
    // seuil de l'airmode : 1000 + 10 fois le pourcentage
    airmode: (v) => 1000 + 10 * v,
    // ancien champ trop petit : seulement les bits du bas
    bas: (v, n) => v % 2 ** (8 * n),
};

const lire = (b, o, n, signe) => (signe ? b.readIntLE(o, n) : b.readUIntLE(o, n));

// essais : [[valeur, { lecture: Buffer }]…], la valeur de départ comprise
function deduire(essais, liste) {
    const places = [];
    for (const lecture of Object.keys(essais[0][1])) {
        const depart = essais[0][1][lecture];
        const change = new Set();
        for (const [, lu] of essais) {
            const b = lu[lecture];
            if (b.length !== depart.length) {
                return null;
            }
            b.forEach((x, i) => x !== depart[i] && change.add(i));
        }
        while (change.size) {
            const o = Math.min(...change);
            const place = liste ? placeListe(essais, lecture, o, change) : placeNombre(essais, lecture, o);
            if (!place) {
                return null;
            }
            places.push(place.place);
            for (let i = o; i < o + place.octets; i++) {
                change.delete(i);
            }
        }
    }
    return places;
}

function placeNombre(essais, l, o) {
    for (const [f, forme, [t, n, signe]] of Object.entries(FORMES).flatMap(([f, forme]) =>
        // tronqué : la plus grande taille qui convient, une plus petite conviendrait toujours
        (f === "bas" ? TYPES.toReversed() : TYPES).map((type) => [f, forme, type]),
    )) {
        if (o + n > essais[0][1][l].length) {
            continue;
        }
        if (essais.every(([v, lu]) => lire(lu[l], o, n, signe) === forme(Number(v), n))) {
            return { place: { l, o, t, ...(f ? { f } : {}) }, octets: n };
        }
    }
    return null;
}

function placeListe(essais, l, o, change) {
    let n = 1;
    while (change.has(o + n) && n < 4) {
        n++;
    }
    let m = 0;
    const lus = essais.map(([v, lu]) => [v, lu[l].readUIntLE(o, n)]);
    for (const [, x] of lus) {
        m = (m | (x ^ lus[0][1])) >>> 0;
    }
    const v = Object.fromEntries(lus.map(([nom, x]) => [nom, (x & m) >>> 0]));
    return { place: { l, o, n, m, v }, octets: n };
}

module.exports = { deduire };
