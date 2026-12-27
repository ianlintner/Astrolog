// Route.js - Trade route management
import { BALANCE } from './balance.js';
import { deliveryProfit, fuelCost, netDailyIncome, tripDays, tripProgress } from './Economy.js';

export class RouteManager {
    constructor(gameState, starSystemManager, vehicleManager, marketPressure = null) {
        this.gameState = gameState;
        this.starSystemManager = starSystemManager;
        this.vehicleManager = vehicleManager;
        this.marketPressure = marketPressure;
        this.eventManager = null; // wired by Game / sim once the manager exists
        this.aiCompetitorManager = null; // wired by Game once the AI manager exists
        this.routes = [];
        // Per-day delivery events for the UI ({ routeId, to, earned, fuel }).
        // Purely observational: sim.mjs never reads it and no number depends on it.
        this.lastDeliveries = [];
    }

    createRoute(fromId, toId, goodId, vehicleId) {
        const fromSystem = this.starSystemManager.getSystem(fromId);
        const toSystem = this.starSystemManager.getSystem(toId);
        const vehicle = this.vehicleManager.getVehicle(vehicleId);

        if (!fromSystem || !toSystem || !vehicle) {
            return { success: false, error: 'Invalid parameters' };
        }

        if (fromId === toId) {
            return { success: false, error: 'From and To systems must be different' };
        }

        if (vehicle.assignedRoute !== null) {
            return { success: false, error: 'Vehicle is already assigned to a route' };
        }

        const path = this.starSystemManager.findPath(fromId, toId);
        if (!path) {
            return { success: false, error: 'No hyperlane path exists between these systems' };
        }

        const exportGood = fromSystem.exports.find((g) => g.id === goodId);
        if (!exportGood) {
            return { success: false, error: `${fromSystem.name} does not export this good` };
        }

        const importGood = toSystem.imports.find((g) => g.id === goodId);
        if (!importGood) {
            return { success: false, error: `${toSystem.name} does not import this good` };
        }

        // Every active player route touching a system consumes one of its port
        // slots, at either end. Closed and AI routes do not count.
        for (const system of [fromSystem, toSystem]) {
            const used = this.routes.filter(
                (r) => r.active && (r.from === system.id || r.to === system.id)
            ).length;
            const slots = this.gameState.getPortSlots(system.id);
            if (used >= slots) {
                return {
                    success: false,
                    error: `${system.name} has ${used}/${slots} port slots in use. Buy a Port Slot or close a route.`,
                };
            }
        }

        const profit = importGood.price - exportGood.price;

        const route = {
            id: this.routes.length,
            from: fromId,
            to: toId,
            good: goodId,
            vehicleId: vehicleId,
            path: path,
            buyPrice: exportGood.price,
            sellPrice: importGood.price,
            profit: profit,
            tripDays: tripDays(path, this.eventManager?.speedMultiplier?.({ path, to: toId }) ?? 1),
            active: true,
            hasExclusiveRights: false,
            // Dispatch modifiers are the player's; rubric: Events.applies().
            owner: 'player',
        };

        this.routes.push(route);
        this.vehicleManager.assignVehicleToRoute(vehicleId, route.id);
        if (this.marketPressure) {
            route.effectiveProfit = this.marketPressure.margin(route);
            this.marketPressure.refresh();
        }

        return { success: true, route };
    }

    // Close a route for good: the freighter goes Idle, its slot is freed and
    // any exclusive right on the lane lapses. Inactive routes stay in the save.
    closeRoute(routeId) {
        const route = this.routes.find((r) => r.id === routeId);
        if (!route) return { success: false, error: 'Route not found' };
        if (!route.active) return { success: false, error: 'Route is already closed' };

        route.active = false;
        route.effectiveProfit = route.profit;
        if (route.hasExclusiveRights) {
            route.hasExclusiveRights = false;
            this.gameState.removeTradeRight(route.id);
        }
        const vehicle = this.vehicleManager.getVehicle(route.vehicleId);
        if (vehicle) {
            vehicle.assignedRoute = null;
            vehicle.position = 0;
        }
        if (this.marketPressure) this.marketPressure.refresh();
        return { success: true, route };
    }

    processRoutes() {
        let totalEarned = 0;
        this.lastDeliveries = [];

        this.routes.forEach((route) => {
            if (route.active) {
                const vehicle = this.vehicleManager.getVehicle(route.vehicleId);
                if (!vehicle) return;

                const speedMult = this.eventManager?.speedMultiplier(route) ?? 1;
                const completed = this.vehicleManager.updateVehiclePosition(
                    route.vehicleId,
                    tripProgress(route.path, vehicle.speed, speedMult)
                );

                if (completed) {
                    const fromWarehouse = this.gameState.getWarehouseCount(route.from);
                    const toWarehouse = this.gameState.getWarehouseCount(route.to);
                    const warehouseBonus = (fromWarehouse + toWarehouse) * 0.1;

                    // effectiveProfit already carries today's dispatch margin
                    // (MarketPressure.apply); deliveryProfit reads it directly.
                    const earned = deliveryProfit(route, vehicle, warehouseBonus);
                    this.gameState.earn(earned);
                    // Fuel is a per-trip running cost and may overdraw credits.
                    const fuel = fuelCost(
                        route.path,
                        this.eventManager?.fuelMultiplier(route) ?? 1
                    );
                    this.gameState.chargeRunningCost(fuel);
                    totalEarned += earned;
                    this.lastDeliveries.push({
                        routeId: route.id,
                        to: route.to,
                        earned,
                        fuel,
                    });
                }
            }
        });

        return totalEarned;
    }

    getActiveRoutes() {
        return this.routes.filter((r) => r.active);
    }

    // Net expected credits per day: gross - fuel - upkeep - maintenance.
    calculateDailyIncome() {
        return netDailyIncome(
            this.routes,
            this.vehicleManager.vehicles,
            this.gameState.tradeRights.length,
            this.eventManager
        );
    }

    // Purchase exclusive trade rights for a route
    purchaseExclusiveRights(routeId) {
        const route = this.routes.find((r) => r.id === routeId);
        if (!route) {
            return { success: false, error: 'Route not found' };
        }

        if (route.hasExclusiveRights) {
            return { success: false, error: 'Route already has exclusive rights' };
        }

        // Tunable purchase costs live in balance.js.
        const cost = BALANCE.exclusiveRightsCost;
        if (!this.gameState.spend(cost)) {
            return { success: false, error: 'Not enough credits' };
        }

        route.hasExclusiveRights = true;
        this.gameState.addTradeRight(route.from, route.to, route.good, route.id);

        // Exclusive rights are a real defence: rivals already on the lane are
        // evicted and cannot re-enter while the right is paid for.
        if (this.aiCompetitorManager) {
            for (const rival of this.aiCompetitorManager.getAllAIPlayers()) {
                for (const rivalRoute of rival.routes) {
                    if (
                        rivalRoute.active &&
                        rivalRoute.from === route.from &&
                        rivalRoute.to === route.to &&
                        rivalRoute.good === route.good
                    ) {
                        rivalRoute.active = false;
                        const vehicle = rival.vehicles.find((v) => v.id === rivalRoute.vehicleId);
                        if (vehicle) {
                            vehicle.assignedRoute = null;
                            vehicle.position = 0;
                        }
                    }
                }
            }
        }
        if (this.marketPressure) this.marketPressure.refresh();

        return { success: true };
    }

    // Check if a route conflicts with existing exclusive rights.
    // Called from the AI's perspective: either side's right bars the AI.
    isRouteBlocked(fromId, toId, goodId, aiCompetitorManager) {
        if (this.gameState.hasTradeRight(fromId, toId, goodId)) {
            return true; // The player's right blocks rivals too.
        }

        // Check if any AI has exclusive rights
        if (aiCompetitorManager) {
            for (const aiPlayer of aiCompetitorManager.getAllAIPlayers()) {
                const hasRight = aiPlayer.tradeRights.some(
                    (tr) => tr.from === fromId && tr.to === toId && tr.good === goodId
                );
                if (hasRight) {
                    return true; // Blocked by AI
                }
            }
        }

        return false;
    }
}
