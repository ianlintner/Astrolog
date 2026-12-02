// PanelSections.js - user-resizable <details> sections in the side panel.
// The pure state helpers are DOM-free so node --test can import them directly.

export const PANEL_STATE_PREFIX = 'astrolog:panel:';

export function panelStateKey(id) {
    return `${PANEL_STATE_PREFIX}${id}`;
}

export function readPanelOpen(storage, id, defaultOpen = false) {
    try {
        const value = storage?.getItem(panelStateKey(id));
        if (value === 'open') return true;
        if (value === 'closed') return false;
    } catch {
        // Storage can be disabled by browser settings or privacy modes.
    }
    return defaultOpen;
}

export function savePanelOpen(storage, id, open) {
    try {
        storage?.setItem(panelStateKey(id), open ? 'open' : 'closed');
    } catch {
        // A failed write must never break panel interaction.
    }
}

export function browserStorage() {
    try {
        return globalThis.localStorage ?? null;
    } catch {
        return null;
    }
}

export class PanelSections {
    constructor({ root = globalThis.document, storage = browserStorage() } = {}) {
        this.storage = storage;
        this.sections = [...(root?.querySelectorAll('details[data-panel-section]') ?? [])].map(
            (element) => ({
                element,
                id: element.dataset.panelSection,
                defaultOpen: element.dataset.defaultOpen === 'true',
            })
        );
        for (const section of this.sections) {
            section.element.open = readPanelOpen(this.storage, section.id, section.defaultOpen);
            section.element.addEventListener('toggle', () => {
                savePanelOpen(this.storage, section.id, section.element.open);
            });
        }
    }
}
