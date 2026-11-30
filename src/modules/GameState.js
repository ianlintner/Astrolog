// GameState.js - Manages core game state and economy
import { BALANCE } from './balance.js';

export class GameState {
    constructor() {
        this.goodsTypes = [
            { id: 'electronics', name: 'Electronics', basePrice: 100, color: '#00f' },
            { id: 'minerals', name: 'Minerals', basePrice: 50, color: '#888' },
            { id: 'food', name: 'Food', basePrice: 30, color: '#0f0' },
            { id: 'medicine', name: 'Medicine', basePrice: 150, color: '#f0f' },
            { id: 'machinery', name: 'Machinery', basePrice: 200, color: '#f80' },
            { id: 'luxury', name: 'Luxury Goods', basePrice: 300, color: '#ff0' },
        ];
        this.reset();
    }

    // Reuse the same instance when starting a new charter so managers keep their references.
    reset() {
        this.credits = 10000;
        this.day = 1;
        this.negativeCreditDays = 0;
        this.depots = {}; // systemId -> count
        this.warehouses = {}; // systemId -> count
        this.portSlots = {}; // systemId -> slots (start with 2)
        this.tradeRights = []; // Exclusive trade rights owned by player
    }

    initializeSystem(systemId) {
        this.depots[systemId] = 0;
        this.warehouses[systemId] = 0;
        this.portSlots[systemId] = 2;
    }

    canAfford(amount) {
        return this.credits >= amount;
    }

    spend(amount) {
        if (this.canAfford(amount)) {
            this.credits -= amount;
            return true;
        }
        return false;
    }

    earn(amount) {
        this.credits += amount;
    }

    // Running costs may overdraw into negative credits; purchases must use spend().
    chargeRunningCost(amount) {
        this.credits -= amount;
    }

    isBankrupt() {
        return this.negativeCreditDays >= BALANCE.bankruptDays;
    }

    advanceDay() {
        this.day++;
        if (this.credits < 0) {
            this.negativeCreditDays++;
        } else {
            this.negativeCreditDays = 0;
        }
    }

    getDepotCount(systemId) {
        return this.depots[systemId] || 0;
    }

    getWarehouseCount(systemId) {
        return this.warehouses[systemId] || 0;
    }

    getPortSlots(systemId) {
        return this.portSlots[systemId] || 2;
    }

    addDepot(systemId) {
        this.depots[systemId] = (this.depots[systemId] || 0) + 1;
    }

    addWarehouse(systemId) {
        this.warehouses[systemId] = (this.warehouses[systemId] || 0) + 1;
    }

    addPortSlot(systemId) {
        this.portSlots[systemId] = (this.portSlots[systemId] || 2) + 1;
    }

    getTotalDepots() {
        return Object.values(this.depots).reduce((a, b) => a + b, 0);
    }

    getTotalWarehouses() {
        return Object.values(this.warehouses).reduce((a, b) => a + b, 0);
    }

    getGoodByName(goodId) {
        return this.goodsTypes.find((g) => g.id === goodId);
    }

    // Trade rights management
    addTradeRight(from, to, good, routeId) {
        this.tradeRights.push({ from, to, good, routeId });
    }

    removeTradeRight(routeId) {
        this.tradeRights = this.tradeRights.filter((tr) => tr.routeId !== routeId);
    }

    hasTradeRight(from, to, good) {
        return this.tradeRights.some((tr) => tr.from === from && tr.to === to && tr.good === good);
    }

    getTradeRightsMaintenance() {
        return this.tradeRights.length * BALANCE.tradeRightsMaintenancePerDay;
    }

    maintainTradeRights(routeManager) {
        const cost = this.getTradeRightsMaintenance();
        const perRight = BALANCE.tradeRightsMaintenancePerDay;
        if (this.credits >= cost) {
            this.credits -= cost;
            return true;
        }
        // Can't afford - lose some rights (oldest first)
        const rightsToLose = Math.ceil((cost - this.credits) / perRight);
        const lostRights = this.tradeRights.splice(0, rightsToLose);

        // Update routes that lost their exclusive status
        if (routeManager) {
            lostRights.forEach((right) => {
                const route = routeManager.routes.find((r) => r.id === right.routeId);
                if (route) {
                    route.hasExclusiveRights = false;
                }
            });
        }
        return false;
    }
}
