// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Types of setup_progress.js for the TypeScript modules that use it (tab_switch.ts).

export declare const setupProgress: { key: string; done: Record<string, unknown>; hidden: boolean };
export declare function loadSetupProgress(): void;
export declare function setStepDone(tab: string, done: boolean): void;
export declare function setGuideHidden(hidden: boolean): void;
export declare function currentProgress(): unknown;
