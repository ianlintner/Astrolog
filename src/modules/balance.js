// balance.js - every tunable economy constant lives here.
//
// Tuned by `node scripts/sim.mjs --seeds 20 --check` (headless policy simulation):
// an idle player must lose, a competent (greedy) player must win most but not all
// charters, and never early. Re-run the sim after changing any value below.

// Freighter classes. The hauler is the charter-1 freighter: its cost, capacity
// and speed are unchanged, and it remains the shop's default. Tune here only.
// The scout's price was raised from the first draft (120000 -> 230000) because
// the shared pickTier rule then bought scouts at every cash level and the greedy
// band failed (0/20 wins); at 230000 charter-1 numbers return to 14/20 wins and
// a 107.5 median win day. Liner keeps its original spec values.
// The starter hull is a one-time charter offer, not a permanent tier: it is
// only listed in the shop while the fleet is still the two free starter ships,
// and it is excluded from the shared pickTier rule so rivals and fleet growth
// keep using the original three tiers (and the balance bands stay calibrated).
export const VEHICLE_TIERS = Object.freeze({
    starter: Object.freeze({
        id: 'starter',
        cost: 50000,
        capacity: 25,
        speed: 1.5,
        label: 'Starter Courier',
        starterOnly: true,
    }),
    scout: Object.freeze({ id: 'scout', cost: 230000, capacity: 50, speed: 1.5, label: 'Scout' }),
    hauler: Object.freeze({ id: 'hauler', cost: 240000, capacity: 100, speed: 1, label: 'Hauler' }),
    liner: Object.freeze({ id: 'liner', cost: 480000, capacity: 220, speed: 0.8, label: 'Liner' }),
});

export const DEFAULT_VEHICLE_TIER = 'hauler';

// Charter definitions. Every target, deadline and route requirement lives here;
// AS-CONTENT:4 may tune only the express numbers after measuring the sim.
export const CHARTERS = Object.freeze({
    standard: Object.freeze({
        id: 'standard',
        label: 'Standard charter',
        target: 1500000,
        days: 120,
        minActiveRoutes: 0,
        // AS-START:4: only the new-player charter gets the one-time courier.
        starterOffer: true,
    }),
    express: Object.freeze({
        id: 'express',
        label: 'Express charter',
        target: 2000000,
        days: 100,
        minActiveRoutes: 3,
    }),
});

export const DEFAULT_CHARTER = 'standard';

// Resolve an id from a save/URL, falling back to the original charter.
export function getCharter(id) {
    return Object.hasOwn(CHARTERS, id) ? CHARTERS[id] : CHARTERS[DEFAULT_CHARTER];
}

export const BALANCE = Object.freeze({
    defaultVehicleTier: DEFAULT_VEHICLE_TIER,
    vehicleTiers: VEHICLE_TIERS,
    defaultCharter: DEFAULT_CHARTER,
    charters: CHARTERS,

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

    // Reactive rivals: each expands up to aiMaxDepots depots and one more freighter
    // than it has depots, with at least aiAlertIntervalDays between its notices.
    aiMaxDepots: 6,
    aiAlertIntervalDays: 10,
    // Credits/day a rival's opening lane should earn: enough to buy a second ship.
    aiFirstLaneIncome: 7500,
    // Hub Contest: extra weight for running the player's own lane (1 = doubled).
    aiContestPremium: 1,
    // Scout Blitz: lean towards short hops between lanes of similar value.
    aiFrontierSpeedWeight: 0.02,

    // Charter aliases: the standard charter keeps today's values exactly.
    // Prefer the active definition (charter.definition) in new code.
    charterTarget: CHARTERS.standard.target,
    charterDays: CHARTERS.standard.days,

    // purchase prices
    depotCost: 4000,
    warehouseCost: 20000,
    // Alias for the default tier's price: every existing price hook reads this.
    vehicleCost: VEHICLE_TIERS[DEFAULT_VEHICLE_TIER].cost,
    // AS-START:4: the starter courier is offered for the two free hulls only;
    // fleet size is the flag, so no save field or migration is needed.
    starterFleetSize: 2,
    exclusiveRightsCost: 150000,

    // Rival capital. "medium" starts with aiStartingCredits (easy x0.8, hard x1.2): it
    // must cover the first freighter plus depots or that rival never trades at all.
    aiStartingCredits: 400000,
    // AI keeps enough cash to buy its next freighter before buying infrastructure.
    aiFleetReserve: 20000,
});
