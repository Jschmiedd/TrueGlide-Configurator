// TrueGlide (04/12/2026, essai TG-2612-E1 ; repris le 12/12/2026) : flash lancé sans port ni carte en mode DFU.
// Avant : la page revenait à l'état de départ sans aucun message d'échec.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";

const { requestPermission, connect, guiLog } = vi.hoisted(() => ({
    requestPermission: vi.fn(),
    connect: vi.fn(),
    guiLog: vi.fn(),
}));

vi.mock("../../src/composables/useDialog", () => ({ useDialog: () => ({}) }));
vi.mock("../../src/js/Analytics", () => ({ getTracking: () => null }));
vi.mock("../../src/js/gui_log", () => ({ gui_log: guiLog }));
vi.mock("../../src/js/device_handler", () => ({
    default: { devicePicker: { selectedDevice: "" }, dfuProtocol: { requestPermission, connect } },
}));

import { useFirmwareFlashing } from "../../src/composables/useFirmwareFlashing";

const NO_DFU = "tfFlasherNoDfuDevice";

function flashWithoutPort() {
    const calls: unknown[][] = [];
    const flashing = useFirmwareFlashing({
        flashingMessage: (message, type) => calls.push(["message", message, type]),
        flashProgress: vi.fn(),
        FLASH_MESSAGE_TYPES: {
            NEUTRAL: "NEUTRAL",
            VALID: "VALID",
            INVALID: "INVALID",
            ACTION: "ACTION",
            ERASING: "ERASING",
            FLASHING: "FLASHING",
            VERIFYING: "VERIFYING",
        },
        $t: (key) => key,
    });
    flashing.firmwareState.parsedHex = { data: [], end_of_file: true, bytes_total: 0, start_linear_address: 0 };
    flashing.startFlashing({ resetFlashingState: () => calls.push(["reset"]) });
    return calls;
}

async function settle() {
    for (let i = 0; i < 10; i++) {
        await Promise.resolve();
    }
}

describe("TrueGlide : flash sans carte en mode DFU", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        vi.clearAllMocks();
    });

    it("aucune carte choisie : message d'échec, avant la remise à zéro de la page", async () => {
        requestPermission.mockResolvedValue(null);
        const calls = flashWithoutPort();
        await settle();
        expect(calls).toEqual([["message", NO_DFU, "INVALID"], ["reset"]]);
        expect(guiLog).toHaveBeenCalledWith(NO_DFU);
        expect(connect).not.toHaveBeenCalled();
    });

    it("demande refusée par le navigateur : même message", async () => {
        requestPermission.mockRejectedValue(new Error("NotFoundError"));
        const calls = flashWithoutPort();
        await settle();
        expect(calls).toEqual([["message", NO_DFU, "INVALID"], ["reset"]]);
    });

    it("carte choisie : le flash part, pas de message d'échec", async () => {
        requestPermission.mockResolvedValue({ path: "usb_1" });
        const calls = flashWithoutPort();
        await settle();
        expect(connect).toHaveBeenCalledTimes(1);
        expect(calls).toEqual([]);
    });
});
