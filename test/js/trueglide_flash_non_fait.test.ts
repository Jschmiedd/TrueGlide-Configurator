// TrueGlide (essai TG-2612-E1, 04/12/2026) : un flash qui s'arrête avant d'écrire doit le dire.
// Avant : retour sans message à « Aucun firmware chargé », l'utilisateur croyait la carte flashée.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { endFlashing, waitForDfu, mspPromise } = vi.hoisted(() => ({
    endFlashing: vi.fn(),
    waitForDfu: vi.fn(),
    mspPromise: vi.fn(),
}));

vi.mock("../../src/js/localization", () => ({ i18n: { getMessage: (k: string) => k } }));
vi.mock("../../src/js/connection_state", () => ({ getConnectionState: () => ({ endFlashing }) }));
vi.mock("../../src/js/serial", () => ({
    serial: {
        connectionId: "serial_1",
        disconnect: vi.fn(async (callback?: (result: boolean) => void) => callback?.(true)),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
    },
}));
vi.mock("../../src/js/device_handler", () => ({
    default: { dfuProtocol: { waitForDfu, requestPermission: vi.fn(async () => null) } },
}));
vi.mock("../../src/js/msp", () => ({ default: { promise: mspPromise } }));

import STM32 from "../../src/js/protocols/webstm32";
import { useConnectionStore } from "../../src/stores/connection";

const NOT_DONE = "trueglideFlashNotDone";
const SUCCESS_KEYS = ["stm32ProgrammingSuccessful", "flashTerminated", "stm32ProgrammingFailed"];

function setup() {
    const flashingMessage = vi.fn();
    const resetFlashingState = vi.fn();
    const order: string[] = [];
    resetFlashingState.mockImplementation(() => order.push("reset"));
    flashingMessage.mockImplementation((m: string | null) => order.push(`msg:${m}`));
    STM32.serialOptions = {
        flashingMessage,
        resetFlashingState,
        flashMessageTypes: { INVALID: "INVALID", VALID: "VALID", NEUTRAL: "NEUTRAL" },
    } as never;
    return { flashingMessage, resetFlashingState, order };
}

function expectNotDone({ flashingMessage, resetFlashingState, order }: ReturnType<typeof setup>) {
    expect(resetFlashingState).toHaveBeenCalled();
    expect(flashingMessage).toHaveBeenCalledWith(NOT_DONE, "INVALID");
    // le message vient avant la remise à zéro : la page ne garde comme résultat qu'un message reçu pendant le flash
    expect(order.indexOf(`msg:${NOT_DONE}`)).toBeGreaterThanOrEqual(0);
    expect(order.indexOf(`msg:${NOT_DONE}`)).toBeLessThan(order.lastIndexOf("reset"));
    // never a success (or « terminé ») message
    const said = flashingMessage.mock.calls.map((c) => c[0]);
    for (const key of SUCCESS_KEYS) {
        expect(said).not.toContain(key);
    }
    expect(useConnectionStore().bootloaderRebootMode).toBe(0);
}

describe("TrueGlide : flash non fait annoncé", () => {
    beforeEach(() => {
        endFlashing.mockClear();
        waitForDfu.mockReset();
        mspPromise.mockReset();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it("handleError dit « Flash non fait » et jamais « SUCCÈS »", () => {
        const s = setup();
        useConnectionStore().bootloaderRebootMode = 1;
        STM32.handleError();
        expectNotDone(s);
        expect(endFlashing).toHaveBeenCalled();
    });

    it("carte en DFU non trouvée (attente dépassée, carte débranchée) : même message", async () => {
        const s = setup();
        const store = useConnectionStore();
        store.bootloaderRebootMode = 1;
        waitForDfu.mockRejectedValue(Object.assign(new Error("timeout"), { code: "TIMEOUT" }));
        await STM32.handleDisconnect(true);
        expect(waitForDfu).toHaveBeenCalled();
        expectNotDone(s);
    });

    it("port série non fermé avant le DFU : même message", async () => {
        const s = setup();
        useConnectionStore().bootloaderRebootMode = 1;
        await STM32.handleDisconnect(false);
        expectNotDone(s);
    });

    it("MSP_REBOOT en échec : même message", async () => {
        vi.useFakeTimers();
        const s = setup();
        useConnectionStore().bootloaderRebootMode = 1;
        mspPromise.mockRejectedValue(new Error("carte muette"));
        STM32.reboot();
        await vi.advanceTimersByTimeAsync(150);
        expectNotDone(s);
    });
});
