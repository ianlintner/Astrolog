// VehicleTiers.js - DOM-free, shared freighter-tier lookup and purchase rule.
// All numbers come from balance.js; no caller hard-codes a price or spec.
import { BALANCE } from './balance.js';
import { netPerTrip, tripProgress } from './Economy.js';

export function getTier(id) {
    return BALANCE.vehicleTiers[id] ?? BALANCE.vehicleTiers[BALANCE.defaultVehicleTier];
}

export const DEFAULT_TIER = getTier(BALANCE.defaultVehicleTier);

// Expected net credits per day from one route with a tier's freighter, using
// the same trip maths as the game's economy (no warehouse bonus).
export function tierDailyNet(route, tier) {
    if (!route) return 0;
    const freighter = { capacity: tier.capacity, speed: tier.speed };
    return netPerTrip(route, freighter) * tripProgress(route.path, freighter.speed);
}

/**
 * The one purchase rule used by the AI and the headless sim.
 * Affordable means cost + reserve fits in credits. Among those, prefer the best
 * payback (daily net / cost) on the candidate route, with the cheapest tier as
 * tie-break/fallback. Returns null when nothing is affordable.
 */
export function pickTier(credits, reserve, candidateRoute = null) {
    const tiers = Object.values(BALANCE.vehicleTiers);
    const affordable = tiers.filter((tier) => tier.cost + reserve <= credits);
    if (affordable.length === 0) return null;

    let best = null;
    let bestPayback = -Infinity;
    for (const tier of affordable) {
        const payback = tierDailyNet(candidateRoute, tier) / tier.cost;
        // Cheapest wins ties (also the fallback when there is no candidate route).
        if (payback > bestPayback || (payback === bestPayback && tier.cost < best.cost)) {
            best = tier;
            bestPayback = payback;
        }
    }
    return best;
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
