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

    it("réglages différents : aucun « remplacé »", async () => {
        const r = await verifySent(
            ["set rx_uart = UART1", "set gps_uart = UART6"],
            [],
            reply({ rx_uart: "UART1", gps_uart: "UART6" }),
        );
        expect(r).toMatchObject({ checked: 2, replaced: 0, mismatches: [] });
    });
});

describe("Relecture à la connexion : fenêtre d'alerte après la lecture du Tableau de bord", () => {
    it("l'alerte est retardée (setTimeout), le bandeau est mis à jour tout de suite", async () => {
        const { readFileSync } = await import("node:fs");
        const { resolve } = await import("node:path");
        const src = readFileSync(resolve(process.cwd(), "src/components/trueglide/TrueGlideOfflineBox.vue"), "utf8");
        expect(src).toMatch(
            /state\.sent = text;[\s\S]*setTimeout\(\(\) => globalThis\.alert\?\.\(text\), ALERT_DELAY_MS\)/,
        );
        expect(src).toMatch(/const ALERT_DELAY_MS = 3000;/);
    });
});
