// TrueGlide : 2e relecture indépendante du 07/11/2026 (point 4). Le VRAI onglet Moteurs (MotorsTab.vue) est monté et
// branché sur une carte simulée qui reproduit le firmware (src/main/drivers/dshot.c : conversion MSP_SET_MOTOR avec le
// mode 3D QUI TOURNE ; msp.c : MSP_MOTOR relu ; enregistrement EEPROM). On regarde ce qui part vers les moteurs et si un
// moteur tourne, pas le texte du code. Cas séparés : test actif, jamais activé, quitter l'onglet, dialogues, armé,
// relecture douteuse, onglet caché, sauvegarde ratée.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, h, nextTick } from "vue";
import { setActivePinia } from "pinia";

// premier montage de l'onglet (chargement des modules) : plus de 5 s quand toute la suite tourne en parallèle
vi.setConfig({ testTimeout: 30000 });

globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

// ---------------------------------------------------------------- carte simulée (modèle du firmware, DShot) --------
const STOP = "STOP"; // DSHOT_CMD_MOTOR_STOP
const board = {
    runtime3d: false, // mode 3D qui tourne (featureIsEnabled après readEEPROM)
    stored3d: false, // mode 3D enregistré
    armed: false,
    firmwareResetsOnSave: true, // firmware TrueGlide corrigé (mixerApplySavedMotorConfig) ; false = 24a71eb
    out: [STOP, STOP, STOP, STOP], // motor_disarmed[] en unités DShot (ou STOP)
    setMotorLog: [], // chaque trame MSP_SET_MOTOR reçue (valeurs externes des 4 moteurs)
    spunAt: [], // chaque instant où un moteur a tourné (pour l'historique)
    rpm: [0, 0, 0, 0],
    failSave: false,
    reset() {
        Object.assign(this, {
            runtime3d: false,
            stored3d: false,
            armed: false,
            firmwareResetsOnSave: true,
            out: [STOP, STOP, STOP, STOP],
            setMotorLog: [],
            spunAt: [],
            rpm: [0, 0, 0, 0],
            failSave: false,
        });
    },
    fromExternal(v) {
        v = Math.min(2000, Math.max(1000, v));
        if (this.runtime3d) {
            return v === 1500 ? STOP : v < 1500 ? `arriere:${v}` : `avant:${v}`;
        }
        return v === 1000 ? STOP : `avant:${v}`;
    },
    toExternal(o) {
        if (o === STOP) {
            return this.runtime3d ? 1500 : 1000;
        }
        return Number(o.split(":")[1]);
    },
    spinning() {
        return this.out.some((o) => o !== STOP);
    },
    setMotors(values) {
        this.setMotorLog.push(values.slice(0, 4));
        this.out = values.slice(0, 4).map((v) => this.fromExternal(v));
        if (this.spinning()) {
            this.spunAt.push(this.out.slice());
        }
    },
    eepromWrite() {
        if (this.failSave) {
            throw new Error("sauvegarde interrompue");
        }
        this.runtime3d = this.stored3d;
        if (this.firmwareResetsOnSave) {
            this.out = [STOP, STOP, STOP, STOP];
        }
    },
};

// ---------------------------------------------------------------- MSP branché sur la carte simulée --------------
const fcRef = {};
vi.mock("@/js/msp", () => {
    const answer = (code, data) => {
        const FC = fcRef.FC;
        switch (code) {
            case 104: // MSP_MOTOR
                FC.motorData = [...board.out.map((o) => board.toExternal(o)), 0, 0, 0, 0];
                break;
            case 101: // MSP_STATUS
            case 150: // MSP_STATUS_EX
                FC.config.mode = board.armed ? 1 : 0;
                break;
            case 139: // MSP_MOTOR_TELEMETRY
                FC.motorTelemetryData.rpm = board.rpm.slice();
                break;
            case 36: // MSP_FEATURE_CONFIG
                FC.features.features.setMask(board.stored3d ? 1 << 12 : 0);
                break;
            case 37: // MSP_SET_FEATURE_CONFIG : la carte garde ce que l'écran envoie
                board.stored3d = FC.features.features.isEnabled("3D");
                break;
            case 214: {
                const v = [];
                for (let i = 0; i < data.length; i += 2) {
                    v.push(data[i] | (data[i + 1] << 8));
                }
                board.setMotors(v);
                break;
            }
            default:
                break;
        }
    };
    const MSP = {
        promise: async (code, data) => {
            answer(code, data);
            return {};
        },
        send_message: (code, data, _cb, callback) => {
            answer(code, data || []);
            if (typeof callback === "function") {
                callback();
            }
        },
    };
    return { default: MSP };
});
vi.mock("@/composables/useReboot", () => ({
    useReboot: () => ({
        saveToEeprom: async () => board.eepromWrite(),
        saveAndReboot: async () => board.eepromWrite(),
    }),
}));
vi.mock("@/js/Analytics", () => ({
    tracking: { sendSaveAndChangeEvents: () => {}, EVENT_CATEGORIES: { FLIGHT_CONTROLLER: "fc" } },
}));
vi.mock("@/js/localization", () => ({ i18n: { getMessage: (k) => k } }));
vi.mock("@/js/msp/MSPHelper", () => ({
    mspHelper: {
        setArmingEnabled: () => {},
        enableArming: (cb) => cb?.(),
        disableArming: (cb) => cb?.(),
        enableArmingForMotorTest: () => {},
        crunch: () => [],
    },
}));

globalThis.fetch = async () => ({ text: async () => "<svg></svg>" });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function settle(ms = 0) {
    await nextTick();
    await wait(ms);
    await nextTick();
}

let app;
let container;
let FC;

async function mountTab({ digital = true } = {}) {
    // no await between resetState() and the new Features: a Motors tab of the previous test may still be loading
    const Features = (await import("@/js/Features")).default;
    const { useFlightControllerStore } = await import("@/stores/fc");
    // the app's Pinia: src/js/pinia_instance makes it active when a module of the tab first imports it
    const { pinia } = await import("@/js/pinia_instance");
    setActivePinia(pinia);
    FC = useFlightControllerStore();
    fcRef.FC = FC;
    FC.resetState();
    FC.features.features = new Features(FC.config);
    FC.config.apiVersion = "1.47.0";
    FC.config.mode = 0;
    FC.motorConfig.mincommand = 1000;
    FC.motorConfig.maxthrottle = 2000;
    FC.motorConfig.motor_count = 4;
    FC.motorConfig.use_dshot_telemetry = true;
    FC.motor3dConfig.neutral = 1460;
    FC.pidAdvancedConfig.fast_pwm_protocol = digital ? 6 : 0; // DSHOT600 / PWM
    FC.pidAdvancedConfig.motorIdle = 5.5;
    FC.mixerConfig.mixer = 3; // Quad X
    FC.features.features = new Features(FC.config);
    FC.features.features.setMask(board.stored3d ? 1 << 12 : 0);
    const MotorsTab = (await import("../../src/components/tabs/MotorsTab.vue")).default;
    const ui = (await import("@nuxt/ui/vue-plugin")).default;
    container = document.createElement("div");
    document.body.appendChild(container);
    const UApp = (await import("@nuxt/ui/components/App.vue")).default;
    app = createApp({ render: () => h(UApp, null, { default: () => h(MotorsTab) }) });
    app.config.globalProperties.$t = (k) => k;
    app.config.warnHandler = () => {};
    app.use(ui);
    app.mount(container);
    await settle(400); // relecture de l'ouverture : deux lectures séparées de 150 ms
}

function unmountTab() {
    app?.unmount();
    container?.remove();
    app = null;
}

const testSwitch = () => {
    // l'interrupteur « Activer le test des moteurs » : celui de la ligne dont le libellé est motorsEnableControl
    const switches = [...container.querySelectorAll('[role="switch"]')];
    const found = switches.filter((sw) => {
        let e = sw;
        for (let i = 0; i < 4 && e; i++) {
            e = e.parentElement;
            if (e?.textContent?.includes("motorsEnableControl")) {
                return !e.textContent.includes("tfMotorsBenchLimit");
            }
        }
        return false;
    });
    if (found.length !== 1) {
        throw new Error(`interrupteur du test introuvable (${found.length})`);
    }
    return found[0];
};

const testOn = () => testSwitch().getAttribute("aria-checked") === "true";
async function clickTestSwitch() {
    testSwitch().click();
    await settle(400);
}
async function wheelMaster(times = 1, { focus = true } = {}) {
    // dernier curseur = maître ; la molette n'agit que si son curseur a le focus (audit M1)
    const thumbs = [...container.querySelectorAll('[role="slider"]')];
    const thumb = thumbs.at(-1);
    const target = thumb.closest("li") ?? thumb.parentElement;
    if (focus) {
        thumb.focus();
    } else {
        document.body.focus?.();
        thumb.blur();
    }
    for (let i = 0; i < times; i++) {
        target.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, bubbles: true, cancelable: true }));
        await settle(30);
    }
}
function clickButton(textKey) {
    const b = [...container.querySelectorAll("button")].find((x) => x.textContent.includes(textKey));
    if (!b) {
        throw new Error(`bouton ${textKey} absent`);
    }
    b.click();
}
function set3dOnScreen(on) {
    if (on) {
        FC.features.features.enable("3D");
    } else {
        FC.features.features.disable("3D");
    }
}

beforeEach(() => {
    board.reset();
    document.body.innerHTML = "";
});
afterEach(() => {
    unmountTab();
});

describe("onglet Moteurs monté sur une carte simulée (firmware DShot)", () => {
    it("ouverture : rien n'est envoyé aux moteurs", async () => {
        await mountTab();
        expect(board.setMotorLog).toEqual([]);
        expect(board.spinning()).toBe(false);
    });

    it("test actif : curseur levé puis interrupteur coupé -> arrêt 1000 envoyé, moteurs arrêtés", async () => {
        await mountTab();
        await clickTestSwitch();
        expect(testOn()).toBe(true);
        await wheelMaster(2);
        expect(board.spinning()).toBe(true); // le test marche vraiment
        await clickTestSwitch(); // coupé
        await settle(500); // relecture de confirmation
        expect(board.setMotorLog.at(-1)).toEqual([1000, 1000, 1000, 1000]);
        expect(board.spinning()).toBe(false);
        expect(board.setMotorLog.flat().every((v) => v >= 1000 && v <= 1300)).toBe(true); // limite au banc
    });

    for (const [depart, ecran] of [
        [false, true],
        [true, false],
    ]) {
        for (const fixedFw of [true, false]) {
            it(`TG-A1-5 : test utilisé, puis 3D ${ecran ? "coché" : "décoché"} et Sauvegarder (carte ${
                depart ? "en 3D" : "sans 3D"
            }, firmware ${fixedFw ? "corrigé" : "24a71eb"}) -> aucun moteur ne tourne`, async () => {
                board.stored3d = depart;
                board.runtime3d = depart;
                board.firmwareResetsOnSave = fixedFw;
                board.out = [STOP, STOP, STOP, STOP];
                await mountTab();
                await clickTestSwitch();
                await wheelMaster(2);
                await clickTestSwitch();
                await settle(500);
                expect(board.spinning()).toBe(false);
                const before = board.setMotorLog.length;
                set3dOnScreen(ecran);
                await settle(50);
                clickButton("saveAndReboot");
                await settle(800);
                expect(board.runtime3d).toBe(ecran);
                expect(board.spinning()).toBe(false);
                // les seules trames après le changement : l'arrêt de l'ANCIEN mode, envoyé avant l'enregistrement
                for (const frame of board.setMotorLog.slice(before)) {
                    expect(frame).toEqual(new Array(4).fill(depart ? 1500 : 1000));
                }
            });
        }
    }

    it("test jamais activé : 3D changé puis Sauvegarder -> aucune trame MSP_SET_MOTOR", async () => {
        await mountTab();
        set3dOnScreen(true);
        await settle(50);
        clickButton("saveAndReboot");
        await settle(800);
        expect(board.setMotorLog).toEqual([]);
        expect(board.spinning()).toBe(false);
    });

    it("carte armée par la radio : test refusé, rien envoyé", async () => {
        board.armed = true;
        await mountTab();
        await clickTestSwitch();
        expect(testOn()).toBe(false);
        await wheelMaster(2); // même en insistant sur le curseur
        expect(board.spinning()).toBe(board.out.some((o) => o !== STOP) && board.setMotorLog.length === 0);
        expect(board.setMotorLog).toEqual([]);
    });

    it("relecture douteuse (moteurs laissés à 1500 sur une carte sans 3D) : test refusé, rien envoyé", async () => {
        board.out = ["avant:1500", "avant:1500", "avant:1500", "avant:1500"];
        await mountTab();
        await clickTestSwitch();
        expect(testOn()).toBe(false);
        await wheelMaster(2); // même en insistant sur le curseur
        expect(board.spinning()).toBe(board.out.some((o) => o !== STOP) && board.setMotorLog.length === 0);
        expect(board.setMotorLog).toEqual([]);
    });

    it("relecture douteuse (tours moteur en télémesure) : test refusé", async () => {
        board.rpm = [0, 1200, 0, 0];
        await mountTab();
        await clickTestSwitch();
        expect(testOn()).toBe(false);
        await wheelMaster(2); // même en insistant sur le curseur
        expect(board.spinning()).toBe(board.out.some((o) => o !== STOP) && board.setMotorLog.length === 0);
        expect(board.setMotorLog).toEqual([]);
    });

    it("audit M1 : faire défiler la page au-dessus des curseurs (sans focus) ne change pas les moteurs", async () => {
        await mountTab();
        await clickTestSwitch();
        expect(testOn()).toBe(true);
        await wheelMaster(4, { focus: false });
        expect(board.spinning()).toBe(false);
        expect(board.setMotorLog.every((f) => f.every((v) => v === 1000))).toBe(true);
        await wheelMaster(2); // curseur cliqué : la molette agit
        expect(board.spinning()).toBe(true);
    });

    it("onglet caché pendant le test : arrêt envoyé", async () => {
        await mountTab();
        await clickTestSwitch();
        await wheelMaster(2);
        expect(board.spinning()).toBe(true);
        Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
        document.dispatchEvent(new Event("visibilitychange"));
        await settle(50);
        Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
        expect(board.spinning()).toBe(false);
        expect(board.setMotorLog.at(-1)).toEqual([1000, 1000, 1000, 1000]);
    });

    it("quitter l'onglet pendant le test : arrêt envoyé (valeur relue sur la carte en 3D : 1500)", async () => {
        board.stored3d = true;
        board.runtime3d = true;
        await mountTab();
        await clickTestSwitch();
        await wheelMaster(2);
        expect(board.spinning()).toBe(true);
        unmountTab();
        await settle(20);
        expect(board.spinning()).toBe(false);
        expect(board.setMotorLog.at(-1)).toEqual([1500, 1500, 1500, 1500]);
    });

    it("dialogues moteurs refusés tant que l'arrêt n'est pas relu (carte armée)", async () => {
        board.armed = true;
        await mountTab();
        for (const key of ["motorOutputReorderDialogOpen", "escDshotDirectionDialog-Open"]) {
            const b = [...container.querySelectorAll("button")].find((x) => x.textContent.includes(key));
            b?.click();
            await settle(50);
        }
        expect(board.setMotorLog).toEqual([]);
    });

    it("sauvegarde ratée : aucun repli sur l'écran, arrêt relu ensuite", async () => {
        await mountTab();
        set3dOnScreen(true);
        board.failSave = true;
        await settle(50);
        clickButton("saveAndReboot");
        await settle(800);
        expect(board.setMotorLog).toEqual([]);
        expect(board.spinning()).toBe(false);
    });

    // ---- audit du 07/11/2026 (F1, F2, F3) ----
    async function wheelMotor(index, times = 1, deltaY = -100) {
        const thumbs = [...container.querySelectorAll('[role="slider"]')];
        const thumb = thumbs[index];
        const target = thumb.closest("li") ?? thumb.parentElement;
        thumb.focus();
        for (let i = 0; i < times; i++) {
            target.dispatchEvent(new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true }));
            await settle(30);
        }
    }

    it("F1 : en 3D, toucher seulement le moteur 1 laisse les moteurs 2 à 4 à l'arrêt (1500), jamais 1000", async () => {
        board.stored3d = true;
        board.runtime3d = true;
        await mountTab();
        await clickTestSwitch();
        expect(testOn()).toBe(true);
        await wheelMotor(0, 2); // vers le haut
        await wheelMotor(0, 4, 100); // puis sous le milieu (autre sens)
        expect(board.setMotorLog.length).toBeGreaterThan(0);
        for (const frame of board.setMotorLog) {
            expect(frame.slice(1)).toEqual([1500, 1500, 1500]);
            expect(frame[0]).toBeGreaterThanOrEqual(1350);
            expect(frame[0]).toBeLessThanOrEqual(1650);
        }
        expect(board.setMotorLog.some((f) => f[0] > 1500)).toBe(true);
        expect(board.setMotorLog.some((f) => f[0] < 1500)).toBe(true);
    });

    it("F1 : sans 3D, toucher seulement le moteur 1 laisse les moteurs 2 à 4 à 1000", async () => {
        await mountTab();
        await clickTestSwitch();
        await wheelMotor(0, 2);
        expect(board.setMotorLog.length).toBeGreaterThan(0);
        for (const frame of board.setMotorLog) {
            expect(frame.slice(1)).toEqual([1000, 1000, 1000]);
            expect(frame[0]).toBeLessThanOrEqual(1300);
        }
    });

    it("F3 : interrupteur remis sur non pendant la relecture de la carte -> le test ne démarre pas", async () => {
        await mountTab();
        testSwitch().click();
        await settle(20); // relecture en cours (deux lectures à 150 ms d'écart)
        testSwitch().click();
        await settle(600);
        expect(testOn()).toBe(false);
        expect(board.setMotorLog.every((f) => f.every((v) => v === 1000))).toBe(true);
        expect(board.spinning()).toBe(false);
    });
});

describe("F2 : dernier contrôle avant la carte (useMotorTesting.sendMotorCommand)", () => {
    async function mountComposable({ stop, range }) {
        // a Motors tab of the previous test may still be loading and reads the active store: no await in between
        const Features = (await import("@/js/Features")).default;
        const { useFlightControllerStore } = await import("@/stores/fc");
        const { pinia } = await import("@/js/pinia_instance");
        setActivePinia(pinia);
        FC = useFlightControllerStore();
        fcRef.FC = FC;
        FC.resetState();
        FC.features.features = new Features(FC.config);
        const { ref: vref } = await import("vue");
        const { useMotorTesting } = await import("../../src/composables/motors/useMotorTesting");
        let api;
        const host = document.createElement("div");
        document.body.appendChild(host);
        const a = createApp({
            setup() {
                api = useMotorTesting(vref(false), () => {}, vref(true), vref(stop), vref(range));
                return () => h("div");
            },
        });
        a.mount(host);
        return { api, a };
    }
    it("hors test : seul l'arrêt relu passe ; pendant le test : valeurs hors plage refusées", async () => {
        const { api, a } = await mountComposable({ stop: 1500, range: { min: 1350, max: 1650 } });
        expect(api.sendMotorCommand([1600, 1500, 1500, 1500, 1500, 1500, 1500, 1500])).toBe(false);
        expect(api.sendMotorCommand(new Array(8).fill(1500))).toBe(true);
        api.motorsTestingEnabled.value = true;
        await settle(10);
        expect(api.motorValues.value.every((v) => v === 1500)).toBe(true);
        expect(api.masterValue.value).toBe(1500);
        expect(api.sendMotorCommand([1600, 1500, 1500, 1500, 1500, 1500, 1500, 1500])).toBe(true);
        expect(api.sendMotorCommand([1600, 1000, 1500, 1500, 1500, 1500, 1500, 1500])).toBe(false);
        expect(api.sendMotorCommand([2000, 1500, 1500, 1500, 1500, 1500, 1500, 1500])).toBe(false);
        const before = board.setMotorLog.length;
        api.sendMotorCommand([1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000]);
        expect(board.setMotorLog.length).toBe(before);
        api.motorsTestingEnabled.value = false;
        await settle(10);
        expect(board.setMotorLog.at(-1)).toEqual([1500, 1500, 1500, 1500]);
        a.unmount();
    });
});

describe("F4 : renvoi des valeurs moteurs pendant le test (garde d'1 s du firmware)", () => {
    it("moteur qui tourne : valeurs renvoyées toutes les 300 ms ; test coupé : plus rien", async () => {
        board.reset();
        await mountTab();
        await clickTestSwitch();
        const thumbs = [...container.querySelectorAll('[role="slider"]')];
        thumbs.at(-1).focus();
        (thumbs.at(-1).closest("li") ?? thumbs.at(-1).parentElement).dispatchEvent(
            new WheelEvent("wheel", { deltaY: -100, bubbles: true, cancelable: true }),
        );
        await settle(50);
        const n0 = board.setMotorLog.length;
        await settle(1000);
        const resent = board.setMotorLog.slice(n0);
        expect(resent.length).toBeGreaterThanOrEqual(3);
        expect(resent.every((f) => f.every((v) => v > 1000 && v <= 1300))).toBe(true);
        await clickTestSwitch();
        const n1 = board.setMotorLog.length;
        await settle(1000);
        expect(board.setMotorLog.length).toBe(n1);
        expect(board.setMotorLog.at(-1)).toEqual([1000, 1000, 1000, 1000]);
        unmountTab();
    });
});
