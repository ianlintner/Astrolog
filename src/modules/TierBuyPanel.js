// TierBuyPanel.js - DOM-free trade-off readout for the tier buy panel.
// Every number comes from balance.js / VehicleTiers.js; the route maths is the
// same shared economy used by the planner and the headless sim.
import { BALANCE } from './balance.js';
import { tripDays } from './Economy.js';
import { getTier, tierDailyNet } from './VehicleTiers.js';

// Map marker hints reuse the existing freighter sprite: same shape, tier-sized
// and tier-tinted. Presentation only; no gameplay values live here.
export const TIER_MARKERS = Object.freeze({
    starter: Object.freeze({ color: '#8f8', radius: 3 }),
    scout: Object.freeze({ color: '#0ff', radius: 3 }),
    hauler: Object.freeze({ color: '#fff2a8', radius: 4 }),
    liner: Object.freeze({ color: '#f80', radius: 6 }),
});

export function tierMarker(tierId) {
    const id = getTier(tierId).id;
    return TIER_MARKERS[id] ?? TIER_MARKERS.scout;
}

/**
 * One row of the shop's tier comparison. `daysPerHop` is the time a freighter
 * needs for a one-hyperlane hop: lower is faster. `netPerDay` is the expected
 * net credits per day on the best known active route (or a planner candidate
 * when the player has no route yet), and is 0 when no route is available.
 */
export function tierTradeoff(tierId, route = null, eventManager = null) {
    const tier = getTier(tierId);
    return Object.freeze({
        id: tier.id,
        label: tier.label,
        cost: tier.cost,
        capacity: tier.capacity,
        speed: tier.speed,
        daysPerHop: tripDays([0, 1]) / tier.speed,
        netPerDay: Math.floor(tierDailyNet(route, tier, eventManager)),
    });
}

/** All three rows, cheapest first, with the same candidate route. */
export function tierTradeoffs(route = null, eventManager = null) {
    return Object.keys(BALANCE.vehicleTiers)
        .sort((a, b) => BALANCE.vehicleTiers[a].cost - BALANCE.vehicleTiers[b].cost)
        .map((id) => tierTradeoff(id, route, eventManager));
}

/**
 * Best route to use for the comparison: the most profitable active player
 * route, otherwise the planner's highest net/day candidate (bestTradesFrom
 * rows), otherwise null. Pure: callers pass the data, this function no DOM.
 */
export function bestComparisonRoute(routes = [], candidates = []) {
    const active = routes.filter((route) => route?.active);
    const bestActive = active.reduce((best, route) => {
        const margin = route.effectiveProfit ?? route.profit ?? 0;
        return !best || margin > (best.effectiveProfit ?? best.profit ?? 0) ? route : best;
    }, null);
    if (bestActive) return bestActive;
    return candidates.reduce(
        (best, candidate) =>
            !best || (candidate.netPerDay ?? 0) > (best.netPerDay ?? 0) ? candidate : best,
        null
    );
}
