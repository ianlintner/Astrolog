// AICompetitor.js - AI player management and decision-making
import { BALANCE } from './balance.js';
import { getTier, pickTier } from './VehicleTiers.js';
import {
    dailyUpkeep,
    deliveryProfit,
    fuelCost,
    laneKey,
    netPerTrip,
    routeHops,
    routeMargin,
    tripDays,
    tripProgress,
} from './Economy.js';
import { Random } from './Random.js';

// `tiers` is what the rival buys, best first; the last one is what it saves for.
// `traffic` is +1 when player traffic attracts the rival and -1 when it repels.
export const AI_STRATEGIES = Object.freeze({
    'hub-contest': Object.freeze({
        label: 'Hub Contest',
        tiers: Object.freeze(['liner', 'hauler']),
        traffic: 1,
    }),
    'scout-blitz': Object.freeze({
        label: 'Scout Blitz',
        tiers: Object.freeze(['scout']),
        traffic: -1,
    }),
});

// Deterministic fallback for the original 2-argument createAIPlayer calls.
export function defaultAIStrategy(difficulty) {
    return difficulty === 'easy' ? 'scout-blitz' : 'hub-contest';
}

// Alert state is persisted as a finite, non-negative day that is not in the
// future, or the null "never alerted" sentinel.
// Old saves may carry numeric strings; normalise them in this one place so the
// queue gate and the save loader can never disagree. Objects/arrays coerce
// through Number() in ways that can throw, and a future day would silently
// suppress every later notice (the queue gate compares `day - last`), so both
// are rejected. `nowDay` is the caller's own day when known.
export function normalizeAlertDay(value, nowDay = null) {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'object') return null;
    const day = Number(value);
    if (!Number.isFinite(day) || day < 0) return null;
    const floored = Math.floor(day);
    if (nowDay !== null && Number.isFinite(nowDay) && floored > nowDay) return null;
    return floored;
}

// Only a known strategy key may drive a branch or a label. An inherited or
// corrupted key must resolve to a real strategy, not display one label while
// taking the other strategy's branch.
export function normalizeAIStrategy(strategy, difficulty) {
    return Object.hasOwn(AI_STRATEGIES, strategy) ? strategy : defaultAIStrategy(difficulty);
}

// Notice state of a rival route that moved onto a player lane: waiting to be
// announced, announced, or (null, also for older saves) nothing to announce.
export function normalizeContest(value) {
    return value === 'pending' || value === 'announced' ? value : null;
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
        // Parallel to `alerts`: 'contest' | 'expansion', used only to pick the
        // right cue in the browser. Cleared with the queue.
        this.alertKinds = [];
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
        // A contest notice held back by the throttle goes ahead of any new one.
        this.announceContests(aiPlayer);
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

    getDepotSystemIds(aiPlayer) {
        return Object.keys(aiPlayer.depots)
            .filter((id) => aiPlayer.depots[id] > 0)
            .map(Number);
    }

    strategyOf(aiPlayer) {
        return AI_STRATEGIES[normalizeAIStrategy(aiPlayer.strategy, 'medium')];
    }

    // The strategy shapes the fleet: hub-contest buys the biggest freighter it
    // can afford, scout-blitz only ever buys fast Scouts. Null = keep saving.
    pickStrategyTier(aiPlayer) {
        const affordable = this.strategyOf(aiPlayer).tiers.find(
            (tierId) => aiPlayer.credits >= getTier(tierId).cost + BALANCE.aiFleetReserve
        );
        return affordable ? getTier(affordable) : null;
    }

    // The cheapest freighter this strategy accepts: what the rival saves for.
    savingsTier(aiPlayer) {
        return getTier(this.strategyOf(aiPlayer).tiers.at(-1));
    }

    idleShip(aiPlayer) {
        return aiPlayer.vehicles.find((v) => v.assignedRoute === null) ?? null;
    }

    // The ship the next lane is for: an idle one, else the next one to be bought.
    nextShip(aiPlayer) {
        return (
            this.idleShip(aiPlayer) ?? this.pickStrategyTier(aiPlayer) ?? this.savingsTier(aiPlayer)
        );
    }

    // One freighter per depot plus one spare is the most a rival ever owns.
    fleetCap(depotCount) {
        return depotCount + 1;
    }

    // Cash kept in hand before any luxury (exclusive rights): while the fleet can
    // still grow, the next freighter is saved for first.
    savingsGoal(aiPlayer) {
        const growing = aiPlayer.vehicles.length < this.fleetCap(BALANCE.aiMaxDepots);
        return BALANCE.aiFleetReserve + (growing ? this.savingsTier(aiPlayer).cost : 0);
    }

    evaluateAndBuyInfrastructure(aiPlayer) {
        // A freighter comes first: infrastructure must never consume the fleet
        // budget. A rival with no ship at all takes any tier it can afford.
        if (aiPlayer.vehicles.length === 0) {
            const tier =
                this.pickStrategyTier(aiPlayer) ??
                pickTier(aiPlayer.credits, BALANCE.aiFleetReserve);
            if (!tier) return;
            this.buyVehicle(aiPlayer, tier.id);
        }
        this.openDepot(aiPlayer);
        this.growFleet(aiPlayer);
        this.buildWarehouse(aiPlayer);
    }

    openDepot(aiPlayer) {
        const depotIds = this.getDepotSystemIds(aiPlayer);
        if (depotIds.length >= BALANCE.aiMaxDepots) return;
        if (aiPlayer.credits < BALANCE.aiFleetReserve + BALANCE.depotCost) return;

        const ship = this.nextShip(aiPlayer);
        let next;
        if (depotIds.length === 0) next = this.firstDepot(aiPlayer, ship);
        else if (this.needsDepot(aiPlayer, depotIds, ship)) {
            next = this.expansionCandidates(aiPlayer, depotIds, ship)[0]?.id;
        }
        if (next === undefined) return;

        aiPlayer.depots[next] = 1;
        aiPlayer.credits -= BALANCE.depotCost;
        if (depotIds.length >= 2) {
            this.queueAlert(
                aiPlayer,
                `${aiPlayer.name} opened a ${aiStrategyLabel(aiPlayer.strategy)} hub at ${this.systemName(next)} (${depotIds.length + 1} depots).`,
                this.gameState?.day ?? 0,
                'expansion'
            );
        }
    }

    // Another hub is worth opening when the current ones have no lane left for
    // the next ship, or when every ship is busy and each depot has its own.
    needsDepot(aiPlayer, depotIds, ship) {
        if (!this.hasUsableRoute(aiPlayer, depotIds, ship)) return true;
        return !this.idleShip(aiPlayer) && aiPlayer.vehicles.length >= depotIds.length;
    }

    // The first depot is the first shortlisted system whose best lane earns enough
    // to pay for a second freighter, else the best there is: a rival that opens on
    // a poor lane never grows. Rivals start at different ranks so they spread out.
    firstDepot(aiPlayer, ship) {
        const ranked = this.findProfitableSystems(aiPlayer);
        const offset = aiPlayer.id % Math.max(ranked.length, 1);
        const bestLane = (id) => this.expansionCandidates(aiPlayer, [id], ship)[0];
        let best = null;
        for (const id of ranked.slice(offset).concat(ranked.slice(0, offset))) {
            const lane = bestLane(id);
            if (lane?.score >= BALANCE.aiFirstLaneIncome) return id;
            if (lane && (!best || lane.score > best.score)) best = { id, score: lane.score };
        }
        return best?.id ?? this.starSystemManager.starSystems.find(({ id }) => bestLane(id))?.id;
    }

    // Systems worth a new depot, best first: each has at least one viable lane,
    // in either direction, joining it to one of `depotIds`. The second depot and
    // every later one are chosen here, so none is bought without work for a ship.
    // The opening pair is picked on income alone; strategy steers from the third.
    expansionCandidates(aiPlayer, depotIds, ship = this.nextShip(aiPlayer)) {
        const strategic = this.getDepotSystemIds(aiPlayer).length >= 2;
        const ranked = [];
        for (const { id } of this.starSystemManager.starSystems) {
            if (depotIds.includes(id) || aiPlayer.depots[id] > 0) continue;
            let best = null;
            for (const depotId of depotIds) {
                for (const [from, to] of [
                    [depotId, id],
                    [id, depotId],
                ]) {
                    for (const { route, perDay } of this.routeCandidates(from, to, ship, aiPlayer, {
                        allowUnowned: true,
                        minPerDay: BALANCE.dailyUpkeepPerVehicle,
                    })) {
                        const score = strategic
                            ? this.routeStrategyScore(aiPlayer, route, perDay)
                            : perDay;
                        if (!best || score > best.score) best = { id, score, route };
                    }
                }
            }
            if (best) ranked.push(best);
        }
        return ranked.sort((a, b) => b.score - a.score || a.id - b.id);
    }

    // Fleet growth from surplus cash, at a pace set by aggression, and only when
    // a free lane out-earns the new ship's upkeep: no ship is bought to sit idle.
    growFleet(aiPlayer) {
        const depotIds = this.getDepotSystemIds(aiPlayer);
        if (depotIds.length < 2 || this.idleShip(aiPlayer)) return;
        if (aiPlayer.vehicles.length >= this.fleetCap(depotIds.length)) return;
        const tier = this.pickStrategyTier(aiPlayer);
        if (!tier || this.random.next() >= aiPlayer.aggression) return;
        if (this.hasUsableRoute(aiPlayer, depotIds, tier)) this.buyVehicle(aiPlayer, tier.id);
    }

    // Warehouses come last, only out of surplus above the fleet reserve.
    buildWarehouse(aiPlayer) {
        const { warehouseCost, aiFleetReserve } = BALANCE;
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

    // Put one idle freighter on its best lane. Called every turn, so the whole
    // fleet finds work a ship at a time.
    evaluateAndCreateRoutes(aiPlayer) {
        const vehicle = this.idleShip(aiPlayer);
        const route =
            vehicle && this.findBestRoute(aiPlayer, this.getDepotSystemIds(aiPlayer), vehicle);
        if (route) {
            const newRoute = {
                id: `ai${aiPlayer.id}_route_${aiPlayer.routes.length}`,
                ...route,
                vehicleId: vehicle.id,
                tripDays: tripDays(route.path),
                active: true,
                hasExclusiveRights: false,
                contest: this.contestsPlayerLane(route) ? 'pending' : null,
            };
            aiPlayer.routes.push(newRoute);
            vehicle.assignedRoute = newRoute.id;
            this.marketPressure?.refresh();
        }
        this.announceContests(aiPlayer);
    }

    // A rival that has moved onto a player lane says so once. The notice waits
    // for the throttle instead of being lost behind an earlier hub notice.
    announceContests(aiPlayer) {
        for (const route of aiPlayer.routes) {
            if (route.contest !== 'pending') continue;
            if (!route.active || !this.contestsPlayerLane(route)) {
                route.contest = null;
                continue;
            }
            const lane = `${this.systemName(route.from)} → ${this.systemName(route.to)}`;
            if (
                this.queueAlert(
                    aiPlayer,
                    `${aiPlayer.name} is now contesting your ${lane} lane.`,
                    this.gameState?.day ?? 0,
                    'contest'
                )
            )
                route.contest = 'announced';
        }
    }

    systemName(systemId) {
        return this.starSystemManager.getSystem(systemId)?.name ?? `system ${systemId}`;
    }

    // Alerts are observational: the sim never drains them, while the browser
    // game drains them into info toasts on each day advance.
    // `kind` separates the rival's moves: 'contest' is a lane contest (the
    // tension cue), 'expansion' is an ordinary hub opening (no cue).
    queueAlert(aiPlayer, message, day = this.gameState?.day ?? 0, kind = 'expansion') {
        const interval = BALANCE.aiAlertIntervalDays;
        const last = normalizeAlertDay(aiPlayer.lastAlertDay, day);
        // A null sentinel means "never alerted": the first notice is always
        // allowed (including on day 0). Every later notice is throttled by at
        // least `interval` days, so two notices on the same day are impossible.
        if (last !== null && day - last < interval) return false;
        aiPlayer.lastAlertDay = day;
        // The queue stays a plain string list so every existing caller keeps
        // its contract; kinds are kept in a parallel queue for the browser.
        this.alerts.push(message);
        this.alertKinds.push(kind);
        return true;
    }

    drainAlerts() {
        const pending = this.alerts;
        this.alerts = [];
        this.alertKinds = [];
        return pending;
    }

    // Same entries as drainAlerts(), with the kind kept so the caller can tell
    // a lane contest from an ordinary expansion notice.
    drainAlertEntries() {
        const kinds = this.alertKinds;
        this.alertKinds = [];
        const pending = this.alerts;
        this.alerts = [];
        return pending.map((message, index) => ({
            message,
            kind: kinds[index] ?? 'expansion',
        }));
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

    findProfitableSystems(aiPlayer) {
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
            // Follow, or steer clear of, the money the player is visibly making.
            score +=
                (playerSystems.get(sys.id) ?? 0) *
                BALANCE.aiPlayerLaneBias *
                this.strategyOf(aiPlayer).traffic;
            return { id: sys.id, score };
        });

        scores.sort((a, b) => b.score - a.score);
        return scores.slice(0, 10).map((s) => s.id);
    }

    // The one viability gate behind every rival decision: bootstrap, expansion,
    // fleet growth and ship assignment. Lists the lanes `fromId` → `toId` that
    //   - run between two owned depots. With `allowUnowned` (pricing a depot not
    //     bought yet) one owned end is enough, whichever end it is, and a rival
    //     that owns nothing needs none;
    //   - no other ship of this rival already works;
    //   - no exclusive right of the player or another rival blocks;
    //   - net more than `minPerDay` after fuel, at the margin left once this
    //     ship has added its own traffic.
    routeCandidates(fromId, toId, vehicle, aiPlayer, { allowUnowned = false, minPerDay = 0 } = {}) {
        const from = this.starSystemManager.getSystem(fromId);
        const to = this.starSystemManager.getSystem(toId);
        if (!vehicle || !from || !to || fromId === toId) return [];

        const ownedCount = this.getDepotSystemIds(aiPlayer).length;
        const ownedEnds = [fromId, toId].filter((id) => aiPlayer.depots[id] > 0).length;
        if (ownedEnds < (allowUnowned ? Math.min(ownedCount, 1) : 2)) return [];

        const warehouseBonus =
            ((aiPlayer.warehouses[fromId] ?? 0) + (aiPlayer.warehouses[toId] ?? 0)) * 0.1;
        const candidates = [];
        for (const exp of from.exports) {
            const imp = to.imports.find((i) => i.id === exp.id);
            if (!imp || imp.price <= exp.price) continue;
            if (this.isLaneWorked(aiPlayer, fromId, toId, exp.id)) continue;
            if (this.isRightBlocked(fromId, toId, exp.id, aiPlayer)) continue;
            const path = this.starSystemManager.findPath(fromId, toId);
            if (!path) return [];
            const route = {
                from: fromId,
                to: toId,
                good: exp.id,
                path,
                buyPrice: exp.price,
                sellPrice: imp.price,
                profit: imp.price - exp.price,
                // Rivals are never touched by the player's dispatch modifiers.
                owner: 'rival',
            };
            if (this.marketPressure) {
                route.effectiveProfit = this.marketPressure.prospectiveMargin(route);
            }
            const perDay =
                netPerTrip(route, vehicle, warehouseBonus) * tripProgress(path, vehicle.speed);
            if (perDay > minPerDay) candidates.push({ route, perDay });
        }
        return candidates;
    }

    isLaneWorked(aiPlayer, fromId, toId, goodId) {
        return aiPlayer.routes.some(
            (r) => r.active && r.from === fromId && r.to === toId && r.good === goodId
        );
    }

    // The player's right and any other rival's right bar a lane; the rival's own
    // right never does.
    isRightBlocked(fromId, toId, goodId, aiPlayer) {
        return this.routeManager.isRouteBlocked(fromId, toId, goodId, {
            getAllAIPlayers: () => this.aiPlayers.filter((other) => other !== aiPlayer),
        });
    }

    // Is there a free lane between these depots that pays for one more ship?
    hasUsableRoute(aiPlayer, depotIds, vehicle) {
        const options = { minPerDay: BALANCE.dailyUpkeepPerVehicle };
        return depotIds.some((from) =>
            depotIds.some(
                (to) => this.routeCandidates(from, to, vehicle, aiPlayer, options).length > 0
            )
        );
    }

    // A rival contests the player when both carry the same good between the same
    // two systems: that is the traffic that saturates the player's lane.
    contestsPlayerLane(route) {
        const lanes = this.playerLaneScores();
        return (
            lanes.has(laneKey(route.from, route.to, route.good)) ||
            lanes.has(laneKey(route.to, route.from, route.good))
        );
    }

    // Share (0..1) of the player's visible trade that touches either end of a lane.
    playerTrafficShare(route) {
        let total = 0;
        let touching = 0;
        for (const [key, margin] of this.playerLaneScores()) {
            // laneKey is `from>to:good`: compare whole ids, never substrings.
            const ends = key.split(':')[0].split('>').map(Number);
            total += margin;
            if (ends.includes(route.from) || ends.includes(route.to)) touching += margin;
        }
        return total > 0 ? touching / total : 0;
    }

    // Net credits a day, seen through the strategy. Hub-contest pays a premium for
    // busy player hubs and a bigger one for the player's own lanes; scout-blitz
    // discounts player traffic and leans towards short hops.
    routeStrategyScore(aiPlayer, route, perDay) {
        const { traffic } = this.strategyOf(aiPlayer);
        let weight = 1 + traffic * BALANCE.aiPlayerLaneBias * this.playerTrafficShare(route);
        if (traffic > 0) {
            if (this.contestsPlayerLane(route)) weight += BALANCE.aiContestPremium;
        } else {
            weight += BALANCE.aiFrontierSpeedWeight / Math.max(1, routeHops(route.path));
        }
        return perDay * weight;
    }

    // Best free lane between the rival's depots for one ship, or null.
    findBestRoute(aiPlayer, depotSystems, vehicle) {
        let best = null;
        for (const fromId of depotSystems) {
            for (const toId of depotSystems) {
                for (const { route, perDay } of this.routeCandidates(
                    fromId,
                    toId,
                    vehicle,
                    aiPlayer
                )) {
                    const score = this.routeStrategyScore(aiPlayer, route, perDay);
                    if (!best || score > best.score) best = { route, score };
                }
            }
        }
        return best?.route ?? null;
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
        // Exclusive rights are a luxury: they never spend the next freighter's money.
        const threshold = BALANCE.exclusiveRightsCost + this.savingsGoal(aiPlayer);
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
