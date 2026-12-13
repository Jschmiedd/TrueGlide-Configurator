// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// @vitest-environment node
import { describe, expect, it } from "vitest";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { hex } from "../../src/js/trueglide/offline/frames.js";
import {
    FUNCTION as F,
    parseSerialConfig,
    apiAtLeast149,
    portIdentifierFromName,
    recordingSerialProblem,
    serialPortsProblem,
} from "../../src/js/trueglide/offline/serial_rules.js";

const CRSF = 9;
const SBUS = 2;
const USB = { identifier: 20, mask: F.MSP };

describe("Carte hors ligne : ports jugés comme par le firmware (isSerialConfigValid)", () => {
    it("accepte une configuration normale (USB en MSP, récepteur CRSF sur UART2)", () => {
        expect(serialPortsProblem([USB, { identifier: 52, mask: F.RX_SERIAL }], CRSF)).toBe(null);
    });

    it("refuse un USB sans MSP", () => {
        expect(
            serialPortsProblem(
                [
                    { identifier: 20, mask: 0 },
                    { identifier: 51, mask: F.MSP },
                ],
                CRSF,
            ),
        ).toMatch(/USB/);
    });

    it("refuse deux fonctions qui ne se partagent pas (GPS et récepteur sur le même port)", () => {
        expect(serialPortsProblem([USB, { identifier: 53, mask: F.GPS | F.RX_SERIAL }], CRSF)).toMatch(/UART3/);
    });

    it("accepte MSP partagé avec la blackbox ou une télémétrie", () => {
        expect(serialPortsProblem([USB, { identifier: 51, mask: F.MSP | F.BLACKBOX }], CRSF)).toBe(null);
        expect(serialPortsProblem([USB, { identifier: 51, mask: F.MSP | F.TELEMETRY_SMARTPORT }], CRSF)).toBe(null);
    });

    it("récepteur et télémétrie FrSky : seulement avec un récepteur qui le permet (SBUS oui, CRSF non)", () => {
        const port = { identifier: 52, mask: F.RX_SERIAL | F.TELEMETRY_FRSKY_HUB };
        expect(serialPortsProblem([USB, port], SBUS)).toBe(null);
        expect(serialPortsProblem([USB, port], CRSF)).not.toBe(null);
    });

    it("refuse un VTX (MSP) seul, et MSP sur plus de 3 ports", () => {
        expect(serialPortsProblem([USB, { identifier: 54, mask: F.VTX_MSP }], CRSF)).toMatch(/VTX/);
        const msp = (identifier) => ({ identifier, mask: F.MSP });
        expect(serialPortsProblem([USB, msp(51), msp(52), msp(53)], CRSF)).toMatch(/4 ports/);
    });

    it("lit la réponse MSP2_COMMON_SERIAL_CONFIG gardée par la récolte et juge la carte hors ligne", () => {
        // 2 ports : USB (20) MSP, UART3 (53) GPS + récepteur ; 4 vitesses par port
        const port = (id, mask) => [
            id,
            mask & 255,
            (mask >> 8) & 255,
            (mask >> 16) & 255,
            (mask >>> 24) & 255,
            0,
            0,
            0,
            0,
        ];
        const bytes = Uint8Array.from([2, ...port(20, F.MSP), ...port(53, F.GPS | F.RX_SERIAL)]);
        expect(parseSerialConfig(bytes)).toEqual([
            { identifier: 20, mask: F.MSP },
            { identifier: 53, mask: F.GPS | F.RX_SERIAL },
        ]);
        const rec = {
            msp: {
                [`${MSPCodes.MSP2_COMMON_SERIAL_CONFIG}:`]: hex(bytes),
                [`${MSPCodes.MSP_RX_CONFIG}:`]: hex(Uint8Array.from([CRSF, 0, 0])),
            },
        };
        expect(recordingSerialProblem(rec, MSPCodes)).toMatch(/UART3/);
        // récolte sans lecture des ports : rien à juger
        expect(recordingSerialProblem({ msp: {} }, MSPCodes)).toBe(null);
    });

    // essai TG-2612-H7V1 (11/12/2026) : carte vierge en 2026.12.1, « le port USB doit garder MSP » affiché à tort
    it("carte en MSP API 1.49 (2026.12) : masques à 0 pour chaque port, rien à juger", () => {
        // 3 ports (USB 20, UART1 51, UART2 52), masque 0 et 4 vitesses chacun, comme msp.c de 2026.12.1
        const bytes = [3, 20, 0, 0, 0, 0, 5, 4, 0, 5, 51, 0, 0, 0, 0, 5, 4, 0, 5, 52, 0, 0, 0, 0, 5, 4, 0, 5];
        const rec = {
            msp: {
                [`${MSPCodes.MSP2_COMMON_SERIAL_CONFIG}:`]: hex(Uint8Array.from(bytes)),
                [`${MSPCodes.MSP_RX_CONFIG}:`]: hex(Uint8Array.from([CRSF, 0, 0])),
            },
        };
        expect(recordingSerialProblem(rec, MSPCodes)).toBe(null);
        // un seul masque non nul : la règle du firmware s'applique toujours
        bytes[2] = F.RX_SERIAL;
        rec.msp[`${MSPCodes.MSP2_COMMON_SERIAL_CONFIG}:`] = hex(Uint8Array.from(bytes));
        expect(recordingSerialProblem(rec, MSPCodes)).toMatch(/USB/);
    });

    it("récolte réelle du simulateur (UART1 = 51 en MSP) : acceptée ; ports logiciels 30-39 sans MSP ni récepteur", () => {
        // réponse MSP2_COMMON_SERIAL_CONFIG gardée par une vraie récolte (simulateur Betaflight, 8 UART)
        const sitl =
            "083301000000050400053400000000050400053500000000050400053600000000050400053700000000050400053800000000050400053900000000050400053a0000000005040005";
        const ports = parseSerialConfig(Uint8Array.from(sitl.match(/../g).map((h) => Number.parseInt(h, 16))));
        expect(ports[0]).toEqual({ identifier: 51, mask: F.MSP });
        expect(serialPortsProblem(ports, CRSF)).toBe(null);
        // MSP sur un port logiciel : retiré par le firmware, il ne compte pas
        expect(serialPortsProblem([{ identifier: 30, mask: F.MSP }], CRSF)).toMatch(/aucun port avec MSP/);
        expect(serialPortsProblem([USB, { identifier: 53, mask: F.GPS | F.RX_SERIAL }], CRSF)).toMatch(/UART3/);
    });

    // TrueGlide (13/12/2026) : MSP API 1.49, masques refaits d'après les réglages *_uart (serialSynthesizeFunctionMask)
    describe("MSP API 1.49 : réglages *_uart du dump all", () => {
        // carte de type SEQUREH7 : USB, UART1 à UART4, UART6 à UART8 ; masques à 0 comme msp.c de 2026.12.1
        const ids = [20, 51, 52, 53, 54, 56, 57, 58];
        const serial = hex(Uint8Array.from([ids.length, ...ids.flatMap((id) => [id, 0, 0, 0, 0, 5, 4, 0, 5])]));
        // lignes d'un vrai « dump all » 2026.12.1 (extrait, réglages des ports)
        const DUMP = [
            "# version",
            "# Betaflight / STM32H743 (SH74) 2026.12.1 (38f9f53534) MSP API: 1.49",
            "# master",
            "set serialrx_provider = CRSF",
            "set rx_uart = UART1",
            "set blackbox_uart = NONE",
            "set gps_uart = UART6",
            "set telemetry_1_protocol = NONE",
            "set telemetry_1_uart = NONE",
            "set telemetry_2_protocol = NONE",
            "set telemetry_2_uart = NONE",
            "set telemetry_3_protocol = NONE",
            "set telemetry_3_uart = NONE",
            "set osd_displayport_device = MSP",
            "set osd_uart = UART7",
            "set osd_custom_text_uart = NONE",
            "set vtx_type = MSP",
            "set vtx_uart = UART7",
            "set esc_sensor_uart = UART8",
            "set rangefinder_uart = NONE",
            "set rcdevice_uart = NONE",
            "set msp_1_uart = VCP",
            "set msp_1_baud = AUTO",
            "set msp_2_uart = UART7",
            "set msp_3_uart = NONE",
            "",
            "profile 0",
            "",
            "# profile 0",
            "set p_pitch = 47",
        ];
        const board = (lines, writes = [], api = "1.49.0") => ({
            carte: { api },
            msp: {
                [`${MSPCodes.MSP2_COMMON_SERIAL_CONFIG}:`]: serial,
                [`${MSPCodes.MSP_RX_CONFIG}:`]: hex(Uint8Array.from([CRSF, 0, 0])),
            },
            cli: { "dump all": lines },
            writes,
        });
        const replace = (name, value) =>
            DUMP.map((l) => (l.startsWith(`set ${name} =`) ? `set ${name} = ${value}` : l));

        it("version de l'API comparée en nombres (1.50 et 2.0 oui, 1.5 et 1.48 non)", () => {
            expect(["1.49.0", "1.50.0", "1.50", "2.0.0", "1.48.0", "1.5.0", "1.5", "0.99"].map(apiAtLeast149)).toEqual([
                true,
                true,
                true,
                true,
                false,
                false,
                false,
                false,
            ]);
            expect(apiAtLeast149("")).toBe(null);
            expect(apiAtLeast149(undefined)).toBe(null);
            expect(apiAtLeast149("x.y")).toBe(null);
        });

        it("noms des ports du CLI (serialPortNames) : VCP, UARTn, SOFTn, LPUARTn, PIOUARTn", () => {
            expect(
                ["VCP", "UART1", "uart8", "SOFT1", "LPUART1", "PIOUART0", "NONE"].map(portIdentifierFromName),
            ).toEqual([20, 51, 58, 30, 40, 70, -1]);
            expect(portIdentifierFromName("UARTX")).toBe(null);
        });

        it("accepte la carte récoltée (USB MSP, récepteur UART1, GPS UART6, VTX + OSD + msp_2 UART7, ESC UART8)", () => {
            expect(recordingSerialProblem(board(DUMP), MSPCodes)).toBe(null);
        });

        it("refuse un USB sans MSP", () => {
            expect(recordingSerialProblem(board(replace("msp_1_uart", "UART2")), MSPCodes)).toMatch(/USB/);
        });

        it("refuse une carte sans aucun msp_N_uart (OSD et VTX en MSP ne comptent pas)", () => {
            const lines = replace("msp_1_uart", "NONE").map((l) =>
                l === "set msp_2_uart = UART7" ? "set msp_2_uart = NONE" : l,
            );
            // USB sans MSP : refusé d'abord pour l'USB
            expect(recordingSerialProblem(board(lines), MSPCodes)).toMatch(/USB/);
            // carte sans USB : refusé faute de port MSP
            const rec = board(lines);
            rec.msp[`${MSPCodes.MSP2_COMMON_SERIAL_CONFIG}:`] = hex(
                Uint8Array.from([2, 51, 0, 0, 0, 0, 5, 4, 0, 5, 57, 0, 0, 0, 0, 5, 4, 0, 5]),
            );
            expect(recordingSerialProblem(rec, MSPCodes)).toMatch(/aucun port avec MSP/);
        });

        it("refuse deux fonctions qui ne se partagent pas (récepteur et GPS sur UART6)", () => {
            const problem = recordingSerialProblem(board(replace("rx_uart", "UART6")), MSPCodes);
            expect(problem).toMatch(/UART6/);
            expect(problem).toMatch(/gps_uart/);
            expect(problem).toMatch(/rx_uart/);
        });

        it("VTX MSP seul sur son port : accepté (le VTX MSP apporte MSP) ; VTX SmartAudio avec msp_2 : refusé", () => {
            const alone = replace("osd_uart", "NONE").map((l) =>
                l === "set msp_2_uart = UART7" ? "set msp_2_uart = NONE" : l,
            );
            expect(recordingSerialProblem(board(alone), MSPCodes)).toBe(null);
            expect(recordingSerialProblem(board(replace("vtx_type", "SMARTAUDIO")), MSPCodes)).toMatch(/UART7/);
        });

        it("récepteur et télémétrie : selon le récepteur (SBUS oui, CRSF non), le récepteur changé hors ligne compte", () => {
            const lines = DUMP.map((l) =>
                l === "set telemetry_1_protocol = NONE"
                    ? "set telemetry_1_protocol = FRSKY_HUB"
                    : l === "set telemetry_1_uart = NONE"
                      ? "set telemetry_1_uart = UART1"
                      : l,
            );
            expect(recordingSerialProblem(board(lines), MSPCodes)).toMatch(/UART1/);
            expect(recordingSerialProblem(board(lines, [{ cli: "set serialrx_provider = SBUS" }]), MSPCodes)).toBe(
                null,
            );
            // même changement par l'onglet Récepteur (MSP_SET_RX_CONFIG)
            const rx = [{ code: MSPCodes.MSP_SET_RX_CONFIG, payload: hex(Uint8Array.from([SBUS, 0, 0])) }];
            expect(recordingSerialProblem(board(lines, rx), MSPCodes)).toBe(null);
        });

        it("port logiciel : ni MSP ni récepteur", () => {
            const rec = board(replace("rx_uart", "SOFT1"));
            rec.msp[`${MSPCodes.MSP2_COMMON_SERIAL_CONFIG}:`] = hex(
                Uint8Array.from([2, 20, 0, 0, 0, 0, 5, 4, 0, 5, 30, 0, 0, 0, 0, 5, 4, 0, 5]),
            );
            expect(recordingSerialProblem(rec, MSPCodes)).toMatch(/SOFT1/);
        });

        it("les « set » tapés hors ligne sont jugés, dans l'ordre", () => {
            const bad = [{ cli: "set rx_uart = UART6" }];
            expect(recordingSerialProblem(board(DUMP, bad), MSPCodes)).toMatch(/UART6/);
            // corrigé ensuite : accepté
            expect(recordingSerialProblem(board(DUMP, [...bad, { cli: "set rx_uart=NONE" }]), MSPCodes)).toBe(null);
            expect(recordingSerialProblem(board(DUMP, [{ cli: "SET MSP_1_UART = none" }]), MSPCodes)).toMatch(/USB/);
            // port absent de la carte : refusé par le CLI de la carte, rien ne change
            expect(recordingSerialProblem(board(DUMP, [{ cli: "set msp_1_uart = UART5" }]), MSPCodes)).toBe(null);
        });

        it("réglage absent du dump all (fonction non compilée) : pas de port", () => {
            const lines = DUMP.filter((l) => !/^set (gps_uart|esc_sensor_uart) =/.test(l)).concat(
                "set rx_uart = UART6",
            );
            expect(recordingSerialProblem(board(lines), MSPCodes)).toBe(null);
        });

        it("sans dump all, ou dump all sans msp_N_uart : rien à juger", () => {
            expect(recordingSerialProblem(board(undefined), MSPCodes)).toBe(null);
            expect(recordingSerialProblem(board(["set gyro_lpf1_static_hz = 250"]), MSPCodes)).toBe(null);
            // API inconnue, masques à 0 : 2026.12, jugé d'après le dump all
            expect(recordingSerialProblem(board(replace("rx_uart", "UART6"), [], ""), MSPCodes)).toMatch(/UART6/);
        });
    });
});
