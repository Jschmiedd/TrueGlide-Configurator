// TrueGlide : essais faits sur le firmware simulé, gardés pour les tests (test/js/fixtures/table_msp_essais_<api>.json) :
//  - familles : une commande du CLI, puis les lectures MSP et les lignes du « dump all » de sa famille ;
//  - ecritures : des écritures MSP d'onglet, puis les mêmes lectures et le « dump all » ;
//  - curseurs, profils : réglage simplifié et copie d'un profil ;
//  - reglages : « set » des codages écrits à la main, minimum, milieu et maximum.
// Usage : node scripts/table-msp/essais.cjs [--api 1.48.0]
const fs = require("node:fs");
const path = require("node:path");
const { fork } = require("node:child_process");
const os = require("node:os");
const { RACINE, cartes, codesMsp, demarrer } = require("./carte.cjs");

const option = (nom, defaut) => {
    const i = process.argv.indexOf(nom);
    return i < 0 ? defaut : process.argv[i + 1];
};
const API = option("--api", "1.48.0");
const C = codesMsp();
const LECTURES = [
    "MSP_FEATURE_CONFIG",
    "MSP_BEEPER_CONFIG",
    "MSP_MODE_RANGES",
    "MSP_MODE_RANGES_EXTRA",
    "MSP_ADJUSTMENT_RANGES",
    "MSP2_COMMON_SERIAL_CONFIG",
    "MSP_RX_MAP",
    "MSP_RXFAIL_CONFIG",
    "MSP_SERVO_CONFIGURATIONS",
    "MSP_SERVO_MIX_RULES",
    "MSP_MIXER_CONFIG",
    "MSP_LED_STRIP_CONFIG",
    "MSP_LED_COLORS",
    "MSP_LED_STRIP_MODECOLOR",
    "MSP2_GET_LED_STRIP_CONFIG_VALUES",
    "MSP_VTX_CONFIG",
    ...[1, 2, 3].map((n) => `MSP_VTXTABLE_BAND:0${n}`),
    ...[1, 2, 3].map((n) => `MSP_VTXTABLE_POWERLEVEL:0${n}`),
    "MSP_OSD_CONFIG",
    "MSP_PID",
    "MSP_PID_ADVANCED",
    "MSP_FILTER_CONFIG",
    "MSP_SIMPLIFIED_TUNING",
    "MSP_RC_TUNING",
    "MSP_BATTERY_CONFIG",
    "MSP_MOTOR_CONFIG",
    "MSP_ADVANCED_CONFIG",
    "MSP_RX_CONFIG",
    "MSP_FAILSAFE_CONFIG",
    "MSP_GPS_CONFIG",
    "MSP_GPS_RESCUE",
    "MSP_BLACKBOX_CONFIG",
    "MSP_SENSOR_ALIGNMENT",
    "MSP_BOARD_ALIGNMENT_CONFIG",
    "MSP_ACC_TRIM",
    "MSP_ARMING_CONFIG",
    "MSP_RC_DEADBAND",
    "MSP_MOTOR_3D_CONFIG",
    "MSP_RSSI_CONFIG",
    "MSP_SENSOR_CONFIG",
    "MSP_CURRENT_METER_CONFIG",
    "MSP_VOLTAGE_METER_CONFIG",
    "MSP_NAME",
    "MSP2_MOTOR_OUTPUT_REORDERING",
    ...["01", "02", "03", "04", "0b"].map((t) => `MSP2_GET_TEXT:${t}`),
];
const FAMILLES = [
    ["feature GPS", "feature -OSD", "feature TELEM", "feature NIMPORTE", "feature 3D"],
    ["beeper -ARMED", "beeper ARMED", "beeper -ALL", "beeper ALL", "beeper -NIMPORTE", "beacon RX_LOST", "beacon -ALL"],
    ["aux 0 0 0 1300 1700 0 0", "aux 1 1 3 1710 2100 1 0", "aux 2 13 2 900 1312", "aux 3 1 99 900 1000 0 0"],
    [
        "adjrange 0 0 1 1300 1700 1 2 0 0",
        "adjrange 5 0 0 900 2100 12 3 100 25",
        "adjrange 1 0 0 900 2100",
        "adjrange 2 0 0 900 2100 1 0",
    ],
    [
        "serial UART1 2 115200 57600 0 115200",
        "serial UART2 0 9600 38400 19200 1000000",
        "serial UART9 0 115200 57600 0 115200",
        "serial UART1 0 123 57600 0 115200",
        "serial UART3 0 115200",
    ],
    ["map TAER1234", "map AETR1234", "map AETR", "map AAAA1234", "map taer4321"],
    [
        "rxfail 0 h",
        "rxfail 3 s 1000",
        "rxfail 4 a",
        "rxfail 6 s 1512",
        "rxfail 17 s 2000",
        "rxfail 1 s",
        "rxfail 2 h 1000",
    ],
    [
        "servo 0 1100 1900 1500 50 -1",
        "servo 1 900 2100 1400 -100 6",
        "servo 2 1000 2000 2100 100 -1",
        "servo 3 1000 2000",
    ],
    [
        "smix 0 1 2 100 0 0 100 0",
        "smix 1 3 4 -50 10 20 80 2",
        "smix reverse 1 3 r",
        "smix reverse 1 3 n",
        "smix reverse 2 0 r",
        "smix 0 1 2 200 0 0 100 0",
        "smix reset",
    ],
    ["mixer HEX6X", "mixer QUADX", "mixer NIMPORTE"],
    ["led 0 5,3:NE:CT:4", "led 1 15,0::A:0", "led 2 1,2:SU:FIW:15", "led 3 1,2"],
    // une couleur refusée est effacée par le firmware : en dernier
    ["color 1 359,255,1", "color 15 10,20,30", "color 16 1,1,1", "color 2 360,0,0"],
    ["mode_color 0 1 5", "mode_color 6 2 9", "mode_color 7 0 3", "mode_color 0 9 1", "mode_color 0 0 16"],
    [
        "vtxtable bands 2",
        "vtxtable channels 4",
        // 7 lettres : avec FACTORY et 8 lettres, le CLI du firmware simulé efface la dernière (bandfreq[-1], cli.c)
        "vtxtable band 1 BOSCAMA A FACTORY 5865 5845 5825 5805",
        "vtxtable band 2 raceband r 5658 5695 5732 5769",
        "vtxtable band 3 X X 1 2 3 4",
        "vtxtable band 1 COURT C 1 2",
        "vtxtable powerlevels 3",
        "vtxtable powervalues 25 200 600",
        "vtxtable powerlabels 25 200 max",
        "vtxtable powervalues 25 200",
        "vtxtable channels 3",
        "vtxtable bands 1",
        "vtxtable powerlevels 2",
        "vtxtable bands 9",
    ],
];
// [nom de l'écriture, octets] ; « + » : la lecture de même nom, un octet changé
const change = (lecture, i, v) => (lues) => {
    const b = [...Buffer.from(lues[lecture], "hex")];
    b[i] = v;
    return b;
};
const texte = (t) => [...Buffer.from(t, "latin1")];
const ECRITURES = [
    [
        [
            "MSP_SET_OSD_CONFIG",
            [0xff, 1, 1, 30, 0x34, 0x12, 0, 0, 50, 0, 0xff, 0x0f, 0xff, 0x0f, 1, 0, 2, 1, 20, 10, 60, 0, 0xb0, 0xff],
        ],
        ["MSP_SET_OSD_CONFIG", [0xfe, 0, 0x10, 0x0b]],
        ["MSP_SET_OSD_CONFIG", [0xfe, 1, 0x01, 0x0c]],
        ["MSP_SET_OSD_CONFIG", [4, 0x21, 0x08, 1]],
        ["MSP_SET_OSD_CONFIG", [60, 0x55, 0x09]],
        ["MSP_SET_OSD_CONFIG", [3, 0, 0, 0]],
        ["MSP_SET_OSD_CONFIG", [7, 1, 0, 0]],
    ],
    [
        ["MSP_SET_LED_STRIP_CONFIG", [3, 0x53, 0x11, 0x00, 0x05]],
        ["MSP2_SET_LED_STRIP_CONFIG_VALUES", [50, 1, 0, 100, 0]],
        ["MSP_SET_LED_STRIP_MODECOLOR", [0, 2, 7]],
        ["MSP_SET_LED_STRIP_MODECOLOR", [7, 0, 3]],
    ],
    [["MSP_SET_LED_COLORS", change("MSP_LED_COLORS", 4, 44)]],
    [
        ["MSP_SET_SERVO_CONFIGURATION", [2, 0x4c, 4, 0x6c, 7, 0xdc, 5, 0xce, 255, 5, 0, 0, 0]],
        ["MSP_SET_SERVO_MIX_RULE", [0, 1, 2, 100, 0, 0, 100, 0]],
    ],
    [
        ["MSP_SET_VTX_CONFIG", [0xd8, 0x16, 2, 0, 1, 0, 0, 0, 0, 0xd8, 0x16, 2, 4, 2, 1]],
        ["MSP_SET_VTXTABLE_POWERLEVEL", [1, 25, 0, 2, ...texte("25")]],
        ["MSP_SET_VTXTABLE_POWERLEVEL", [2, 200, 0, 3, ...texte("abc")]],
        ["MSP_SET_VTXTABLE_BAND", [1, 8, ...texte("boscam_a"), 65, 1, 4, 1, 22, 2, 22, 3, 22, 4, 22]],
        ["MSP_SET_VTXTABLE_BAND", [2, 1, ...texte("X"), 82, 0, 4, 1, 22, 2, 22, 3, 22, 4, 22]],
    ],
    [["MSP_SET_PID", change("MSP_PID", 0, 61)]],
    [["MSP_SET_RC_DEADBAND", change("MSP_RC_DEADBAND", 0, 7)]],
    [["MSP_SET_FAILSAFE_CONFIG", change("MSP_FAILSAFE_CONFIG", 1, 9)]],
    [["MSP_SET_BATTERY_CONFIG", change("MSP_BATTERY_CONFIG", 3, 0x20)]],
    [
        ["MSP_SET_MODE_RANGE", [0, 0, 1, 10, 30, 0, 0]],
        ["MSP_SET_MODE_RANGE", [1, 1, 2, 0, 12, 1, 0]],
    ],
    [["MSP_SET_ADJUSTMENT_RANGE", [1, 0, 2, 4, 40, 5, 1, 100, 0, 20, 0]]],
    [["MSP_SET_RXFAIL_CONFIG", [5, 2, 0xdc, 5]]],
    [["MSP_SET_RX_MAP", [1, 2, 3, 0, 4, 5, 6, 7]]],
    [["MSP_SET_FEATURE_CONFIG", [0x88, 4, 0x45, 0x10]]],
    [["MSP_SET_BEEPER_CONFIG", [2, 0, 0, 0, 3, 0, 2, 0, 0]]],
    [
        ["MSP2_SET_TEXT", [2, 3, ...texte("ABC")]],
        ["MSP2_SET_TEXT", [1, 2, ...texte("JO")]],
        ["MSP2_SET_TEXT", [3, 4, ...texte("vite")]],
    ],
];
const A_LA_MAIN = {
    pilot_name: ["A", "Seize lettres 16", "-"],
    craft_name: ["A", "Seize lettres 16", "-"],
    profile_name: ["A", "Huit let", "-"],
    rateprofile_name: ["A", "Huit let", "-"],
    battery_profile_name: ["A", "Huit let", "-"],
    rpm_filter_weights: ["0,0,0", "50,60,70", "100,100,100", "10,20"],
    motor_output_reordering: ["7,6,5,4,3,2,1,0", "0,1,2,3,4,5,6,7", "1,0"],
    osd_stat_bitmask: ["0", "2147483648", "4294967295", "5"],
    osd_warn_bitmask: ["0", "2147483648", "4294967295"],
    airmode_start_throttle_percent: ["0", "50", "100"],
    vbat_max_cell_voltage: ["100", "304", "305", "500"],
    vbat_min_cell_voltage: ["100", "304", "500"],
    vbat_warning_cell_voltage: ["100", "304", "500"],
    osd_craftname_msgs: ["ON"],
};

// familles : { mot: ses lignes } pour celles qui ont changé ; sets : { "profile 0|nom": valeur } de même
function ranger(dump) {
    const familles = {};
    const sets = {};
    let contexte = "";
    for (const l of dump) {
        const m = l.match(/^set (\w+) = ?(.*)$/);
        if (/^(profile|rateprofile|battery_profile) \d+$/.test(l)) {
            contexte = l;
        } else if (m) {
            sets[`${contexte}|${m[1]}`] = m[2];
        } else {
            (familles[l.split(" ")[0]] ??= []).push(l.replace(/\s+/g, " "));
        }
    }
    return { familles, sets };
}
function changes(avant, apres) {
    const [a, b] = [ranger(avant), ranger(apres)];
    const autres = (x, y) =>
        Object.fromEntries(Object.entries(y).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(x[k])));
    return { familles: autres(a.familles, b.familles), sets: autres(a.sets, b.sets) };
}

async function partie(nom, sortie) {
    const { cli, msp } = await demarrer(cartes().find((c) => c.api === API).dossier);
    const lire = async () => {
        const v = await msp(
            LECTURES.map((l) => {
                const [n, p] = l.split(":");
                return [C[n], p ? [Number.parseInt(p, 16)] : []];
            }),
        );
        return Object.fromEntries(LECTURES.map((l, i) => [l, v[i]]).filter(([, x]) => x !== null));
    };
    const dump = async () =>
        (await cli("dump all"))
            .map((l) => l.trim())
            .filter((l) => l && !l.startsWith("#") && !/^(mcu_id|signature)/.test(l));
    const apres = async (avantLu, avantDump) => {
        const lu = await lire();
        const d = await dump();
        return {
            lu: Object.fromEntries(Object.entries(lu).filter(([l, v]) => avantLu[l] !== v)),
            ...changes(avantDump, d),
            etat: [lu, d],
        };
    };
    let out;
    if (nom === "ecritures") {
        out = [];
        let lu = await lire();
        let d = await dump();
        for (const suite of ECRITURES) {
            const faites = [];
            for (const [code, p] of suite) {
                const octets = typeof p === "function" ? p(lu) : p;
                const [r] = await msp([[C[code], octets]]);
                faites.push([code, Buffer.from(octets).toString("hex"), r !== null]);
            }
            const e = await apres(lu, d);
            [lu, d] = e.etat;
            out.push({ faites, lu: e.lu, familles: e.familles, sets: e.sets });
        }
    } else if (nom === "reglages") {
        out = {};
        const connus = new Set((await cli("get")).map((l) => l.split(" = ")[0]));
        for (const [reglage, valeurs] of Object.entries(A_LA_MAIN).filter(([n]) => connus.has(n))) {
            out[reglage] = [];
            for (const v of valeurs) {
                const avant = await lire();
                await cli(`set ${reglage} = ${v}`);
                const lu = await lire();
                const l = (await cli(`get ${reglage}`)).find((x) => x.startsWith(`${reglage} = `));
                out[reglage].push([
                    v,
                    l.slice(reglage.length + 3).trim(),
                    Object.fromEntries(Object.entries(lu).filter(([n, x]) => avant[n] !== x)),
                ]);
            }
        }
    } else if (nom === "curseurs") {
        // curseurs du réglage simplifié : [octet, valeur] changés dans MSP_SIMPLIFIED_TUNING
        out = [];
        const suites = [
            [[1, 130]],
            [
                [2, 87],
                [3, 143],
                [4, 91],
                [5, 117],
                [6, 60],
                [7, 175],
                [8, 83],
            ],
            [
                [1, 200],
                [5, 200],
                [7, 200],
            ],
            [
                [0, 1],
                [4, 55],
            ],
            [
                [18, 73],
                [36, 141],
            ],
            [
                [17, 0],
                [35, 0],
                [18, 150],
                [36, 60],
            ],
            [
                [0, 0],
                [1, 100],
            ],
        ];
        for (const suite of suites) {
            const avant = await lire();
            const p = [...Buffer.from(avant.MSP_SIMPLIFIED_TUNING, "hex")];
            suite.forEach(([i, v]) => (p[i] = v));
            const calculs = [
                ["MSP_CALCULATE_SIMPLIFIED_PID", p.slice(0, 17)],
                ["MSP_CALCULATE_SIMPLIFIED_DTERM", p.slice(17, 35)],
                ["MSP_CALCULATE_SIMPLIFIED_GYRO", p.slice(35, 53)],
            ];
            const reponses = await msp(calculs.map(([n, x]) => [C[n], x]));
            await msp([[C.MSP_SET_SIMPLIFIED_TUNING, p]]);
            const apres = await lire();
            const [valide] = await msp([[C.MSP_VALIDATE_SIMPLIFIED_TUNING]]);
            out.push({
                ecrit: Buffer.from(p).toString("hex"),
                calculs: calculs.map(([n, x], i) => [n, Buffer.from(x).toString("hex"), reponses[i]]),
                valide,
                lu: Object.fromEntries(Object.entries(apres).filter(([l, v]) => avant[l] !== v)),
            });
        }
    } else if (nom === "profils") {
        // « simplified_tuning apply » (tous les profils), puis copie du profil PID 0 dans le 2
        await cli("profile 1");
        await cli("set simplified_master_multiplier = 120");
        await cli("profile 0");
        await cli("set p_roll = 77");
        await cli("set simplified_pids_mode = OFF");
        const depart = await dump();
        await cli("simplified_tuning apply");
        const applique = await dump();
        await msp([[C.MSP_COPY_PROFILE, [0, 2, 0]]]);
        out = { applique: changes(depart, applique).sets, copie: changes(applique, await dump()).sets };
    } else if (nom === "depart") {
        out = { lu: await lire(), dump: await dump() };
    } else {
        out = [];
        let lu = await lire();
        let d = await dump();
        for (const c of FAMILLES[Number(nom)]) {
            const reponse = (await cli(c)).join(" ").trim();
            const e = await apres(lu, d);
            [lu, d] = e.etat;
            out.push({
                commande: c,
                refus: /ERROR|Invalid|Unavailable/i.test(reponse),
                lu: e.lu,
                familles: e.familles,
                sets: e.sets,
            });
        }
    }
    fs.writeFileSync(sortie, JSON.stringify(out));
    process.exit(0);
}

const lancer = (n, sortie) =>
    new Promise((ok) =>
        fork(__filename, ["--api", API, "--partie", n, "--sortie", sortie], { silent: true }).on("exit", (c) =>
            ok(c === 0),
        ),
    );

async function principal() {
    const noms = ["depart", "ecritures", "reglages", "curseurs", "profils", ...FAMILLES.map((_, i) => String(i))];
    const res = {};
    const file = [...noms];
    const f = (n) => path.join(os.tmpdir(), `essais-${process.pid}-${n}.json`);
    await Promise.all(
        [0, 1, 2, 3].map(async () => {
            while (file.length) {
                const n = file.shift();
                // machine chargée : le firmware simulé s'arrête parfois sur une division par zéro (deux tours de boucle à la
                // même microseconde) : l'essai est refait
                for (let essai = 1; !(await lancer(n, f(n))); essai++) {
                    if (essai === 6) {
                        throw new Error(`essai ${n} arrêté 6 fois`);
                    }
                }
                res[n] = JSON.parse(fs.readFileSync(f(n), "utf8"));
                fs.unlinkSync(f(n));
            }
        }),
    );
    const sortie = path.join(RACINE, `test/js/fixtures/table_msp_essais_${API}.json`);
    fs.mkdirSync(path.dirname(sortie), { recursive: true });
    fs.writeFileSync(
        sortie,
        `${JSON.stringify({ api: API, depart: res.depart, ecritures: res.ecritures, reglages: res.reglages, curseurs: res.curseurs, profils: res.profils, familles: FAMILLES.map((_, i) => res[i]) })}\n`,
    );
    console.log("essais gardés :", sortie);
}

if (option("--partie", null) === null) {
    principal();
} else {
    partie(option("--partie"), option("--sortie"));
}
