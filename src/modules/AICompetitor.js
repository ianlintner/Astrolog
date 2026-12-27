// AICompetitor.js - AI player management and decision-making
import { BALANCE } from './balance.js';
import { DEFAULT_TIER, getTier, pickTier } from './VehicleTiers.js';
import {
    dailyUpkeep,
    deliveryProfit,
    fuelCost,
    laneKey,
    netPerTrip,
    routeMargin,
    tripDays,
    tripProgress,
} from './Economy.js';
import { Random } from './Random.js';

export const AI_STRATEGIES = Object.freeze({
    'hub-contest': Object.freeze({
        label: 'Hub Contest',
        tiers: ['liner', 'hauler', 'scout'],
    }),
    'scout-blitz': Object.freeze({
        label: 'Scout Blitz',
        tiers: ['scout', 'hauler', 'liner'],
    }),
});

// Deterministic fallback for the original 2-argument createAIPlayer calls.
export function defaultAIStrategy(difficulty) {
    return difficulty === 'easy' ? 'scout-blitz' : 'hub-contest';
}

// Alert state is persisted as a finite, non-negative day or the null "never
// alerted" sentinel. Old saves may carry numeric strings; normalise them in
// this one place so the queue gate and the save loader can never disagree.
// Objects/arrays coerce through Number() in ways that can throw or produce a
// future day that silently suppresses every later notice, so reject them.
export function normalizeAlertDay(value) {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'object') return null;
    const day = Number(value);
    if (!Number.isFinite(day) || day < 0) return null;
    return Math.floor(day);
}

// Only a known strategy key may drive a branch or a label. An inherited or
// corrupted key must resolve to a real strategy, not display one label while
// taking the other strategy's branch.
export function normalizeAIStrategy(strategy, difficulty) {
    return Object.hasOwn(AI_STRATEGIES, strategy) ? strategy : defaultAIStrategy(difficulty);
}

export function aiStrategyLabel(strategy) {
    return AI_STRATEGIES[strategy]?.label ?? AI_STRATEGIES['hub-contest'].label;
}

export class AICompetitorManager {
    constructor(
        gameState,
        starSystemManager,
        vehicleManager,
        routeManager,
        random = new Random(),
        marketPressure = null
    ) {
        this.gameState = gameState;
        this.starSystemManager = starSystemManager;
        this.vehicleManager = vehicleManager;
        this.routeManager = routeManager;
        this.random = random;
        this.marketPressure = marketPressure;

        this.aiPlayers = [];
        this.alerts = [];
    }

    createAIPlayer(name, difficulty = 'medium', strategy) {
        // The third argument is optional: legacy 2-argument callers get a
        // deterministic strategy derived from difficulty.
        const resolved = normalizeAIStrategy(strategy, difficulty);
        // Starting capital scales with BALANCE.aiStartingCredits so rivals can always
        // afford their first freighter at whatever price the economy sets.
        const startingCredits = (scale) => Math.round(BALANCE.aiStartingCredits * scale);
        const difficultySettings = {
            easy: { startingCredits: startingCredits(0.8), aggression: 0.3, efficiency: 0.6 },
            medium: { startingCredits: startingCredits(1), aggression: 0.5, efficiency: 0.8 },
            hard: { startingCredits: startingCredits(1.2), aggression: 0.7, efficiency: 0.9 },
        };

        const settings = difficultySettings[difficulty] || difficultySettings.medium;

        const aiPlayer = {
            id: this.aiPlayers.length,
            name: name,
            strategy: resolved,
            credits: settings.startingCredits,
            aggression: settings.aggression,
            efficiency: settings.efficiency,
            lastAlertDay: null,
            depots: {},
            warehouses: {},
            vehicles: [],
            routes: [],
            tradeRights: [], // Exclusive trade rights
        };

        this.aiPlayers.push(aiPlayer);
        return aiPlayer;
    }

    getAIPlayer(id) {
        return this.aiPlayers[id];
    }

    getAllAIPlayers() {
        return this.aiPlayers;
    }

    // AI takes its turn - evaluates opportunities and makes decisions
    processAITurn(aiPlayer) {
        // AI decision sequence
        this.evaluateAndBuyInfrastructure(aiPlayer);
        this.evaluateAndCreateRoutes(aiPlayer);
        this.maintainTradeRights(aiPlayer);
        this.evaluateAndBidOnExclusiveRights(aiPlayer);
    }

    buyVehicle(aiPlayer, tierId = BALANCE.defaultVehicleTier) {
        const tier = getTier(tierId);
        const vehicle = {
            id: `ai${aiPlayer.id}_vehicle_${aiPlayer.vehicles.length}`,
            name: `${aiPlayer.name} Transport-${aiPlayer.vehicles.length + 1}`,
            tier: tier.id,
            capacity: tier.capacity,
            speed: tier.speed,
            assignedRoute: null,
            position: 0,
        };
        aiPlayer.vehicles.push(vehicle);
        aiPlayer.credits -= tier.cost;
    }

    // Route to price a new freighter against: the rival's own best lane when it
    // has depots, otherwise the best lane it can see in the player's network.
    // Null is allowed (no candidate yet); pickTier then falls back to cheapest.
    tierCandidateRoute(aiPlayer) {
        const depots = this.getDepotSystemIds(aiPlayer);
        if (depots.length >= 2) {
            return this.findBestRoute(aiPlayer, depots, DEFAULT_TIER);
        }
        // Before the rival has its own depots, price against the best lane the
        // player is visibly making money on (same information the AI already uses).
        const visible = (this.routeManager?.routes ?? [])
            .filter((route) => route.active)
            .sort((a, b) => routeMargin(b) - routeMargin(a))[0];
        return visible ?? null;
    }

    getDepotSystemIds(aiPlayer) {
        return Object.keys(aiPlayer.depots)
            .filter((id) => aiPlayer.depots[id] > 0)
            .map(Number);
    }

    // Distinct strategies: hub-contest chases the player's profitable hubs
    // with heavy freighters; scout-blitz prefers fast, uncontested frontier
    // lanes. Both rank only systems that can actually trade with an existing
    // depot, so a new depot is never bought without a route to use it.
    // Strategy shapes the fleet: hub-contest buys the biggest freighter it
    // can afford (Liners when rich), scout-blitz keeps buying fast Scouts.
    pickStrategyTier(aiPlayer, candidateRoute) {
        const preferred =
            AI_STRATEGIES[normalizeAIStrategy(aiPlayer.strategy, 'medium')]?.tiers ?? [];
        const affordable = preferred.find((tierId) => {
            const tier = getTier(tierId);
            return tier && aiPlayer.credits >= tier.cost + BALANCE.aiFleetReserve;
        });
        if (!affordable) return pickTier(aiPlayer.credits, BALANCE.aiFleetReserve, candidateRoute);
        return getTier(affordable);
    }

    expansionVehicle(aiPlayer) {
        // Rank candidate lanes with the same affordability gate used when a
        // vehicle is actually bought, minus the cost of the new depot. If
        // nothing is affordable, fall back to the cheapest tier (never the
        // most expensive one) so the score is never over-valued.
        const afterDepot = {
            ...aiPlayer,
            credits: aiPlayer.credits - BALANCE.depotCost,
        };
        return (
            this.pickStrategyTier(afterDepot, null) ??
            getTier(
                Object.keys(BALANCE.vehicleTiers).sort(
                    (a, b) => BALANCE.vehicleTiers[a].cost - BALANCE.vehicleTiers[b].cost
                )[0]
            )
        );
    }

    // A new depot must pay for itself: check both directions (new system →
    // owned depot and owned depot → new system) with the very same gates the
    // route assignment uses, and rank with the rival's strategy score.
    expansionCandidates(aiPlayer, depotIds) {
        const vehicle = this.expansionVehicle(aiPlayer);
        const ranked = [];
        for (const sys of this.starSystemManager.starSystems) {
            if (depotIds.includes(sys.id)) continue;
            let best = null;
            for (const depotId of depotIds) {
                for (const [from, to] of [
                    [sys.id, depotId],
                    [depotId, sys.id],
                ]) {
                    for (const { route, score } of this.routeCandidates(
                        from,
                        to,
                        vehicle,
                        aiPlayer,
                        {
                            allowUnowned: true,
                        }
                    )) {
                        const strategyScore = this.routeStrategyScore(
                            aiPlayer,
                            route,
                            score,
                            vehicle.speed
                        );
                        if (!best || strategyScore > best.score) {
                            best = { score: strategyScore, route, depotId };
                        }
                    }
                }
            }
            if (best) ranked.push({ id: sys.id, ...best });
        }
        ranked.sort((a, b) => b.score - a.score || a.id - b.id);
        return ranked;
    }

    // laneKey is `${from}>${to}:${good}`. Parse both endpoints instead of
    // matching substrings, which would confuse system 1 with system 10.
    laneKeyMatchesSystem(key, systemId) {
        const [from, rest] = String(key).split('>');
        const to = rest?.split(':')[0];
        return Number(from) === systemId || Number(to) === systemId;
    }

    playerLaneHasPair(from, to, good) {
        const playerLanes = this.playerLaneScores();
        return playerLanes.has(laneKey(from, to, good)) || playerLanes.has(laneKey(to, from, good));
    }

    routeBetween(fromId, toId, vehicle, aiPlayer = this.aiPlayers[0]) {
        const options = this.routeCandidates(fromId, toId, vehicle, aiPlayer, {
            allowUnowned: true,
        });
        if (!options.length) return null;
        return options.reduce((best, option) =>
            !best || option.score > best.score ? option.route : best
        ).route;
    }

    evaluateAndBuyInfrastructure(aiPlayer) {
        const { depotCost, warehouseCost, aiFleetReserve } = BALANCE;

        // A freighter comes first: infrastructure must never consume the fleet budget.
        // The tier choice is the same rule the sim uses, with the fleet reserve held back.
        const candidateRoute = this.tierCandidateRoute(aiPlayer);
        if (aiPlayer.vehicles.length === 0) {
            const tier = this.pickStrategyTier(aiPlayer, candidateRoute);
            if (tier) this.buyVehicle(aiPlayer, tier.id);
        }

        // Two depots are needed before any route can exist, and they must actually
        // trade with each other: the old "top 10 systems" choice left AIs stranded.
        // Beyond that, both rivals expand up to BALANCE.aiMaxDepots, but only
        // when they have a freighter per depot to work the new hub.
        const depotIds = this.getDepotSystemIds(aiPlayer);
        const vehicle = aiPlayer.vehicles[0];
        if (
            depotIds.length < BALANCE.aiMaxDepots &&
            aiPlayer.credits >= aiFleetReserve + depotCost
        ) {
            if (depotIds.length < 2) {
                const ranked = this.findProfitableSystems();
                const offset = aiPlayer.id % Math.max(ranked.length, 1);
                const ordered = ranked.slice(offset).concat(ranked.slice(0, offset));
                let next = null;
                if (depotIds.length === 0) {
                    // The first two depots must actually trade with each other.
                    for (const id of ordered) {
                        if (this.findRoutePartner(id, vehicle, aiPlayer)) {
                            next = id;
                            break;
                        }
                    }
                } else {
                    const partner = this.findRoutePartner(depotIds[0], vehicle, aiPlayer);
                    next = partner?.id ?? null;
                }
                if (next !== null && !aiPlayer.depots[next]) {
                    aiPlayer.depots[next] = 1;
                    aiPlayer.credits -= depotCost;
                }
            } else if (aiPlayer.vehicles.length >= depotIds.length) {
                const [next] = this.expansionCandidates(aiPlayer, depotIds);
                if (next && !aiPlayer.depots[next.id]) {
                    aiPlayer.depots[next.id] = 1;
                    aiPlayer.credits -= depotCost;
                    this.queueAlert(
                        aiPlayer,
                        `${aiPlayer.name} opened a ${aiStrategyLabel(aiPlayer.strategy)} hub at ${this.systemName(next.id)} (${depotIds.length + 1} depots).`
                    );
                }
            }
        }

        // Capping the fleet at one spare freighter per depot keeps hubs worked
        // without the unbounded buying spree that destroyed rival capital.
        const growth = this.pickStrategyTier(aiPlayer, candidateRoute);
        const fleet = this.getDepotSystemIds(aiPlayer);
        const fleetTarget = fleet.length + 1;
        const fleetBehind = aiPlayer.vehicles.length < fleet.length;
        // A new freighter must have a lane it can actually work; otherwise we
        // just pay upkeep on a permanently idle ship. The same viability gate
        // covers bootstrap, expansion and assignment.
        const growthViable =
            fleet.length >= 2 && this.hasUsableRoute(aiPlayer, fleet, growth ?? DEFAULT_TIER);
        if (
            growth &&
            growthViable &&
            aiPlayer.vehicles.length < fleetTarget &&
            (fleetBehind || this.random.next() < aiPlayer.aggression)
        ) {
            this.buyVehicle(aiPlayer, growth.id);
        }

        // Warehouses come last, only out of surplus above the fleet reserve.
        if (aiPlayer.vehicles.length === 0) return;
        for (const systemId of this.getDepotSystemIds(aiPlayer)) {
            if (aiPlayer.credits < aiFleetReserve + warehouseCost) break;
            if (this.random.next() >= aiPlayer.efficiency * 0.7) continue;
            if (!aiPlayer.warehouses[systemId]) aiPlayer.warehouses[systemId] = 0;
            if (aiPlayer.warehouses[systemId] >= 2) continue;

            aiPlayer.warehouses[systemId]++;
            aiPlayer.credits -= warehouseCost;
            break;
        }
    }

    evaluateAndCreateRoutes(aiPlayer) {
        // Find available vehicles
        const availableVehicles = aiPlayer.vehicles.filter((v) => v.assignedRoute === null);
        if (availableVehicles.length === 0) return;

        // Find systems where AI has depots
        const aiDepotSystems = this.getDepotSystemIds(aiPlayer);

        if (aiDepotSystems.length < 2) return;

        // Try to create a route
        const route = this.findBestRoute(aiPlayer, aiDepotSystems, availableVehicles[0]);
        if (route && availableVehicles.length > 0) {
            const vehicle = availableVehicles[0];
            const newRoute = {
                id: `ai${aiPlayer.id}_route_${aiPlayer.routes.length}`,
                from: route.from,
                to: route.to,
                good: route.good,
                vehicleId: vehicle.id,
                path: route.path,
                buyPrice: route.buyPrice,
                sellPrice: route.sellPrice,
                profit: route.profit,
                tripDays: tripDays(route.path),
                active: true,
                hasExclusiveRights: false,
                // Rivals are never touched by the player's dispatch modifiers.
                owner: 'rival',
            };
            aiPlayer.routes.push(newRoute);
            vehicle.assignedRoute = newRoute.id;
            if (this.playerLaneHasPair(route.from, route.to, route.good)) {
                this.queueAlert(
                    aiPlayer,
                    `${aiPlayer.name} is now contesting your ${this.systemName(route.from)} → ${this.systemName(route.to)} trade lane.`
                );
            }
            if (this.marketPressure) {
                newRoute.effectiveProfit = this.marketPressure.margin(newRoute);
                this.marketPressure.refresh();
            }
        }
    }

    systemName(systemId) {
        return this.starSystemManager.getSystem(systemId)?.name ?? `system ${systemId}`;
    }

    // Alerts are observational: the sim never drains them, while the browser
    // game drains them into info toasts on each day advance.
    queueAlert(aiPlayer, message, day = this.gameState?.day ?? 0) {
        const interval = BALANCE.aiAlertIntervalDays;
        const last = normalizeAlertDay(aiPlayer.lastAlertDay);
        // A null sentinel means "never alerted": the first notice is always
        // allowed (including on day 0). Every later notice is throttled by at
        // least `interval` days, so two notices on the same day are impossible.
        if (last !== null && day - last < interval) return false;
        aiPlayer.lastAlertDay = day;
        this.alerts.push(message);
        return true;
    }

    drainAlerts() {
        const pending = this.alerts;
        this.alerts = [];
        return pending;
    }

    // The player's active routes are visible on the map. Rivals use their
    // effective margins to decide which lanes and systems are worth chasing.
    playerLaneScores() {
        const lanes = new Map();
        for (const route of this.routeManager.routes) {
            if (!route.active) continue;
            const key = laneKey(route.from, route.to, route.good);
            const margin = routeMargin(route);
            lanes.set(key, Math.max(lanes.get(key) ?? 0, margin));
        }
        return lanes;
    }

    findProfitableSystems() {
        // Returns system IDs sorted by profitability
        // Note: O(n²) complexity is acceptable for the expected game scale (100 systems)
        const systems = this.starSystemManager.starSystems;
        const playerSystems = new Map();
        for (const route of this.routeManager.routes) {
            if (!route.active) continue;
            for (const id of [route.from, route.to]) {
                playerSystems.set(id, (playerSystems.get(id) ?? 0) + routeMargin(route));
            }
        }
        const scores = systems.map((sys) => {
            let score = 0;
            sys.exports.forEach((exp) => {
                systems.forEach((otherSys) => {
                    if (otherSys.id !== sys.id) {
                        const imp = otherSys.imports.find((i) => i.id === exp.id);
                        if (imp) {
                            score += imp.price - exp.price;
                        }
                    }
                });
            });
            // Rivals follow the money the player is visibly making.
            score += (playerSystems.get(sys.id) ?? 0) * BALANCE.aiPlayerLaneBias;
            return { id: sys.id, score };
        });

        scores.sort((a, b) => b.score - a.score);
        return scores.slice(0, 10).map((s) => s.id);
    }

    // Every rival decision (bootstrap, expansion, fleet growth and assignment)
    // uses these same gates:
    //   - both endpoints are owned depots, or explicitly allowed for a new hub;
    //   - no player's or other rival's exclusive right blocks the direction;
    //   - the lane pays for its fuel at the rival's real (unmodified) margin;
    //   - dispatch modifiers belong to the player only, never to a rival.
    routeCandidates(fromId, toId, vehicle, aiPlayer, { allowUnowned = false } = {}) {
        if (!vehicle || fromId === toId) return [];
        const from = this.starSystemManager.getSystem(fromId);
        const to = this.starSystemManager.getSystem(toId);
        if (!from || !to) return [];
        const owned = new Set(this.getDepotSystemIds(aiPlayer));
        if ((!allowUnowned || owned.size > 0) && !owned.has(fromId)) return [];
        if (!allowUnowned && !owned.has(toId)) return [];
        const path = this.starSystemManager.findPath(fromId, toId);
        if (!path) return [];
        const warehouseBonus =
            ((aiPlayer.warehouses[fromId] ?? 0) + (aiPlayer.warehouses[toId] ?? 0)) * 0.1;

        const candidates = [];
        for (const exp of from.exports) {
            const imp = to.imports.find((i) => i.id === exp.id);
            if (!imp || imp.price <= exp.price) continue;
            if (this.isRightBlocked(fromId, toId, exp.id, aiPlayer)) continue;
            const route = {
                from: fromId,
                to: toId,
                good: exp.id,
                path,
                buyPrice: exp.price,
                sellPrice: imp.price,
                profit: imp.price - exp.price,
                owner: 'rival',
            };
            // MarketPressure.margin() applies the player's dispatch modifiers
            // through its eventManager. Rivals are exempt (Events.applies), so
            // price their unstamped candidates with the raw market margin only.
            if (this.marketPressure) {
                route.effectiveProfit = Math.max(
                    1,
                    Math.floor(route.profit * this.marketPressure.factor(route))
                );
            }
            if (netPerTrip(route, vehicle, warehouseBonus) <= 0) continue;
            candidates.push({ route, score: netPerTrip(route, vehicle, warehouseBonus) });
        }
        return candidates;
    }

    // Rights are directional. The caller's own right must not bar its own
    // existing lane, but the player's or another rival's right must.
    isRightBlocked(fromId, toId, goodId, aiPlayer) {
        if (this.routeManager.isRouteBlocked(fromId, toId, goodId, this)) {
            const own = aiPlayer?.tradeRights?.some(
                (tr) => tr.from === fromId && tr.to === toId && tr.good === goodId
            );
            if (!own) return true;
            for (const other of this.aiPlayers) {
                if (other === aiPlayer) continue;
                if (
                    other.tradeRights.some(
                        (tr) => tr.from === fromId && tr.to === toId && tr.good === goodId
                    )
                )
                    return true;
            }
        }
        return false;
    }

    // Shared viability check used by bootstrap, expansion and fleet growth.
    hasUsableRoute(aiPlayer, systemIds, vehicle = aiPlayer.vehicles[0]) {
        if (!vehicle || systemIds.length < 2) return false;
        return systemIds.some((from) =>
            systemIds.some(
                (to) => from !== to && this.routeCandidates(from, to, vehicle, aiPlayer).length > 0
            )
        );
    }

    // Hub Contest rewards traffic anywhere at the candidate's systems; Scout
    // Blitz rewards short frontier hops and penalises traffic anywhere there.
    // Both add the exact-lane margin too, but neither requires an exact pair.
    // Find the best system that will trade with this one under the shared
    // viability gates. `candidateIds` restricts the search for the second
    // bootstrap depot; both directions are considered.
    findRoutePartner(fromId, vehicle, aiPlayer = this.aiPlayers[0], candidateIds = null) {
        if (!vehicle) return null;
        const systems = candidateIds ?? this.starSystemManager.starSystems.map((s) => s.id);
        let best = null;
        for (const toId of systems) {
            if (toId === fromId) continue;
            for (const [from, to] of [
                [fromId, toId],
                [toId, fromId],
            ]) {
                for (const { route, score } of this.routeCandidates(from, to, vehicle, aiPlayer, {
                    allowUnowned: true,
                })) {
                    if (!best || score * tripProgress(route.path, vehicle.speed) > best.perDay) {
                        best = {
                            id: toId,
                            candidate: route,
                            score,
                            perDay: score * tripProgress(route.path, vehicle.speed),
                        };
                    }
                }
            }
        }
        return best;
    }

    routeStrategyScore(aiPlayer, route, netPerTripCredits, speed) {
        const playerLanes = this.playerLaneScores();
        let traffic = 0;
        for (const [key, margin] of playerLanes) {
            const [from, rest] = String(key).split('>');
            const to = rest?.split(':')[0];
            if (
                Number(from) === route.from ||
                Number(to) === route.from ||
                Number(from) === route.to ||
                Number(to) === route.to
            ) {
                traffic += margin;
            }
        }
        // Count each player lane once; the loop already includes an exact
        // endpoint/good match, so no double count is needed here.
        const perDay = netPerTripCredits * tripProgress(route.path, speed);
        const bias = BALANCE.aiPlayerLaneBias;
        if (normalizeAIStrategy(aiPlayer.strategy, 'medium') === 'hub-contest') {
            // Busy player hubs are worth a moderate premium, but never enough
            // to make a long, low-yield lane beat a short, profitable one.
            return perDay + Math.min(traffic, perDay) * bias;
        }
        // Frontier rivals prefer uncontested short hops: a speed premium
        // proportional to daily yield, and a traffic penalty capped likewise.
        return (
            perDay -
            Math.min(traffic, perDay) * bias * 0.5 +
            (1 / route.path.length) * BALANCE.aiFrontierSpeedWeight * perDay
        );
    }

    findBestRoute(aiPlayer, depotSystems, vehicle) {
        let bestRoute = null;
        let bestScore = 0;
        for (const fromId of depotSystems) {
            for (const toId of depotSystems) {
                for (const { route, score } of this.routeCandidates(
                    fromId,
                    toId,
                    vehicle,
                    aiPlayer
                )) {
                    const strategyScore = this.routeStrategyScore(
                        aiPlayer,
                        route,
                        score,
                        vehicle.speed
                    );
                    if (strategyScore > bestScore) {
                        bestScore = strategyScore;
                        bestRoute = route;
                    }
                }
            }
        }
        return bestRoute;
    }

    maintainTradeRights(aiPlayer) {
        // Pay maintenance for exclusive trade rights (unchanged rate).
        const perRight = BALANCE.tradeRightsMaintenancePerDay;
        const maintenanceCost = aiPlayer.tradeRights.length * perRight;
        if (aiPlayer.credits >= maintenanceCost) {
            aiPlayer.credits -= maintenanceCost;
            return;
        }
        // Can't afford maintenance - lose some trade rights (oldest first)
        const rightsToLose = Math.ceil((maintenanceCost - aiPlayer.credits) / perRight);
        const lostRights = aiPlayer.tradeRights.splice(0, rightsToLose);
        // Update routes that lost their exclusive status
        lostRights.forEach((right) => {
            const route = aiPlayer.routes.find((r) => r.id === right.routeId);
            if (route) route.hasExclusiveRights = false;
        });
    }

    evaluateAndBidOnExclusiveRights(aiPlayer) {
        // Exclusive rights are a luxury: keep enough cash to keep the fleet running.
        const threshold = BALANCE.exclusiveRightsCost + BALANCE.aiFleetReserve;
        if (aiPlayer.credits < threshold || this.random.next() > aiPlayer.aggression) return;

        const activeRoutes = aiPlayer.routes.filter((r) => r.active && !r.hasExclusiveRights);
        if (activeRoutes.length === 0) return;

        // Pick a random profitable route
        const route = activeRoutes[Math.floor(this.random.next() * activeRoutes.length)];
        const exclusiveCost = BALANCE.exclusiveRightsCost;

        if (aiPlayer.credits >= exclusiveCost) {
            aiPlayer.credits -= exclusiveCost;
            route.hasExclusiveRights = true;
            aiPlayer.tradeRights.push({
                from: route.from,
                to: route.to,
                good: route.good,
                routeId: route.id,
            });
        }
    }

    // Process all AI routes and earn income using the shared economy rules.
    processAIRoutes(aiPlayer) {
        let totalEarned = 0;
        // Every owned freighter costs upkeep each day, assigned or idle.
        aiPlayer.credits -= dailyUpkeep(aiPlayer.vehicles.length);

        aiPlayer.routes.forEach((route) => {
            if (route.active) {
                const vehicle = aiPlayer.vehicles.find((v) => v.id === route.vehicleId);
                if (!vehicle) return;

                // Rivals are not party to the player's dispatches, so their trips
                // and payouts ignore event modifiers. Ownership is stamped
                // (owner: 'rival'), which is what Events.applies() keys on.
                const speedMult = this.marketPressure?.eventManager?.speedMultiplier?.(route) ?? 1;
                // Update vehicle position
                vehicle.position += tripProgress(route.path, vehicle.speed, speedMult);
                if (vehicle.position >= 1) {
                    vehicle.position = 0;

                    const fromWarehouse = aiPlayer.warehouses[route.from] || 0;
                    const toWarehouse = aiPlayer.warehouses[route.to] || 0;
                    const warehouseBonus = (fromWarehouse + toWarehouse) * 0.1;

                    const earned = deliveryProfit(route, vehicle, warehouseBonus);
                    aiPlayer.credits += earned;
                    // Fuel is a per-trip running cost; credits may go negative.
                    aiPlayer.credits -= fuelCost(route.path);
                    totalEarned += earned;
                }
            }
        });

        return totalEarned;
    }

    // Get total depot count for an AI player
    getAIDepotCount(aiPlayer) {
        return Object.values(aiPlayer.depots).reduce((a, b) => a + b, 0);
    }

    // Get total warehouse count for an AI player
    getAIWarehouseCount(aiPlayer) {
        return Object.values(aiPlayer.warehouses).reduce((a, b) => a + b, 0);
    }

    // Get active routes count for an AI player
    getAIActiveRoutesCount(aiPlayer) {
        return aiPlayer.routes.filter((r) => r.active).length;
    }
}
