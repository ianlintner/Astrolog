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

function reachable(world, fromId, toId) {
    return !!world?.starSystemManager?.findPath?.(fromId, toId);
}

function goodsOf(system, role) {
    return (system?.[role] ?? []).filter((good) => good.id !== 'luxury');
}

function systemGoodImporter(world, rng, preferredGoods = null) {
    const systems = world?.starSystemManager?.starSystems ?? [];
    const depots = depotSystems(world);
    const candidates = [];
    for (const system of systems) {
        if (!depots.includes(system.id)) continue;
        for (const good of goodsOf(system, 'imports')) {
            if (!preferredGoods || preferredGoods.includes(good.id))
                candidates.push({ system, good });
        }
    }
    const pool = candidates.length ? candidates : [];
    if (!pool.length) {
        for (const system of systems) {
            for (const good of goodsOf(system, 'imports')) {
                if (preferredGoods && !preferredGoods.includes(good.id)) continue;
                if (depots.some((id) => reachable(world, id, system.id)))
                    pool.push({ system, good });
            }
        }
    }
    if (!pool.length) {
        for (const system of systems) {
            for (const good of goodsOf(system, 'imports')) pool.push({ system, good });
        }
    }
    return pool.length ? rng.pick(pool) : null;
}

function firstDepot(world) {
    return depotSystems(world)[0] ?? 0;
}

function activeRouteSystem(world, rng) {
    const routes = (world?.routeManager?.routes ?? []).filter((route) => route.active);
    if (routes.length) return rng.pick(routes).to;
    return firstDepot(world);
}

// Pick the rival contesting one of the player's active lanes and the exact
// system to tariff. Returns both ids so the arbitration bond is charged once,
// to that rival only.
function rivalTarget(world, rng) {
    const routes = (world?.routeManager?.routes ?? []).filter((route) => route.active);
    const endpoints = [...new Set(routes.flatMap((route) => [route.from, route.to]))];
    const rivals = [];
    for (const ai of world?.aiCompetitorManager?.getAllAIPlayers?.() ?? []) {
        const systems = [];
        for (const depot of Object.keys(ai.depots ?? {})) {
            if (ai.depots[depot] > 0) systems.push(Number(depot));
        }
        for (const route of ai.routes ?? []) {
            if (route.active) systems.push(route.from, route.to);
        }
        const contested = systems.filter((id) => endpoints.includes(id));
        if (contested.length) rivals.push({ rivalId: ai.id, systemId: rng.pick(contested) });
    }
    if (rivals.length) return rng.pick(rivals);
    // Fallback: the busiest player endpoint, with no rival id to charge.
    return { systemId: endpoints.length ? rng.pick(endpoints) : firstDepot(world), rivalId: null };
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
            const pick = systemGoodImporter(world, rng);
            return {
                systemId: pick?.system?.id ?? 0,
                goodId: pick?.good?.id ?? null,
                systemName: pick?.system?.name ?? `System ${pick?.system?.id ?? 0}`,
            };
        },
        choiceA: (target, day) => ({
            modifiers: [
                {
                    id: 'trade_boom_a',
                    eventId: 'trade_boom',
                    category: 'boom',
                    isStorm: false,
                    scope: 'system',
                    systemId: target.systemId,
                    goodId: target.goodId,
                    marginMultiplier: 1.4,
                    speedMultiplier: 1,
                    fuelMultiplier: 1,
                    label: `+40% ${target.goodId ?? 'Goods'} at ${
                        target.systemName ?? `System ${target.systemId}`
                    }`,
                    expiresDay: day + 15,
                },
            ],
        }),
        choiceB: (target, day) => ({
            modifiers: [
                {
                    id: 'trade_boom_b',
                    eventId: 'trade_boom',
                    category: 'boom',
                    isStorm: false,
                    scope: 'all',
                    systemId: target.systemId,
                    goodId: target.goodId,
                    marginMultiplier: 1.2,
                    speedMultiplier: 1,
                    fuelMultiplier: 1,
                    label: '+20% organic demand',
                    expiresDay: day + 10,
                },
            ],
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
        target: (world, rng) => ({ systemId: activeRouteSystem(world, rng), goodId: null }),
        choiceA: (target, day) => ({
            modifiers: [
                {
                    id: 'solar_storm_a',
                    eventId: 'solar_storm',
                    category: 'boom',
                    isStorm: false,
                    scope: 'system',
                    systemId: target.systemId,
                    goodId: null,
                    marginMultiplier: 1.1,
                    speedMultiplier: 1,
                    fuelMultiplier: 1,
                    label: 'Shielded lane +10% margin',
                    expiresDay: day + 10,
                },
            ],
        }),
        choiceB: (target, day) => ({
            modifiers: [
                {
                    id: 'solar_storm_b',
                    eventId: 'solar_storm',
                    category: 'storm',
                    isStorm: true,
                    scope: 'path',
                    systemId: target.systemId,
                    goodId: null,
                    marginMultiplier: 0.85,
                    speedMultiplier: 0.7,
                    fuelMultiplier: 1,
                    label: 'Storm: -15% margin, -30% speed',
                    expiresDay: day + 8,
                },
            ],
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
                {
                    id: 'fuel_subsidy_a',
                    eventId: 'fuel_subsidy',
                    category: 'contract',
                    isStorm: false,
                    scope: 'all',
                    systemId: target.systemId,
                    goodId: null,
                    marginMultiplier: 1,
                    speedMultiplier: 1,
                    fuelMultiplier: 0.65,
                    label: '-35% fuel costs',
                    expiresDay: day + 18,
                },
            ],
        }),
        choiceB: () => ({ modifiers: [], credits: 10000 }),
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
        target: (world, rng) => {
            const systems = world?.starSystemManager?.starSystems ?? [];
            const owned = depotSystems(world);
            const preferred = systems.filter(
                (s) =>
                    !owned.includes(s.id) &&
                    goodsOf(s, 'imports').some((g) => ['medicine', 'food'].includes(g.id))
            );
            const pool = preferred.length
                ? preferred
                : systems.filter((s) =>
                      goodsOf(s, 'imports').some((g) => ['medicine', 'food'].includes(g.id))
                  );
            const system = pool.length
                ? rng.pick(pool)
                : [...systems].sort((a, b) => (b.population ?? 0) - (a.population ?? 0))[0];
            const good = goodsOf(system, 'imports').find((g) =>
                ['medicine', 'food'].includes(g.id)
            ) ?? { id: 'medicine' };
            return { systemId: system?.id ?? 0, goodId: good.id };
        },
        choiceA: (target, day) => ({
            freeDepot: target.systemId,
            modifiers: [
                {
                    id: 'emergency_medical_a',
                    eventId: 'emergency_medical',
                    category: 'crisis',
                    isStorm: false,
                    scope: 'system',
                    systemId: target.systemId,
                    goodId: target.goodId,
                    marginMultiplier: 1.35,
                    speedMultiplier: 1,
                    fuelMultiplier: 1,
                    label: '+35% relief demand',
                    expiresDay: day + 14,
                },
            ],
        }),
        choiceB: () => ({ modifiers: [], credits: 12000 }),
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
                {
                    id: 'rival_embargo_a',
                    eventId: 'rival_embargo',
                    category: 'rival',
                    isStorm: false,
                    scope: 'system',
                    systemId: target.systemId,
                    goodId: null,
                    marginMultiplier: 1.25,
                    speedMultiplier: 1,
                    fuelMultiplier: 1,
                    label: 'Tariff lifted: +25% margin',
                    expiresDay: day + 15,
                },
            ],
        }),
        choiceB: (target, day) => ({
            credits: 8000,
            modifiers: [
                {
                    id: 'rival_embargo_b',
                    eventId: 'rival_embargo',
                    category: 'rival',
                    isStorm: false,
                    scope: 'system',
                    systemId: target.systemId,
                    goodId: null,
                    marginMultiplier: 0.85,
                    speedMultiplier: 1,
                    fuelMultiplier: 1,
                    label: 'Yielded lane: -15% margin',
                    expiresDay: day + 10,
                },
            ],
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

    applies(modifier, route) {
        if (!modifier || !route) return false;
        if (modifier.goodId != null && modifier.goodId !== route.good) return false;
        if (modifier.scope === 'all') return true;
        if (modifier.scope === 'system') return modifier.systemId === route.to;
        if (modifier.scope === 'path') return (route.path ?? []).includes(modifier.systemId);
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

    triggerEvent(world) {
        if (!world) return null;
        const pool = DISPATCH_IDS.filter((id) => id !== this.lastEventId);
        const id = this.rng.pick(pool.length ? pool : DISPATCH_IDS);
        const dispatch = DISPATCHES[id];
        const target = dispatch.target(world, this.rng);
        const day = world.gameState.day;
        this.lastEventId = id;
        this.pendingEvent = {
            id,
            title: dispatch.title,
            description: dispatch.description,
            category: dispatch.category,
            isStorm: dispatch.isStorm,
            systemId: target.systemId,
            goodId: target.goodId,
            target,
            choices: [
                { key: 'A', label: dispatch.labelA, cost: dispatch.costA },
                { key: 'B', label: dispatch.labelB, cost: 0 },
            ],
            offeredDay: day,
        };
        return this.pendingEvent;
    }

    resolveChoice(key, world) {
        const event = this.pendingEvent;
        if (!event) return { ok: false, error: 'No pending event' };
        const letter = String(key).toUpperCase();
        const choice = event.choices.find((c) => c.key === letter);
        if (!choice) return { ok: false, error: 'Unknown choice' };
        const credits = world?.gameState?.credits ?? 0;
        if (letter === 'A' && credits < choice.cost) {
            return { ok: false, error: 'Insufficient credits' };
        }

        const dispatch = DISPATCHES[event.id];
        if (!dispatch) {
            this.pendingEvent = null;
            return { ok: false, error: 'Unknown dispatch' };
        }
        const day = world?.gameState?.day ?? event.offeredDay;
        const outcome =
            letter === 'A'
                ? dispatch.choiceA(event.target, day)
                : dispatch.choiceB(event.target, day);

        if (letter === 'A') {
            world.gameState.credits -= choice.cost;
            // Shielding escorts cancel an active storm from this same dispatch.
            if (event.id === 'solar_storm') {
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
        if (outcome.rivalCreditPenalty && event.target.rivalId != null) {
            const rival = (world?.aiCompetitorManager?.getAllAIPlayers?.() ?? []).find(
                (ai) => ai.id === event.target.rivalId
            );
            if (rival) rival.credits = Math.max(0, rival.credits - outcome.rivalCreditPenalty);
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

    restore(data) {
        if (!data || typeof data !== 'object') return;
        const finite = (value, fallback) =>
            typeof value === 'number' && Number.isFinite(value) ? value : fallback;
        this.rng.setState(finite(data.rngState, (42 ^ 0x9e3779b9) >>> 0));
        this.nextEventDay = finite(data.nextEventDay, FIRST_EVENT_DAY);
        this.lastEventId = data.lastEventId ?? null;
        this.resolvedCount = finite(data.resolvedCount, 0);
        this.pendingEvent = data.pendingEvent ?? null;
        this.activeModifiers = Array.isArray(data.activeModifiers)
            ? data.activeModifiers
                  .filter((m) => m && typeof m === 'object')
                  .map((m) => ({ ...m, expiresDay: finite(m.expiresDay, 0) }))
            : [];
    }
}
