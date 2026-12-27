// Round 1 review: the hint must point at an action that actually advances the
// checklist. These run the real world generator and planner on the seeds the
// review reproduced (1-10, 42): follow the hint's depot advice, plan from
// there, close the only qualifying route, and check what the hint says next.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../../scripts/sim.mjs';
import { advanceWorldDay } from '../../src/modules/World.js';
import { Onboarding, nextStepHint } from '../../src/modules/Onboarding.js';
import { bestTradesFrom, previewRoute } from '../../src/modules/Planner.js';
import { BALANCE } from '../../src/modules/balance.js';

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 42];
const GENERIC_DEPOT_HINT = 'Next: Buy Depot at a star that needs one.';

// Mirrors UIManager.refreshOnboardingPanel's ctx for a fresh charter.
function contextFor(world, selected) {
    return {
        plannerCtx: {
            starSystemManager: world.starSystemManager,
            gameState: world.gameState,
            vehicleManager: world.vehicleManager,
            routeManager: world.routeManager,
            marketPressure: world.marketPressure,
        },
        selectedSystem: selected,
        gameState: world.gameState,
        starSystemManager: world.starSystemManager,
        vehicleManager: world.vehicleManager,
        routeManager: world.routeManager,
        selectedTierId: BALANCE.defaultVehicleTier,
    };
}

function freshCharter(seed) {
    const world = createWorld(seed);
    // The game selects the starter route's origin (World.setupInitialPlayerState).
    const starterRoute = world.routeManager.routes[0];
    const start = world.starSystemManager.getSystem(starterRoute.from);
    const onboarding = new Onboarding(null, {
        starterDepots: world.gameState.getTotalDepots(),
        starterVehicles: world.vehicleManager.getCount(),
    });
    return { world, onboarding, start };
}

const systemNamed = (world, name) =>
    world.starSystemManager.starSystems.find((system) => system.name === name);

// The star a depot hint sends the player to: the named star ("at X" or "here
// (X)"), or for the documented generic fallback the first star from which a
// plan really exists once a depot is built there.
function depotTarget(world, start, hint) {
    if (hint === GENERIC_DEPOT_HINT) {
        const ctx = contextFor(world, start).plannerCtx;
        return (
            world.starSystemManager.starSystems.find((system) => {
                if (world.gameState.getDepotCount(system.id) > 0) return false;
                const view = Object.create(world.gameState);
                view.getDepotCount = (id) =>
                    id === system.id ? 1 : world.gameState.getDepotCount(id);
                // The hint's promise is "a star that needs one": a first depot
                // there opens a plan without buying anything else.
                return bestTradesFrom({ ...ctx, gameState: view }, system.id, { limit: 8 }).some(
                    (trade) => trade.ok
                );
            }) ?? null
        );
    }
    const here = /^Next: Buy Depot here \((.+)\)\.$/.exec(hint);
    if (here) return systemNamed(world, here[1]);
    const at = /^Next: Buy Depot at (.+)\.$/.exec(hint);
    if (at) return systemNamed(world, at[1]) ?? null;
    return null;
}

// The generic hint is the documented fallback when no "Needs a depot" trade
// from the selected star reverses into a plan (and the selected star itself
// has none); it is truthful only if some other star really has a plan.
function assertGenericHintIsTruthful(world, start, hint, label) {
    if (hint !== GENERIC_DEPOT_HINT) return;
    const ctx = contextFor(world, start).plannerCtx;
    const workable = world.starSystemManager.starSystems.find((system) => {
        if (world.gameState.getDepotCount(system.id) > 0) return false;
        const view = Object.create(world.gameState);
        view.getDepotCount = (id) => (id === system.id ? 1 : world.gameState.getDepotCount(id));
        return bestTradesFrom({ ...ctx, gameState: view }, system.id, { limit: 8 }).some(
            (trade) => trade.ok
        );
    });
    assert.ok(workable, `${label}: generic hint but no star has a plan once a depot is built`);
}

// Whether the hint's "press Plan here" / "select X, then press Plan" names a
// plan the planner really offers from that star.
function hintNamesWorkablePlan(world, selected, hint) {
    const ctx = contextFor(world, selected).plannerCtx;
    const planHere = /^Next: press Plan here to (.+)\.$/.exec(hint);
    if (planHere) {
        return bestTradesFrom(ctx, selected.id, { limit: 8 }).some(
            (trade) => trade.ok && trade.toName === planHere[1]
        );
    }
    const pick = /^Next: select (.+), then press Plan\.$/.exec(hint);
    if (pick) {
        const depot = systemNamed(world, pick[1]);
        return depot ? bestTradesFrom(ctx, depot.id, { limit: 8 }).some((t) => t.ok) : false;
    }
    return false;
}

describe('following the next-step hint advances the checklist', () => {
    test('buying the depot the hint names opens a plan the hint then names', () => {
        for (const seed of SEEDS) {
            const { world, onboarding, start } = freshCharter(seed);
            const first = nextStepHint(
                onboarding.state,
                world.gameState.credits,
                contextFor(world, start)
            );
            const target = depotTarget(world, start, first);
            if (first === GENERIC_DEPOT_HINT) {
                // Seed 9's start has no "Needs a depot" trade that reverses
                // into a plan: the generic wording is the documented fallback,
                // but it must still be true that some star works.
                assertGenericHintIsTruthful(world, start, first, `seed ${seed}`);
                continue;
            }
            assert.ok(target, `seed ${seed}: hint should name a star, got "${first}"`);
            assert.equal(
                world.gameState.getDepotCount(target.id),
                0,
                `seed ${seed}: hint named ${target.name}, which already has a depot`
            );
            assert.ok(world.gameState.spend(BALANCE.depotCost), `seed ${seed}: cannot afford it`);
            world.gameState.addDepot(target.id);
            onboarding.observe('depot', { depotCount: world.gameState.getTotalDepots() });
            assert.equal(onboarding.state.steps.depot, true, `seed ${seed}: depot step`);

            // The depot step is complete; with the new depot selected, the
            // second hint must name a plan the planner really offers.
            const second = nextStepHint(
                onboarding.state,
                world.gameState.credits,
                contextFor(world, target)
            );
            assert.ok(
                hintNamesWorkablePlan(world, target, second),
                `seed ${seed}: after building ${target.name} the hint "${second}" names no workable plan`
            );
        }
    });

    test('a star without its own depot can be bought "here" only when a plan exists', () => {
        for (const seed of SEEDS) {
            const { world, onboarding } = freshCharter(seed);
            const unowned = world.starSystemManager.starSystems.find(
                (system) => world.gameState.getDepotCount(system.id) === 0
            );
            const hint = nextStepHint(
                onboarding.state,
                world.gameState.credits,
                contextFor(world, unowned)
            );
            if (!hint.startsWith('Next: Buy Depot here (')) continue;
            assert.equal(hint, `Next: Buy Depot here (${unowned.name}).`);
            const view = Object.create(world.gameState);
            view.getDepotCount = (id) =>
                id === unowned.id ? 1 : world.gameState.getDepotCount(id);
            const ok = bestTradesFrom(
                { ...contextFor(world, unowned).plannerCtx, gameState: view },
                unowned.id,
                { limit: 8 }
            ).some((trade) => trade.ok);
            assert.ok(ok, `seed ${seed}: "here" at ${unowned.name} has no plan`);
        }
    });

    test('a hint for the route step never names a star with no plan, even when the selected one has none', () => {
        for (const seed of [2, 3]) {
            const { world, onboarding, start } = freshCharter(seed);
            const first = nextStepHint(
                onboarding.state,
                world.gameState.credits,
                contextFor(world, start)
            );
            const target = depotTarget(world, start, first);
            assert.ok(target, `seed ${seed}: hint "${first}" names a star`);
            if (world.gameState.getDepotCount(target.id) === 0) {
                world.gameState.spend(BALANCE.depotCost);
                world.gameState.addDepot(target.id);
            }
            onboarding.observe('depot', { depotCount: world.gameState.getTotalDepots() });
            const hint = nextStepHint(
                onboarding.state,
                world.gameState.credits,
                contextFor(world, target)
            );
            assert.ok(
                hintNamesWorkablePlan(world, target, hint),
                `seed ${seed}: "${hint}" from ${target.name} names no workable plan`
            );
            // The review's reproduction: the hinted destination could not be
            // planned from directly; the hint now points at a depot that can.
            const planHere = new RegExp(`^Next: press Plan here to ${target.name}\\.$`);
            assert.doesNotMatch(
                hint,
                planHere,
                `seed ${seed}: ${target.name} has no plan of its own`
            );
        }
    });

    test('closing the only player route never leaves "wait" pointing at a dead lane', () => {
        for (const seed of SEEDS) {
            const { world, onboarding, start } = freshCharter(seed);
            let selected = start;
            const ctx = () => contextFor(world, selected);
            const hint = nextStepHint(onboarding.state, world.gameState.credits, ctx());
            const target = depotTarget(world, start, hint);
            if (hint === GENERIC_DEPOT_HINT) {
                assertGenericHintIsTruthful(world, start, hint, `seed ${seed}`);
            }
            assert.ok(target, `seed ${seed}: first hint "${hint}"`);
            if (world.gameState.getDepotCount(target.id) === 0) {
                world.gameState.spend(BALANCE.depotCost);
                world.gameState.addDepot(target.id);
            }
            onboarding.observe('depot', { depotCount: world.gameState.getTotalDepots() });
            // Select the star the second hint names as workable.
            const second = nextStepHint(
                onboarding.state,
                world.gameState.credits,
                contextFor(world, target)
            );
            const pick = /^Next: select (.+), then press Plan\.$/.exec(second);
            selected = pick ? systemNamed(world, pick[1]) : target;
            if (!pick)
                assert.ok(
                    hintNamesWorkablePlan(world, target, second),
                    `seed ${seed}: "${second}"`
                );

            // Plan the top viable trade from the selected star the way a
            // player pressing Plan there would.
            const trades = bestTradesFrom(ctx().plannerCtx, selected.id, { limit: 8 });
            const top = trades.find((trade) => trade.ok);
            assert.ok(
                top,
                `seed ${seed}: no plan from ${selected.name} (hint: "${nextStepHint(onboarding.state, world.gameState.credits, ctx())}")`
            );
            const vehicle = world.vehicleManager.getAvailableVehicles()[0];
            const preview = previewRoute(ctx().plannerCtx, selected.id, top.to, { vehicle });
            assert.ok(preview.ok, `seed ${seed}: preview of the top trade is refused`);
            const created = world.routeManager.createRoute(
                selected.id,
                top.to,
                top.good,
                vehicle.id
            );
            assert.ok(created.success, `seed ${seed}: createRoute failed: ${created.error}`);
            onboarding.observe('route', { routeId: created.route.id });
            assert.equal(onboarding.state.steps.route, true);

            selected = systemNamed(world, top.toName);
            assert.match(
                nextStepHint(onboarding.state, world.gameState.credits, ctx()),
                /wait/,
                `seed ${seed}: an active player route should say wait`
            );

            // Close it: the last player route is gone. The next hint must not
            // say wait, and must name a plan the planner really offers.
            world.routeManager.closeRoute(created.route.id);
            const after = nextStepHint(onboarding.state, world.gameState.credits, ctx());
            assert.doesNotMatch(after, /wait/, `seed ${seed}: closed route still says wait`);
            assert.ok(
                hintNamesWorkablePlan(world, selected, after),
                `seed ${seed}: hint after closing "${after}" names no workable plan`
            );

            // Delivery is ticked only by a player route: 25 days on the
            // starter route alone must not tick it, so "wait" would have been
            // a lie.
            for (let day = 0; day < 25; day++) {
                advanceWorldDay(world);
                for (const d of world.routeManager.lastDeliveries) {
                    onboarding.observe('delivery', { routeId: d.routeId });
                }
            }
            assert.equal(
                onboarding.state.steps.delivery,
                false,
                `seed ${seed}: a starter route must not tick delivery`
            );
        }
    });

    test('the cheapest-affordable wording tells the player which tier to pick', () => {
        const { world, onboarding } = freshCharter(42);
        const ctx = (selectedTierId) => ({
            ...contextFor(world, world.starSystemManager.starSystems[0]),
            selectedTierId,
        });
        const state = {
            ...onboarding.state,
            steps: { depot: true, route: true, delivery: true, freighter: false },
        };
        // A fresh standard charter still has the one-time starter courier on
        // offer (fleet of two), so it is the cheapest tier the shop lists.
        const offer = BALANCE.vehicleTiers.starter;
        const scout = BALANCE.vehicleTiers.scout;
        const betweenOfferAndScout = offer.cost + (scout.cost - offer.cost) / 2;
        // 50,000-229,999 credits on a two-hull fleet: only the starter courier
        // is affordable and the shop defaults to the Hauler, so the hint must
        // name the courier.
        const hint = nextStepHint(state, betweenOfferAndScout, ctx(BALANCE.defaultVehicleTier));
        assert.ok(hint.includes(`pick ${offer.label}, then Buy`));
        // Once the player has picked the courier, pressing Buy works.
        assert.ok(
            nextStepHint(state, betweenOfferAndScout, ctx(offer.id)).includes(
                `press Buy now, ${offer.label} is affordable`
            )
        );
        // At 240,000 with the Hauler selected, Buy just works.
        assert.match(
            nextStepHint(state, BALANCE.vehicleTiers.hauler.cost, ctx(BALANCE.defaultVehicleTier)),
            /press Buy \(Hauler\)/
        );
        // With the Liner selected below its price, the hint says to pick another.
        assert.match(
            nextStepHint(state, BALANCE.vehicleTiers.hauler.cost, ctx('liner')),
            /pick an affordable freighter, then Buy/
        );
        // Once the fleet grows past the starter size, the offer is retired and
        // the Scout becomes the cheapest tier the shop lists again.
        world.vehicleManager.createVehicle('hauler');
        try {
            assert.match(
                nextStepHint(state, scout.cost + 5000, ctx(BALANCE.defaultVehicleTier)),
                /pick Scout, then Buy/
            );
            assert.match(
                nextStepHint(state, scout.cost + 5000, ctx(scout.id)),
                /press Buy now, Scout is affordable/
            );
        } finally {
            world.vehicleManager.vehicles.pop();
        }
    });
});
