// Onboarding.js - DOM-free first-run checklist state machine.
// Importable by node --test: no document, window or localStorage access here.
import { BALANCE } from './balance.js';

export const ONBOARDING_STEPS = Object.freeze(['depot', 'route', 'delivery', 'freighter']);

export const STEP_LABELS = Object.freeze({
    depot: 'Build a new depot',
    route: 'Create a route',
    delivery: 'Make your first delivery',
    freighter: 'Buy a freighter',
});

const CHEAPEST_FREIGHTER = Math.min(
    ...Object.values(BALANCE.vehicleTiers).map((tier) => tier.cost)
);
const fmtCr = (value) =>
    Math.floor(value)
        .toString()
        .replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');

// One plain instruction for the first unfinished step: the checklist names the
// goal, this says which control reaches it. Kept to one line of the 1280x720
// panel, whose planner button must stay above the fold. Empty when all is done.
export function nextStepHint(state, credits = 0) {
    const next = ONBOARDING_STEPS.find((key) => state?.steps?.[key] !== true);
    if (next === 'depot') return 'Next: Buy Depot at a star that needs one.';
    if (next === 'route') return 'Next: select your depot, then press Plan.';
    if (next === 'delivery') return 'Next: wait. Your freighter is on its way.';
    if (next === 'freighter') {
        return credits >= CHEAPEST_FREIGHTER
            ? 'Next: pick a freighter, then press Buy.'
            : `Next: save ${fmtCr(CHEAPEST_FREIGHTER)} cr for a new freighter.`;
    }
    return '';
}

const asCount = (value, fallback = null) => (Number.isFinite(value) ? value : fallback);

// Returning v4 saves must never be onboarded again: all steps already done.
export function completedOnboardingState() {
    return {
        steps: { depot: true, route: true, delivery: true, freighter: true },
        playerRouteIds: [],
        dismissed: false,
        completed: true,
        starterDepots: null,
        starterVehicles: null,
    };
}

export function createOnboardingState(data = {}) {
    const steps = {};
    for (const key of ONBOARDING_STEPS) steps[key] = data?.steps?.[key] === true;
    return {
        steps,
        playerRouteIds: Array.isArray(data?.playerRouteIds) ? [...data.playerRouteIds] : [],
        dismissed: data?.dismissed === true,
        completed:
            data?.completed === true ||
            (data?.steps !== undefined &&
                ONBOARDING_STEPS.every((key) => data.steps[key] === true)),
        starterDepots: asCount(data?.starterDepots),
        starterVehicles: asCount(data?.starterVehicles),
    };
}

export class Onboarding {
    // data = serialized state (or null for a brand-new charter). options carry the
    // starting depot/freighter counts captured after the starter world is created.
    constructor(data = null, options = {}) {
        this.state = createOnboardingState(data ?? {});
        if (this.state.starterDepots === null) {
            this.state.starterDepots = asCount(options.starterDepots);
        }
        if (this.state.starterVehicles === null) {
            this.state.starterVehicles = asCount(options.starterVehicles);
        }
    }

    get isHidden() {
        return this.state.dismissed || this.state.completed;
    }

    get doneCount() {
        return ONBOARDING_STEPS.filter((key) => this.state.steps[key]).length;
    }

    get isComplete() {
        return this.doneCount === ONBOARDING_STEPS.length;
    }

    tick(step, newlyCompleted) {
        if (this.state.steps[step]) return;
        this.state.steps[step] = true;
        newlyCompleted.push({ step, label: STEP_LABELS[step] });
    }

    // Observe a gameplay event. Returns the steps completed by this event so
    // callers can show one success toast each. Pure with respect to the DOM.
    observe(event, payload = {}) {
        const newlyCompleted = [];
        if (this.isHidden) return newlyCompleted;

        if (event === 'depot') {
            const count = asCount(payload.depotCount);
            if (
                count !== null &&
                this.state.starterDepots !== null &&
                count > this.state.starterDepots
            ) {
                this.tick('depot', newlyCompleted);
            }
        } else if (event === 'route') {
            const routeId = payload.routeId;
            if (routeId !== undefined && !this.state.playerRouteIds.includes(routeId)) {
                this.state.playerRouteIds.push(routeId);
            }
            if (routeId !== undefined) this.tick('route', newlyCompleted);
        } else if (event === 'delivery') {
            if (this.state.playerRouteIds.includes(payload.routeId)) {
                this.tick('delivery', newlyCompleted);
            }
        } else if (event === 'freighter') {
            const count = asCount(payload.vehicleCount);
            if (
                count !== null &&
                this.state.starterVehicles !== null &&
                count > this.state.starterVehicles
            ) {
                this.tick('freighter', newlyCompleted);
            }
        }

        if (this.isComplete) this.state.completed = true;
        return newlyCompleted;
    }

    dismiss() {
        this.state.dismissed = true;
    }

    reset(options = {}) {
        this.state = createOnboardingState({});
        this.state.starterDepots = asCount(options.starterDepots);
        this.state.starterVehicles = asCount(options.starterVehicles);
    }

    serialize() {
        return JSON.parse(JSON.stringify(this.state));
    }

    static restore(data, options = {}) {
        return new Onboarding(data, options);
    }
}
