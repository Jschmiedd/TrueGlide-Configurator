// TrueGlide Configurator - Copyright (C) 2026 TalkTrueFPV. Derived from Betaflight App.
// Free software under the GPL-3.0 license, WITHOUT ANY WARRANTY; see the LICENSE file.

/**
 * Ctrl+A (Cmd+A) inside a read-only text area selects only that area. Without it the browser selects the whole
 * page, so the CLI output and the open log were copied together (essai TG-2612-U2, 15/12/2026).
 * Returns true when the key was handled.
 */
export function selectAllInside(event: KeyboardEvent, element: HTMLElement | null | undefined): boolean {
    const isSelectAll =
        event.key.toLowerCase() === "a" && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
    const selection = globalThis.getSelection?.();
    if (!isSelectAll || !element || !selection) {
        return false;
    }
    event.preventDefault();
    const range = document.createRange();
    range.selectNodeContents(element);
    selection.removeAllRanges();
    selection.addRange(range);
    return true;
}
