// Events.js - deterministic, DOM-free Galactic Dispatches.
// One seeded Random isolated from the world RNG; modifiers are plain data so
// the economy, sim and UI all read exactly the same numbers on the same day.
import { Random } from './Random.js';

export const FIRST_EVENT_DAY = 14;
export const MAX_ACTIVE_MODIFIERS = 3;
export const EVENT_CADENCE = 14;
export const EVENT_CADENCE_JITTER = 5;

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

function depotSystems(world) {
    const depots = world?.gameState?.depots ?? {};
    return Object.keys(depots)
        .map(Number)
        .filter((id) => depots[id] > 0);
}

function allSystems(world) {
    return world?.starSystemManager?.starSystems ?? [];
}

function reachable(world, fromId, toId) {
    return !!world?.starSystemManager?.findPath?.(fromId, toId);
}

function goodsOf(system, role) {
    return (system?.[role] ?? []).filter((good) => good.id !== 'luxury');
}

// Every (system, imported good) pair accepted by `accept`, in system order.
function importerPairs(world, accept = () => true) {
    const pairs = [];
    for (const system of allSystems(world)) {
        for (const good of goodsOf(system, 'imports')) {
            if (accept(system, good)) pairs.push({ system, good });
        }
    }
    return pairs;
}

// AS-LIVING trade_boom: a non-Luxury importer reachable from one of the
// player's depots; fallback: any non-Luxury importer. Owned depots are not
// special-cased: any system carries the dispatch, as long as depots can reach it.
function tradeBoomTarget(world, rng) {
    const depots = depotSystems(world);
    const reachablePool = importerPairs(world, (system) =>
        depots.some((id) => id !== system.id && reachable(world, id, system.id))
    );
    const pool = reachablePool.length ? reachablePool : importerPairs(world);
    return pool.length ? rng.pick(pool) : null;
}

function firstDepot(world) {
    return depotSystems(world)[0] ?? 0;
}

// AS-LIVING solar_storm: any system on an active player route (origin,
// destination or intermediate hop); fallback: the first player depot.
function stormTarget(world, rng) {
    const routes = (world?.routeManager?.routes ?? []).filter((route) => route.active);
    const systems = routes.map((route) => {
        const path = route.path ?? [];
        return path.length ? rng.pick(path) : route.to;
    });
    return systems.length ? rng.pick(systems) : firstDepot(world);
}

// Every rival with an active depot or route endpoint at any system, grouped by
// the system they contest so the arbitration bond can charge them all at once.
function activeRivalSites(world) {
    const sites = new Map();
    for (const ai of world?.aiCompetitorManager?.getAllAIPlayers?.() ?? []) {
        const touching = new Set();
        for (const depot of Object.keys(ai.depots ?? {})) {
            if (ai.depots[depot] > 0) touching.add(Number(depot));
        }
        for (const route of ai.routes ?? []) {
            if (route.active) touching.add(route.from);
            if (route.active) touching.add(route.to);
        }
        for (const systemId of touching) {
            if (!sites.has(systemId)) sites.set(systemId, []);
            const rivals = sites.get(systemId);
            if (!rivals.includes(ai.id)) rivals.push(ai.id);
        }
    }
    return sites;
}

// AS-LIVING rival_embargo: a rival depot/route endpoint (any system, not only
// the player's own endpoints). Fallback: an endpoint of the player's top route.
function rivalTarget(world, rng) {
    const sites = activeRivalSites(world);
    const candidates = [...sites.keys()].sort((a, b) => a - b);
    if (candidates.length) {
        const systemId = rng.pick(candidates);
        return { systemId, rivalIds: sites.get(systemId) };
    }
    const routes = (world?.routeManager?.routes ?? []).filter((route) => route.active);
    if (routes.length) {
        const top = [...routes].sort(
            (a, b) =>
                (b.effectiveProfit ?? b.profit ?? 0) - (a.effectiveProfit ?? a.profit ?? 0) ||
                a.id - b.id
        )[0];
        return { systemId: top.to, rivalIds: [] };
    }
    return { systemId: firstDepot(world), rivalIds: [] };
}

// AS-LIVING emergency_medical: a medicine/food importer that has no player
// depot (highest population first). Fallback: the highest-population importer
// of either good; if the galaxy imports neither, system 0.
function medicalTarget(world) {
    const relief = ['medicine', 'food'];
    const owned = depotSystems(world);
    const pool = importerPairs(
        world,
        (system, good) => relief.includes(good.id) && !owned.includes(system.id)
    );
    const fallback = importerPairs(world, (_system, good) => relief.includes(good.id));
    const options = pool.length ? pool : fallback;
    if (!options.length) return { systemId: 0, goodId: 'medicine' };
    const pick = options.reduce((best, option) =>
        (option.system.population ?? 0) > (best.system.population ?? 0) ? option : best
    );
    return { systemId: pick.system.id, goodId: pick.good.id };
}

function modifier(
    eventId,
    suffix,
    category,
    isStorm,
    scope,
    systemId,
    goodId,
    effects,
    label,
    expiresDay
) {
    return {
        id: `${eventId}_${suffix}`,
        eventId,
        category,
        isStorm,
        scope,
        systemId,
        goodId,
        marginMultiplier: 1,
        speedMultiplier: 1,
        fuelMultiplier: 1,
        ...effects,
        label,
        expiresDay,
    };
}

const DISPATCHES = Object.freeze({
    trade_boom: {
        id: 'trade_boom',
        title: 'Frontier Trade Boom',
        description: 'A frontier colony is buying everything it can haul.',
        category: 'boom',
        isStorm: false,
        costA: 15000,
        labelA: 'Charter Promotional Convoy',
        labelB: 'Ride Organic Demand',
        target: (world, rng) => {
            const pick = tradeBoomTarget(world, rng);
            const system = pick?.system ?? null;
            const goodId = pick?.good?.id ?? null;
            return {
                systemId: system?.id ?? 0,
                goodId,
                goodName: pick?.good?.name ?? goodId ?? 'Goods',
                systemName: system?.name ?? `System ${system?.id ?? 0}`,
            };
        },
        // Both options pump the same cargo at the same system; the paid convoy
        // adds +40% for 15 days, organic demand adds +20% for 10 days.
        choiceA: (target, day) => ({
            modifiers: [
                modifier(
                    'trade_boom',
                    'a',
                    'boom',
                    false,
                    'system',
                    target.systemId,
                    target.goodId,
                    { marginMultiplier: 1.4 },
                    `+40% ${target.goodName} at ${target.systemName}`,
                    day + 15
                ),
            ],
            description: `+40% ${target.goodName} margin at ${target.systemName} for 15 days`,
        }),
        choiceB: (target, day) => ({
            modifiers: [
                modifier(
                    'trade_boom',
                    'b',
                    'boom',
                    false,
                    'system',
                    target.systemId,
                    target.goodId,
                    { marginMultiplier: 1.2 },
                    `+20% ${target.goodName} at ${target.systemName}`,
                    day + 10
                ),
            ],
            description: `Free: +20% ${target.goodName} margin at ${target.systemName} for 10 days`,
        }),
    },
    solar_storm: {
        id: 'solar_storm',
        title: 'Solar Storm Advisory',
        description: 'A class-X flare is sweeping a shipping lane.',
        category: 'storm',
        isStorm: true,
        costA: 20000,
        labelA: 'Buy Shielding Escort',
        labelB: 'Weather the Storm',
        target: (world, rng) => ({ systemId: stormTarget(world, rng), goodId: null }),
        // A cancels the storm: the lane comes out of it with a +10% margin
        // boost for 10 days. B leaves the storm on every route through the
        // system: -15% margin and -30% speed for 8 days.
        choiceA: (target, day) => ({
            cancelStorm: true,
            modifiers: [
                modifier(
                    'solar_storm',
                    'a',
                    'boom',
                    false,
                    'system',
                    target.systemId,
                    null,
                    { marginMultiplier: 1.1 },
                    `Shielded lane ${target.systemId}: +10% margin`,
                    day + 10
                ),
            ],
            description: `Cancels the storm: +10% margin on routes to system ${target.systemId} for 10 days`,
        }),
        choiceB: (target, day) => ({
            modifiers: [
                modifier(
                    'solar_storm',
                    'b',
                    'storm',
                    true,
                    'path',
                    target.systemId,
                    null,
                    { marginMultiplier: 0.85, speedMultiplier: 0.7 },
                    `Storm at system ${target.systemId}: -15% margin, -30% speed`,
                    day + 8
                ),
            ],
            description: `Storm hits routes through system ${target.systemId}: -15% margin, -30% speed for 8 days`,
        }),
    },
    fuel_subsidy: {
        id: 'fuel_subsidy',
        title: 'Guild Fuel Rebate',
        description: 'The pilots guild is offering a bulk fuel contract.',
        category: 'contract',
        isStorm: false,
        costA: 12000,
        labelA: 'Sign Bulk Fuel Contract',
        labelB: 'Take Spot Rebate',
        target: (world) => ({ systemId: firstDepot(world), goodId: null }),
        choiceA: (target, day) => ({
            modifiers: [
                modifier(
                    'fuel_subsidy',
                    'a',
                    'contract',
                    false,
                    'all',
                    target.systemId,
                    null,
                    { fuelMultiplier: 0.65 },
                    '-35% fuel costs',
                    day + 18
                ),
            ],
            description: '-35% fuel costs on every route for 18 days',
        }),
        choiceB: () => ({
            modifiers: [],
            credits: 10000,
            description: 'Free: 10,000 cr rebate paid now',
        }),
    },
    emergency_medical: {
        id: 'emergency_medical',
        title: 'Outbreak Relief Tender',
        description: 'A distant colony needs medicine and food, urgently.',
        category: 'crisis',
        isStorm: false,
        costA: 18000,
        labelA: 'Fund Relief Airlift',
        labelB: 'Sell Surplus Supply',
        target: (world) => {
            const pick = medicalTarget(world);
            return { ...pick, goodName: pick.goodId };
        },
        choiceA: (target, day) => ({
            freeDepot: target.systemId,
            modifiers: [
                modifier(
                    'emergency_medical',
                    'a',
                    'crisis',
                    false,
                    'system',
                    target.systemId,
                    target.goodId,
                    { marginMultiplier: 1.35 },
                    `+35% ${target.goodId} demand at system ${target.systemId}`,
                    day + 14
                ),
            ],
            description: `Depot or +1 port slot at system ${target.systemId} plus +35% ${target.goodId} margin there for 14 days`,
        }),
        choiceB: () => ({
            modifiers: [],
            credits: 12000,
            description: 'Free: 12,000 cr for the surplus supply',
        }),
    },
    rival_embargo: {
        id: 'rival_embargo',
        title: 'Rival Lane Tariff Dispute',
        description: 'A rival is contesting one of your busiest lanes.',
        category: 'rival',
        isStorm: false,
        costA: 25000,
        labelA: 'Pay Arbitration Bond',
        labelB: 'Yield & Reroute',
        target: (world, rng) => {
            const pick = rivalTarget(world, rng);
            return { ...pick, goodId: null };
        },
        choiceA: (target, day) => ({
            rivalCreditPenalty: 15000,
            modifiers: [
                modifier(
                    'rival_embargo',
                    'a',
                    'rival',
                    false,
                    'system',
                    target.systemId,
                    null,
                    { marginMultiplier: 1.25 },
                    `Tariff lifted at system ${target.systemId}: +25% margin`,
                    day + 15
                ),
            ],
            description: `Rivals at system ${target.systemId} lose 15,000 cr; +25% margin there for 15 days`,
        }),
        choiceB: (target, day) => ({
            credits: 8000,
            modifiers: [
                modifier(
                    'rival_embargo',
                    'b',
                    'rival',
                    false,
                    'system',
                    target.systemId,
                    null,
                    { marginMultiplier: 0.85 },
                    `Yielded lane at system ${target.systemId}: -15% margin`,
                    day + 10
                ),
            ],
            description: `Free: +8,000 cr, but -15% margin at system ${target.systemId} for 10 days`,
        }),
    },
});

export const DISPATCH_IDS = Object.freeze(Object.keys(DISPATCHES));

export class EventManager {
    constructor(worldSeed = 42) {
        this.reset(worldSeed);
    }

    reset(worldSeed = 42) {
        this.seed = worldSeed >>> 0;
        this.rng = new Random((this.seed ^ 0x9e3779b9) >>> 0);
        this.nextEventDay = FIRST_EVENT_DAY;
        this.lastEventId = null;
        this.resolvedCount = 0;
        this.pendingEvent = null;
        this.activeModifiers = [];
    }

    // Scope rules: 'all' hits every route; 'system' is scoped to the market
    // system (the destination the cargo is sold at); 'path' hits every route
    // that touches the system anywhere — origin, intermediate hop or
    // destination. A modifier with a goodId only ever hits that cargo.
    //
    // Rivals are exempt: dispatch modifiers are the player's and never touch
    // a route stamped `owner: 'rival'`. Ownership is stamped when a route is
    // created and when a save is restored (SaveManager) — never guessed from
    // the id shape — so a route with no owner is treated as the player's.
    applies(modifier, route) {
        if (!modifier || !route) return false;
        if (route.owner === 'rival') return false;
        if (modifier.goodId != null && modifier.goodId !== route.good) return false;
        if (modifier.scope === 'all') return true;
        if (modifier.scope === 'system') return modifier.systemId === route.to;
        if (modifier.scope === 'path') {
            if (route.from === modifier.systemId) return true;
            if ((route.path ?? []).includes(modifier.systemId)) return true;
            return route.to === modifier.systemId;
        }
        return false;
    }

    multiplier(route, key) {
        let product = 1;
        for (const modifier of this.activeModifiers) {
            if (!this.applies(modifier, route)) continue;
            const value = modifier[key];
            if (typeof value === 'number' && Number.isFinite(value) && value > 0) product *= value;
        }
        return product;
    }

    marginMultiplier(route) {
        return clamp(this.multiplier(route, 'marginMultiplier'), 0.5, 2);
    }

    speedMultiplier(route) {
        return clamp(this.multiplier(route, 'speedMultiplier'), 0.5, 1.5);
    }

    // Visual interpolation must use the multiplier of the UPCOMING day: the
    // simulation expires modifiers (expiresDay < newDay) before it advances
    // either fleet, so a storm that ends on this tick must not be applied to
    // the delta we interpolate towards. `day` is the current game day.
    speedMultiplierForNextDay(route, day) {
        const active = this.activeModifiers;
        this.activeModifiers = active.filter((modifier) => modifier.expiresDay > day);
        try {
            return this.speedMultiplier(route);
        } finally {
            this.activeModifiers = active;
        }
    }

    fuelMultiplier(route) {
        return clamp(this.multiplier(route, 'fuelMultiplier'), 0.5, 1.5);
    }

    getActiveBeacons() {
        return this.activeModifiers.map((m) => ({
            systemId: m.systemId,
            category: m.category,
            isStorm: !!m.isStorm,
            label: m.label,
            expiresDay: m.expiresDay,
        }));
    }

    isStormActive() {
        return this.activeModifiers.some((m) => m.isStorm);
    }

    expireModifiers(day) {
        const before = this.activeModifiers.length;
        this.activeModifiers = this.activeModifiers.filter((m) => m.expiresDay >= day);
        return before - this.activeModifiers.length;
    }

    addModifier(modifier) {
        if (!modifier) return;
        this.activeModifiers.push(modifier);
        while (this.activeModifiers.length > MAX_ACTIVE_MODIFIERS) this.activeModifiers.shift();
    }

    shouldTrigger(day, charter) {
        if (!charter?.isRunning) return false;
        if (this.pendingEvent !== null) return false;
        if (day < this.nextEventDay) return false;
        if (charter.status === 'running' && day > charter.definition.days - 3) return false;
        return true;
    }

    // Build the pending dispatch from the catalog: the sealed save only carries
    // the dispatch id and its target, so choice costs are always the catalog's.
    makePending(id, target, day) {
        const dispatch = DISPATCHES[id];
        if (!dispatch) return null;
        const resolvedTarget = { ...target, goodId: target.goodId ?? null };
        const base = { day };
        const a = dispatch.choiceA(resolvedTarget, day);
        const b = dispatch.choiceB(resolvedTarget, day);
        return {
            id,
            title: dispatch.title,
            description: dispatch.description,
            category: dispatch.category,
            isStorm: dispatch.isStorm,
            systemId: resolvedTarget.systemId,
            goodId: resolvedTarget.goodId,
            target: resolvedTarget,
            choices: [
                {
                    key: 'A',
                    label: dispatch.labelA,
                    cost: dispatch.costA,
                    description: a.description ?? '',
                },
                {
                    key: 'B',
                    label: dispatch.labelB,
                    cost: 0,
                    description: b.description ?? '',
                },
            ],
            offeredDay: base.day,
        };
    }

    triggerEvent(world) {
        if (!world) return null;
        const pool = DISPATCH_IDS.filter((id) => id !== this.lastEventId);
        const id = this.rng.pick(pool.length ? pool : DISPATCH_IDS);
        const dispatch = DISPATCHES[id];
        const target = dispatch.target(world, this.rng);
        const event = this.makePending(id, target, world.gameState.day);
        this.lastEventId = id;
        this.pendingEvent = event;
        return event;
    }

    resolveChoice(key, world) {
        const event = this.pendingEvent;
        if (!event) return { ok: false, error: 'No pending event' };
        const letter = String(key).toUpperCase();
        const choice = event.choices?.find((c) => c.key === letter);
        if (!choice) return { ok: false, error: 'Unknown choice' };
        const credits = world?.gameState?.credits ?? 0;
        // Choice B is always free (cost 0) and never gated on credits, even
        // when the player is in the red.
        if (letter === 'A' && credits < choice.cost) {
            return { ok: false, error: 'Insufficient credits' };
        }

        const dispatch = DISPATCHES[event.id];
        if (!dispatch) {
            this.pendingEvent = null;
            return { ok: false, error: 'Unknown dispatch' };
        }
        const day = world?.gameState?.day ?? event.offeredDay ?? 0;
        const target = event.target ?? {
            systemId: event.systemId ?? 0,
            goodId: event.goodId ?? null,
        };
        const outcome =
            letter === 'A' ? dispatch.choiceA(target, day) : dispatch.choiceB(target, day);

        if (letter === 'A') {
            world.gameState.credits -= choice.cost;
            // Shielding escorts cancel an active storm from this same dispatch.
            if (outcome.cancelStorm) {
                this.activeModifiers = this.activeModifiers.filter(
                    (m) => !(m.eventId === 'solar_storm' && m.isStorm)
                );
            }
        }
        if (outcome.credits) world.gameState.earn(outcome.credits);
        if (outcome.freeDepot !== undefined) {
            if (world.gameState.getDepotCount(outcome.freeDepot) === 0) {
                world.gameState.addDepot(outcome.freeDepot);
            } else {
                world.gameState.addPortSlot(outcome.freeDepot);
            }
        }
        if (outcome.rivalCreditPenalty) {
            const ids = Array.isArray(target.rivalIds)
                ? target.rivalIds
                : target.rivalId != null
                  ? [target.rivalId]
                  : [];
            for (const rival of world?.aiCompetitorManager?.getAllAIPlayers?.() ?? []) {
                if (!ids.includes(rival.id)) continue;
                rival.credits = Math.max(0, rival.credits - outcome.rivalCreditPenalty);
            }
        }
        for (const modifier of outcome.modifiers ?? []) this.addModifier(modifier);

        this.pendingEvent = null;
        this.resolvedCount += 1;
        this.nextEventDay = day + EVENT_CADENCE + this.rng.int(EVENT_CADENCE_JITTER);
        return { ok: true, eventId: event.id, choice: letter };
    }

    serialize() {
        return {
            rngState: this.rng.getState(),
            nextEventDay: this.nextEventDay,
            lastEventId: this.lastEventId,
            resolvedCount: this.resolvedCount,
            pendingEvent: this.pendingEvent ? JSON.parse(JSON.stringify(this.pendingEvent)) : null,
            activeModifiers: JSON.parse(JSON.stringify(this.activeModifiers)),
        };
    }

    // Restore a saved manager defensively: the pending dispatch is rebuilt
    // from the catalog (so a malformed save cannot inject costs or choices)
    // and the active modifier list is validated and capped.
    restore(data) {
        if (!data || typeof data !== 'object') return;
        const finite = (value, fallback) =>
            typeof value === 'number' && Number.isFinite(value) ? value : fallback;
        this.rng.setState(finite(data.rngState, (42 ^ 0x9e3779b9) >>> 0));
        this.nextEventDay = finite(data.nextEventDay, FIRST_EVENT_DAY);
        this.lastEventId =
            typeof data.lastEventId === 'string' && DISPATCHES[data.lastEventId]
                ? data.lastEventId
                : null;
        this.resolvedCount = finite(data.resolvedCount, 0);
        this.pendingEvent = this.restorePending(data.pendingEvent);
        this.activeModifiers = (Array.isArray(data.activeModifiers) ? data.activeModifiers : [])
            .filter((m) => m && typeof m === 'object' && typeof m.id === 'string')
            .map((m) => ({
                id: m.id,
                eventId: typeof m.eventId === 'string' ? m.eventId : null,
                category: typeof m.category === 'string' ? m.category : 'boom',
                isStorm: !!m.isStorm,
                scope: ['all', 'system', 'path'].includes(m.scope) ? m.scope : 'all',
                systemId: finite(m.systemId, 0),
                goodId: m.goodId ?? null,
                marginMultiplier: finite(m.marginMultiplier, 1),
                speedMultiplier: finite(m.speedMultiplier, 1),
                fuelMultiplier: finite(m.fuelMultiplier, 1),
                label: typeof m.label === 'string' ? m.label : m.id,
                expiresDay: finite(m.expiresDay, 0),
            }))
            .slice(-MAX_ACTIVE_MODIFIERS);
    }

    restorePending(pending) {
        if (!pending || typeof pending !== 'object') return null;
        if (typeof pending.id !== 'string' || !DISPATCHES[pending.id]) return null;
        const target = pending.target && typeof pending.target === 'object' ? pending.target : {};
        const systemId = Number.isFinite(target.systemId)
            ? target.systemId
            : Number.isFinite(pending.systemId)
              ? pending.systemId
              : 0;
        const goodId = target.goodId ?? pending.goodId ?? null;
        const offeredDay = Number.isFinite(pending.offeredDay) ? pending.offeredDay : 0;
        const event = this.makePending(pending.id, { ...target, systemId, goodId }, offeredDay);
        return event;
    }
}
