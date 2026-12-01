// Welcome.js - first-run / New charter welcome modal and its persistence flag.
// localStorage access is failure-tolerant, matching astrolog-best in UIManager.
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
    constructor() {
        this.modal = document.getElementById('welcome-modal');
        this.startButton = this.modal?.querySelector('.start-button');
        this.startButton?.addEventListener('click', () => {
            markOnboarded();
            this.hide();
        });
    }

    show() {
        if (this.modal) this.modal.style.display = 'flex';
    }

    hide() {
        if (this.modal) this.modal.style.display = 'none';
    }

    get isVisible() {
        return Boolean(this.modal) && getComputedStyle(this.modal).display !== 'none';
    }
}
