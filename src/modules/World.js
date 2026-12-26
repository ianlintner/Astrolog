// World.js - DOM-free new-world setup and daily economy step, shared by the
// browser game (src/game.js) and the headless balance simulation (scripts/sim.mjs)
// so the two can never drift apart.
import { BALANCE } from './balance.js';
import { dailyUpkeep, netPerTrip, tripDays } from './Economy.js';
import { EventManager } from './Events.js';

// The default starter freighter, used only to compare candidate routes. No RNG.
const STARTER = Object.freeze({
    capacity: BALANCE.vehicleTiers[BALANCE.defaultVehicleTier].capacity,
    speed: BALANCE.vehicleTiers[BALANCE.defaultVehicleTier].speed,
});

// Return the net credits/day of a direct hyperlane route before upkeep, which
// is a constant across all candidates (two starter freighters).
function startRouteNet(profit) {
    const path = [0, 1];
    return Math.floor(netPerTrip({ profit, path }, STARTER) * (STARTER.speed / tripDays(path)));
}

// Highest starter margin that still fits the balance bands: a free idle player
// must not coast to the charter target, so the starter route is capped above
// upkeep. Measured over 20 seeds (see evidence/seed-tables.md): without the cap
// idle wins 3/20 and greedy 19/20; with it idle 0/20 and greedy 16/20.
const START_NET_HEADROOM = 4500;

// Find the best starter route between two hyperlane-connected systems. Purely
// deterministic over the generated graph: no RNG calls, so the seed contract of
// startNewWorld() is untouched. Pick the highest-net pair that covers the two
// freighters' upkeep without exceeding the calibrated headroom; if no pair can
// cover upkeep, take the most profitable pair available.
function findStartRoute(starSystemManager) {
    const systems = starSystemManager.starSystems;
    const upkeep = dailyUpkeep(2);
    let best = null;
    let fallback = null;

    for (const sys1 of systems) {
        const connectedIds = starSystemManager.hyperLanes
            .filter((lane) => lane.from === sys1.id || lane.to === sys1.id)
            .map((lane) => (lane.from === sys1.id ? lane.to : lane.from));

        for (const sys2Id of connectedIds) {
            // Find system by ID (don't assume array index equals system ID)
            const sys2 = systems.find((s) => s.id === sys2Id);
            if (!sys2) continue;

            for (const exp of sys1.exports) {
                const imp = sys2.imports.find((i) => i.id === exp.id);
                if (!imp || imp.price - exp.price <= 0) continue;
                const profit = imp.price - exp.price;
                const candidate = { from: sys1, to: sys2, good: exp.id, profit };
                const net = startRouteNet(profit);
                if (!fallback || net > fallback.net) fallback = { ...candidate, net };
                if (net >= upkeep && net <= upkeep + START_NET_HEADROOM) {
                    if (!best || net > best.net || (net === best.net && profit > best.profit)) {
                        best = { ...candidate, net };
                    }
                }
            }
        }
    }

    return best ?? fallback ?? findFallbackRoute(systems);
}

function findFallbackRoute(systems) {
    // Last resort only: no profitable hyperlane pair exists, so keep the old
    // behaviour of any valid export/import match (still no RNG).
    if (systems.length >= 2) {
        for (let i = 0; i < systems.length; i++) {
            const sys1 = systems[i];
            if (!sys1.exports || sys1.exports.length === 0) continue;

            for (let j = 0; j < systems.length; j++) {
                if (i === j) continue;
                const sys2 = systems[j];
                if (!sys2.imports) continue;

                for (const exp of sys1.exports) {
                    const imp = sys2.imports.find((item) => item.id === exp.id);
                    if (imp) {
                        return {
                            from: sys1,
                            to: sys2,
                            good: exp.id,
                            profit: Math.max(imp.price - exp.price, 10),
                        };
                    }
                }
            }
        }
    }

    return null;
}

// The starter package: two depots, two freighters and one route. It is a free
// bonus, so no credits are deducted. Returns the starting system, or null.
export function setupInitialPlayerState({
    gameState,
    starSystemManager,
    vehicleManager,
    routeManager,
}) {
    const startRoute = findStartRoute(starSystemManager);
    if (!startRoute) return null;

    gameState.addDepot(startRoute.from.id);
    gameState.addDepot(startRoute.to.id);

    // One freighter for the route, one spare for expansion. The starter fleet
    // always uses the default tier, so charter 1 is unchanged.
    const vehicle1 = vehicleManager.createVehicle(BALANCE.defaultVehicleTier);
    vehicleManager.createVehicle(BALANCE.defaultVehicleTier);

    routeManager.createRoute(startRoute.from.id, startRoute.to.id, startRoute.good, vehicle1.id);

    return startRoute.from;
}

// Create the rivals, generate the galaxy and give the player the starter package.
// Returns the starting system (or null). The RNG call order is part of the seed
// contract: the same seed must always produce the same galaxy.
export function startNewWorld(world) {
    const { aiCompetitorManager, starSystemManager } = world;
    world.eventManager?.reset(world.random?.seed ?? 42);
    aiCompetitorManager.createAIPlayer('StarCorp Industries', 'medium');
    aiCompetitorManager.createAIPlayer('Galactic Express', 'easy');

    starSystemManager.generateStarSystems();
    starSystemManager.generateHyperLanes();
    starSystemManager.assignSystemEconomies();

    return setupInitialPlayerState(world);
}

// One day of economy: pressure decay, running costs, player deliveries, then the
// rivals (who plan every third day). The charter check stays with the caller.
export function advanceWorldDay({
    gameState,
    vehicleManager,
    routeManager,
    aiCompetitorManager,
    marketPressure,
    eventManager,
}) {
    gameState.advanceDay();

    // Dispatched modifiers expire before today's margins are repriced.
    eventManager?.expireModifiers(gameState.day);

    // Smoothed market pressure decays daily; today's trips use today's margins.
    marketPressure.refresh();

    // Player maintains trade rights
    gameState.maintainTradeRights(routeManager);

    // Every owned freighter costs upkeep each day, assigned or idle.
    gameState.chargeRunningCost(dailyUpkeep(vehicleManager.getCount()));

    routeManager.processRoutes();

    for (const aiPlayer of aiCompetitorManager.getAllAIPlayers()) {
        aiCompetitorManager.processAIRoutes(aiPlayer);
        // AI takes actions every 3 days to reduce frequency.
        if (gameState.day % 3 === 0) aiCompetitorManager.processAITurn(aiPlayer);
    }
}
