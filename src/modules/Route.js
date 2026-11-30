// Route.js - Trade route management
import { BALANCE } from './balance.js';
import { deliveryProfit, fuelCost, netDailyIncome, tripDays, tripProgress } from './Economy.js';

export class RouteManager {
    constructor(gameState, starSystemManager, vehicleManager) {
        this.gameState = gameState;
        this.starSystemManager = starSystemManager;
        this.vehicleManager = vehicleManager;
        this.routes = [];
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
            tripDays: tripDays(path),
            active: true,
            hasExclusiveRights: false,
        };

        this.routes.push(route);
        this.vehicleManager.assignVehicleToRoute(vehicleId, route.id);

        return { success: true, route };
    }

    processRoutes() {
        let totalEarned = 0;

        this.routes.forEach((route) => {
            if (route.active) {
                const vehicle = this.vehicleManager.getVehicle(route.vehicleId);
                if (!vehicle) return;

                const completed = this.vehicleManager.updateVehiclePosition(
                    route.vehicleId,
                    tripProgress(route.path, vehicle.speed)
                );

                if (completed) {
                    const fromWarehouse = this.gameState.getWarehouseCount(route.from);
                    const toWarehouse = this.gameState.getWarehouseCount(route.to);
                    const warehouseBonus = (fromWarehouse + toWarehouse) * 0.1;

                    const earned = deliveryProfit(route, vehicle, warehouseBonus);
                    this.gameState.earn(earned);
                    // Fuel is a per-trip running cost and may overdraw credits.
                    this.gameState.chargeRunningCost(fuelCost(route.path));
                    totalEarned += earned;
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
            this.gameState.tradeRights.length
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

        return { success: true };
    }

    // Check if a route conflicts with existing exclusive rights
    isRouteBlocked(fromId, toId, goodId, aiCompetitorManager) {
        // Check if player has exclusive rights
        if (this.gameState.hasTradeRight(fromId, toId, goodId)) {
            return false; // Player owns it, not blocked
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
