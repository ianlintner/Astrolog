// Welcome.js - first-run / New charter welcome modal, charter selection and
// its persistence flag. localStorage access is failure-tolerant, matching
// astrolog-best in UIManager.
import { CHARTERS, getCharter } from './balance.js';
import { formatCredits } from './CharterCopy.js';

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
        const options = this.modal?.querySelector('#charter-options');
        options?.addEventListener('click', (event) => {
            const option = event.target.closest('[data-charter]');
            if (!option || !CHARTERS[option.dataset.charter]) return;
            this.selectCharter(option.dataset.charter);
        });
        this.startButton?.addEventListener('click', () => {
            markOnboarded();
            const chosen = this.selectedCharter;
            this.hide();
            this.onStart(chosen);
        });
        for (const option of this.modal?.querySelectorAll('[data-charter]') ?? []) {
            const definition = CHARTERS[option.dataset.charter];
            const summary = option.querySelector('[data-charter-summary]');
            if (summary) {
                summary.textContent =
                    definition.minActiveRoutes > 0
                        ? `${formatCredits(definition.target)} credits by Day ${definition.days}, ${definition.minActiveRoutes} active routes at the deadline`
                        : `${formatCredits(definition.target)} credits by Day ${definition.days}`;
            }
        }
        this.selectCharter('standard');
    }

    selectCharter(id) {
        this.selectedCharter = getCharter(id).id;
        const definition = getCharter(id);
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

    // Opening the modal defaults to the charter actually being played.
    show(charterId = 'standard') {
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
