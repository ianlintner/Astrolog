// balance.js - every tunable economy constant lives here.
export const BALANCE = Object.freeze({
    // Trip length and running costs.
    baseDays: 1,
    daysPerHop: 1,
    fuelPerHop: 20,
    dailyUpkeepPerVehicle: 30,
    tradeRightsMaintenancePerDay: 100,
    bankruptDays: 3,

    // Charter: reach charterTarget credits by charterDays (5 s/day => 120 days ~ 10 min).
    // Provisional target; tuned by the AS-PLAY balance pass.
    charterTarget: 250000,
    charterDays: 120,

    // purchase prices
    depotCost: 500,
    warehouseCost: 1000,
    vehicleCost: 2000,
    exclusiveRightsCost: 5000,

    // AI keeps enough cash to buy its next freighter before buying infrastructure.
    aiFleetReserve: 2000,
});
