// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : commandes du CLI qui ne sont pas des « set » (feature, aux, serial, led…) et réponses MSP des onglets : les
// mêmes réglages sous deux formes. Pour chaque famille :
//  - lectures : les réponses MSP qui la montrent (la première est obligatoire) ;
//  - lignes(b, recoltees) : ses lignes du « dump all » d'après ces réponses ;
//  - appliquer(mots, b, lignes) : change ces réponses comme le firmware (src/main/cli/cli.c) ; false s'il refuse ; les
//    nouvelles lignes de la famille quand les réponses ne montrent pas tout.
// b : { NOM_DE_LECTURE: Uint8Array }. Contrôlé contre le firmware simulé par scripts/table-msp/controler.cjs.

const FONCTIONS = {
    RX_PPM: 0,
    RX_UDP: 1,
    INFLIGHT_ACC_CAL: 2,
    RX_SERIAL: 3,
    MOTOR_STOP: 4,
    SERVO_TILT: 5,
    SOFTSERIAL: 6,
    GPS: 7,
    OPTICALFLOW: 8,
    RANGEFINDER: 9,
    TELEMETRY: 10,
    "3D": 12,
    RX_PARALLEL_PWM: 13,
    RX_MSP: 14,
    RSSI_ADC: 15,
    LED_STRIP: 16,
    DISPLAY: 17,
    OSD: 18,
    CHANNEL_FORWARDING: 20,
    TRANSPONDER: 21,
    AIRMODE: 22,
    RX_SPI: 25,
    ESC_SENSOR: 27,
    ANTI_GRAVITY: 28,
};
export const nomsDesFonctions = (masque) =>
    Object.keys(FONCTIONS).filter((n) => Math.floor(masque / 2 ** FONCTIONS[n]) % 2);
// bit = place dans beeperMode_e, moins un (src/main/io/beeper.h)
const BIPS = [
    "GYRO_CALIBRATED",
    "RX_LOST",
    "RX_LOST_LANDING",
    "DISARMING",
    "ARMING",
    "ARMING_GPS_FIX",
    "BAT_CRIT_LOW",
    "BAT_LOW",
    "GPS_STATUS",
    "RX_SET",
    "ACC_CALIBRATION",
    "ACC_CALIBRATION_FAIL",
    "READY_BEEP",
    "MULTI_BEEPS",
    "DISARM_REPEAT",
    "ARMED",
    "SYSTEM_INIT",
    "ON_USB",
    "BLACKBOX_ERASE",
    "CRASHFLIP",
    "CAM_CONNECTION_OPEN",
    "CAM_CONNECTION_CLOSE",
    "ARMING_GPS_NO_FIX",
];
const VITESSES = [
    0, 9600, 19200, 38400, 57600, 115200, 230400, 250000, 400000, 460800, 500000, 921600, 1000000, 1500000, 2000000,
    2470000,
];
const MELANGEURS = [
    "TRI",
    "QUADP",
    "QUADX",
    "BI",
    "GIMBAL",
    "Y6",
    "HEX6",
    "FLYING_WING",
    "Y4",
    "HEX6X",
    "OCTOX8",
    "OCTOFLATP",
    "OCTOFLATX",
    "AIRPLANE",
    "HELI_120_CCPM",
    "HELI_90_DEG",
    "VTAIL4",
    "HEX6H",
    "PPM_TO_SERVO",
    "DUALCOPTER",
    "SINGLECOPTER",
    "ATAIL4",
    "CUSTOM",
    "CUSTOMAIRPLANE",
    "CUSTOMTRI",
    "QUADX1234",
    "OCTOX8P",
];
const VOIES = "AERT12345678";
const LED_SENS = "NESWUD";
const LED_FONCTIONS = "CFALSGRPEU";
const LED_AJOUTS = "TYOBVIW";
const PWM_MIN = 900;
const PAS = 25;
const VOIES_AUX = 14;
export const BANDES_VTX = 8;
const NOM_BANDE = 8;
export const PUISSANCES_VTX = 8;
const NOM_PUISSANCE = 3;
// MSP_VTX_CONFIG : nombre de bandes, de canaux et de puissances de la table
const VTX_BANDES = 12;
const VTX_CANAUX = 13;
const VTX_PUISSANCES = 14;

const u16 = (b, i) => b[i] | (b[i + 1] << 8);
const i16 = (b, i) => (u16(b, i) << 16) >> 16;
const i8 = (x) => (x << 24) >> 24;
const u32 = (b, i) => (u16(b, i) | (u16(b, i + 2) << 16)) >>> 0;
const put16 = (b, i, v) => b.set([v & 255, (v >> 8) & 255], i);
const put32 = (b, i, v) => b.set([v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255], i);
const entier = (t) => (/^-?\d+$/.test(t ?? "") ? Number(t) : NaN);
const dans = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const pas = (v) => Math.trunc((Math.min(2100, Math.max(PWM_MIN, v)) - PWM_MIN) / PAS);
const valeur = (p) => PWM_MIN + PAS * p;
const suite = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const compact = (l) => String(l).trim().replace(/\s+/g, " ");

const boites = (b) => new Set(suite(b.MSP_MODE_RANGES.length / 4, (i) => b.MSP_MODE_RANGES[4 * i]));

function bips(mot, octet, recoltees) {
    const noms = recoltees.map((l) => l.split(" ")[1]?.replace(/^-/, ""));
    return {
        lectures: ["MSP_BEEPER_CONFIG"],
        lignes: (b) =>
            noms.map((n) => `${mot} ${(u32(b.MSP_BEEPER_CONFIG, octet) >>> BIPS.indexOf(n)) & 1 ? "-" : ""}${n}`),
        appliquer([texte], b) {
            const coupe = texte?.startsWith("-");
            const nom = texte?.replace(/^-/, "").toUpperCase();
            const vises = nom === "ALL" ? noms : noms.filter((n) => n === nom);
            if (!vises.length) {
                return false;
            }
            let m = u32(b.MSP_BEEPER_CONFIG, octet);
            for (const n of vises) {
                const bit = 2 ** BIPS.indexOf(n);
                m = coupe ? (m | bit) >>> 0 : (m & ~bit) >>> 0;
            }
            put32(b.MSP_BEEPER_CONFIG, octet, m);
            return true;
        },
    };
}

// taille d'une plage de MSP_ADJUSTMENT_RANGES : 10 octets depuis l'API 1.48, 6 avant
const taillePlage = (b, recoltees) => b.MSP_ADJUSTMENT_RANGES.length / recoltees.length;

// bande et puissance effacées, comme vtxTableConfigClearBand et vtxTableConfigClearPowerLabels (src/main/drivers/vtx_table.c)
function bandeVide(n, canaux) {
    const x = new Uint8Array(NOM_BANDE + 5 + 2 * canaux);
    x.set([n, NOM_BANDE]);
    ecrireTexte(x, 2, NOM_BANDE, `BAND${n}`);
    x[NOM_BANDE + 2] = 48 + n;
    x[NOM_BANDE + 4] = canaux;
    return x;
}
function puissanceVide(n) {
    const x = Uint8Array.from([n, 0, 0, NOM_PUISSANCE, 0, 0, 0]);
    ecrireTexte(x, 4, NOM_PUISSANCE, `LV${n - 1}`);
    return x;
}
export const bande = (n) => `MSP_VTXTABLE_BAND:0${n}`;
export const puissance = (n) => `MSP_VTXTABLE_POWERLEVEL:0${n}`;
const lettres = (b, i, n) => String.fromCharCode(...b.slice(i, i + n)).replace(/[\0 ]+$/, "");
export const ecrireTexte = (b, i, n, t) =>
    b.set(
        suite(n, (k) => t.charCodeAt(k) || 32),
        i,
    );

// Table VTX : les bandes et puissances au-delà du nombre annoncé sont effacées.
export function vtxRedimensionner(b, bandes, canaux, puissances) {
    const c = b.MSP_VTX_CONFIG;
    const avant = [c[VTX_BANDES], c[VTX_CANAUX], c[VTX_PUISSANCES]];
    for (let n = 1; n <= BANDES_VTX; n++) {
        const vieille = b[bande(n)];
        if (!vieille || n > bandes || n > avant[0]) {
            b[bande(n)] = bandeVide(n, canaux);
        } else if (canaux !== avant[1]) {
            const neuve = bandeVide(n, canaux);
            neuve.set(vieille.slice(0, NOM_BANDE + 4));
            neuve[NOM_BANDE + 4] = canaux;
            neuve.set(vieille.slice(NOM_BANDE + 5, NOM_BANDE + 5 + 2 * Math.min(canaux, avant[1])), NOM_BANDE + 5);
            b[bande(n)] = neuve;
        }
    }
    for (let n = 1; n <= PUISSANCES_VTX; n++) {
        if (!b[puissance(n)] || n > puissances || n > avant[2]) {
            b[puissance(n)] = puissanceVide(n);
        }
    }
    c.set([bandes, canaux, puissances], VTX_BANDES);
}

const vtxtable = {
    lectures: [
        "MSP_VTX_CONFIG",
        ...suite(BANDES_VTX, (i) => bande(i + 1)),
        ...suite(PUISSANCES_VTX, (i) => puissance(i + 1)),
    ],
    // seulement celles que la table annonce
    necessaires: (b) => [
        ...suite(b.MSP_VTX_CONFIG[VTX_BANDES] ?? 0, (i) => bande(i + 1)),
        ...suite(b.MSP_VTX_CONFIG[VTX_PUISSANCES] ?? 0, (i) => puissance(i + 1)),
    ],
    lignes(b) {
        const c = b.MSP_VTX_CONFIG;
        const niveaux = suite(c[VTX_PUISSANCES], (i) => b[puissance(i + 1)]);
        return [
            `vtxtable bands ${c[VTX_BANDES]}`,
            `vtxtable channels ${c[VTX_CANAUX]}`,
            ...suite(c[VTX_BANDES], (i) => {
                const x = b[bande(i + 1)];
                const f = suite(c[VTX_CANAUX], (k) => u16(x, NOM_BANDE + 5 + 2 * k));
                return `vtxtable band ${i + 1} ${lettres(x, 2, NOM_BANDE)} ${lettres(x, NOM_BANDE + 2, 1)} ${x[NOM_BANDE + 3] ? "FACTORY" : "CUSTOM"} ${f.join(" ")}`;
            }),
            `vtxtable powerlevels ${c[VTX_PUISSANCES]}`,
            `vtxtable powervalues ${niveaux.map((x) => u16(x, 1)).join(" ")}`,
            `vtxtable powerlabels ${niveaux.map((x) => lettres(x, 4, NOM_PUISSANCE)).join(" ")}`,
        ];
    },
    appliquer([quoi, ...args], b) {
        const c = b.MSP_VTX_CONFIG;
        const [bandes, canaux, puissances] = c.slice(VTX_BANDES, VTX_BANDES + 3);
        const n = entier(args[0]);
        const sorte = quoi?.toLowerCase();
        if (sorte === "bands" || sorte === "channels" || sorte === "powerlevels") {
            if (!dans(n, 0, 8)) {
                return false;
            }
            vtxRedimensionner(
                b,
                sorte === "bands" ? n : bandes,
                sorte === "channels" ? n : canaux,
                sorte === "powerlevels" ? n : puissances,
            );
            return true;
        }
        if (sorte === "band") {
            const [, nom, lettre, ...reste] = args;
            const usine = /^(factory|custom)$/i.test(reste[0] ?? "")
                ? reste.shift().toLowerCase() === "factory"
                : false;
            const f = reste.map(entier);
            if (!dans(n, 1, bandes) || !nom || !lettre || f.length !== canaux || f.some((x) => !dans(x, 0, 65535))) {
                return false;
            }
            const x = bandeVide(n, canaux);
            ecrireTexte(x, 2, NOM_BANDE, nom.toUpperCase());
            x[NOM_BANDE + 2] = lettre.toUpperCase().charCodeAt(0);
            x[NOM_BANDE + 3] = usine ? 1 : 0;
            f.forEach((v, k) => put16(x, NOM_BANDE + 5 + 2 * k, v));
            b[bande(n)] = x;
            return true;
        }
        if ((sorte !== "powervalues" && sorte !== "powerlabels") || args.length !== puissances) {
            return false;
        }
        if (sorte === "powervalues" && !args.every((a) => dans(entier(a), 0, 65535))) {
            return false;
        }
        args.forEach((a, i) => {
            const x = (b[puissance(i + 1)] = Uint8Array.from(b[puissance(i + 1)] ?? puissanceVide(i + 1)));
            if (sorte === "powervalues") {
                put16(x, 1, Number(a));
            } else {
                ecrireTexte(x, 4, NOM_PUISSANCE, a.toUpperCase());
            }
        });
        return true;
    },
};

const SERVO = 12;
const REGLE = 7;
// INPUT_SOURCE_COUNT (src/main/flight/servos.h)
const ENTREES_SERVO = 14;

const FAMILLES = {
    feature: (recoltees) => {
        const noms = [...new Set(recoltees.map((l) => l.split(" ")[1]?.replace(/^-/, "")))];
        return {
            lectures: ["MSP_FEATURE_CONFIG"],
            lignes: (b) => [
                ...noms.map((n) => `feature -${n}`),
                ...noms
                    .filter((n) => nomsDesFonctions(u32(b.MSP_FEATURE_CONFIG, 0)).includes(n))
                    .map((n) => `feature ${n}`),
            ],
            appliquer([texte], b) {
                const coupe = texte?.startsWith("-");
                const debut = texte?.replace(/^-/, "").toUpperCase();
                // comme le firmware : un début de nom suffit
                const nom = debut && noms.find((n) => n.startsWith(debut));
                if (!nom || !(nom in FONCTIONS)) {
                    return false;
                }
                const bit = 2 ** FONCTIONS[nom];
                const m = u32(b.MSP_FEATURE_CONFIG, 0);
                put32(b.MSP_FEATURE_CONFIG, 0, coupe ? (m & ~bit) >>> 0 : (m | bit) >>> 0);
                return true;
            },
        };
    },
    beeper: (recoltees) => bips("beeper", 0, recoltees),
    beacon: (recoltees) => bips("beacon", 5, recoltees),
    aux: () => ({
        lectures: ["MSP_MODE_RANGES", "MSP_MODE_RANGES_EXTRA"],
        lignes: (b) =>
            suite(b.MSP_MODE_RANGES.length / 4, (i) => {
                const [mode, voie, a, z] = b.MSP_MODE_RANGES.slice(4 * i, 4 * i + 4);
                const [, logique, lie] = b.MSP_MODE_RANGES_EXTRA.slice(1 + 3 * i, 4 + 3 * i);
                return `aux ${i} ${mode} ${voie} ${valeur(a)} ${valeur(z)} ${logique} ${lie}`;
            }),
        appliquer(mots, b) {
            const [i, mode, voie, a, z, logique = 0, lie = 0] = mots.map(entier);
            if (
                mots.length < 5 ||
                !dans(i, 0, b.MSP_MODE_RANGES.length / 4 - 1) ||
                !dans(mode, 0, 255) ||
                !dans(voie, 0, VOIES_AUX - 1) ||
                ![a, z].every(Number.isInteger) ||
                !dans(logique, 0, 1) ||
                !dans(lie, 0, 255)
            ) {
                return false;
            }
            b.MSP_MODE_RANGES.set([mode, voie, pas(a), pas(z)], 4 * i);
            b.MSP_MODE_RANGES_EXTRA.set([mode, logique, lie], 1 + 3 * i);
            return true;
        },
    }),
    serial: (recoltees) => {
        const ports = recoltees.map((l) => l.split(" ")[1]);
        const L = "MSP2_COMMON_SERIAL_CONFIG";
        return {
            lectures: [L],
            lignes: (b) =>
                suite(b[L][0], (i) => {
                    const at = 1 + 9 * i;
                    const v = [...b[L].slice(at + 5, at + 9)].map((x) => VITESSES[x]);
                    return `serial ${ports[i]} ${u32(b[L], at + 1)} ${v.join(" ")}`;
                }),
            appliquer(mots, b) {
                const i = ports.findIndex((p) => p.toUpperCase() === mots[0]?.toUpperCase());
                // ancien nom : le numéro du port
                const n = i >= 0 ? i : suite(b[L][0], (k) => b[L][1 + 9 * k]).indexOf(entier(mots[0]));
                const masque = entier(mots[1]);
                const v = mots.slice(2, 6).map((x) => VITESSES.indexOf(entier(x)));
                if (n < 0 || !dans(masque, 0, 2 ** 32 - 1) || v.length !== 4 || v.includes(-1)) {
                    return false;
                }
                put32(b[L], 2 + 9 * n, masque);
                b[L].set(v, 1 + 9 * n + 5);
                return true;
            },
        };
    },
    map: () => ({
        lectures: ["MSP_RX_MAP"],
        lignes(b) {
            const m = [];
            b.MSP_RX_MAP.forEach((place, i) => (m[place] = VOIES[i]));
            return [`map ${m.join("")}`];
        },
        appliquer([ordre], b) {
            const n = b.MSP_RX_MAP.length;
            const o = ordre?.toUpperCase() ?? "";
            if (o.length !== n || ![...VOIES.slice(0, n)].every((c) => o.includes(c))) {
                return false;
            }
            b.MSP_RX_MAP.set(suite(n, (i) => o.indexOf(VOIES[i])));
            return true;
        },
    }),
    rxfail: (recoltees) => ({
        lectures: ["MSP_RXFAIL_CONFIG"],
        // l'onglet ne lit que les voies du récepteur en place : les autres gardent leur ligne
        lignes: (b, actuelles = recoltees) =>
            actuelles.map((l, i) => {
                if (3 * i + 3 > b.MSP_RXFAIL_CONFIG.length) {
                    return l;
                }
                const mode = b.MSP_RXFAIL_CONFIG[3 * i];
                return `rxfail ${i} ${"ahs"[mode]}${mode === 2 ? ` ${u16(b.MSP_RXFAIL_CONFIG, 3 * i + 1)}` : ""}`;
            }),
        appliquer([voie, mode, v], b, actuelles = recoltees) {
            const i = entier(voie);
            const m = mode ? "ahs".indexOf(mode[0].toLowerCase()) : -1;
            const n = v === undefined ? null : entier(v);
            const permis = dans(i, 0, actuelles.length - 1) && m >= 0 && !(m === 0 && i >= 4);
            if (!permis || (m === 2) !== (n !== null) || (n !== null && !dans(n, 750, 2250))) {
                return false;
            }
            if (3 * i + 3 <= b.MSP_RXFAIL_CONFIG.length) {
                b.MSP_RXFAIL_CONFIG[3 * i] = m;
                if (n !== null) {
                    put16(b.MSP_RXFAIL_CONFIG, 3 * i + 1, 750 + PAS * Math.trunc((n - 750) / PAS));
                }
                return true;
            }
            const ligne = `rxfail ${i} ${"ahs"[m]}${n === null ? "" : ` ${750 + PAS * Math.trunc((n - 750) / PAS)}`}`;
            return actuelles.map((l, k) => (k === i ? ligne : l));
        },
    }),
    adjrange: (recoltees) => ({
        lectures: ["MSP_ADJUSTMENT_RANGES"],
        lignes(b, actuelles = recoltees) {
            const t = taillePlage(b, recoltees);
            return actuelles.map((l, i) => {
                const x = b.MSP_ADJUSTMENT_RANGES.slice(t * i, t * i + t);
                // API 1.47 : le centre et l'échelle ne sont pas dans la lecture
                const fin = t >= 10 ? [u16(x, 6), u16(x, 8)] : l.split(" ").slice(8, 10);
                return `adjrange ${i} 0 ${x[1]} ${valeur(x[2])} ${valeur(x[3])} ${x[4]} ${x[5]} ${fin.join(" ")}`;
            });
        },
        appliquer(mots, b, actuelles = recoltees) {
            const t = taillePlage(b, recoltees);
            const [i, place, voie, a, z, fonction, bascule, centre = 0, echelle = 0] = mots.map(entier);
            if (
                mots.length < 7 ||
                !dans(i, 0, recoltees.length - 1) ||
                !Number.isInteger(place) ||
                !dans(voie, 0, VOIES_AUX - 1) ||
                ![a, z].every(Number.isInteger) ||
                !dans(fonction, 0, 255) ||
                !dans(bascule, 0, VOIES_AUX - 1) ||
                !dans(centre, 0, 65535) ||
                !dans(echelle, 0, 65535)
            ) {
                return false;
            }
            b.MSP_ADJUSTMENT_RANGES.set([0, voie, pas(a), pas(z), fonction, bascule], t * i);
            if (t < 10) {
                return actuelles.map((l, k) =>
                    k === i ? [...l.split(" ").slice(0, 8), centre, echelle].join(" ") : l,
                );
            }
            put16(b.MSP_ADJUSTMENT_RANGES, t * i + 6, centre);
            put16(b.MSP_ADJUSTMENT_RANGES, t * i + 8, echelle);
            return true;
        },
    }),
    servo: () => ({
        lectures: ["MSP_SERVO_CONFIGURATIONS"],
        lignes: (b) =>
            suite(Math.floor(b.MSP_SERVO_CONFIGURATIONS.length / SERVO), (i) => {
                const x = b.MSP_SERVO_CONFIGURATIONS.slice(SERVO * i, SERVO * i + SERVO);
                return `servo ${i} ${i16(x, 0)} ${i16(x, 2)} ${i16(x, 4)} ${i8(x[6])} ${i8(x[7])}`;
            }),
        appliquer(mots, b) {
            const [i, min, max, milieu, taux, voie] = mots.map(entier);
            if (
                mots.length !== 6 ||
                !dans(i, 0, b.MSP_SERVO_CONFIGURATIONS.length / SERVO - 1) ||
                !dans(min, 500, 2500) ||
                !dans(max, min, 2500) ||
                !dans(milieu, min, max) ||
                !dans(taux, -100, 100) ||
                !dans(voie, -1, 17)
            ) {
                return false;
            }
            const at = SERVO * i;
            put16(b.MSP_SERVO_CONFIGURATIONS, at, min);
            put16(b.MSP_SERVO_CONFIGURATIONS, at + 2, max);
            put16(b.MSP_SERVO_CONFIGURATIONS, at + 4, milieu);
            b.MSP_SERVO_CONFIGURATIONS.set([taux & 255, voie & 255], at + 6);
            return true;
        },
    }),
    smix: () => ({
        lectures: ["MSP_SERVO_CONFIGURATIONS", "MSP_SERVO_MIX_RULES"],
        // l'onglet lit les règles, le sens des servos est dans leur configuration
        lignes(b) {
            const S = b.MSP_SERVO_CONFIGURATIONS;
            const R = b.MSP_SERVO_MIX_RULES;
            const inverses = suite(Math.floor(S.length / SERVO), (i) =>
                suite(ENTREES_SERVO, (k) => ((u32(S, SERVO * i + 8) >>> k) & 1 ? `smix reverse ${i} ${k} r` : null)),
            ).flat();
            const regles = [];
            for (let i = 0; REGLE * (i + 1) <= R.length && R[REGLE * i + 2]; i++) {
                const x = R.slice(REGLE * i, REGLE * i + REGLE);
                regles.push(`smix ${i} ${x[0]} ${x[1]} ${i8(x[2])} ${x[3]} ${x[4]} ${x[5]} ${x[6]}`);
            }
            // même ordre que le firmware
            return [...inverses.filter(Boolean), "smix reset", ...regles];
        },
        appliquer(mots, b) {
            const S = b.MSP_SERVO_CONFIGURATIONS;
            const R = b.MSP_SERVO_MIX_RULES;
            const servos = S.length / SERVO;
            if (mots[0]?.toLowerCase() === "reset") {
                R.fill(0);
                for (let i = 0; i < servos; i++) {
                    put32(S, SERVO * i + 8, 0);
                }
                return true;
            }
            if (mots[0]?.toLowerCase() === "reverse") {
                const [s, voie] = mots.slice(1, 3).map(entier);
                if (!dans(s, 0, servos - 1) || !dans(voie, 0, ENTREES_SERVO - 1) || !/^[rn]$/i.test(mots[3] ?? "")) {
                    return false;
                }
                const bit = 2 ** voie;
                const m = u32(S, SERVO * s + 8);
                put32(S, SERVO * s + 8, /r/i.test(mots[3]) ? (m | bit) >>> 0 : (m & ~bit) >>> 0);
                return true;
            }
            const [i, servo, entree, taux, vitesse, min, max, boite] = mots.map(entier);
            if (
                mots.length !== 8 ||
                !dans(i, 0, R.length / REGLE - 1) ||
                !dans(servo, 0, servos - 1) ||
                !dans(entree, 0, ENTREES_SERVO - 1) ||
                !dans(taux, -100, 100) ||
                !dans(vitesse, 0, 255) ||
                !dans(min, 0, 100) ||
                !dans(max, min + 1, 100) ||
                !dans(boite, 0, 3)
            ) {
                return false;
            }
            R.set([servo, entree, taux & 255, vitesse, min, max, boite], REGLE * i);
            return true;
        },
    }),
    mixer: () => ({
        lectures: ["MSP_MIXER_CONFIG"],
        lignes: (b) => [`mixer ${MELANGEURS[b.MSP_MIXER_CONFIG[0] - 1]}`],
        appliquer([nom], b) {
            const debut = nom?.toUpperCase();
            const i = debut ? MELANGEURS.findIndex((m) => m.startsWith(debut)) : -1;
            if (i < 0) {
                return false;
            }
            b.MSP_MIXER_CONFIG[0] = i + 1;
            return true;
        },
    }),
    led: (recoltees) => ({
        lectures: ["MSP_LED_STRIP_CONFIG"],
        lignes: (b) =>
            recoltees.map((_, i) => {
                const x = u32(b.MSP_LED_STRIP_CONFIG, 4 * i);
                const sens = [...LED_SENS].filter((_c, k) => (x >>> (26 + k)) & 1).join("");
                const ajouts = [...LED_AJOUTS].filter((_c, k) => (x >>> (12 + k)) & 1).join("");
                return `led ${i} ${(x >>> 4) & 15},${x & 15}:${sens}:${LED_FONCTIONS[(x >>> 8) & 15]}${ajouts}:${(x >>> 22) & 15}`;
            }),
        appliquer([rang, texte], b) {
            const i = entier(rang);
            const m = String(texte ?? "").match(/^(\d+),(\d+):(\w*):(\w*):(\d+)$/);
            if (!dans(i, 0, recoltees.length - 1) || !m) {
                return false;
            }
            let x = ((Number(m[1]) & 15) << 4) | (Number(m[2]) & 15);
            for (const c of m[3]) {
                x |= LED_SENS.includes(c) ? 1 << (26 + LED_SENS.indexOf(c)) : 0;
            }
            let fonction = 0;
            for (const c of m[4]) {
                fonction = LED_FONCTIONS.includes(c) ? LED_FONCTIONS.indexOf(c) : fonction;
                x |= LED_AJOUTS.includes(c) ? 1 << (12 + LED_AJOUTS.indexOf(c)) : 0;
            }
            const couleur = Number(m[5]) < 16 ? Number(m[5]) : 0;
            put32(b.MSP_LED_STRIP_CONFIG, 4 * i, (x | (fonction << 8) | (couleur << 22)) >>> 0);
            return true;
        },
    }),
    color: () => ({
        lectures: ["MSP_LED_COLORS"],
        lignes: (b) =>
            suite(b.MSP_LED_COLORS.length / 4, (i) => {
                const x = b.MSP_LED_COLORS.slice(4 * i, 4 * i + 4);
                return `color ${i} ${u16(x, 0)},${x[2]},${x[3]}`;
            }),
        appliquer([rang, texte], b) {
            const i = entier(rang);
            const c = String(texte ?? "")
                .split(",")
                .map(entier);
            if (
                !dans(i, 0, b.MSP_LED_COLORS.length / 4 - 1) ||
                c.length !== 3 ||
                !dans(c[0], 0, 359) ||
                !dans(c[1], 0, 255) ||
                !dans(c[2], 0, 255)
            ) {
                return false;
            }
            put16(b.MSP_LED_COLORS, 4 * i, c[0]);
            b.MSP_LED_COLORS.set(c.slice(1), 4 * i + 2);
            return true;
        },
    }),
    mode_color: () => ({
        lectures: ["MSP_LED_STRIP_MODECOLOR"],
        lignes: (b) =>
            suite(
                b.MSP_LED_STRIP_MODECOLOR.length / 3,
                (i) => `mode_color ${b.MSP_LED_STRIP_MODECOLOR.slice(3 * i, 3 * i + 3).join(" ")}`,
            ),
        appliquer(mots, b) {
            const [mode, sens, couleur] = mots.map(entier);
            const M = b.MSP_LED_STRIP_MODECOLOR;
            for (let i = 0; i < M.length; i += 3) {
                if (mots.length === 3 && M[i] === mode && M[i + 1] === sens && dans(couleur, 0, 15)) {
                    M[i + 2] = couleur;
                    return true;
                }
            }
            return false;
        },
    }),
    vtxtable: () => vtxtable,
};

export const nomsDesFamilles = () => Object.keys(FAMILLES);

/** Famille d'une commande du CLI (« aux 0 1 … » → « aux »), ou null si aucun onglet ne la montre. */
export function familleDe(commande) {
    const mot = String(commande).trim().split(/\s+/)[0].toLowerCase();
    return Object.hasOwn(FAMILLES, mot) ? mot : null;
}

/** recoltees : lignes de cette famille dans le « dump all » récolté (elles donnent les noms et les nombres). */
export function famille(nom, recoltees) {
    return FAMILLES[nom](recoltees.map(compact));
}

export const memesLignes = (a, b) => a.length === b.length && a.every((l, i) => compact(l) === compact(b[i]));
export const ligneCompacte = compact;
export { boites };
