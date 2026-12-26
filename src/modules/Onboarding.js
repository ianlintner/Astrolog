// Onboarding.js - DOM-free first-run checklist state machine.
// Importable by node --test: no document, window or localStorage access here.
import { BALANCE } from './balance.js';
import { bestTradesFrom } from './Planner.js';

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
// `ctx` is optional so node tests can call this with state alone; the live HUD
// passes the planner context so advice follows the current route/shop state.
export function nextStepHint(state, credits = 0, ctx = null) {
    const next = ONBOARDING_STEPS.find((key) => state?.steps?.[key] !== true);
    if (next === 'depot') return depotHint(ctx);
    if (next === 'route') return routeHint(ctx);
    if (next === 'delivery') return deliveryHint(state, ctx);
    if (next === 'freighter') return freighterHint(credits);
    return '';
}

// A trade marked "Needs a depot at X" is only worth recommending if a route
// can be planned once that depot exists. Test the reverse direction with a
// read-only gameState that reports the candidate as owned.
function depotHint(ctx) {
    const base = 'Next: Buy Depot at a star that needs one.';
    if (!ctx?.plannerCtx || !ctx.selectedSystem) return base;
    const from = ctx.selectedSystem;
    const trades = bestTradesFrom(ctx.plannerCtx, from.id, { limit: 12 });
    const candidate = trades.find((trade) => {
        if (!/^Needs a depot at /.test(trade.reason ?? '')) return false;
        const target = ctx.plannerCtx.starSystemManager.getSystem(trade.to);
        if (!target) return false;
        const gameState = ctx.gameState ?? ctx.plannerCtx.gameState;
        const getDepotCount = (id) => (id === target.id ? 1 : gameState.getDepotCount(id));
        const withDepot = Object.assign(Object.create(gameState), {
            getDepotCount,
        });
        const ctxWithDepot = { ...ctx.plannerCtx, gameState: withDepot };
        const reverse = bestTradesFrom(ctxWithDepot, target.id, { limit: 12 });
        return reverse.some((option) => option.ok && option.to === from.id);
    });
    return candidate ? `Next: Buy Depot at ${candidate.toName}, then plan from here.` : base;
}

// Prefer a route that can actually be created right now. The first trade from
// the selected depot may be blocked once its depots and port slots are used;
// another player depot can still have a viable lane.
function routeHint(ctx) {
    const base = 'Next: select your depot, then press Plan.';
    if (!ctx?.plannerCtx) return base;
    const depots = (ctx.starSystemManager?.starSystems ?? []).filter(
        (system) => ctx.gameState.getDepotCount(system.id) > 0
    );
    const selectedId = ctx.selectedSystem?.id;
    const ordered = [
        ...depots.filter((system) => system.id === selectedId),
        ...depots.filter((system) => system.id !== selectedId),
    ];
    let sawDepotNeed = false;
    let sawFullPorts = false;
    for (const depot of ordered) {
        for (const trade of bestTradesFrom(ctx.plannerCtx, depot.id, { limit: 8 })) {
            if (trade.ok) {
                return depot.id === selectedId
                    ? `Next: press Plan from here to ${trade.toName}.`
                    : `Next: select ${depot.name}, then press Plan.`;
            }
            if (/^Needs a depot at /.test(trade.reason ?? '')) sawDepotNeed = true;
            if (/^Port slots full/.test(trade.reason ?? '')) sawFullPorts = true;
        }
    }
    if (sawDepotNeed) return depotHint(ctx);
    if (sawFullPorts) return 'Next: Buy a Port Slot or close a route, then press Plan.';
    if (ctx.vehicleManager?.getAvailableVehicles?.().length === 0) {
        return 'Next: Buy a freighter, then press Plan.';
    }
    return base;
}

// Only routes the player created can tick this checklist step; starter routes
// never appear in playerRouteIds, so "wait" is misleading with no player route.
function deliveryHint(state, ctx) {
    const base = 'Next: wait. Your freighter is on its way.';
    const ids = state?.playerRouteIds ?? [];
    if (ids.length === 0) return 'Next: create a route from your depot, then press Plan.';
    if (!ctx?.routeManager) return base;
    const active = (ctx.routeManager.routes ?? []).some(
        (route) => route.active && ids.includes(route.id)
    );
    return active ? base : 'Next: create a new route from your depot, then press Plan.';
}

function freighterHint(credits) {
    if (credits < CHEAPEST_FREIGHTER) {
        return `Next: save ${fmtCr(CHEAPEST_FREIGHTER)} cr for a new freighter.`;
    }
    const sorted = Object.values(BALANCE.vehicleTiers).sort((a, b) => a.cost - b.cost);
    const cheapest = sorted[0];
    const nextCheapest = sorted[1] ?? cheapest;
    if (credits < nextCheapest.cost) {
        return `Next: select ${cheapest.label}, then press Buy (only one affordable).`;
    }
    return 'Next: pick a freighter, then press Buy.';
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
