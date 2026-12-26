// Economy.js - pure, DOM-free trip, running-cost and market-pressure maths.
import { BALANCE } from './balance.js';

// A path of N systems crosses N-1 hyperlanes.
export function routeHops(path) {
    if (!Array.isArray(path) || path.length < 2) return 0;
    return path.length - 1;
}

export function tripDays(path, speedMult = 1) {
    const days = BALANCE.baseDays + BALANCE.daysPerHop * routeHops(path);
    if (!speedMult || speedMult === 1) return days;
    return Math.round((days / speedMult) * 10) / 10;
}

export function fuelCost(path, fuelMult = 1) {
    return Math.round(BALANCE.fuelPerHop * routeHops(path) * fuelMult);
}

// Fraction of a trip completed in one day (a speed-1 freighter finishes in tripDays days).
export function tripProgress(path, speed = 1, speedMult = 1) {
    const baseDays = BALANCE.baseDays + BALANCE.daysPerHop * routeHops(path);
    return (speed * speedMult) / baseDays;
}

export function dailyUpkeep(vehicleCount) {
    return vehicleCount * BALANCE.dailyUpkeepPerVehicle;
}

// Keys used by MarketPressure: a directional lane and its two markets.
export function laneKey(from, to, good) {
    return `${from}>${to}:${good}`;
}

export function exportMarketKey(from, good) {
    return `export:${from}:${good}`;
}

export function importMarketKey(to, good) {
    return `import:${to}:${good}`;
}

// The margin a route currently earns: saturation writes effectiveProfit, and
// routes without that field (plain test fixtures, fresh routes) use base profit.
export function routeMargin(route) {
    return route?.effectiveProfit ?? route?.profit ?? 0;
}

// Dispatch modifiers for one route, exactly as the game and sim read them.
export function eventAccessors(route, eventManager = null) {
    return {
        margin: eventManager?.marginMultiplier?.(route) ?? 1,
        speed: eventManager?.speedMultiplier?.(route) ?? 1,
        fuel: eventManager?.fuelMultiplier?.(route) ?? 1,
    };
}

// True margin for a route under the dispatch modifiers. MarketPressure.apply
// caches the already-multiplied margin on `effectiveProfit`, so a cached route
// is read as-is (never multiplied twice); a bare route (no cache) gets the
// dispatch multiplier once here. A rival's route is never modified
// (Events.applies), so its multiplier is 1 and this equals its margin.
export function trueMargin(route, eventManager = null) {
    if (Number.isFinite(route?.effectiveProfit))
        return Math.max(1, Math.floor(route.effectiveProfit));
    return Math.max(
        1,
        Math.floor((route?.profit ?? 0) * eventAccessors(route, eventManager).margin)
    );
}

export function deliveryProfit(route, vehicle, warehouseBonus = 0) {
    return Math.floor(routeMargin(route) * vehicle.capacity * (1 + warehouseBonus));
}

export function netPerTrip(route, vehicle, warehouseBonus = 0, fuelMult = 1) {
    return deliveryProfit(route, vehicle, warehouseBonus) - fuelCost(route.path, fuelMult);
}

// Gross scheduled income before any running cost.
export function grossDailyIncome(routes, vehicles) {
    let total = 0;
    for (const route of routes) {
        if (!route.active) continue;
        const vehicle = vehicles.find((v) => v.id === route.vehicleId);
        if (!vehicle) continue;
        total += routeMargin(route) * vehicle.capacity * tripProgress(route.path, vehicle.speed);
    }
    return total;
}

// Expected net credits per day: gross - fuel - upkeep for every owned freighter
// (assigned or idle) - trade-rights maintenance.
export function netDailyIncome(routes, vehicles, tradeRights = 0, eventManager = null) {
    let income = 0;
    for (const route of routes) {
        if (!route.active) continue;
        const vehicle = vehicles.find((v) => v.id === route.vehicleId);
        if (!vehicle) continue;
        const events = eventAccessors(route, eventManager);
        // MarketPressure.apply already stamps the dispatch multiplier onto
        // effectiveProfit, so trueMargin multiplies only an uncached margin and
        // never squares the dispatch. This formula is the same one the planner,
        // route list and tier shop use.
        // netDailyIncome is the no-warehouse-bonus basis the HUD, planner and
        // headless sim all use: floor((margin x capacity - fuel) x per-day).
        const margin = trueMargin(route, eventManager);
        const tripsPerDay = tripProgress(route.path, vehicle.speed, events.speed);
        income += (margin * vehicle.capacity - fuelCost(route.path, events.fuel)) * tripsPerDay;
    }
    const costs = dailyUpkeep(vehicles.length) + tradeRights * BALANCE.tradeRightsMaintenancePerDay;
    return Math.floor(income - costs);
}

function moveToward(current, target) {
    if (target > current) return Math.min(target, current + BALANCE.saturationGrowthPerDay);
    if (target < current) return Math.max(target, current - BALANCE.saturationRecoveryPerDay);
    return current;
}

function smoothMap(map, targets) {
    for (const key of new Set([...map.keys(), ...targets.keys()])) {
        const next = moveToward(map.get(key) ?? 0, targets.get(key) ?? 0);
        if (next <= 0) map.delete(key);
        else map.set(key, next);
    }
}

function increment(map, key, amount = 1) {
    map.set(key, (map.get(key) ?? 0) + amount);
}

// Factor for one route given a set of pressure counts (current or prospective).
function factorWithCounts(route, lanes, exportMarkets, importMarkets) {
    const lane = lanes.get(laneKey(route.from, route.to, route.good)) ?? 0;
    const exporting = exportMarkets.get(exportMarketKey(route.from, route.good)) ?? 0;
    const importing = importMarkets.get(importMarketKey(route.to, route.good)) ?? 0;
    const loss = (pressure, perRoute) =>
        Math.min(Math.max(0, pressure - 1) * perRoute, BALANCE.saturationMax);
    const combined =
        (1 - loss(lane, BALANCE.saturationPerLaneRoute)) *
        (1 - loss(exporting, BALANCE.saturationPerMarketRoute)) *
        (1 - loss(importing, BALANCE.saturationPerMarketRoute));
    return Math.max(1 - BALANCE.saturationMax, combined);
}

/**
 * Shared, smoothed route counts for lanes and markets. Player and AI routes are
 * supplied by source functions so both sides erode the same margins. Pure: no
 * DOM, no timers, no game-state references.
 */
export class MarketPressure {
    constructor(sourceFns = [], eventManager = null) {
        this.sourceFns = sourceFns;
        this.eventManager = eventManager;
        this.lanes = new Map();
        this.exportMarkets = new Map();
        this.importMarkets = new Map();
    }

    reset() {
        this.lanes.clear();
        this.exportMarkets.clear();
        this.importMarkets.clear();
    }

    allRoutes() {
        return this.sourceFns.flatMap((source) => source());
    }

    // Move the smoothed counts toward today's active-route counts. Filling is
    // quicker than recovery, so a new rival is felt at once and its exit is not.
    update(routes) {
        const lanes = new Map();
        const exports = new Map();
        const imports = new Map();
        for (const route of routes) {
            if (!route.active) continue;
            increment(lanes, laneKey(route.from, route.to, route.good));
            increment(exports, exportMarketKey(route.from, route.good));
            increment(imports, importMarketKey(route.to, route.good));
        }
        smoothMap(this.lanes, lanes);
        smoothMap(this.exportMarkets, exports);
        smoothMap(this.importMarkets, imports);
    }

    // Fraction of base margin left after lane + export-market + import-market
    // pressure. One route on a lane is the unpressured baseline.
    factor(route) {
        return factorWithCounts(route, this.lanes, this.exportMarkets, this.importMarkets);
    }

    // Margin of a route under a pressure factor. The dispatch multiplier is
    // part of the base margin (applied before flooring), so every surface that
    // prints the margin and every payout that uses it see the same integer.
    effectiveMargin(route, factor) {
        const base = route?.profit ?? 0;
        const eventMult = this.eventManager?.marginMultiplier?.(route) ?? 1;
        return Math.max(1, Math.floor(base * factor * eventMult));
    }

    // Dispatch margin multiplier for one route (1 without an active dispatch).
    eventFactor(route) {
        return this.eventManager?.marginMultiplier?.(route) ?? 1;
    }

    margin(route) {
        return this.effectiveMargin(route, this.factor(route));
    }

    // Read-only snapshot of today's counts with `extraRoutes` more trips on the
    // candidate's lane and both of its markets. Used to price a route *before*
    // creating it, and to measure the saturation it would cause on other routes.
    prospectiveCounts(route, extraRoutes = 1) {
        const counts = {
            lanes: new Map(this.lanes),
            exportMarkets: new Map(this.exportMarkets),
            importMarkets: new Map(this.importMarkets),
        };
        const extra = Math.max(0, extraRoutes);
        if (!extra || !route) return counts;
        increment(counts.lanes, laneKey(route.from, route.to, route.good), extra);
        increment(counts.exportMarkets, exportMarketKey(route.from, route.good), extra);
        increment(counts.importMarkets, importMarketKey(route.to, route.good), extra);
        return counts;
    }

    prospectiveFactor(route, extraRoutes = 1) {
        const counts = this.prospectiveCounts(route, extraRoutes);
        return factorWithCounts(route, counts.lanes, counts.exportMarkets, counts.importMarkets);
    }

    prospectiveMargin(route, extraRoutes = 1) {
        return this.effectiveMargin(route, this.prospectiveFactor(route, extraRoutes));
    }

    countsFactor(route, counts) {
        return factorWithCounts(route, counts.lanes, counts.exportMarkets, counts.importMarkets);
    }

    marginWithCounts(route, counts) {
        return this.effectiveMargin(route, this.countsFactor(route, counts));
    }

    // Cache the current margin on every route (pressure and dispatch
    // modifiers) so earnings, planners and the UI all read one number.
    apply(routes) {
        for (const route of routes) route.effectiveProfit = this.margin(route);
    }

    refresh() {
        const routes = this.allRoutes();
        this.update(routes);
        this.apply(routes);
    }

    // Re-price already-cached margins in place after a dispatch is resolved.
    // Must not advance the smoothed counts: that would double-count today's
    // routes and change the balance simulation. Rivals have no dispatch
    // modifiers, so their multiplier is 1 and their cached margin is unchanged.
    reapply() {
        this.apply(this.allRoutes());
    }

    // Best currently effective margin for a good in one of a system's markets.
    marketMargin(systemId, goodId, role) {
        let best = null;
        for (const route of this.allRoutes()) {
            if (!route.active || route.good !== goodId) continue;
            if (role === 'export' && route.from !== systemId) continue;
            if (role === 'import' && route.to !== systemId) continue;
            const margin = routeMargin(route);
            if (best === null || margin > best) best = margin;
        }
        return best;
    }
}
