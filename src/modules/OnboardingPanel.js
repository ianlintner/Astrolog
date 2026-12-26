// OnboardingPanel.js - the collapsible first-run checklist on the charter HUD.
// All state lives in Onboarding.js; this module only renders it into the DOM.
import { ONBOARDING_STEPS, STEP_LABELS, nextStepHint } from './Onboarding.js';

export class OnboardingPanel {
    constructor({ onDismiss } = {}) {
        this.root = document.getElementById('onboarding-checklist');
        if (!this.root) return;
        this.onDismiss = onDismiss ?? (() => {});

        this.root.innerHTML = `<details id="onboarding-checklist-details" open>
            <summary id="onboarding-checklist-summary">First-run checklist (0/4)</summary>
            <ol id="onboarding-steps">
                ${ONBOARDING_STEPS.map(
                    (key) => `<li data-step="${key}" class="pending">[ ] ${STEP_LABELS[key]}</li>`
                ).join('')}
            </ol>
            <div class="onboarding-footer">
                <p id="onboarding-hint" aria-live="polite"></p>
                <button type="button" id="onboarding-dismiss">Dismiss</button>
            </div>
        </details>`;

        this.details = this.root.querySelector('details');
        this.summary = this.root.querySelector('#onboarding-checklist-summary');
        this.hint = this.root.querySelector('#onboarding-hint');
        this.stepElements = Object.fromEntries(
            ONBOARDING_STEPS.map((key) => [key, this.root.querySelector(`[data-step="${key}"]`)])
        );
        this.root
            .querySelector('#onboarding-dismiss')
            .addEventListener('click', () => this.onDismiss());
    }

    render(state, charter = {}) {
        if (!this.root) return;
        const hidden = state?.dismissed === true || state?.completed === true;
        this.root.style.display = hidden ? 'none' : 'block';
        if (hidden) return;

        const done = ONBOARDING_STEPS.filter((key) => state?.steps?.[key] === true).length;
        this.summary.textContent = `First-run checklist (${done}/4 complete)`;
        for (const key of ONBOARDING_STEPS) {
            const element = this.stepElements[key];
            const complete = state?.steps?.[key] === true;
            element.className = complete ? 'done' : 'pending';
            element.textContent = `${complete ? '[x]' : '[ ]'} ${STEP_LABELS[key]}`;
        }
        // Runs every day tick: only touch the live region when the advice changes.
        const hint = nextStepHint(state, charter.credits, charter.ctx ?? null);
        if (this.hint.textContent !== hint) {
            this.hint.textContent = hint;
            // The hint wraps to two lines; expose the whole sentence on hover
            // without relying on an ellipsis that would hide the control name.
            this.hint.title = hint;
        }
        // The charter progress line is intentionally absent here: #charter-hud
        // already renders it directly above this checklist.
    }
}
