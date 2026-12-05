// TrueGlide (essai TG-2612-E2, 05/12/2026): the Ports tab as a table again, one row per serial port and one
// column per function, built from the same `peripherals` data as the tiles. Read-only, like the tiles: from
// API 1.49 a port is assigned from the tab of its function (or the CLI), never from here.
import { describeClaim } from "./portClaims";
import type { SerialPortTile } from "./usePeripherals";

export interface PortsTableColumn {
    key: string;
    label: string;
    tab: string | null;
}

export interface PortsTableCell {
    active: boolean;
    // "2" for msp_2 / telemetry_2, null for a single-instance function
    instances: (string | null)[];
}

export interface PortsTableRow {
    identifier: number;
    displayName: string;
    inactiveReason: string | null;
    cells: Record<string, PortsTableCell | undefined>;
}

// Shown even when no port uses them, in the order of the former table; any other function follows.
const CORE_COLUMNS = ["msp", "rx", "telemetry"];
const INSTANCED = /^(msp|telemetry)_(\d+)$/;

function splitClaim(name: string): { key: string; instance: string | null } {
    const match = INSTANCED.exec(name);
    return match ? { key: match[1], instance: match[2] } : { key: name, instance: null };
}

export function buildPortsTable(ports: SerialPortTile[]): { columns: PortsTableColumn[]; rows: PortsTableRow[] } {
    const keys = [...CORE_COLUMNS];
    const rows = ports.map((port) => {
        const cells: Record<string, PortsTableCell | undefined> = {};
        for (const claim of port.claims) {
            const { key, instance } = splitClaim(claim.name);
            if (!keys.includes(key)) {
                keys.push(key);
            }
            const cell = cells[key] ?? { active: true, instances: [] };
            cell.active = cell.active && claim.active;
            cell.instances.push(instance);
            cells[key] = cell;
        }
        return {
            identifier: port.identifier,
            displayName: port.displayName,
            inactiveReason: port.inactiveReason,
            cells,
        };
    });
    const columns = keys.map((key) => ({ key, ...describeClaim(key) }));
    return { columns, rows };
}
