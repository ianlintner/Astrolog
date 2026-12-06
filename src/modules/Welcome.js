// Welcome.js - first-run / New charter welcome modal, charter selection and
// its persistence flag. localStorage access is failure-tolerant, matching
// astrolog-best in UIManager.
import { CHARTERS, getCharter } from './balance.js';
import { formatCredits, goalText } from './CharterCopy.js';

const ONBOARDED_KEY = 'astrolog-onboarded';

export function readOnboarded() {
    try {
        return localStorage.getItem(ONBOARDED_KEY) === '1';
    } catch {
        return false;
    }
}

export function markOnboarded() {
    try {
        localStorage.setItem(ONBOARDED_KEY, '1');
    } catch {
        // Private browsing / disabled storage: the modal simply reappears next load.
    }
}

export function clearOnboarded() {
    try {
        localStorage.removeItem(ONBOARDED_KEY);
    } catch {
        // Nothing to clear when storage is unavailable.
    }
}

export class WelcomeModal {
    constructor({ onStart = () => {} } = {}) {
        this.modal = document.getElementById('welcome-modal');
        this.startButton = this.modal?.querySelector('.start-button');
        this.onStart = onStart;
        this.selectedCharter = 'standard';
        // Help opens the same modal mid-game. In that mode the charter choice is
        // locked and Start only closes the modal, so an in-progress game can
        // never be wiped by an accidental "switch charter".
        this.isHelpMode = false;
        this.options = this.modal?.querySelector('#charter-options');
        this.options?.addEventListener('click', (event) => {
            if (this.isHelpMode) return;
            const option = event.target.closest('[data-charter]');
            if (!option || !Object.hasOwn(CHARTERS, option.dataset.charter)) return;
            this.selectCharter(option.dataset.charter);
        });
        this.startButton?.addEventListener('click', () => {
            const chosen = this.selectedCharter;
            const wasHelp = this.isHelpMode;
            this.hide();
            if (wasHelp) return;
            markOnboarded();
            this.onStart(chosen);
        });
        for (const option of this.modal?.querySelectorAll('[data-charter]') ?? []) {
            const definition = CHARTERS[option.dataset.charter];
            if (!definition) continue;
            const summary = option.querySelector('[data-charter-summary]');
            if (summary) summary.textContent = goalText(definition.id);
        }
        this.selectCharter('standard');
    }

    selectCharter(id) {
        const definition = getCharter(id);
        this.selectedCharter = definition.id;
        for (const option of this.modal?.querySelectorAll('[data-charter]') ?? []) {
            option.setAttribute(
                'aria-pressed',
                String(option.dataset.charter === this.selectedCharter)
            );
        }
        const target = this.modal?.querySelector('#charter-target-text');
        if (target) target.textContent = formatCredits(definition.target);
        const days = this.modal?.querySelector('#charter-days-text');
        if (days) days.textContent = String(definition.days);
        const extra = this.modal?.querySelector('#charter-goal-extra');
        if (extra) {
            extra.textContent =
                definition.minActiveRoutes > 0
                    ? ` with at least ${definition.minActiveRoutes} active routes`
                    : '';
        }
        const hint = this.modal?.querySelector('#charter-goal-hint');
        if (hint) {
            hint.textContent =
                definition.minActiveRoutes > 0
                    ? 'Express: a higher target in fewer days, with routes to keep alive.'
                    : 'Standard: the original charter, no route requirement.';
        }
    }

    // First run / New charter: the choice is offered. `showHelp` keeps the
    // current charter and turns the picker off for the duration of the modal.
    show(charterId = 'standard') {
        this.isHelpMode = false;
        if (this.options) this.options.hidden = false;
        if (this.modal) this.modal.style.display = 'flex';
        this.selectCharter(charterId);
    }

    showHelp(charterId = 'standard') {
        this.isHelpMode = true;
        if (this.options) this.options.hidden = true;
        if (this.modal) this.modal.style.display = 'flex';
        this.selectCharter(charterId);
    }

    hide() {
        if (this.modal) this.modal.style.display = 'none';
    }

    get isVisible() {
        return Boolean(this.modal) && getComputedStyle(this.modal).display !== 'none';
    }
}
