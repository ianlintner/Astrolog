// Planner.js - pure, DOM-free route planner model. Predicts a route's economics
// exactly as RouteManager will run them (shared maths from Economy.js), so the
// map planner and "Best trades" UI never duplicate game rules.
import {
    eventAccessors,
    fuelCost,
    netPerTrip,
    trueMargin,
    tripDays,
    tripProgress,
} from './Economy.js';
import { DEFAULT_TIER } from './VehicleTiers.js';

// The stand-in freighter used when none is idle (matches VehicleManager's default).
const STAND_IN_VEHICLE = Object.freeze({
    tier: DEFAULT_TIER.id,
    capacity: DEFAULT_TIER.capacity,
    speed: DEFAULT_TIER.speed,
});

// ctx = { starSystemManager, gameState, vehicleManager, routeManager, marketPressure }

function idleVehicle(ctx) {
    return ctx.vehicleManager?.getAvailableVehicles?.()[0] ?? null;
}

function activePlayerRoutes(ctx) {
    return (ctx.routeManager?.routes ?? []).filter((r) => r.active);
}

function portsUsed(routes, systemId) {
    return routes.filter((r) => r.from === systemId || r.to === systemId).length;
}

// Net credits per day for one route: the per-route term the planner ranks by, so
// the route list and the preview always agree. `marginOverride` is the true
// integer margin (pressure + dispatch modifiers, as netDailyIncome uses). When
// it is absent the base profit is scaled by the same modifiers here.
export function routeNetPerDay(
    route,
    vehicle,
    warehouseBonus = 0,
    eventManager = null,
    marginOverride = null
) {
    const events = eventAccessors(route, eventManager);
    // One true margin (cached or bare) and one floored gross, exactly like
    // deliveryProfit in Route.processRoutes; then fuel and trip progress.
    const margin = marginOverride ?? trueMargin(route, eventManager);
    const gross = Math.floor(margin * vehicle.capacity * (1 + warehouseBonus));
    const fuel = fuelCost(route.path, events.fuel);
    return Math.floor((gross - fuel) * tripProgress(route.path, vehicle.speed, events.speed));
}

// Unrounded per-route income on the same basis as netDailyIncome (no warehouse
// bonus): the headline Daily Income (net) and the prospective delta must use
// the same accounting, and netDailyIncome is the authoritative net figure.
function perRouteNet(route, vehicle, margin, events = null) {
    const modifiers = eventAccessors(route, events);
    return (
        (margin * vehicle.capacity - fuelCost(route.path, modifiers.fuel)) *
        tripProgress(route.path, vehicle.speed, modifiers.speed)
    );
}

// The floored integer margin a route settles at for a set of counts: base
// profit x pressure factor x dispatch multipliers, floored and >= 1. This is
// exactly what MarketPressure.apply() caches as effectiveProfit.
function settledMargin(pressure, route, counts, events) {
    const factor = pressure.countsFactor(route, counts);
    return Math.max(1, Math.floor((route?.profit ?? 0) * factor * events.margin));
}

// Saturation the candidate would cause on the player's existing routes: the
// same prospective counts are used for the candidate's margin and theirs.
// Existing routes carry a floored integer margin today (effectiveProfit) and
// the same floored margin once the counts settle, so the erosion is the change
// in that floored margin — and the delta then matches Daily Income (net) to
// the credit.
function saturationOnExisting(ctx, candidate, counts, activeRoutes) {
    const pressure = ctx.marketPressure;
    if (!pressure) return 0;
    let erosion = 0;
    for (const route of activeRoutes) {
        const assigned = ctx.vehicleManager?.getVehicle?.(route.vehicleId);
        if (!assigned) continue;
        const events = eventAccessors(route, ctx.eventManager);
        const oldMargin = pressure.margin(route);
        const newMargin = settledMargin(pressure, route, counts, events);
        if (newMargin >= oldMargin) continue;
        erosion +=
            perRouteNet(route, assigned, oldMargin, ctx.eventManager) -
            perRouteNet(route, assigned, newMargin, ctx.eventManager);
    }
    return erosion;
}

// Goods `from` exports that `to` imports for more than they cost, as ranked options.
function buildOptions(ctx, from, to, path, vehicle) {
    const warehouseBonus =
        ((ctx.gameState?.getWarehouseCount?.(from.id) ?? 0) +
            (ctx.gameState?.getWarehouseCount?.(to.id) ?? 0)) *
        0.1;
    const activeRoutes = activePlayerRoutes(ctx);
    const options = [];
    for (const exp of from.exports) {
        const imp = to.imports.find((i) => i.id === exp.id);
        if (!imp || imp.price <= exp.price) continue;
        const profit = imp.price - exp.price;
        const candidate = { from: from.id, to: to.id, good: exp.id, profit, path };
        const pressure = ctx.marketPressure;
        const counts = pressure?.prospectiveCounts?.(candidate) ?? null;
        const margin = counts
            ? pressure.marginWithCounts(candidate, counts)
            : (pressure?.margin?.(candidate) ?? profit);
        const route = { ...candidate, effectiveProfit: margin };
        const erosion = counts ? saturationOnExisting(ctx, candidate, counts, activeRoutes) : 0;
        // Realized change to Daily Income (net) if this candidate is created:
        // its own settled margin at the settled counts, minus the erosion it
        // causes on existing routes. Without counts it is the plain route net.
        const events = eventAccessors(route, ctx.eventManager);
        const ownMargin =
            counts && pressure ? settledMargin(pressure, route, counts, events) : margin;
        const net = perRouteNet(route, vehicle, ownMargin, ctx.eventManager) - erosion;
        options.push({
            good: exp.id,
            goodName: exp.name,
            buy: exp.price,
            sell: imp.price,
            margin,
            netPerTrip: netPerTrip(
                route,
                vehicle,
                warehouseBonus,
                ctx.eventManager?.fuelMultiplier(route) ?? 1
            ),
            netPerDay: routeNetPerDay(route, vehicle, warehouseBonus, ctx.eventManager, margin),
            deltaNetPerDay: Math.round(net),
            saturation: erosion > 0 ? Math.round(erosion) : 0,
        });
    }
    // Rank by the true change in daily net, with deterministic tie-breakers.
    options.sort(
        (a, b) =>
            b.deltaNetPerDay - a.deltaNetPerDay ||
            b.netPerDay - a.netPerDay ||
            String(a.good).localeCompare(String(b.good))
    );
    return options;
}

// First failing rule, in the documented order; null when the route can be created.
function blockedReason(ctx, from, to, options, activeRoutes, hasIdleFreighter) {
    if (options.length === 0) return `No profitable good between ${from.name} and ${to.name}`;

    const missing = [from, to].filter((s) => (ctx.gameState?.getDepotCount?.(s.id) ?? 0) === 0);
    if (missing.length > 0) return `Needs a depot at ${missing.map((s) => s.name).join(' and ')}`;

    const full = [from, to].filter(
        (s) => portsUsed(activeRoutes, s.id) >= (ctx.gameState?.getPortSlots?.(s.id) ?? 2)
    );
    if (full.length > 0) {
        return `Port slots full at ${full.map((s) => s.name).join(' and ')}. Buy a Port Slot or close a route.`;
    }

    if (!hasIdleFreighter) return 'No idle freighter. Buy a freighter or close a route.';
    return null;
}

function buildPreview(ctx, from, to, path, vehicle, hasIdleFreighter, activeRoutes) {
    const base = {
        ok: false,
        reason: null,
        from: from.id,
        to: to.id,
        fromName: from.name,
        toName: to.name,
        path: path ?? null,
        hops: 0,
        tripDays: 0,
        fuel: 0,
        options: [],
        depotsNeeded: 0,
    };
    if (from.id === to.id) return { ...base, reason: 'From and To systems must be different' };
    if (!path) return { ...base, reason: `No hyperlane path between ${from.name} and ${to.name}` };

    const options = buildOptions(ctx, from, to, path, vehicle);
    const reason = blockedReason(ctx, from, to, options, activeRoutes, hasIdleFreighter);
    const depotsNeeded = [from, to].filter(
        (s) => (ctx.gameState?.getDepotCount?.(s.id) ?? 0) === 0
    ).length;
    // Trip summary for the best option, with today's dispatch modifiers.
    const shown = { from: from.id, to: to.id, good: options[0]?.good ?? null, path };
    const events = eventAccessors(shown, ctx.eventManager);
    return {
        ...base,
        ok: reason === null,
        reason,
        hops: path.length - 1,
        tripDays: tripDays(path, events.speed),
        fuel: fuelCost(path, events.fuel),
        speedMultiplier: events.speed,
        fuelMultiplier: events.fuel,
        depotsNeeded,
        options,
    };
}

function resolveVehicle(ctx, vehicle) {
    if (vehicle) return { vehicle, idle: vehicle.assignedRoute == null };
    const idle = idleVehicle(ctx);
    return idle ? { vehicle: idle, idle: true } : { vehicle: STAND_IN_VEHICLE, idle: false };
}

export function previewRoute(ctx, fromId, toId, { vehicle } = {}) {
    const from = ctx.starSystemManager.getSystem(fromId);
    const to = ctx.starSystemManager.getSystem(toId);
    if (!from || !to) {
        return {
            ok: false,
            reason: 'Unknown star system',
            from: fromId,
            to: toId,
            path: null,
            hops: 0,
            tripDays: 0,
            fuel: 0,
            options: [],
        };
    }
    const resolved = resolveVehicle(ctx, vehicle);
    const path = fromId === toId ? null : ctx.starSystemManager.findPath(fromId, toId);
    return buildPreview(
        ctx,
        from,
        to,
        path,
        resolved.vehicle,
        resolved.idle,
        activePlayerRoutes(ctx)
    );
}

// One breadth-first search from `sourceId`. Neighbours are visited in hyperLanes
// order, so each path equals what StarSystemManager.findPath would return.
function pathsFrom(starSystemManager, sourceId) {
    const adjacency = new Map();
    for (const { from, to } of starSystemManager.hyperLanes) {
        if (!adjacency.has(from)) adjacency.set(from, []);
        if (!adjacency.has(to)) adjacency.set(to, []);
        adjacency.get(from).push(to);
        adjacency.get(to).push(from);
    }
    const parent = new Map([[sourceId, null]]);
    const order = [sourceId];
    for (let i = 0; i < order.length; i++) {
        for (const next of adjacency.get(order[i]) ?? []) {
            if (parent.has(next)) continue;
            parent.set(next, order[i]);
            order.push(next);
        }
    }
    const pathTo = (id) => {
        const path = [];
        for (let at = id; at !== null; at = parent.get(at)) path.push(at);
        return path.reverse();
    };
    return order.slice(1).map((id) => ({ id, path: pathTo(id) }));
}

export function bestTradesFrom(ctx, systemId, { limit = 3, vehicle } = {}) {
    const from = ctx.starSystemManager.getSystem(systemId);
    if (!from) return [];
    const resolved = resolveVehicle(ctx, vehicle);
    const activeRoutes = activePlayerRoutes(ctx);

    const trades = [];
    for (const { id, path } of pathsFrom(ctx.starSystemManager, systemId)) {
        const to = ctx.starSystemManager.getSystem(id);
        const preview = buildPreview(
            ctx,
            from,
            to,
            path,
            resolved.vehicle,
            resolved.idle,
            activeRoutes
        );
        if (preview.options.length === 0) continue;
        const { options, ...summary } = preview;
        trades.push({ ...summary, ...options[0] });
    }
    // Actionable trades come first: a disabled "best" row hides the useful
    // decision behind "Needs a depot" / "No idle freighter" while a cheaper,
    // enabled route sits below it. Keep blocked rows visible with their reason
    // and numbers, but never let them outrank a route the player can press now.
    trades.sort(
        (a, b) =>
            Number(b.ok) - Number(a.ok) ||
            b.deltaNetPerDay - a.deltaNetPerDay ||
            b.netPerDay - a.netPerDay ||
            a.to - b.to
    );
    return trades.slice(0, Math.max(0, limit));
}
