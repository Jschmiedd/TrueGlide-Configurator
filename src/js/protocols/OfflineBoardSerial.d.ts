// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Types of OfflineBoardSerial.js for the TypeScript modules that use it (serial.ts, serial_backend.ts).
import type { SerialPayload, SerialSendResult } from "../serial";

export declare const OFFLINE_PATH: "offline";

/** TrueGlide offline board: answers like a board plugged in (simulated board, or the harvested answers). */
declare class OfflineBoardSerial extends EventTarget {
    connected: boolean;
    connectionId: string | false;
    bitrate: number;
    bytesReceived: number;
    bytesSent: number;
    connect(): Promise<boolean>;
    disconnect(): Promise<boolean>;
    send(data: SerialPayload): Promise<SerialSendResult>;
    getConnectedDevice(): { path: string; displayName: string } | null;
    getDevices(): Promise<{ path: string; displayName: string }[]>;
}

export default OfflineBoardSerial;
