// PhoneDrawer.js - responsive bottom drawer for the phone layout.
// Pure state helpers stay DOM-free so node --test can import them directly.

export const PHONE_BREAKPOINT = 600;

export function isPhoneWidth(width) {
    return Number(width) <= PHONE_BREAKPOINT;
}

export function setDrawerExpanded(expanded) {
    return { expanded: Boolean(expanded) };
}

export function toggleDrawer(state) {
    return { expanded: !state.expanded };
}

// Route planning keeps the map usable: selecting an origin (or pressing
// "Plan from") collapses the drawer to a peek so the destination can be
// tapped; the preview reopens it so the route can be confirmed.
export function drawerForPlannerStep(expanded, step) {
    if (step === 'origin') return false;
    if (step === 'preview') return true;
    return expanded;
}

export class PhoneDrawer {
    constructor({ root = globalThis.document, onToggle = () => {} } = {}) {
        this.panel = root?.getElementById('ui-panel') ?? null;
        this.button = root?.getElementById('drawer-toggle') ?? null;
        this.onToggle = onToggle;
        this.expanded = false;
        this.button?.addEventListener('click', () => this.setExpanded(!this.expanded));
    }

    get isPhone() {
        return isPhoneWidth(globalThis.innerWidth ?? 0);
    }

    setExpanded(expanded) {
        const next = setDrawerExpanded(expanded).expanded;
        if (!this.isPhone || next === this.expanded) return;
        this.expanded = next;
        if (this.panel) this.panel.classList.toggle('drawer-expanded', next);
        if (this.button) this.button.setAttribute('aria-expanded', String(next));
        this.onToggle(next);
    }

    toggle() {
        this.setExpanded(toggleDrawer({ expanded: this.expanded }).expanded);
    }

    applyPlannerStep(step) {
        this.setExpanded(drawerForPlannerStep(this.expanded, step));
    }

    collapseForMap() {
        if (this.isPhone) this.setExpanded(false);
    }
}
