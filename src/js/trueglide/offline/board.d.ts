// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Types of board.js for the TypeScript modules that use it (serial.ts). Only what they use is declared.

export interface OfflineRecording {
    msp: Record<string, string>;
    unsupported: Record<string, boolean>;
    cli: Record<string, string[]>;
    [key: string]: unknown;
}

/** What the connected board answers, kept for a harvest. */
export declare class Recorder {
    data: OfflineRecording;
    sent(octets: Uint8Array): void;
    received(octets: Uint8Array): void;
}
