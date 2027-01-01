import { describe, expect, it } from "vitest";
import { backupFileName, compareDiffs, looksLost, settingLines } from "../../src/js/trueglide/write_guard.js";

// Audit du 06/11/2026, constats 4 à 6 : sauvegarde, comparaison, configuration perdue.
const diff = (extra = []) => [
    "# diff all",
    "# version",
    "board_name SPEEDYBEEF405MINI",
    "batch start",
    "serial UART2 64 115200 57600 0 115200",
    "aux 0 0 0 1700 2100 0 0",
    "feature GPS",
    "set p_roll = 45",
    "set craft_name = Mini",
    "set motor_poles = 14",
    "set dshot_bidir = ON",
    "set vbat_min_cell_voltage = 340",
    "set gyro_lpf1_static_hz = 0",
    "set dyn_notch_count = 1",
    "set rpm_filter_q = 800",
    ...extra,
    "save",
];

describe("write_guard", () => {
    it("ignore commentaires et identité", () => {
        expect(settingLines(diff())).not.toContain("board_name SPEEDYBEEF405MINI");
        expect(settingLines(diff())).toContain("set p_roll = 45");
    });
    it("trouve les changements depuis la récolte", () => {
        const c = compareDiffs(diff(), diff(["set d_roll = 30"]));
        expect(c.added).toEqual(["set d_roll = 30"]);
        expect(c.missing).toEqual([]);
        expect(compareDiffs(diff(), diff())).toEqual({ missing: [], added: [] });
    });
    it("repère une carte revenue aux réglages d'usine", () => {
        expect(looksLost(diff(), diff())).toBe(false);
        expect(looksLost(diff(), ["# diff all", "board_name X", "set a = 1"])).toBe(true);
        expect(looksLost(diff(), ["###ERROR"])).toBe(true);
    });
    it("nomme le fichier de sauvegarde", () => {
        expect(backupFileName("Drone B", new Date(2026, 10, 6, 18, 30, 5))).toBe(
            "Drone_B_sauvegarde_avant_envoi_2026-11-06-18-30-05.txt",
        );
    });
});

import {
    keepBackup,
    keptBackups,
    MAX_KEPT_BACKUPS,
    riskyChanges,
    RISKY_MSP_NAMES,
    verificationMessage,
    verifySent,
} from "../../src/js/trueglide/write_guard.js";

const msg = (k, a = []) => `${k}(${a.join("|")})`;

describe("contre-audit N4 : changements à risque avec la valeur d'avant", () => {
    const backup = [
        "set failsafe_procedure = GPS-RESCUE",
        "resource MOTOR 1 B06",
        "aux 0 0 0 1700 2100 0 0",
        "mixer QUADX",
        "set p_roll = 45",
    ];
    it("trouve moteurs, mélangeur, failsafe, armement, orientation", () => {
        const r = riskyChanges(
            [
                "set failsafe_procedure = DROP",
                "resource MOTOR 1 B07",
                "aux 0 0 0 1300 1700 0 0",
                "mixer QUADX1234",
                "set yaw_motors_reversed = ON",
                "feature 3D",
                "set p_roll = 50",
                "set align_board_yaw = 90",
            ],
            backup,
        );
        expect(r.map((x) => x.command)).toEqual([
            "set failsafe_procedure = DROP",
            "resource MOTOR 1 B07",
            "aux 0 0 0 1300 1700 0 0",
            "mixer QUADX1234",
            "set yaw_motors_reversed = ON",
            "feature 3D",
            // défaut 10 (29/12) : chaque PID changé, même un peu
            "set p_roll = 50",
            "set align_board_yaw = 90",
        ]);
        expect(r[0].before).toBe("set failsafe_procedure = GPS-RESCUE");
        expect(r[1].before).toBe("resource MOTOR 1 B06");
        expect(r[2].before).toBe("aux 0 0 0 1700 2100 0 0");
        expect(r[4].before).toBeNull();
    });
    it("rien à confirmer si la valeur ne change pas ou n'est pas à risque", () => {
        expect(riskyChanges(["set failsafe_procedure = GPS-RESCUE", "set p_roll = 45"], backup)).toEqual([]);
        // audit du 07/11/2026 (F5) : un port série changé (port du récepteur) est maintenant à risque
        expect(riskyChanges(["serial UART2 64 115200 57600 0 115200"], backup).length).toBe(1);
    });
    it("firmware 2026.12 : un port par fonction changé (port du récepteur, MSP…) est à risque", () => {
        const before = [...backup, "set rx_uart = UART1"];
        const r = riskyChanges(["set rx_uart = UART2", "set msp_1_uart = NONE", "set p_roll = 45"], before);
        expect(r.map((x) => x.command)).toEqual(["set rx_uart = UART2", "set msp_1_uart = NONE"]);
        expect(r[0].before).toBe("set rx_uart = UART1");
        expect(riskyChanges(["set rx_uart = UART1"], before)).toEqual([]);
    });
    it("onglet Ports écrit par MSP : à risque", () => {
        expect(RISKY_MSP_NAMES).toEqual(
            expect.arrayContaining(["MSP_SET_CF_SERIAL_CONFIG", "MSP2_COMMON_SET_SERIAL_CONFIG"]),
        );
    });
});

describe("contre-audit (constat 6) : relecture réglage par réglage", () => {
    const get = (table) => async (c) => {
        const name = c.replace(/^get\s+/, "");
        return name in table ? [`${name} = ${table[name]}`] : ["###ERROR: get: unknown"];
    };
    it("signale une valeur différente de celle envoyée", async () => {
        const r = await verifySent(
            ["set p_roll = 50", "set small_angle = 30"],
            [],
            get({ p_roll: "50", small_angle: "180" }),
        );
        expect(r.checked).toBe(2);
        expect(r.mismatches).toEqual(["small_angle : envoyé 30, relu 180"]);
    });
    it("ne relit pas un réglage d'un autre profil, compte les lignes retrouvées dans le diff", async () => {
        const r = await verifySent(
            ["feature GPS", "profile 2", "set p_roll = 50", "serial UART3 2 115200 57600 0 115200"],
            ["feature GPS"],
            get({ p_roll: "50" }),
        );
        expect(r).toEqual({ checked: 1, mismatches: [], unchecked: 2, unanswered: 2, profiles: 1, replaced: 0 });
    });
    it("retrouve un « set » de profil dans la section de ce profil, pas dans un autre (22/11/2026)", async () => {
        const diff = ["# diff all", "profile 0", "set p_roll = 45", "profile 3", "", "# profile 3", "set p_roll = 52"];
        const noGet = async () => {
            throw new Error("pas de get pour un réglage de profil");
        };
        expect(await verifySent(["profile 3", "set p_roll = 52"], diff, noGet)).toEqual({
            checked: 1,
            mismatches: [],
            unchecked: 0,
            unanswered: 0,
            profiles: 1,
            replaced: 0,
        });
        expect(await verifySent(["profile 0", "set p_roll = 52"], diff, noGet)).toEqual({
            checked: 0,
            mismatches: [],
            unchecked: 1,
            unanswered: 1,
            profiles: 1,
            replaced: 0,
        });
    });
    it("message : jamais « tout en place » sans relecture réelle", () => {
        expect(verificationMessage({ verified: true, checked: 0, mismatches: [], unchecked: 3 }, "f.txt", msg)).toBe(
            "tfVerifyNotRead(3|f.txt)",
        );
        expect(verificationMessage({ verified: true, checked: 0, mismatches: [], unchecked: 0 }, "f.txt", msg)).toBe(
            "tfVerifyNone()",
        );
        expect(
            verificationMessage({ verified: true, checked: 2, mismatches: ["x"], unchecked: 0 }, "f.txt", msg),
        ).toMatch(/^tfVerifyMismatch/);
        expect(verificationMessage({ verified: false }, "f.txt", msg)).toBe("tfOfflineSentNotVerified(f.txt)");
        expect(verificationMessage({ verified: true, lost: true }, "f.txt", msg)).toBe("tfOfflineSentLost(f.txt)");
        expect(verificationMessage({ verified: true, checked: 3, mismatches: [], unchecked: 0 }, "f.txt", msg)).toBe(
            "tfVerifyAllOk(3|)",
        );
    });
});

describe("contre-audit (constat 4) : sauvegarde aussi gardée dans le navigateur", () => {
    it("garde les 10 dernières, la plus récente d'abord", () => {
        const store = new Map();
        const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
        for (let i = 0; i < 12; i++) {
            keepBackup(`f${i}.txt`, [`set a = ${i}`], storage);
        }
        const list = keptBackups(storage);
        expect(list).toHaveLength(MAX_KEPT_BACKUPS);
        expect(list[0].file).toBe("f11.txt");
        expect(list[0].lines).toEqual(["set a = 11"]);
    });
});

describe("contre-audit (mineur) : rxfail compte comme réglage à risque", () => {
    it("rxfail changé : question avec la ligne d'avant", () => {
        const r = riskyChanges(["rxfail 3 s 1500"], ["rxfail 3 h"]);
        expect(r).toEqual([{ command: "rxfail 3 s 1500", before: "rxfail 3 h" }]);
    });
});

import { runPendingVerification, savePendingVerification } from "../../src/js/trueglide/write_guard.js";

describe("relecture à la connexion suivante (Connexion automatique coupée)", () => {
    const memoire = () => {
        const m = new Map();
        return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
    };
    const backup = Array.from({ length: 12 }, (_, i) => `set r${i} = ${i}`);
    it("relit seulement la même carte, une seule fois", async () => {
        const storage = memoire();
        savePendingVerification(
            { uid: "AAA", commands: ["set craft_name = AUDIT"], backupLines: backup, file: "f.txt" },
            storage,
        );
        const sendFn = async (c) => (c === "diff all" ? [...backup, "set craft_name = AUDIT"] : ["craft_name = AUDIT"]);
        expect(await runPendingVerification("BBB", { sendFn, storage })).toBeNull();
        const r = await runPendingVerification("AAA", { sendFn, storage });
        expect(r).toMatchObject({
            verified: true,
            lost: false,
            checked: 1,
            mismatches: [],
            unchecked: 0,
            file: "f.txt",
        });
        expect(await runPendingVerification("AAA", { sendFn, storage })).toBeNull();
    });
    it("signale un réglage pas en place et une carte revenue aux réglages d'usine", async () => {
        const storage = memoire();
        savePendingVerification(
            { uid: "AAA", commands: ["set craft_name = AUDIT"], backupLines: backup, file: "f.txt" },
            storage,
        );
        const r = await runPendingVerification("AAA", {
            sendFn: async (c) => (c === "diff all" ? backup : ["craft_name = Mini"]),
            storage,
        });
        expect(r.mismatches).toEqual(["craft_name : envoyé AUDIT, relu Mini"]);
        savePendingVerification(
            { uid: "AAA", commands: ["set craft_name = AUDIT"], backupLines: backup, file: "f.txt" },
            storage,
        );
        const r2 = await runPendingVerification("AAA", { sendFn: async () => ["# diff all", "board_name X"], storage });
        expect(r2.lost).toBe(true);
    });
});

describe("relecture : CLI muet juste après le redémarrage", () => {
    it("réessaie, puis compte « non relu », jamais « en place »", async () => {
        let n = 0;
        const getFn = async () => {
            n++;
            if (n < 3) {
                throw new Error("CLI pas prêt");
            }
            return ["craft_name = Drone B"];
        };
        const r = await verifySent(["set craft_name = Drone B"], [], getFn);
        expect(r).toEqual({ checked: 1, mismatches: [], unchecked: 0, unanswered: 0, profiles: 0, replaced: 0 });
        const r2 = await verifySent(["set craft_name = Drone B"], [], async () => {
            throw new Error("muet");
        });
        expect(r2).toEqual({ checked: 0, mismatches: [], unchecked: 1, unanswered: 1, profiles: 0, replaced: 0 });
        expect(verificationMessage({ verified: true, ...r2 }, "f.txt", msg)).toBe("tfVerifyNotRead(1|f.txt)");
    }, 10000);
});

// Défauts trouvés le 22/11/2026 (portage vers Betaflight, essai BF-HL1).
import { readFileSync } from "node:fs";
import path from "node:path";
import { sentResult } from "../../src/js/trueglide/offline/send.js";

describe("carte hors ligne : résultat complet de la relecture après l'envoi", () => {
    it("relecture en attente : « relue à la connexion », pas « non relue »", () => {
        const r = sentResult(2, { ok: true, verified: false, lost: false, pending: true }, "f.txt");
        expect(r.pending).toBe(true);
        expect(verificationMessage(r, r.file, msg)).toBe("tfVerifyPending(f.txt)");
    });
    it("réglage relu avec une autre valeur : signalé", () => {
        const saved = {
            ok: true,
            verified: true,
            lost: false,
            checked: 2,
            mismatches: ["set p_roll = 45"],
            unchecked: 0,
        };
        const r = sentResult(2, saved, "f.txt");
        expect(r).toMatchObject({ ok: true, count: 2, checked: 2, mismatches: ["set p_roll = 45"], unchecked: 0 });
        expect(verificationMessage(r, r.file, msg)).toMatch(/^tfVerifyMismatch\(1\|set p_roll = 45\|f.txt\)/);
    });
    it("relecture à la connexion : « après l'enregistrement » écrit une seule fois", () => {
        const none = { verified: true, lost: false, checked: 0, mismatches: [], unchecked: 0 };
        const texts = {
            tfVerifyNone: "Carte relue après l'enregistrement : …",
            tfVerifyAtConnection: "Relecture de la carte après le dernier enregistrement :",
        };
        const real = (k, a = []) => texts[k] ?? msg(k, a);
        // texte de TrueGlideOfflineBox.vue à la reconnexion : le message seul
        expect(verificationMessage(none, "f.txt", real)).toBe("Carte relue après l'enregistrement : …");
        const fr = JSON.parse(readFileSync(path.resolve(__dirname, "../../locales/fr/messages.json"), "utf8"));
        expect(fr.tfVerifyAtConnection).toBeUndefined();
        expect(
            readFileSync(path.resolve(__dirname, "../../src/components/trueglide/TrueGlideOfflineBox.vue"), "utf8"),
        ).not.toMatch(/tfVerifyAtConnection/);
    });
});

describe("carte hors ligne : message après l'envoi, redémarrage annoncé une seule fois", () => {
    for (const [lang, word] of [
        ["fr", /redémarre/g],
        ["en", /reboot/gi],
    ]) {
        const texts = JSON.parse(readFileSync(path.resolve(__dirname, `../../locales/${lang}/messages.json`), "utf8"));
        const real = (k, a = []) => a.reduce((s, v, i) => s.replace(`$${i + 1}`, v), texts[k].message);
        for (const pending of [true, false]) {
            it(`${lang}, relecture ${pending ? "en attente" : "impossible"}`, () => {
                const r = sentResult(1, { ok: true, verified: false, lost: false, pending }, "f.txt");
                const text = `${real("tfOfflineSent", [r.count])} ${verificationMessage(r, r.file, real)}`;
                expect(text.match(word)).toHaveLength(1);
            });
        }
    }
});

// TrueGlide (11/12/2026) : fichier type H743 V1 du 09/12, 86 lignes préparées hors ligne (sans nom ni numéro de carte).
// L'écran disait « 86 changement(s) » puis « 72 contrôlé(s) … ; 6 autre(s) » : les 8 choix de profil manquaient.
describe("relecture : les choix de profil sont comptés (86 = 72 + 6 + 8)", () => {
    // 72 lignes retrouvées : 5 feature, 3 serial, 2 beacon, 3 aux, 49 set relus par get, 10 set de profil dans le diff
    const top = [
        "feature -AIRMODE",
        "feature GPS",
        "feature TELEMETRY",
        "feature OSD",
        "feature -LED_STRIP",
        "serial UART1 64 115200 57600 0 115200",
        "serial UART6 2 115200 57600 0 115200",
        "serial UART7 131073 115200 57600 0 115200",
        "beacon -RX_LOST",
        "beacon -RX_SET",
        "aux 0 0 1 1850 2100 0 0",
        "aux 1 1 2 900 1150 0 0",
        "aux 2 2 2 1375 1600 0 0",
    ];
    const gets = Array.from({ length: 49 }, (_, i) => `set reglage_${i} = ${i}`);
    const values = Object.fromEntries(gets.map((_, i) => [`reglage_${i}`, String(i)]));
    // 6 non relues : 6 set de profil absents de la section relue (ex. valeur par défaut, donc pas dans le diff)
    const commands = [
        ...top,
        ...gets,
        "profile 0",
        "set p_roll = 45",
        "set p_pitch = 47",
        "set i_roll = 80",
        "set d_roll = 30",
        "set d_pitch = 32",
        "rateprofile 1",
        "set roll_rc_rate = 100",
        "set pitch_rc_rate = 100",
        "set yaw_rc_rate = 100",
        "rateprofile 2",
        "set roll_expo = 0",
        "set pitch_expo = 0",
        "set yaw_expo = 0",
        "rateprofile 3",
        "set roll_srate = 70",
        "set pitch_srate = 70",
        "set yaw_srate = 70",
        "battery_profile 0",
        "set vbat_min_cell_voltage = 330",
        "set vbat_warning_cell_voltage = 350",
        "profile 2",
        "rateprofile 3",
        "battery_profile 0",
    ];
    const after = [
        "# diff all",
        ...top,
        "profile 0",
        "set p_roll = 45",
        "set p_pitch = 47",
        "set i_roll = 80",
        "set d_roll = 30",
        "rateprofile 1",
        "set roll_rc_rate = 100",
        "set pitch_rc_rate = 100",
        "rateprofile 3",
        "set roll_srate = 70",
        "set pitch_srate = 70",
        "set yaw_srate = 70",
        "battery_profile 0",
        "set vbat_min_cell_voltage = 330",
    ];
    const getFn = async (c) => {
        const name = c.replace(/^get\s+/, "");
        return [`${name} = ${values[name]}`];
    };
    it("72 contrôlées, 6 non relues, 8 choix de profil : la somme fait les 86 lignes", async () => {
        expect(commands).toHaveLength(86);
        const r = await verifySent(commands, after, getFn);
        expect(r).toEqual({ checked: 72, mismatches: [], unchecked: 6, unanswered: 6, profiles: 8, replaced: 0 });
        expect(r.checked + r.unchecked + r.profiles).toBe(commands.length);
    });
    for (const [lang, expected] of [
        [
            "fr",
            "Carte relue après l'enregistrement : 72 réglage(s) contrôlé(s) un par un, tous en place ; 8 choix de profil (profile, rateprofile, battery_profile, osd_profile), normal, pas relus un par un ; 6 autre(s) non relu(s) un par un (réglages d'un autre profil ou d'onglet) : vérifiez-les à l'écran.",
        ],
        [
            "en",
            "Board read back after saving: 72 setting(s) checked one by one, all in place; 8 profile choice(s) (profile, rateprofile, battery_profile, osd_profile), normal, not read back one by one; 6 other(s) not read back one by one (another profile or tab settings): check them on screen.",
        ],
    ]) {
        const texts = JSON.parse(readFileSync(path.resolve(__dirname, `../../locales/${lang}/messages.json`), "utf8"));
        const real = (k, a = []) => a.reduce((s, v, i) => s.split(`$${i + 1}`).join(v), texts[k].message);
        it(`message ${lang} : les 86 lignes sont toutes annoncées`, async () => {
            const r = await verifySent(commands, after, getFn);
            const saved = sentResult(86, { ok: true, verified: true, lost: false, ...r }, "f.txt");
            expect(verificationMessage(saved, "f.txt", real)).toBe(expected);
        });
        it(`message ${lang} : sans choix de profil, rien n'est ajouté`, () => {
            const saved = { verified: true, checked: 3, mismatches: [], unchecked: 0, profiles: 0 };
            expect(verificationMessage(saved, "f.txt", real)).toBe(
                lang === "fr"
                    ? "Carte relue après l'enregistrement : 3 réglage(s) contrôlé(s) un par un, tous en place."
                    : "Board read back after saving: 3 setting(s) checked one by one, all in place.",
            );
            expect(
                verificationMessage({ ...saved, profiles: 2 }, "f.txt", real).endsWith(
                    lang === "fr" ? "pas relus un par un." : "not read back one by one.",
                ),
            ).toBe(true);
        });
    }
});
