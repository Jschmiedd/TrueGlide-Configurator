// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide : contre-audit de 0829b0a1, E4 : même question à risque par le CLI et par les onglets, à l'envoi hors ligne.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { riskyChanges } from "../../src/js/trueglide/write_guard.js";

const offline = (commands, backup, profile = null) =>
    riskyChanges(commands, backup, profile, null, { sameAsTabs: true });

describe("E4 : réglages à risque par le CLI, comme par les onglets", () => {
    for (const [before, after] of [
        ["set rx_min_usec = 885", "set rx_min_usec = 1000"],
        ["set rx_max_usec = 2115", "set rx_max_usec = 2000"],
        ["set auto_disarm_delay = 5", "set auto_disarm_delay = 60"],
        ["set gyro_to_use = FIRST", "set gyro_to_use = SECOND"],
        ["set pid_process_denom = 1", "set pid_process_denom = 8"],
        ["set motor_poles = 14", "set motor_poles = 12"],
        ["set acc_trim_roll = 0", "set acc_trim_roll = 200"],
        ["feature RX_SERIAL", "feature -RX_SERIAL"],
    ]) {
        it(`« ${after} » : question, avec la valeur d'avant`, () => {
            expect(offline([after], [before])).toEqual([{ command: after, before }]);
        });
    }

    it("même valeur dans un autre profil PID : la question est posée quand même", () => {
        const backup = ["profile 0", "set motor_output_limit = 50", "profile 1", "set motor_output_limit = 90"];
        expect(riskyChanges(["set motor_output_limit = 50"], backup, 1)).toEqual([
            { command: "set motor_output_limit = 50", before: "set motor_output_limit = 90" },
        ]);
    });

    it("l'envoi hors ligne prend cette liste ; sans elle (onglets carte branchée), rien ne change", () => {
        expect(fs.readFileSync(`${process.cwd()}/src/js/trueglide/offline/send.js`, "utf8")).toMatch(
            /riskyChanges\([^)]*\{ sameAsTabs: true \}\)/,
        );
        expect(riskyChanges(["set motor_poles = 12"], ["set motor_poles = 14"])).toEqual([]);
        expect(offline(["set osd_units = METRIC"], [])).toEqual([]);
    });
});
