// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.
// Date et heure dans un nom de fichier : celles de la montre du pilote, comme à l'écran (avant : temps universel).
const two = (n) => String(n).padStart(2, "0");

/** « 2027-01-01 » */
export function dayStamp(value = new Date()) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? "" : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** « 2027-01-01-12-12-16 » */
export function timeStamp(value = new Date()) {
    const d = new Date(value);
    return Number.isNaN(d.getTime())
        ? ""
        : `${dayStamp(d)}-${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}`;
}
