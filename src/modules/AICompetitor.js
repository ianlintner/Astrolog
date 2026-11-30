// AICompetitor.js - AI player management and decision-making
import { BALANCE } from './balance.js';
import {
    dailyUpkeep,
    deliveryProfit,
    fuelCost,
    netPerTrip,
    tripDays,
    tripProgress,
} from './Economy.js';
import { Random } from './Random.js';

export class AICompetitorManager {
    constructor(gameState, starSystemManager, vehicleManager, routeManager, random = new Random()) {
        this.gameState = gameState;
        this.starSystemManager = starSystemManager;
        this.vehicleManager = vehicleManager;
        this.routeManager = routeManager;
        this.random = random;

        this.aiPlayers = [];
    }

    createAIPlayer(name, difficulty = 'medium') {
        const difficultySettings = {
            easy: { startingCredits: 8000, aggression: 0.3, efficiency: 0.6 },
            medium: { startingCredits: 10000, aggression: 0.5, efficiency: 0.8 },
            hard: { startingCredits: 12000, aggression: 0.7, efficiency: 0.9 },
        };

        const settings = difficultySettings[difficulty] || difficultySettings.medium;

        const aiPlayer = {
            id: this.aiPlayers.length,
            name: name,
            credits: settings.startingCredits,
            aggression: settings.aggression,
            efficiency: settings.efficiency,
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

    buyVehicle(aiPlayer) {
        const vehicle = {
            id: `ai${aiPlayer.id}_vehicle_${aiPlayer.vehicles.length}`,
            name: `${aiPlayer.name} Transport-${aiPlayer.vehicles.length + 1}`,
            capacity: 100,
            speed: 1,
            assignedRoute: null,
            position: 0,
        };
        aiPlayer.vehicles.push(vehicle);
        aiPlayer.credits -= BALANCE.vehicleCost;
    }

    getDepotSystemIds(aiPlayer) {
        return Object.keys(aiPlayer.depots)
            .filter((id) => aiPlayer.depots[id] > 0)
            .map(Number);
    }

    evaluateAndBuyInfrastructure(aiPlayer) {
        const { depotCost, warehouseCost, aiFleetReserve } = BALANCE;

        // A freighter comes first: infrastructure must never consume the fleet budget.
        if (aiPlayer.vehicles.length === 0 && aiPlayer.credits >= BALANCE.vehicleCost) {
            this.buyVehicle(aiPlayer);
        }

        // Two depots are needed before any route can exist, and they must actually
        // trade with each other: the old "top 10 systems" choice left AIs stranded.
        const depotIds = this.getDepotSystemIds(aiPlayer);
        const vehicle = aiPlayer.vehicles[0];
        if (depotIds.length < 2 && aiPlayer.credits >= aiFleetReserve + depotCost) {
            const ranked = this.findProfitableSystems();
            const offset = aiPlayer.id % Math.max(ranked.length, 1);
            const ordered = ranked.slice(offset).concat(ranked.slice(0, offset));
            const first =
                depotIds.length === 0
                    ? ordered.find((id) => this.findRoutePartner(id, vehicle))
                    : null;
            const partner =
                depotIds.length === 1 ? this.findRoutePartner(depotIds[0], vehicle) : null;
            const next = first ?? partner?.id;
            if (next !== undefined && next !== null && !aiPlayer.depots[next]) {
                aiPlayer.depots[next] = 1;
                aiPlayer.credits -= depotCost;
            }
        }

        // Once routes are running, grow the fleet from surplus cash.
        if (
            aiPlayer.credits >= BALANCE.vehicleCost + aiFleetReserve &&
            this.random.next() < aiPlayer.aggression
        ) {
            this.buyVehicle(aiPlayer);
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
            aiPlayer.routes.push({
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
            });
            vehicle.assignedRoute = aiPlayer.routes[aiPlayer.routes.length - 1].id;
        }
    }

    findProfitableSystems() {
        // Returns system IDs sorted by profitability
        // Note: O(n²) complexity is acceptable for the expected game scale (100 systems)
        const systems = this.starSystemManager.starSystems;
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
            return { id: sys.id, score };
        });

        scores.sort((a, b) => b.score - a.score);
        return scores.slice(0, 10).map((s) => s.id);
    }

    // Find the best system that will import something this system exports.
    findRoutePartner(fromId, vehicle) {
        const fromSystem = this.starSystemManager.getSystem(fromId);
        if (!fromSystem || !vehicle) return null;

        let best = null;
        let bestNetPerDay = 0;
        for (const toSystem of this.starSystemManager.starSystems) {
            if (toSystem.id === fromId) continue;
            const path = this.starSystemManager.findPath(fromId, toSystem.id);
            if (!path) continue;

            for (const exp of fromSystem.exports) {
                const imp = toSystem.imports.find((i) => i.id === exp.id);
                if (!imp || imp.price <= exp.price) continue;

                const candidate = {
                    from: fromId,
                    to: toSystem.id,
                    good: exp.id,
                    path: path,
                    buyPrice: exp.price,
                    sellPrice: imp.price,
                    profit: imp.price - exp.price,
                };
                const netPerDay =
                    netPerTrip(candidate, vehicle) * tripProgress(path, vehicle.speed);
                if (netPerDay > bestNetPerDay) {
                    bestNetPerDay = netPerDay;
                    best = { id: toSystem.id, candidate };
                }
            }
        }
        return best;
    }

    findBestRoute(aiPlayer, depotSystems, vehicle) {
        let bestRoute = null;
        let bestNetPerDay = 0;

        for (const fromId of depotSystems) {
            const fromSystem = this.starSystemManager.getSystem(fromId);
            for (const toId of depotSystems) {
                if (fromId === toId) continue;
                const toSystem = this.starSystemManager.getSystem(toId);

                const path = this.starSystemManager.findPath(fromId, toId);
                if (!path) continue;

                // Check each export/import combination
                fromSystem.exports.forEach((exp) => {
                    const imp = toSystem.imports.find((i) => i.id === exp.id);
                    if (imp) {
                        // Check if route is blocked by exclusive trade rights
                        if (this.routeManager.isRouteBlocked(fromId, toId, exp.id, this)) {
                            return; // Skip this route, it's blocked
                        }

                        const profit = imp.price - exp.price;
                        const candidate = {
                            from: fromId,
                            to: toId,
                            good: exp.id,
                            path: path,
                            buyPrice: exp.price,
                            sellPrice: imp.price,
                            profit: profit,
                        };
                        const fromWarehouse = aiPlayer.warehouses[fromId] || 0;
                        const toWarehouse = aiPlayer.warehouses[toId] || 0;
                        const warehouseBonus = (fromWarehouse + toWarehouse) * 0.1;
                        const netPerDay =
                            netPerTrip(candidate, vehicle, warehouseBonus) *
                            tripProgress(path, vehicle.speed);

                        // The AI ranks routes by the same shared net-income maths as the player.
                        if (netPerDay > bestNetPerDay) {
                            bestNetPerDay = netPerDay;
                            bestRoute = candidate;
                        }
                    }
                });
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

                // Update vehicle position
                vehicle.position += tripProgress(route.path, vehicle.speed);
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
