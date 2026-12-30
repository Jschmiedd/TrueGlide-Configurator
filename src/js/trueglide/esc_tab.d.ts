// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Types of esc_tab.js for the TypeScript modules that use it (serial_backend.ts, tab_switch.ts).

export declare const ESC_TAB_URL: string;
export declare const ESC_TAB_ORIGIN: string;
export declare function readEscMessage(event: MessageEvent, origin?: string): unknown;
export declare function attachEscFrame(frame: HTMLIFrameElement): void;
export declare function detachEscFrame(): void;
export declare function isEscTabHoldingPort(): boolean;
export declare function requestEscRelease(timeoutMs?: number): Promise<"disconnected" | "busy" | "timeout">;
export declare function escPassthroughPending(board?: { uid?: string; offline?: boolean }): boolean;
export declare function rebootAfterEscPassthrough(
    reboot: () => void,
    board?: { uid?: string; offline?: boolean },
): boolean;
