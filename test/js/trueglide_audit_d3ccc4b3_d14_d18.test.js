// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : audit de d3ccc4b3 (D14, D18). Chaque test échoue sur 0984e263.
import { describe, expect, it } from "vitest";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { OfflineBoard, emptyRecording, key, writeCodes } from "../../src/js/trueglide/offline/board.js";
import { FrameReader } from "../../src/js/trueglide/offline/frames.js";

const C = MSPCodes;

function recording() {
    const rec = emptyRecording();
    rec.carte = { profil: 0, profilRate: 0 };
    rec.msp[key(C.MSP_PID, "")] = "2d501e";
    rec.msp[key(C.MSP_ADVANCED_CONFIG, "")] = `0101${  "00".repeat(19)}`;
    rec.cli["dump all"] = [
        "set motor_pwm_protocol = DSHOT300",
        "set p_roll = 45",
        "set motor_poles = 14",
        "set dshot_bidir = OFF",
    ];
    rec.cli.get = [
        "motor_pwm_protocol = DSHOT300",
        "Allowed values: PWM, ONESHOT125, DSHOT150, DSHOT300, DSHOT600",
        "",
        "dshot_bidir = OFF",
        "Allowed values: OFF, ON",
        "",
        "motor_poles = 14",
        "Allowed range: 4 - 255",
        "",
    ];
    return rec;
}
const board = (rec) => new OfflineBoard(rec, writeCodes(MSPCodes));

function ask(b, code, payload = []) {
    const { reply, event } = b.msp({ version: 1, code, payload: Uint8Array.from(payload) });
    const [m] = new FrameReader("response").feed(reply);
    return { error: m.error, event };
}

describe("D18 : pas de mélange CLI / onglets dans une même préparation", () => {
    it("« set » du CLI gardé, puis « Enregistrer » d'onglet : refusé, raison dite, le set reste", () => {
        const rec = recording();
        const b = board(rec);
        b.cli("set motor_pwm_protocol = DSHOT600");
        const r = ask(b, C.MSP_SET_PID, [50, 0x50, 0x1e]);
        expect(r.error).toBe(true);
        expect(r.event?.refus).toMatch(/réglage tapé au CLI est déjà préparé/);
        expect(rec.writes).toEqual([{ cli: "set motor_pwm_protocol = DSHOT600" }]);
    });

    it("écriture d'onglet gardée, puis « set » du CLI : refusé (###ERROR), raison dite, l'écriture reste", () => {
        const rec = recording();
        const b = board(rec);
        expect(ask(b, C.MSP_SET_PID, [50, 0x50, 0x1e]).error).toBe(false);
        const reply = b.cli("set motor_poles = 12");
        expect(reply[0]).toMatch(/^###ERROR .*changement d'onglet est déjà préparé/);
        expect(rec.writes).toEqual([{ code: C.MSP_SET_PID, payload: "32501e" }]);
    });

    it("changement de profil : permis des deux côtés (il ne change aucune valeur montrée)", () => {
        const rec = recording();
        const b = board(rec);
        b.cli("set p_roll = 50");
        expect(b.cli("profile 0").join("\n")).not.toMatch(/###ERROR/);
    });
});

describe("D14 : valeur dans la réponse telle que le firmware l'écrit", () => {
    it("liste : majuscules de la liste récoltée", () => {
        const b = board(recording());
        expect(b.cli("set dshot_bidir = on")).toEqual(["dshot_bidir set to ON"]);
        expect(b.cli("set motor_pwm_protocol = dshot600")).toEqual(["motor_pwm_protocol set to DSHOT600"]);
    });

    it("plage : nombre sans zéro devant", () => {
        const b = board(recording());
        expect(b.cli("set motor_poles = 012")).toEqual(["motor_poles set to 12"]);
    });
});
