// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Essai TG-2612-L3 (14/12/2026) : « set rx_uart = UART6 » (deux fois) puis « set rx_uart = UART1 » envoyés ; la carte
// a bien UART1, mais la relecture disait « envoyé UART6, relu UART1 » pour les deux premières lignes. Seule la dernière
// valeur d'un même réglage compte.
import { describe, expect, it } from "vitest";
import { verificationMessage, verifySent } from "../../src/js/trueglide/write_guard.js";

const reply = (values) => async (cmd) => {
    const name = cmd.replace(/^get\s+/, "");
    return [`${name} = ${values[name]}`];
};
const msg = (key, args = []) => `${key}(${args.join("|")})`;

describe("Relecture : un même réglage envoyé plusieurs fois", () => {
    it("seule la dernière ligne est relue ; les autres sont « remplacées » ; la somme reste le nombre envoyé", async () => {
        const commands = ["set rx_uart = UART6", "set rx_uart = UART6", "set rx_uart = UART1"];
        const r = await verifySent(commands, [], reply({ rx_uart: "UART1" }));
        expect(r).toMatchObject({ checked: 1, mismatches: [], unchecked: 0, profiles: 0, replaced: 2 });
        expect(r.checked + r.unchecked + r.profiles + r.replaced).toBe(commands.length);
        expect(verificationMessage({ verified: true, ...r }, "f", msg)).toBe("tfVerifyAllOk(1|tfVerifyReplaced(2))");
    });

    it("la dernière valeur fausse reste signalée", async () => {
        const r = await verifySent(["set rx_uart = UART1", "set rx_uart = UART6"], [], reply({ rx_uart: "UART1" }));
        expect(r.mismatches).toEqual(["rx_uart : envoyé UART6, relu UART1"]);
        expect(r.replaced).toBe(1);
    });

    it("même nom dans deux profils différents : les deux comptent", async () => {
        const after = ["profile 0", "set p_roll = 41", "profile 1", "set p_roll = 42"];
        const r = await verifySent(["profile 0", "set p_roll = 41", "profile 1", "set p_roll = 42"], after, reply({}));
        expect(r).toMatchObject({ checked: 2, replaced: 0, profiles: 2, unchecked: 0 });
    });

    it("profil écrit autrement (« profile  1 », « PROFILE 1 ») : même profil, la ligne d'avant est remplacée", async () => {
        const commands = ["profile 1", "set p_roll = 40", "PROFILE  1", "set p_roll = 42"];
        const after = ["profile 1", "set p_roll = 42"];
        const r = await verifySent(commands, after, reply({}));
        expect(r).toMatchObject({ checked: 1, replaced: 1, profiles: 2, unchecked: 0, mismatches: [] });
        expect(r.checked + r.unchecked + r.profiles + r.replaced).toBe(commands.length);
    });

    it("réglages différents : aucun « remplacé »", async () => {
        const r = await verifySent(
            ["set rx_uart = UART1", "set gps_uart = UART6"],
            [],
            reply({ rx_uart: "UART1", gps_uart: "UART6" }),
        );
        expect(r).toMatchObject({ checked: 2, replaced: 0, mismatches: [] });
    });
});

describe("Relecture à la connexion : pas de fenêtre bloquante du navigateur", () => {
    it("résultat dans le bandeau ; problème : fenêtre du logiciel (useDialog), même carte encore connectée", async () => {
        const { readFileSync } = await import("node:fs");
        const { resolve } = await import("node:path");
        const src = readFileSync(resolve(process.cwd(), "src/components/trueglide/TrueGlideOfflineBox.vue"), "utf8");
        const mounted = src.slice(src.indexOf("onMounted("), src.indexOf("const backups"));
        expect(mounted).not.toMatch(/alert\(|alert\?\.\(|setTimeout/);
        expect(mounted).toMatch(/state\.sent = text;/);
        expect(mounted).toMatch(
            /if \(!state\.sentOk && sameBoardStill\) \{\s*dialog\.openInfo\(i18n\.getMessage\("tfOfflineTitle"\), escapeHtml\(text\)/,
        );
        expect(mounted).toMatch(/boardIdentity\(fcStore\.config\)\.uid === uid/);
        expect(src).toMatch(/const dialog = useDialog\(\);/);
    });
});
