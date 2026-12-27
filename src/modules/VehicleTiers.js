// VehicleTiers.js - DOM-free, shared freighter-tier lookup and purchase rule.
// All numbers come from balance.js; no caller hard-codes a price or spec.
import { BALANCE, getCharter } from './balance.js';
import { eventAccessors, fuelCost, trueMargin, tripProgress } from './Economy.js';

export function getTier(id) {
    return BALANCE.vehicleTiers[id] ?? BALANCE.vehicleTiers[BALANCE.defaultVehicleTier];
}

export const DEFAULT_TIER = getTier(BALANCE.defaultVehicleTier);

// Expected net credits per day from one route with a tier's freighter, using
// the same trip maths and dispatch modifiers as the game's economy (no
// warehouse bonus): margin x capacity - fuel at tripProgress per day.
export function tierDailyNet(route, tier, eventManager = null) {
    if (!route) return 0;
    const freighter = { capacity: tier.capacity, speed: tier.speed };
    const events = eventAccessors(route, eventManager);
    const margin = trueMargin(route, eventManager);
    return (
        (margin * freighter.capacity - fuelCost(route.path, events.fuel)) *
        tripProgress(route.path, freighter.speed, events.speed)
    );
}

/**
 * The one purchase rule used by the AI and the headless sim.
 * Affordable means cost + reserve fits in credits. Among those, prefer the best
 * payback (daily net / cost) on the candidate route, with the cheapest tier as
 * tie-break/fallback. Returns null when nothing is affordable.
 */
export function pickTier(credits, reserve, candidateRoute = null, eventManager = null) {
    const tiers = Object.values(BALANCE.vehicleTiers).filter((tier) => !tier.starterOnly);
    const affordable = tiers.filter((tier) => tier.cost + reserve <= credits);
    if (affordable.length === 0) return null;

    let best = null;
    let bestPayback = -Infinity;
    for (const tier of affordable) {
        const payback = tierDailyNet(candidateRoute, tier, eventManager) / tier.cost;
        // Cheapest wins ties (also the fallback when there is no candidate route).
        if (payback > bestPayback || (payback === bestPayback && tier.cost < best.cost)) {
            best = tier;
            bestPayback = payback;
        }
    }
    return best;
}

/**
 * The starter courier is a one-time charter offer: it is available only while
 * the fleet is still the two free starter hulls, and never after. The flag is
 * derived from fleet size, so old saves and reloads need no migration.
 */
export function starterOfferAvailable(fleetSize, charterId = BALANCE.defaultCharter) {
    const tier = getTier('starter');
    const allowed = getCharter(charterId).starterOffer === true;
    return Boolean(tier.starterOnly) && allowed && fleetSize <= BALANCE.starterFleetSize;
}

/**
 * Tier ids the player may buy at the current fleet size. The offer disappears
 * from the shop for good once the third hull joins the fleet; rivals always see
 * only the permanent tiers.
 */
export function availableTierIds(fleetSize, charterId = BALANCE.defaultCharter) {
    return tierIds().filter(
        (id) => id !== 'starter' || starterOfferAvailable(fleetSize, charterId)
    );
}

// Stable tier ids, cheapest first; useful for reports and tests.
export function tierIds() {
    return Object.keys(BALANCE.vehicleTiers).sort(
        (a, b) => BALANCE.vehicleTiers[a].cost - BALANCE.vehicleTiers[b].cost
    );
}

// Count vehicles per tier id (unknown/missing tiers count as the default).
export function tierMix(vehicles) {
    const mix = Object.fromEntries(tierIds().map((id) => [id, 0]));
    for (const vehicle of vehicles) {
        const id = getTier(vehicle.tier).id ?? vehicle.tier;
        mix[id] = (mix[id] ?? 0) + 1;
    }
    return mix;
}
