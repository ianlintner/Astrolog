// OnboardingPanel.js - the collapsible first-run checklist on the charter HUD.
// All state lives in Onboarding.js; this module only renders it into the DOM.
import { ONBOARDING_STEPS, STEP_LABELS } from './Onboarding.js';

const fmt = (value) =>
    Math.floor(value)
        .toString()
        .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

export class OnboardingPanel {
    constructor({ onDismiss } = {}) {
        this.root = document.getElementById('onboarding-checklist');
        if (!this.root) return;
        this.onDismiss = onDismiss ?? (() => {});

        this.root.innerHTML = `<details id="onboarding-checklist-details" open>
            <summary id="onboarding-checklist-summary">First-run checklist (0/4)</summary>
            <ol id="onboarding-steps">
                ${ONBOARDING_STEPS.map(
                    (key) => `<li data-step="${key}" class="pending">⬜ ${STEP_LABELS[key]}</li>`
                ).join('')}
            </ol>
            <p id="onboarding-charter">
                Charter: reach <span id="onboarding-target">0</span> cr by Day
                <span id="onboarding-days">0</span> ·
                <span id="onboarding-progress">0 / 0 cr · Day 0</span>
            </p>
            <button type="button" id="onboarding-dismiss">Dismiss checklist</button>
        </details>`;

        this.details = this.root.querySelector('details');
        this.summary = this.root.querySelector('#onboarding-checklist-summary');
        this.stepElements = Object.fromEntries(
            ONBOARDING_STEPS.map((key) => [key, this.root.querySelector(`[data-step="${key}"]`)])
        );
        this.target = this.root.querySelector('#onboarding-target');
        this.days = this.root.querySelector('#onboarding-days');
        this.progress = this.root.querySelector('#onboarding-progress');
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
            element.textContent = `${complete ? '✅' : '⬜'} ${STEP_LABELS[key]}`;
        }

        const target = fmt(charter.target ?? 0);
        this.target.textContent = target;
        this.days.textContent = fmt(charter.days ?? 0);
        this.progress.textContent = `${fmt(charter.credits ?? 0)} / ${target} cr · Day ${fmt(
            charter.day ?? 0
        )}`;
    }
}
