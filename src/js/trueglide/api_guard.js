// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// TrueGlide (04/12/2026, essai TG-2612-E1) : carte dont l'API MSP est plus récente que celle que ce logiciel connaît
// (Betaflight 2026.12, API 1.49 : ports par fonction…). Ses réponses peuvent être mal lues (onglet Ports : tous les
// ports « Désactivé », même MSP sur USB) : écrire renverrait ces valeurs fausses à la carte. Lecture seule : aucune
// écriture n'est envoyée, sauf le redémarrage (pour flasher un autre firmware).
import semver from "semver";

// écritures : codes qui changent un réglage ou agissent sur la carte (même règle que la carte hors ligne)
const WRITE_NAME = /^MSP2?_(COMMON_)?SET_|^MSP2_SET_|^MSP_EEPROM_WRITE$|^MSP_SELECT_SETTING$|^MSP_COPY_PROFILE$/;
// toujours permis : redémarrer la carte (vers le bootloader pour la flasher)
const ALWAYS_ALLOWED = new Set(["MSP_SET_REBOOT"]);

export function apiTooNew(apiVersion, maxSupported) {
    return Boolean(semver.valid(apiVersion) && semver.valid(maxSupported) && semver.gt(apiVersion, maxSupported));
}

// Fonction de garde pour MSP : (code) => nom de l'écriture refusée, sinon null.
export function makeWriteGuard(MSPCodes) {
    const names = new Map(Object.entries(MSPCodes).map(([name, code]) => [code, name]));
    return (code) => {
        const name = names.get(code);
        return name && WRITE_NAME.test(name) && !ALWAYS_ALLOWED.has(name) ? name : null;
    };
}
