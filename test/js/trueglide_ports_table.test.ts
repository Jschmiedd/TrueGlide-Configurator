// TrueGlide (essai TG-2612-E2) : la page Ports en tableau, une ligne par port, une colonne par fonction.
import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/js/localization", () => ({ i18n: { getMessage: (k: string) => k } }));

import { buildPortsTable } from "../../src/composables/ports/portsTable";

// Banc F405 Mini : USB VCP MSP 1, UART2 récepteur, UART4 MSP 2
const BANC = [
    { identifier: 20, displayName: "USB VCP", inactiveReason: null, claims: [{ name: "msp", active: true }] },
    { identifier: 0, displayName: "UART1", inactiveReason: null, claims: [] },
    { identifier: 1, displayName: "UART2", inactiveReason: null, claims: [{ name: "rx", active: true }] },
    { identifier: 3, displayName: "UART4", inactiveReason: null, claims: [{ name: "msp_2", active: true }] },
];

describe("TrueGlide : Ports en tableau", () => {
    it("une ligne par port, dans l'ordre, colonnes MSP, récepteur, télémétrie d'abord", () => {
        const { columns, rows } = buildPortsTable(BANC);
        expect(rows.map((r) => r.displayName)).toEqual(["USB VCP", "UART1", "UART2", "UART4"]);
        expect(columns.map((c) => c.key)).toEqual(["msp", "rx", "telemetry"]);
        expect(columns.find((c) => c.key === "rx")?.tab).toBe("receiver");
    });

    it("chaque fonction dans sa colonne, avec le numéro d'instance", () => {
        const { rows } = buildPortsTable(BANC);
        expect(rows[0].cells.msp).toEqual({ active: true, instances: [null] });
        expect(rows[1].cells).toEqual({});
        expect(rows[2].cells.rx).toEqual({ active: true, instances: [null] });
        expect(rows[3].cells.msp).toEqual({ active: true, instances: ["2"] });
        expect(rows[3].cells.rx).toBeUndefined();
    });

    it("une autre fonction ajoute sa colonne ; une fonction non ouverte est marquée inactive", () => {
        const { columns, rows } = buildPortsTable([
            {
                identifier: 0,
                displayName: "UART1",
                inactiveReason: null,
                claims: [
                    { name: "vtx", active: true },
                    { name: "osd", active: false },
                ],
            },
        ]);
        expect(columns.map((c) => c.key)).toEqual(["msp", "rx", "telemetry", "vtx", "osd"]);
        expect(rows[0].cells.osd).toEqual({ active: false, instances: [null] });
    });
});
