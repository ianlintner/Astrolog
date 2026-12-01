// balance.js - every tunable economy constant lives here.
//
// Tuned by `node scripts/sim.mjs --seeds 20 --check` (headless policy simulation):
// an idle player must lose, a competent (greedy) player must win most but not all
// charters, and never early. Re-run the sim after changing any value below.
export const BALANCE = Object.freeze({
    // Trip length and running costs.
    baseDays: 1,
    daysPerHop: 1,
    fuelPerHop: 500,
    dailyUpkeepPerVehicle: 1500,
    tradeRightsMaintenancePerDay: 2000,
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
    portSlotCost: 30000,

    // Charter: reach charterTarget credits by charterDays (5 s/day => 120 days ~ 10 min).
    charterTarget: 1500000,
    charterDays: 120,

    // purchase prices
    depotCost: 4000,
    warehouseCost: 20000,
    vehicleCost: 240000,
    exclusiveRightsCost: 150000,

    // Rival capital. "medium" starts with aiStartingCredits (easy x0.8, hard x1.2): it
    // must cover the first freighter plus depots or that rival never trades at all.
    aiStartingCredits: 400000,
    // AI keeps enough cash to buy its next freighter before buying infrastructure.
    aiFleetReserve: 20000,
});
