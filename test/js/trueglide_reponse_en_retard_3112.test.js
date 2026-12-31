// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : demande répétée sur une liaison lente : la carte répond deux fois, et la 2e réponse arrive pendant la
// lecture suivante du même code. Une bande VTX ne doit jamais passer pour une autre.
import { describe, expect, it } from "vitest";
import C from "../../src/js/msp/MSPCodes";
import { Recorder } from "../../src/js/trueglide/offline/board.js";
import { encodeRequest, encodeResponse } from "../../src/js/trueglide/offline/frames.js";
import { mspReader } from "../../src/js/trueglide/offline/tab_reread.js";

const bande = (n) => Uint8Array.from([n, 8, 65 + n]);

// carte dont la file a déjà des réponses en trop : chaque lecture reçoit la plus ancienne
function carteLente(enTrop) {
    const file = [...enTrop];
    return {
        promise: async (code, data) => {
            file.push(bande(data[0]));
            return { data: new DataView(file.shift().buffer) };
        },
    };
}

describe("réponse en retard", () => {
    it.each([[[1]], [[1, 1, 2]]])("relecture : la bonne bande est rendue (réponses en trop : %j)", async (enTrop) => {
        const lire = mspReader(carteLente(enTrop.map(bande)));
        for (const n of [2, 3, 4]) {
            expect(await lire(C.MSP_VTXTABLE_BAND, `0${n}`)).toBe(`0${n}08${(65 + n).toString(16)}`);
        }
    });

    it("jamais la bonne réponse : lecture impossible, pas la valeur d'une autre bande", async () => {
        const lire = mspReader({ promise: async () => ({ data: new DataView(bande(1).buffer) }) });
        expect(await lire(C.MSP_VTXTABLE_BAND, "02")).toBeNull();
    });

    it("récolte : chaque réponse est rangée sous la bande qu'elle porte", () => {
        const r = new Recorder();
        r.sent(encodeRequest(C.MSP_VTXTABLE_BAND, Uint8Array.from([1])));
        r.sent(encodeRequest(C.MSP_VTXTABLE_BAND, Uint8Array.from([2])));
        r.received(encodeResponse(2, C.MSP_VTXTABLE_BAND, bande(1)));
        expect(r.data.msp).toEqual({ [`${C.MSP_VTXTABLE_BAND}:01`]: "010842" });
        r.received(encodeResponse(2, C.MSP_VTXTABLE_BAND, bande(2)));
        expect(r.data.msp[`${C.MSP_VTXTABLE_BAND}:02`]).toBe("020843");
    });
});
