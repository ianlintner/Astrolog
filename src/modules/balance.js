// balance.js - every tunable economy constant lives here.
export const BALANCE = Object.freeze({
    // Trip length and running costs.
    baseDays: 1,
    daysPerHop: 1,
    fuelPerHop: 20,
    dailyUpkeepPerVehicle: 30,
    tradeRightsMaintenancePerDay: 100,
    bankruptDays: 3,

    // Market pressure: every extra active route on a lane (or sharing one of its
    // markets) erodes the effective margin. Pressure fills in one day and fades
    // gradually when routes leave; erosion is capped per source and overall.
    saturationPerLaneRoute: 0.12,
    saturationPerMarketRoute: 0.06,
    saturationMax: 0.6,
    saturationGrowthPerDay: 1,
    saturationRecoveryPerDay: 0.25,

    // Rivals weight the player's visible, profitable lanes when planning routes.
    aiPlayerLaneBias: 0.5,
    portSlotCost: 1500,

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
