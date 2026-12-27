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
    constructor({ onStart = () => {}, onVisibilityChange = () => {} } = {}) {
        this.modal = document.getElementById('welcome-modal');
        this.startButton = this.modal?.querySelector('.start-button');
        this.onStart = onStart;
        // The game pauses its day clock while this modal is open. Every open
        // and close path goes through show/showHelp/hide and notifies here, so
        // first-run, Help, Escape and gamepad launches all resume the clock.
        this.onVisibilityChange = onVisibilityChange;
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
        this.startButton?.addEventListener('click', () => this.activateStart());
        // Mid-game Help can be dismissed with Escape, just like the planner
        // and notification panels. A first-run charter choice is deliberately
        // not dismissible: launching is the only way out of the title screen.
        document.addEventListener('keydown', (event) => this.onKeyDown(event));
        // AS-FIT: gamepad A (button 0) launches during the first-run window.
        // Polling starts with show()/showHelp() and stops on hide(), so no rAF
        // loop survives the modal. Each controller keeps its own press edge:
        // an absent controller is not a release for the others, and a controller
        // first seen with A already held cannot launch or close Help until it
        // has been released and pressed again.
        this.gamepadPressed = new Map();
        this.gamepadIds = new WeakMap();
        this.nextGamepadId = 0;
        this.gamepadFrame = null;
        this.pollGamepad = () => {
            this.gamepadFrame = null;
            if (!this.isVisible) return;
            this.pollGamepadOnce();
            if (this.isVisible) this.gamepadFrame = requestAnimationFrame(this.pollGamepad);
        };
        for (const option of this.modal?.querySelectorAll('[data-charter]') ?? []) {
            const definition = CHARTERS[option.dataset.charter];
            if (!definition) continue;
            const summary = option.querySelector('[data-charter-summary]');
            // Cards show the headline numbers; the route condition is already
            // on the meta line and in the charter brief, so keep this short.
            if (summary)
                summary.textContent = `${formatCredits(definition.target)} cr by Day ${definition.days}`;
        }
        this.selectCharter('standard');
    }

    // Single launch path shared by click, Enter and gamepad A.
    activateStart() {
        if (!this.isVisible) return;
        const chosen = this.selectedCharter;
        const wasHelp = this.isHelpMode;
        this.hide();
        if (wasHelp) return;
        markOnboarded();
        this.onStart(chosen);
    }

    // Keyboard: Escape closes Help; Enter launches the *selected* charter from
    // the first-run window no matter which control has focus. A focused charter
    // card must neither launch itself nor change the selection; preventDefault
    // suppresses its native Enter click, so keyboard users switch cards with
    // Space and launch with Enter. Modified Enter (Ctrl/Cmd/Alt/Shift) and
    // auto-repeat are never launch shortcuts; Help closes with Escape or its
    // button, never with Enter.
    onKeyDown(event) {
        if (!this.isVisible) return;
        if (event.key === 'Escape' && this.isHelpMode) {
            event.preventDefault();
            this.hide();
            return;
        }
        if (
            event.key !== 'Enter' ||
            event.repeat ||
            this.isHelpMode ||
            event.ctrlKey ||
            event.metaKey ||
            event.altKey ||
            event.shiftKey
        )
            return;
        event.preventDefault();
        this.activateStart();
    }

    readGamepads() {
        try {
            const pads = navigator.getGamepads?.() ?? [];
            return [...pads].filter((pad) => pad?.connected && pad.buttons?.length > 0);
        } catch {
            return [];
        }
    }

    // Gamepad.index is the stable id. Pads without one (older browsers/mocks)
    // get a per-object id, so a pad landing in a reused slot can never inherit
    // another controller's pressed edge.
    gamepadIndex(pad) {
        const index = pad.index;
        if (Number.isInteger(index) && index >= 0) return `pad-${index}`;
        let id = this.gamepadIds.get(pad);
        if (id === undefined) {
            id = `anonymous-${this.nextGamepadId++}`;
            this.gamepadIds.set(pad, id);
        }
        return id;
    }

    // One pure step of the gamepad state machine: given the current
    // controller list, record each controller's A state and report whether a
    // fresh press edge landed. `this.gamepadPressed` is the per-controller map
    // of the previous poll; controllers missing from the list are dropped, so
    // a controller that returns still holding A is treated as new and must
    // release before it can launch.
    advanceGamepad(pads = this.readGamepads()) {
        const pressedIds = new Set();
        let launched = false;
        for (const pad of pads) {
            const id = this.gamepadIndex(pad);
            pressedIds.add(id);
            const pressed = Boolean(pad?.buttons?.[0]?.pressed);
            const wasPressed = this.gamepadPressed.get(id);
            this.gamepadPressed.set(id, pressed);
            if (wasPressed === undefined) continue;
            if (pressed && !wasPressed) launched = true;
        }
        for (const id of [...this.gamepadPressed.keys()]) {
            if (!pressedIds.has(id)) this.gamepadPressed.delete(id);
        }
        return launched;
    }

    // Run one poll tick against the live controller list and act on a fresh
    // press. Kept separate from the rAF loop so the edge logic can be driven
    // synchronously by tests, and so a launch closes the modal (and stops
    // polling) exactly once.
    pollGamepadOnce() {
        if (!this.isVisible) return false;
        const launched = this.advanceGamepad();
        if (launched) this.activateStart();
        return launched;
    }

    // Restart on every opening: a held A from the previous session must be
    // released before it can launch again. State starts empty so the first
    // poll only records each pad's current state.
    startGamepadPolling() {
        this.gamepadPressed.clear();
        if (this.gamepadFrame === null) {
            this.gamepadFrame = requestAnimationFrame(this.pollGamepad);
        }
    }

    stopGamepadPolling() {
        if (this.gamepadFrame !== null) {
            cancelAnimationFrame(this.gamepadFrame);
            this.gamepadFrame = null;
        }
        this.gamepadPressed.clear();
    }

    selectCharter(id) {
        const definition = getCharter(id);
        this.selectedCharter = definition.id;
        for (const option of this.modal?.querySelectorAll('[data-charter]') ?? []) {
            option.setAttribute(
                'aria-pressed',
                String(option.dataset.charter === this.selectedCharter)
            );
            const indicator = option.querySelector('.charter-select');
            if (indicator) {
                const selected = option.dataset.charter === this.selectedCharter;
                indicator.textContent = selected ? '● SELECTED' : '○ SELECT';
            }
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

    // data-welcome-mode is the single DOM-side mirror of isHelpMode (CSS keys
    // off it, the JS state stays authoritative): every path that opens or
    // closes the modal goes through here, so the attribute can never disagree
    // with isHelpMode or linger after the modal is hidden.
    syncWelcomeMode() {
        if (!this.modal) return;
        if (this.isVisible) this.modal.dataset.welcomeMode = this.isHelpMode ? 'help' : 'charter';
        else delete this.modal.dataset.welcomeMode;
    }

    // First run / New charter: the choice is offered. `showHelp` keeps the
    // current charter and turns the picker off for the duration of the modal.
    show(charterId = 'standard') {
        this.isHelpMode = false;
        if (this.options) this.options.hidden = false;
        const hint = this.modal?.querySelector('#charter-goal-hint');
        if (hint) hint.hidden = false;
        const escHint = this.modal?.querySelector('#welcome-esc-hint');
        if (escHint) escHint.hidden = true;
        if (this.startButton) this.startButton.textContent = 'LAUNCH CHARTER →';
        if (this.modal) this.modal.style.display = 'flex';
        this.syncWelcomeMode();
        this.selectCharter(charterId);
        this.startGamepadPolling();
        this.onVisibilityChange(true);
    }

    showHelp(charterId = 'standard') {
        this.isHelpMode = true;
        if (this.options) this.options.hidden = true;
        const hint = this.modal?.querySelector('#charter-goal-hint');
        if (hint) hint.hidden = true;
        const escHint = this.modal?.querySelector('#welcome-esc-hint');
        if (escHint) escHint.hidden = false;
        // Closing Help must never feel like restarting the run.
        if (this.startButton) this.startButton.textContent = 'CLOSE HELP ×';
        if (this.modal) this.modal.style.display = 'flex';
        this.syncWelcomeMode();
        this.selectCharter(charterId);
        this.startGamepadPolling();
        this.onVisibilityChange(true);
    }

    hide() {
        this.stopGamepadPolling();
        if (this.modal) this.modal.style.display = 'none';
        this.syncWelcomeMode();
        this.onVisibilityChange(false);
    }

    get isVisible() {
        return Boolean(this.modal) && getComputedStyle(this.modal).display !== 'none';
    }
}
