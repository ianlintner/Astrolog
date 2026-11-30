// Economy.js - pure, DOM-free trip and running-cost maths shared by player and AI.
import { BALANCE } from './balance.js';

// A path of N systems crosses N-1 hyperlanes.
export function routeHops(path) {
    if (!Array.isArray(path) || path.length < 2) return 0;
    return path.length - 1;
}

export function tripDays(path) {
    return BALANCE.baseDays + BALANCE.daysPerHop * routeHops(path);
}

export function fuelCost(path) {
    return BALANCE.fuelPerHop * routeHops(path);
}

// Fraction of a trip completed in one day (a speed-1 freighter finishes in tripDays days).
export function tripProgress(path, speed = 1) {
    return speed / tripDays(path);
}

export function dailyUpkeep(vehicleCount) {
    return vehicleCount * BALANCE.dailyUpkeepPerVehicle;
}

export function deliveryProfit(route, vehicle, warehouseBonus = 0) {
    return Math.floor(route.profit * vehicle.capacity * (1 + warehouseBonus));
}

export function netPerTrip(route, vehicle, warehouseBonus = 0) {
    return deliveryProfit(route, vehicle, warehouseBonus) - fuelCost(route.path);
}

// Gross scheduled income before any running cost.
export function grossDailyIncome(routes, vehicles) {
    let total = 0;
    for (const route of routes) {
        if (!route.active) continue;
        const vehicle = vehicles.find((v) => v.id === route.vehicleId);
        if (!vehicle) continue;
        total += route.profit * vehicle.capacity * tripProgress(route.path, vehicle.speed);
    }
    return total;
}

// Expected net credits per day: gross - fuel - upkeep for every owned freighter
// (assigned or idle) - trade-rights maintenance.
export function netDailyIncome(routes, vehicles, tradeRights = 0) {
    let income = 0;
    for (const route of routes) {
        if (!route.active) continue;
        const vehicle = vehicles.find((v) => v.id === route.vehicleId);
        if (!vehicle) continue;
        const tripsPerDay = tripProgress(route.path, vehicle.speed);
        income += (route.profit * vehicle.capacity - fuelCost(route.path)) * tripsPerDay;
    }
    const costs = dailyUpkeep(vehicles.length) + tradeRights * BALANCE.tradeRightsMaintenancePerDay;
    return Math.floor(income - costs);
}
