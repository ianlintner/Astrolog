import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    CHECK_BANDS,
    checkExpressReport,
    checkReport,
    createWorld,
    EXPRESS_BANDS,
    formatTierMix,
    median,
    MIN_MEDIAN_RIVAL_DEPOTS,
    MIN_MEDIAN_RIVAL_VEHICLES,
    parseArgs,
    playCharter,
    simulate,
    summarize,
    greedyEventChoice,
} from '../../scripts/sim.mjs';
import { netDailyIncome } from '../../src/modules/Economy.js';

test('every seed 1..50 starts Day 1 with non-negative net daily income', () => {
    for (let seed = 1; seed <= 50; seed++) {
        const world = createWorld(seed);
        const net = netDailyIncome(
            world.routeManager.getActiveRoutes(),
            world.vehicleManager.vehicles,
            world.gameState.tradeRights.length
        );
        assert.ok(net >= 0, `seed ${seed} started at ${net} cr/day`);
    }
});

test('median handles odd, even and empty lists', () => {
    assert.equal(median([3, 1, 2]), 2);
    assert.equal(median([4, 1, 3, 2]), 2.5);
    assert.equal(median([]), null);
});

test('parseArgs reads --seeds, --json and --check and rejects nonsense', () => {
    assert.deepEqual(parseArgs([]), {
        seeds: 20,
        json: false,
        check: false,
        charter: 'all',
    });
    assert.deepEqual(parseArgs(['--seeds', '5', '--json', '--check']), {
        seeds: 5,
        json: true,
        check: true,
        charter: 'all',
    });
    assert.deepEqual(parseArgs(['--charter', 'express']), {
        seeds: 20,
        json: false,
        check: false,
        charter: 'express',
    });
    assert.equal(parseArgs(['--charter=express']).charter, 'express');
    assert.throws(() => parseArgs(['--charter=bogus']), /Unknown charter: bogus/);
    assert.throws(() => parseArgs(['--charter', 'constructor']), /Unknown charter: constructor/);
    assert.equal(parseArgs(['--seeds=7']).seeds, 7);
    assert.throws(() => parseArgs(['--seeds', '0']));
    assert.throws(() => parseArgs(['--bogus']));
});

test('a charter is deterministic per seed and policy', () => {
    assert.deepEqual(playCharter(3, 'greedy'), playCharter(3, 'greedy'));
    assert.deepEqual(playCharter(3, 'idle'), playCharter(3, 'idle'));
    assert.throws(() => playCharter(1, 'nonsense'), /Unknown policy/);
});

test('the idle policy keeps only the starter package', () => {
    const run = playCharter(5, 'idle');
    assert.equal(run.vehicles, 2);
    assert.equal(run.routes, 1);
    assert.notEqual(run.status, 'running');
});

test('the greedy policy expands past the starter package', () => {
    const run = playCharter(5, 'greedy');
    assert.ok(run.vehicles > 2 || run.routes > 1, 'greedy should buy freighters or routes');
});

test('rivals stay in the game: they own routes in most seeds', () => {
    // A rival priced out of its first freighter would silently disable market pressure.
    const runs = [1, 2, 3, 4, 5, 6].map((seed) => playCharter(seed, 'idle'));
    const active = runs.filter((r) => r.rivalVehicles > 0 && r.rivalRoutes > 0);
    assert.ok(active.length >= 4, `rivals active in ${active.length}/6 seeds`);
});

test('runs report the tier mix for player and rivals', () => {
    const run = playCharter(5, 'idle');
    assert.equal(
        Object.values(run.tierMix.player).reduce((a, b) => a + b, 0),
        run.vehicles
    );
    assert.equal(
        Object.values(run.tierMix.rivals).reduce((a, b) => a + b, 0),
        run.rivalVehicles
    );
    const summary = summarize([run]);
    assert.deepEqual(summary.tierMix.player, run.tierMix.player);
    assert.match(formatTierMix(summary.tierMix.player), /scout=\d+ hauler=\d+ liner=\d+/);
});

test('createWorld matches the starter package of the real game', () => {
    const world = createWorld(7);
    assert.equal(world.vehicleManager.getCount(), 2);
    assert.equal(world.routeManager.getActiveRoutes().length, 1);
    assert.equal(world.gameState.credits, 10000);
    assert.equal(world.aiCompetitorManager.getAllAIPlayers().length, 2);
});

test('summarize computes win rate, medians and bankruptcies', () => {
    const runs = [
        { status: 'won', day: 60, credits: 100, bankrupt: false, rivalRoutes: 2 },
        { status: 'won', day: 80, credits: 300, bankrupt: false, rivalRoutes: 4 },
        { status: 'lost', day: 121, credits: -50, bankrupt: true, rivalRoutes: 3 },
        { status: 'lost', day: 121, credits: 20, bankrupt: false, rivalRoutes: 3 },
    ];
    const summary = summarize(runs);
    assert.equal(summary.winRate, 0.5);
    assert.equal(summary.medianWinDay, 70);
    assert.equal(summary.earliestWinDay, 60);
    assert.equal(summary.medianFinalCredits, 60);
    assert.equal(summary.bankruptcies, 1);
});

function reportWith(idle, greedy) {
    return {
        policies: {
            idle: { seeds: 20, ...idle },
            greedy: { seeds: 20, ...greedy },
        },
    };
}

const GOOD_IDLE = {
    winRate: 0,
    medianFinalCredits: 1000,
    bankruptcies: 5,
    medianEventsResolved: 7,
};
const GOOD_GREEDY = {
    medianEventsResolved: 6,
    winRate: 0.7,
    earliestWinDay: 80,
    medianFinalCredits: 1000,
    bankruptcies: 0,
    medianMinRivalDepots: 4,
    medianMinRivalVehicles: 3,
};

test('checkReport accepts an in-band report', () => {
    assert.deepEqual(checkReport(reportWith(GOOD_IDLE, GOOD_GREEDY)), []);
});

test('checkReport fails when idle wins too often', () => {
    const failures = checkReport(reportWith({ ...GOOD_IDLE, winRate: 0.2 }, GOOD_GREEDY));
    assert.equal(failures.length, 1);
    assert.match(failures[0], /idle loses 80%/);
});

test('checkReport fails when greedy wins outside 50-85 %', () => {
    for (const winRate of [0.45, 0.9]) {
        const failures = checkReport(reportWith(GOOD_IDLE, { ...GOOD_GREEDY, winRate }));
        assert.equal(failures.length, 1, `winRate ${winRate}`);
        assert.match(failures[0], /greedy wins/);
    }
    // Band edges are inclusive.
    for (const winRate of [CHECK_BANDS.greedyMinWinRate, CHECK_BANDS.greedyMaxWinRate]) {
        assert.deepEqual(checkReport(reportWith(GOOD_IDLE, { ...GOOD_GREEDY, winRate })), []);
    }
});

test('checkReport fails on a greedy win before day 50', () => {
    const failures = checkReport(reportWith(GOOD_IDLE, { ...GOOD_GREEDY, earliestWinDay: 49 }));
    assert.equal(failures.length, 1);
    assert.match(failures[0], /day 49/);
    assert.deepEqual(
        checkReport(reportWith(GOOD_IDLE, { ...GOOD_GREEDY, earliestWinDay: 50 })),
        []
    );
});

test('checkReport fails when the median greedy run is bankrupt', () => {
    const byCount = checkReport(reportWith(GOOD_IDLE, { ...GOOD_GREEDY, bankruptcies: 10 }));
    assert.equal(byCount.length, 1);
    const byCredits = checkReport(
        reportWith(GOOD_IDLE, { ...GOOD_GREEDY, medianFinalCredits: -1 })
    );
    assert.equal(byCredits.length, 1);
    assert.match(byCredits[0], /bankrupt/);
});

const GOOD_EXPRESS_IDLE = { ...GOOD_IDLE, medianEventsResolved: 6 };

function expressReport({
    idle = GOOD_EXPRESS_IDLE,
    greedy = { ...GOOD_GREEDY, winRate: 0.1, wins: 2, earliestWinDay: 94 },
} = {}) {
    return {
        charter: { id: 'express' },
        policies: { idle: { seeds: 20, ...idle }, greedy: { seeds: 20, ...greedy } },
    };
}

const EXPRESS_GREEDY = { ...GOOD_GREEDY, winRate: 0.1, wins: 2, earliestWinDay: 94 };
const STANDARD_RATE = 0.7;

test('the default sim reports both charters from the same seed set', () => {
    const report = simulate({ seeds: 3 });
    assert.deepEqual(
        report.charters.map((r) => r.charter.id),
        ['standard', 'express']
    );
    assert.equal(report.seeds, 3);
    for (const charter of report.charters) {
        assert.equal(charter.seeds, 3);
        assert.deepEqual(Object.keys(charter.policies), ['idle', 'greedy']);
        assert.equal(charter.policies.greedy.seeds, 3);
    }
    // --charter still limits the run to one charter.
    assert.equal(simulate({ seeds: 3, charterId: 'express' }).charter.id, 'express');
});

test('checkExpressReport accepts the measured express band and enforces it', () => {
    assert.deepEqual(checkExpressReport(expressReport(), EXPRESS_BANDS, STANDARD_RATE), []);

    const idleFails = checkExpressReport(
        expressReport({ idle: { ...GOOD_IDLE, winRate: 0.15 } }),
        EXPRESS_BANDS,
        STANDARD_RATE
    );
    assert.equal(idleFails.length, 1);
    assert.match(idleFails[0], /express idle loses 85%/);

    const zeroWins = checkExpressReport(
        expressReport({ greedy: { ...EXPRESS_GREEDY, winRate: 0, wins: 0, earliestWinDay: null } }),
        EXPRESS_BANDS,
        STANDARD_RATE
    );
    assert.equal(zeroWins.length, 1);
    assert.match(zeroWins[0], /not impossible/);

    // Same rate or better on the same seeds fails the cross-charter comparison.
    for (const rate of [STANDARD_RATE, STANDARD_RATE + 0.1]) {
        const failures = checkExpressReport(
            expressReport({ greedy: { ...EXPRESS_GREEDY, winRate: rate } }),
            EXPRESS_BANDS,
            STANDARD_RATE
        );
        assert.equal(failures.length, 1, `rate ${rate}`);
        assert.match(failures[0], /strictly less/);
    }

    const tooEarly = checkExpressReport(
        expressReport({ greedy: { ...EXPRESS_GREEDY, earliestWinDay: 89 } }),
        EXPRESS_BANDS,
        STANDARD_RATE
    );
    assert.equal(tooEarly.length, 1);
    assert.match(tooEarly[0], /day 89/);
    assert.deepEqual(
        checkExpressReport(
            expressReport({ greedy: { ...EXPRESS_GREEDY, earliestWinDay: 90 } }),
            EXPRESS_BANDS,
            STANDARD_RATE
        ),
        []
    );
});

test('checkExpressReport enforces the dispatch floor on every express path', () => {
    // Express requires a median of at least two resolved dispatches per policy.
    for (const [policy, summary] of [
        ['greedy', { ...EXPRESS_GREEDY, medianEventsResolved: 1 }],
        ['idle', { ...GOOD_EXPRESS_IDLE, medianEventsResolved: 0 }],
    ]) {
        const failures = checkExpressReport(
            expressReport({ [policy]: summary }),
            EXPRESS_BANDS,
            STANDARD_RATE
        );
        assert.equal(failures.length, 1, policy);
        assert.match(failures[0], new RegExp(`^${policy} resolves median`));
        assert.match(failures[0], /need >= 2/);
    }
    // A zero-dispatch report cannot sneak through a standalone express check...
    const empty = expressReport({
        greedy: { ...EXPRESS_GREEDY, medianEventsResolved: 0 },
    });
    assert.ok(
        checkExpressReport(empty, EXPRESS_BANDS, STANDARD_RATE).some((f) =>
            /greedy resolves median 0 dispatches, need >= 2/.test(f)
        )
    );
    // ...nor the combined default-report check.
    const standard = {
        charter: { id: 'standard' },
        policies: { idle: { seeds: 20, ...GOOD_IDLE }, greedy: { seeds: 20, ...GOOD_GREEDY } },
    };
    const combined = checkReport({
        charter: { id: 'all' },
        seeds: 20,
        charters: [standard, empty],
    });
    assert.equal(combined.length, 1);
    assert.match(combined[0], /need >= 2/);
    // The measured express runs (median 6) satisfy the floor.
    assert.deepEqual(checkExpressReport(expressReport(), EXPRESS_BANDS, STANDARD_RATE), []);
});

test('standard reports also require a median of at least three dispatches', () => {
    const failures = checkReport(
        reportWith({ ...GOOD_IDLE, medianEventsResolved: 2 }, GOOD_GREEDY)
    );
    assert.equal(failures.length, 1);
    assert.match(failures[0], /idle resolves median 2 dispatches, need >= 3/);
});

test('the greedy policy buys A only when the reserve and the dispatch type allow it', () => {
    const world = createWorld(7);
    const events = world.eventManager;
    const open = (id, cost = 1000) => {
        events.pendingEvent = {
            id,
            choices: [
                { key: 'A', label: 'A', cost },
                { key: 'B', label: 'B', cost: 0 },
            ],
            target: { systemId: world.routeManager.routes[0].to, goodId: null },
        };
    };
    // trade_boom always worth A when the fleet reserve survives the cost.
    world.gameState.credits = 20000 + 15000;
    open('trade_boom', 15000);
    assert.equal(greedyEventChoice(world), 'A');
    // One credit short of cost + reserve: B.
    world.gameState.credits = 20000 + 15000 - 1;
    assert.equal(greedyEventChoice(world), 'B');
    // fuel_subsidy worth A; rival_embargo is not on the list.
    world.gameState.credits = 100000;
    open('fuel_subsidy');
    assert.equal(greedyEventChoice(world), 'A');
    open('rival_embargo');
    assert.equal(greedyEventChoice(world), 'B');
    // solar_storm only when a player route touches the target system.
    world.routeManager.routes[0].active = true;
    world.routeManager.routes[0].path = [
        world.routeManager.routes[0].from,
        world.routeManager.routes[0].to,
    ];
    open('solar_storm');
    assert.equal(greedyEventChoice(world), 'A');
    events.pendingEvent.target.systemId = 999999;
    assert.equal(greedyEventChoice(world), 'B');
    // emergency_medical only while the player has fewer than six depots.
    open('emergency_medical');
    world.gameState.depots = {};
    assert.equal(greedyEventChoice(world), 'A');
    for (let id = 0; id < 6; id++) world.gameState.depots[id] = 1;
    assert.equal(greedyEventChoice(world), 'B');
});

test('runs report each rival separately, never a pooled depot total', () => {
    const run = playCharter(5, 'greedy');
    assert.deepEqual(Object.keys(run.rivalDepotsByCompany).sort(), [
        'Galactic Express',
        'StarCorp Industries',
    ]);
    assert.equal(run.minRivalDepots, Math.min(...Object.values(run.rivalDepotsByCompany)));
    assert.equal(run.maxRivalDepots, Math.max(...Object.values(run.rivalDepotsByCompany)));
    assert.ok(run.minRivalDepots > 2, `min rival depots was ${run.minRivalDepots}`);
    assert.ok(Number.isInteger(run.rivalIdleVehicles) && run.rivalIdleVehicles >= 0);

    const summary = summarize([run, run]);
    assert.equal(summary.medianMinRivalDepots, run.minRivalDepots);
    assert.equal(summary.medianMinRivalVehicles, run.minRivalVehicles);
    assert.equal(summary.contestedRuns, run.rivalContests > 0 ? 2 : 0);
    assert.equal(summary.medianMaxRivalDepots, run.maxRivalDepots);
    assert.equal(summary.medianRivalIdleVehicles, run.rivalIdleVehicles);
});

test('checkReport requires both rivals to expand on Standard greedy', () => {
    assert.equal(MIN_MEDIAN_RIVAL_DEPOTS, 3);
    assert.deepEqual(checkReport(reportWith(GOOD_IDLE, GOOD_GREEDY)), []);
    const failures = checkReport(
        reportWith(GOOD_IDLE, { ...GOOD_GREEDY, medianMinRivalDepots: 2 })
    );
    assert.equal(failures.length, 1);
    assert.match(failures[0], /median min 2 depots, need >= 3 for both companies/);
    // Depots without ships to work them are not growth either.
    assert.equal(MIN_MEDIAN_RIVAL_VEHICLES, 2);
    const stalled = checkReport(
        reportWith(GOOD_IDLE, { ...GOOD_GREEDY, medianMinRivalVehicles: 1 })
    );
    assert.equal(stalled.length, 1);
    assert.match(stalled[0], /median min 1 freighters, need >= 2 for both companies/);
    // Two depots pooled into six is still a failure.
    const pooled = checkReport(
        reportWith(GOOD_IDLE, {
            ...GOOD_GREEDY,
            medianMinRivalDepots: 2,
            medianMaxRivalDepots: 6,
        })
    );
    assert.equal(pooled.length, 1);
});

test('checkReport evaluates standard and express bands on the default run', () => {
    const standard = {
        charter: { id: 'standard' },
        policies: {
            idle: { seeds: 20, ...GOOD_IDLE },
            greedy: { seeds: 20, ...GOOD_GREEDY },
        },
    };
    const report = { charter: { id: 'all' }, seeds: 20, charters: [standard, expressReport()] };
    assert.deepEqual(checkReport(report), []);

    // A standard regression and an express regression are both reported.
    const broken = checkReport({
        ...report,
        charters: [
            {
                ...standard,
                policies: {
                    ...standard.policies,
                    greedy: { ...standard.policies.greedy, winRate: 0.9 },
                },
            },
            expressReport({
                greedy: { ...EXPRESS_GREEDY, winRate: 0, wins: 0, earliestWinDay: null },
            }),
        ],
    });
    assert.equal(broken.length, 2);
    assert.match(broken[0], /greedy wins 90%/);
    assert.match(broken[1], /not impossible/);
});
