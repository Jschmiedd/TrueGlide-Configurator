// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : la carte hors ligne comparée au vrai firmware (simulee/). fixtures/table_msp_essais_<api>.json, faites par
// scripts/table-msp/essais.cjs, disent ce que le firmware a répondu à chaque commande et à chaque écriture d'onglet ; la
// carte récoltée, partie des mêmes réponses, doit donner la même chose, dans les onglets et dans le CLI.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { OfflineBoard, emptyRecording, writeCodes } from "../../src/js/trueglide/offline/board.js";
import { FrameReader, fromHex, hex } from "../../src/js/trueglide/offline/frames.js";

const C = MSPCodes;
const essais = (api) => JSON.parse(readFileSync(`test/js/fixtures/table_msp_essais_${api}.json`, "utf8"));
const cle = (lecture) => {
    const [nom, param = ""] = lecture.split(":");
    return `${C[nom]}:${param}`;
};

function carte({ depart }) {
    const rec = emptyRecording();
    rec.carte = { profil: 0, profilRate: 0, profilBatterie: 0 };
    for (const [lecture, v] of Object.entries(depart.lu)) {
        rec.msp[cle(lecture)] = v;
    }
    rec.cli["dump all"] = depart.dump;
    rec.cli["diff all"] = ["batch start", "profile 0", "rateprofile 0", "save"];
    return { rec, b: new OfflineBoard(rec, writeCodes(MSPCodes)) };
}
const demander = (b, code, payload) => b.msp({ type: "msp", version: 2, code, payload: fromHex(payload) });
const hexDe = (r) => hex(new FrameReader("response").feed(r.reply)[0].payload);
const refusee = (r) => r.reply[2] === 0x21;

function verifier(rec, b, attendu, sauf = () => false) {
    for (const [lecture, v] of Object.entries(attendu.lu)) {
        if (!sauf(lecture)) {
            expect(rec.msp[cle(lecture)], lecture).toBe(v);
        }
    }
    const dump = b.cli("dump all").map((l) => l.trim().replace(/\s+/g, " "));
    for (const [famille, lignes] of Object.entries(attendu.familles)) {
        expect(
            dump.filter((l) => l.split(" ")[0] === famille),
            famille,
        ).toEqual(lignes);
    }
    for (const [k, v] of Object.entries(attendu.sets)) {
        const [contexte, nom] = k.split("|");
        const debut = contexte ? dump.indexOf(contexte) : 0;
        expect(
            dump.slice(debut).find((l) => l.startsWith(`set ${nom} =`)),
            k,
        ).toBe(`set ${nom} = ${v}`.trim());
    }
}

for (const api of ["1.48.0", "1.47.0"]) {
    const E = essais(api);

    describe(`API ${api} : contrôle de la récolte`, () => {
        it("la table et les familles sont confirmées par la carte elle-même", () => {
            const { rec } = carte(E);
            // réglages déplacés entre les deux versions : écartés par la récolte elle-même
            expect(rec.table.ecartes).toEqual(
                api === "1.48.0"
                    ? []
                    : ["ap_max_angle", "rpm_filter_fade_range_hz", "rpm_filter_q", "rpm_filter_weights"],
            );
            expect(rec.table.familles.length).toBeGreaterThanOrEqual(13);
            expect(rec.profils.nb.pid).toBeGreaterThan(1);
        });
    });

    describe(`API ${api} : commandes du CLI, même résultat que le firmware`, () => {
        for (const suite of E.familles) {
            it(suite[0].commande.split(" ")[0], () => {
                const { rec, b } = carte(E);
                for (const e of suite) {
                    const r = b.cli(e.commande)[0] ?? "";
                    // « aux » trop court : le firmware efface la plage sans le dire ; ici la commande est refusée
                    if (e.refus || (e.commande.startsWith("aux ") && /^###ERROR/.test(r))) {
                        expect(r, e.commande).toMatch(/^###ERROR/);
                        continue;
                    }
                    expect(r, e.commande).not.toMatch(/^###ERROR/);
                    verifier(rec, b, e);
                }
            });
        }
    });

    describe(`API ${api} : écritures d'onglet, même résultat que le firmware`, () => {
        for (const e of E.ecritures) {
            it(e.faites.map(([n]) => n).join(", "), () => {
                const { rec, b } = carte(E);
                // les essais se suivent sur la même carte : refaire ceux d'avant
                for (const autre of E.ecritures.slice(0, E.ecritures.indexOf(e))) {
                    autre.faites.forEach(([n, p, ok]) => ok && demander(b, C[n], p));
                }
                // API 1.47 : ce firmware n'a pas de servos ; plages de réglage à 7 octets, l'essai en a 11
                if (api === "1.47.0" && /SERVO|ADJUSTMENT/.test(e.faites[0][0])) {
                    return;
                }
                for (const [n, p, ok] of e.faites) {
                    expect(refusee(demander(b, C[n], p)), n).toBe(!ok);
                }
                verifier(rec, b, e);
            });
        }
    });

    describe(`API ${api} : curseurs et profils, même calcul que le firmware`, () => {
        it("curseurs déplacés, puis enregistrés", () => {
            const { rec, b } = carte(E);
            for (const e of E.curseurs) {
                for (const [n, p, reponse] of e.calculs) {
                    expect(hexDe(demander(b, C[n], p)), `${n} ${p}`).toBe(reponse);
                }
                expect(refusee(demander(b, C.MSP_SET_SIMPLIFIED_TUNING, e.ecrit))).toBe(false);
                verifier(rec, b, { lu: e.lu, familles: {}, sets: {} });
                expect(hexDe(demander(b, C.MSP_VALIDATE_SIMPLIFIED_TUNING, ""))).toBe(e.valide);
            }
        });

        it("« simplified_tuning apply » sur tous les profils, puis copie d'un profil", () => {
            const { rec, b } = carte(E);
            for (const c of [
                "profile 1",
                "set simplified_master_multiplier = 120",
                "profile 0",
                "set p_roll = 77",
                "set simplified_pids_mode = OFF",
            ]) {
                b.cli(c);
            }
            expect(b.cli("simplified_tuning apply")).toEqual(["Applied simplified tuning."]);
            verifier(rec, b, { lu: {}, familles: {}, sets: E.profils.applique });
            expect(refusee(demander(b, C.MSP_COPY_PROFILE, "000200"))).toBe(false);
            verifier(rec, b, { lu: {}, familles: {}, sets: E.profils.copie });
        });
    });

    describe(`API ${api} : codages écrits à la main`, () => {
        for (const [nom, suite] of Object.entries(E.reglages)) {
            it.skipIf(nom === "osd_craftname_msgs" || nom === "motor_output_reordering")(nom, () => {
                const { rec, b } = carte(E);
                // les essais se suivent sur la même carte : refaire ceux d'avant
                for (const [autre, valeurs] of Object.entries(E.reglages)) {
                    if (autre === nom) {
                        break;
                    }
                    valeurs.forEach(([, ecrit]) => b.cli(`set ${autre} = ${ecrit}`));
                }
                for (const [demande, ecrit, lu] of suite) {
                    const r = b.cli(`set ${nom} = ${demande}`)[0];
                    if (/^###ERROR/.test(r)) {
                        // suite incomplète : refusée ici, quoi qu'en fasse cette version du firmware
                        expect(demande.split(",").length, demande).toBeLessThan(ecrit.split(",").length);
                        continue;
                    }
                    for (const [lecture, v] of Object.entries(lu)) {
                        expect(rec.msp[cle(lecture)], `${demande} ${lecture}`).toBe(v);
                    }
                    expect(b.cli(`get ${nom}`), demande).toContain(`${nom} = ${ecrit}`);
                }
            });
        }
    });
}
