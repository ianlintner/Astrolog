// Onboarding.js - DOM-free first-run checklist state machine.
// Importable by node --test: no document, window or localStorage access here.
import { BALANCE } from './balance.js';
import { bestTradesFrom } from './Planner.js';
import { availableTierIds, getTier } from './VehicleTiers.js';

export const ONBOARDING_STEPS = Object.freeze(['depot', 'route', 'delivery', 'freighter']);

export const STEP_LABELS = Object.freeze({
    depot: 'Build a new depot',
    route: 'Create a route',
    delivery: 'Make your first delivery',
    freighter: 'Buy a freighter',
});

const fmtCr = (value) =>
    Math.floor(value)
        .toString()
        .replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');

// One plain instruction for the first unfinished step: the checklist names the
// goal, this says which control reaches it. Every string is short enough to
// wrap to two lines of the ~250px hint column without pushing the planner
// button below the 720px fold, so the hint is never clipped. Empty when all is
// done. `ctx` is optional so node tests can call this with state alone; the
// live HUD passes the planner context so advice follows the current route,
// depot and shop state.
export function nextStepHint(state, credits = 0, ctx = null) {
    const next = ONBOARDING_STEPS.find((key) => state?.steps?.[key] !== true);
    if (next === 'depot') return depotHint(ctx, credits);
    if (next === 'route') return routeHint(ctx);
    if (next === 'delivery') return deliveryHint(state, ctx);
    if (next === 'freighter') return freighterHint(credits, ctx);
    return '';
}

const NEEDS_DEPOT = /^Needs a depot at /;
const FULL_PORTS = /^Port slots full/;

// Read-only view of the player's depots with `systemId` owned, so a candidate
// can be tested without adding a depot. The planner never mutates gameState.
function withDepotAt(gameState, systemId) {
    const view = Object.create(gameState);
    view.getDepotCount = (id) => (id === systemId ? 1 : gameState.getDepotCount(id));
    return view;
}

// A star the hint can name: the selected star itself when it has no depot and
// a route from it can be planned once built ("Buy Depot here"), or the
// destination of a "Needs a depot" trade from it. That trade only runs in the
// reverse direction once the depot exists, so test that direction with a
// read-only gameState that reports the candidate as owned.
function depotCandidates(ctx) {
    const from = ctx.selectedSystem;
    const trades = bestTradesFrom(ctx.plannerCtx, from.id, { limit: 12 });
    const candidates = [];
    // The selected star itself: a first depot here ("Buy Depot here") is only
    // offered when a plan exists once that depot is built, i.e. a trade from
    // this star becomes possible with the depot it lacks.
    if (
        ctx.gameState.getDepotCount(from.id) === 0 &&
        bestTradesFrom(
            { ...ctx.plannerCtx, gameState: withDepotAt(ctx.gameState, from.id) },
            from.id,
            { limit: 8 }
        ).some((trade) => trade.ok)
    ) {
        candidates.push({ id: from.id, name: from.name, here: true });
    }
    for (const trade of trades) {
        if (!NEEDS_DEPOT.test(trade.reason ?? '')) continue;
        const target = ctx.plannerCtx.starSystemManager.getSystem(trade.to);
        if (!target) continue;
        const ctxWithDepot = {
            ...ctx.plannerCtx,
            gameState: withDepotAt(ctx.gameState, target.id),
        };
        const reverse = bestTradesFrom(ctxWithDepot, target.id, { limit: 12 });
        if (reverse.some((option) => option.ok && option.to === from.id)) {
            candidates.push({ id: target.id, name: target.name, here: false });
        }
    }
    return candidates;
}

// Short verbs keep the named variant inside two hint lines even for the
// longest generated star names.
function buyDepotHint(name, here) {
    return here ? `Next: Buy Depot here (${name}).` : `Next: Buy Depot at ${name}.`;
}

function depotHint(ctx, credits = ctx?.gameState?.credits ?? 0) {
    const affordable = credits >= BALANCE.depotCost;
    if (!ctx?.plannerCtx || !ctx.selectedSystem || !ctx.gameState) {
        return affordable
            ? 'Next: Buy Depot at a star that needs one.'
            : `Next: save ${fmtCr(BALANCE.depotCost)} cr for a depot.`;
    }
    if (!affordable) return `Next: save ${fmtCr(BALANCE.depotCost)} cr for a depot.`;
    const candidates = depotCandidates(ctx);
    // Several stars would work: name the first one anyway (a deterministic hint
    // a player can follow instead of guessing), and keep it to one line.
    const pick = candidates[0];
    return pick ? buyDepotHint(pick.name, pick.here) : 'Next: Buy Depot at a star that needs one.';
}

// Prefer a route that can actually be created right now. The first trade from
// the selected depot may be blocked once its depots and port slots are used;
// another player depot can still have a viable lane. Only depots that own a
// depot in the galaxy are considered, in star-system order so the advice is
// stable between ticks.
function routeHint(ctx) {
    const base = 'Next: select your depot, then press Plan.';
    if (!ctx?.plannerCtx || !ctx.starSystemManager || !ctx.gameState) return base;
    const depots = ctx.starSystemManager.starSystems.filter(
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
                    ? `Next: press Plan here to ${trade.toName}.`
                    : `Next: select ${depot.name}, then press Plan.`;
            }
            if (NEEDS_DEPOT.test(trade.reason ?? '')) sawDepotNeed = true;
            if (FULL_PORTS.test(trade.reason ?? '')) sawFullPorts = true;
        }
    }
    if (sawDepotNeed) return depotHint(ctx);
    if (sawFullPorts) return 'Next: buy a Port Slot or close a route, then Plan.';
    if (ctx.vehicleManager?.getAvailableVehicles?.().length === 0) {
        return 'Next: Buy a freighter, then Plan.';
    }
    if (depots.length === 0) return 'Next: buy a Depot, then press Plan.';
    return base;
}

// Only routes the player created can tick this checklist step; starter routes
// never appear in playerRouteIds, so "wait" is misleading with no player route
// on a live lane. A player route can be ticked by any delivery it makes, so
// "wait" is right only when one of them is still active.
function deliveryHint(state, ctx) {
    const base = 'Next: wait. Your freighter is on its way.';
    const reroute = 'Next: create a new route, then press Plan.';
    const create = 'Next: create a route, then press Plan.';
    const ids = state?.playerRouteIds ?? [];
    if (ids.length === 0) return ctx?.gameState ? routeHint(ctx) : create;
    if (!ctx?.routeManager) return base;
    const active = (ctx.routeManager.routes ?? []).some(
        (route) => route.active && ids.includes(route.id)
    );
    if (active) return base;
    // A closed route freed its freighter and its port slots: point at the next
    // route that can actually be planned rather than an unworkable "wait".
    return ctx.plannerCtx && ctx.starSystemManager ? routeHint(ctx) : reroute;
}

// Tiers the shop really offers right now. The one-time starter courier is
// included only when a caller supplies the live fleet (the HUD passes the
// vehicleManager in ctx) and the offer is still live; with no ctx at all the
// hint describes the permanent tiers rather than assuming the offer.
function shopTiers(ctx) {
    const fleetSize = ctx?.vehicleManager?.getCount?.() ?? ctx?.fleetSize ?? null;
    const charterId = ctx?.charterId ?? BALANCE.defaultCharter;
    return availableTierIds(fleetSize ?? Infinity, charterId)
        .map((id) => getTier(id))
        .sort((a, b) => a.cost - b.cost);
}

function freighterHint(credits, ctx) {
    const sorted = shopTiers(ctx);
    const cheapest = sorted[0];
    if (!cheapest) return 'Next: pick a freighter, then press Buy.';
    if (credits < cheapest.cost) {
        return `Next: save ${fmtCr(cheapest.cost)} cr for a freighter.`;
    }
    const nextCheapest = sorted[1] ?? cheapest;
    if (credits < nextCheapest.cost) {
        // The shop defaults to the Hauler, which is not affordable yet: name
        // the tier the player must select first, including when they already
        // picked it (the price gap is the reason to say it).
        if (ctx?.selectedTierId === cheapest.id) {
            return `Next: press Buy now, ${cheapest.label} is affordable.`;
        }
        return `Next: pick ${cheapest.label}, then Buy.`;
    }
    if (!ctx?.selectedTierId) return 'Next: pick a freighter, then press Buy.';
    const selected = sorted.find((tier) => tier.id === ctx.selectedTierId);
    if (!selected) return 'Next: pick an affordable freighter, then Buy.';
    if (credits < selected.cost) {
        return 'Next: pick an affordable freighter, then Buy.';
    }
    return `Next: press Buy (${selected.label}).`;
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
