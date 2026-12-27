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

// Alert state is persisted as a finite, non-negative day, not in the future
// beyond a small clock-skew allowance, or the null "never alerted" sentinel.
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

    // Cheapest tier in the table, used as the conservative default when no
    // strategy tier is affordable: an expansion is never valued at the price
    // of the most expensive freighter.
    cheapestTier() {
        const ids = Object.keys(BALANCE.vehicleTiers).sort(
            (a, b) => BALANCE.vehicleTiers[a].cost - BALANCE.vehicleTiers[b].cost
        );
        return getTier(ids[0]);
    }

    expansionVehicle(aiPlayer) {
        // Rank candidate lanes with the same affordability gate used when a
        // vehicle is actually bought, minus the cost of the new depot.
        const afterDepot = {
            ...aiPlayer,
            credits: aiPlayer.credits - BALANCE.depotCost,
        };
        return this.pickStrategyTier(afterDepot, null) ?? this.cheapestTier();
    }

    // Every affordable lane that connects the rival's depots to one candidate
    // system, in BOTH directions, through the same routeCandidates gate the
    // assignment uses. Returns the best direction per good so a new depot is
    // never priced on a lane the rival cannot actually run.
    routesTouchingSystem(aiPlayer, depotIds, systemId, vehicle) {
        const best = new Map();
        const add = (candidate) => {
            const key = `${candidate.route.from}>${candidate.route.to}:${candidate.route.good}`;
            const current = best.get(key);
            if (!current || candidate.score > current.score) best.set(key, candidate);
        };
        for (const depotId of depotIds) {
            for (const [from, to] of [
                [depotId, systemId],
                [systemId, depotId],
            ]) {
                for (const candidate of this.routeCandidates(from, to, vehicle, aiPlayer, {
                    allowUnowned: true,
                })) {
                    add(candidate);
                }
            }
        }
        return [...best.values()];
    }

    // A new depot must pay for itself: every candidate system is scored on its
    // best viable lane (either direction) with the rival's strategy score.
    expansionCandidates(aiPlayer, depotIds) {
        const vehicle = this.expansionVehicle(aiPlayer);
        const ranked = [];
        for (const sys of this.starSystemManager.starSystems) {
            if (depotIds.includes(sys.id)) continue;
            let best = null;
            for (const { route, score } of this.routesTouchingSystem(
                aiPlayer,
                depotIds,
                sys.id,
                vehicle
            )) {
                const strategyScore = this.routeStrategyScore(
                    aiPlayer,
                    route,
                    score,
                    vehicle.speed
                );
                if (!best || strategyScore > best.score) {
                    best = {
                        score: strategyScore,
                        route,
                        depotId: route.from === sys.id ? route.to : route.from,
                    };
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

    // Best viable lane between two specific systems, or null. Pure query used
    // by tests and diagnostics; the decision paths go through findBestRoute.
    routeBetween(fromId, toId, vehicle, aiPlayer = this.aiPlayers[0]) {
        const options = this.routeCandidates(fromId, toId, vehicle, aiPlayer, {
            allowUnowned: true,
        });
        let best = null;
        for (const option of options) {
            if (!best || option.score > best.score) best = option;
        }
        return best?.route ?? null;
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
                    // The first two depots must actually trade with each other
                    // in whichever direction pays. Prefer a first system whose
                    // best partner leaves more than one usable lane between
                    // them, so the rival has a second lane to grow into; fall
                    // back to the first viable system when none has headroom.
                    for (const id of ordered) {
                        const partner = this.findRoutePartner(id, vehicle, aiPlayer, {
                            strategy: true,
                        });
                        if (partner && (next === null || partner.lanesMulti)) {
                            next = id;
                            if (partner.lanesMulti) break;
                        }
                    }
                } else {
                    const partner = this.findRoutePartner(depotIds[0], vehicle, aiPlayer, {
                        ownedIds: depotIds,
                        strategy: true,
                    });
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
        // A new freighter must have a lane it can actually work, and it must be
        // a lane no other own ship is already running (a duplicate would sit
        // idle); otherwise we just pay upkeep on a permanently idle ship.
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

    // Offer one idle freighter its best lane. Called daily, this fills the
    // fleet a ship at a time without ever assigning two ships to the same
    // lane when a fresh one exists (findBestRoute prefers a fresh lane).
    // Bootstrap, expansion, growth and this assignment share the same gate.
    evaluateAndCreateRoutes(aiPlayer) {
        const vehicle = aiPlayer.vehicles.find((v) => v.assignedRoute === null);
        if (!vehicle) return;

        // Find systems where AI has depots
        const aiDepotSystems = this.getDepotSystemIds(aiPlayer);
        if (aiDepotSystems.length < 2) return;

        const route = this.findBestRoute(aiPlayer, aiDepotSystems, vehicle, {
            excludeVehicleId: vehicle.id,
        });
        if (!route) return;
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
            // Rivals are exempt from the player's dispatch modifiers, so
            // stamp their cached margin with the raw market factor only.
            newRoute.effectiveProfit = Math.max(
                1,
                Math.floor(route.profit * this.marketPressure.factor(newRoute))
            );
            this.marketPressure.refresh();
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
    //   - both endpoints are owned depots, or (when allowUnowned is set for a
    //     new hub) at least one endpoint is owned — or the rival owns nothing;
    //   - no player's or other rival's exclusive right blocks the direction;
    //   - the lane pays for its fuel at the rival's real (unmodified) margin;
    //   - dispatch modifiers belong to the player only, never to a rival.
    routeCandidates(fromId, toId, vehicle, aiPlayer, { allowUnowned = false } = {}) {
        if (!vehicle || fromId === toId) return [];
        const from = this.starSystemManager.getSystem(fromId);
        const to = this.starSystemManager.getSystem(toId);
        if (!from || !to) return [];
        const owned = new Set(this.getDepotSystemIds(aiPlayer));
        if (!allowUnowned) {
            if (!owned.has(fromId) || !owned.has(toId)) return [];
        } else if (owned.size > 0 && !owned.has(fromId) && !owned.has(toId)) {
            // An expansion candidate needs at least one endpoint owned: an
            // inbound-only lane (new system → owned depot) is as valid as the
            // outbound one, but a lane touching neither depot is not.
            return [];
        }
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

    // The directional lane-and-good keys a rival's own ships already work.
    workedLanes(aiPlayer, exceptVehicleId = null) {
        const worked = new Set();
        for (const route of aiPlayer.routes ?? []) {
            if (!route.active) continue;
            if (exceptVehicleId !== null && route.vehicleId === exceptVehicleId) continue;
            worked.add(laneKey(route.from, route.to, route.good));
        }
        return worked;
    }

    // True when one of this rival's active routes already runs this exact
    // direction (any good): a second ship on it would duplicate the lane and
    // earn less under market pressure, so findBestRoute prefers a fresh lane.
    isLaneWorked(aiPlayer, fromId, toId) {
        const prefix = `${fromId}>${toId}:`;
        for (const key of this.workedLanes(aiPlayer)) {
            if (key.startsWith(prefix)) return true;
        }
        return false;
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

    // Pick the best partner for `fromId` under the shared viability gates.
    // Both directions are priced (from → to and to → from), because a valid
    // second depot may only export into the first. `candidateIds` restricts
    // the search for the second bootstrap depot; `ownedIds` lists depots the
    // rival already holds so the search can also consider them as targets.
    // `lanes` is how many distinct usable lanes join the pair (the rival can
    // work that many ships between them), which lets bootstrap prefer a pair
    // with room to grow over a single-lane dead end.
    findRoutePartner(fromId, vehicle, aiPlayer = this.aiPlayers[0], options = {}) {
        if (!vehicle) return null;
        const { candidateIds = null, ownedIds = null, strategy = false } = options;
        const systems = candidateIds ?? this.starSystemManager.starSystems.map((s) => s.id);
        const targets = ownedIds ? [...new Set([...systems, ...ownedIds])] : systems;
        let best = null;
        for (const otherId of targets) {
            if (otherId === fromId) continue;
            const lanes = new Set();
            let partnerBest = null;
            for (const [from, to] of [
                [fromId, otherId],
                [otherId, fromId],
            ]) {
                for (const { route, score } of this.routeCandidates(from, to, vehicle, aiPlayer, {
                    allowUnowned: true,
                })) {
                    lanes.add(laneKey(route.from, route.to, route.good));
                    const value = strategy
                        ? this.routeStrategyScore(aiPlayer, route, score, vehicle.speed)
                        : score * tripProgress(route.path, vehicle.speed);
                    if (!partnerBest || value > partnerBest.perDay) {
                        partnerBest = { id: otherId, candidate: route, score, perDay: value };
                    }
                }
            }
            if (!partnerBest) continue;
            partnerBest.lanes = lanes.size;
            partnerBest.lanesMulti = lanes.size > 1;
            // A pair with a spare lane can usefully employ a second ship, so
            // it beats a single-lane dead end unless it is far poorer; a much
            // richer single-lane pair still wins until the rival buys again.
            const better =
                !best ||
                (partnerBest.lanesMulti &&
                    !best.lanesMulti &&
                    partnerBest.perDay >= best.perDay * 0.5) ||
                (partnerBest.lanesMulti === best.lanesMulti && partnerBest.perDay > best.perDay);
            if (better) best = partnerBest;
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

    // Assign the best lane to a ship. A lane another own ship already works
    // earns less (market pressure) and would duplicate it, so an unworked lane
    // always wins when one exists; a worked lane is only a fallback for a ship
    // that would otherwise sit idle. `excludeVehicleId` lets a vehicle's own
    // current lane count as worked for this query.
    findBestRoute(aiPlayer, depotSystems, vehicle, { excludeVehicleId = null } = {}) {
        const worked = this.workedLanes(aiPlayer, excludeVehicleId);
        let best = null;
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
                    const fresh = !worked.has(laneKey(route.from, route.to, route.good));
                    if (
                        !best ||
                        (fresh && !best.fresh) ||
                        (fresh === best.fresh && strategyScore > best.score)
                    ) {
                        best = { route, score: strategyScore, fresh };
                    }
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
