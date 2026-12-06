// World.js - DOM-free new-world setup and daily economy step, shared by the
// browser game (src/game.js) and the headless balance simulation (scripts/sim.mjs)
// so the two can never drift apart.
import { BALANCE } from './balance.js';
import { dailyUpkeep } from './Economy.js';

// Find a starter route between two hyperlane-connected systems.
function findStartRoute(starSystemManager) {
    const systems = starSystemManager.starSystems;

    // Prefer a profitable route between nearby, hyperlane-connected systems.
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
                if (imp && imp.price - exp.price > 0) {
                    return { from: sys1, to: sys2, good: exp.id, profit: imp.price - exp.price };
                }
            }
        }
    }

    // Fallback: any valid export/import match.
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
}) {
    gameState.advanceDay();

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
