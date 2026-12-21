import assert from 'node:assert/strict';
import test from 'node:test';
import {
    Charter,
    isBetterResult,
    resultFrom,
    bestResultKey,
    BEST_RESULT_KEY,
} from '../../src/modules/Charter.js';
import { BALANCE } from '../../src/modules/balance.js';
import { formatCredits, resultText } from '../../src/modules/CharterCopy.js';
import { GameState } from '../../src/modules/GameState.js';
import { UIManager } from '../../src/modules/UIManager.js';

function stateAt(day, credits) {
    const gameState = new GameState();
    gameState.day = day;
    gameState.credits = credits;
    return gameState;
}

test('end-screen standings rank rivals and the player by credits', () => {
    const standings = UIManager.rankedStandings(
        [
            { name: 'LowCo', credits: 100 },
            { name: 'StarCorp Industries', credits: 900000 },
        ],
        500000
    );
    assert.deepEqual(
        standings.map((entry) => entry.name),
        ['StarCorp Industries', 'Your company', 'LowCo']
    );
    assert.equal(standings[1].isPlayer, true);
});

test('a negative best run is labelled as a run, not a celebrated result', () => {
    assert.match(UIManager.bestResultText({ credits: -4400, day: 5 }), /^Best run so far:/);
    assert.match(UIManager.bestResultText({ credits: -4400, day: 5 }), /Day 5/);
    assert.match(UIManager.bestResultText({ credits: 120000, day: 9 }), /^Best result:/);
    assert.ok(UIManager.bestResultText({ credits: -4400, day: 5 }).includes('4\u00a0400'));
});

test('charter is won at the target inside the deadline', () => {
    const charter = new Charter();
    const gameState = stateAt(BALANCE.charterDays, BALANCE.charterTarget + 1);

    assert.equal(charter.check(gameState), 'won');
    assert.equal(charter.status, 'won');
    assert.equal(charter.reason, null);
});

test('charter is lost when day passes the deadline without the target', () => {
    const charter = new Charter();
    const gameState = stateAt(BALANCE.charterDays + 1, BALANCE.charterTarget - 1);

    assert.equal(charter.check(gameState), 'lost');
    assert.equal(charter.status, 'lost');
    assert.equal(charter.reason, 'deadline');
});

test('charter is lost on bankruptcy even before the deadline', () => {
    const charter = new Charter();
    const gameState = stateAt(20, -50);
    for (let i = 0; i < BALANCE.bankruptDays; i++) gameState.advanceDay();

    assert.equal(gameState.isBankrupt(), true);
    assert.equal(charter.check(gameState), 'lost');
    assert.equal(charter.reason, 'bankrupt');
});

test('bankruptcy outranks a target reached on the same day', () => {
    const charter = new Charter();
    const gameState = stateAt(30, BALANCE.charterTarget);
    gameState.negativeCreditDays = BALANCE.bankruptDays;
    assert.equal(gameState.isBankrupt(), true);
    assert.equal(charter.check(gameState), 'lost');
});

test('a terminal charter never transitions twice', () => {
    const won = new Charter();
    won.check(stateAt(2, BALANCE.charterTarget));
    assert.equal(won.check(stateAt(500, -100000)), null);
    assert.equal(won.status, 'won');

    const lost = new Charter();
    lost.check(stateAt(BALANCE.charterDays + 1, 0));
    assert.equal(lost.check(stateAt(3, BALANCE.charterTarget * 10)), null);
    assert.equal(lost.status, 'lost');
    assert.equal(lost.reason, 'deadline');
});

test('charter round-trips through the save payload', () => {
    const charter = new Charter();
    charter.check(stateAt(BALANCE.charterDays + 1, 0));

    const restored = Charter.restore(JSON.parse(JSON.stringify(charter.serialize())));
    assert.equal(restored.status, 'lost');
    assert.equal(restored.reason, 'deadline');
    assert.equal(restored.isLost, true);
    assert.equal(restored.check(stateAt(1, BALANCE.charterTarget)), null);
});

test('saves from before v4 start a fresh running charter', () => {
    const restored = Charter.restore(undefined);
    assert.equal(restored.isRunning, true);
    assert.equal(restored.continued, false);
    assert.equal(restored.reason, null);
    assert.equal(restored.check(stateAt(1, 100)), null);
});

test('unknown charter ids fall back to the standard definition', () => {
    const charter = new Charter({ charterId: 'not-a-charter' });
    assert.equal(charter.charterId, 'standard');
    assert.equal(charter.target, BALANCE.charterTarget);
    assert.equal(charter.days, BALANCE.charterDays);
    assert.equal(new Charter({ charterId: 'constructor' }).serialize().charterId, 'standard');
    assert.equal(new Charter({ charterId: '__proto__' }).charterId, 'standard');
});

test('express needs the higher target, the shorter deadline and enough routes', () => {
    const express = BALANCE.charters.express;
    const charter = new Charter({ charterId: 'express' });
    assert.equal(charter.target, express.target);
    assert.equal(charter.days, express.days);

    // Target alone is not enough: the route condition is still missing.
    const state = stateAt(express.days, express.target);
    assert.equal(charter.check(state, express.minActiveRoutes - 1), null);
    assert.equal(charter.status, 'running');

    assert.equal(charter.check(state, express.minActiveRoutes), 'won');
    assert.equal(charter.reason, null);
});

test('express fails at the deadline with a reason when routes are short', () => {
    const express = BALANCE.charters.express;
    const charter = new Charter({ charterId: 'express' });
    const state = stateAt(express.days + 1, express.target);
    assert.equal(charter.check(state, express.minActiveRoutes - 1), 'lost');
    assert.equal(charter.reason, 'deadline-routes');

    const short = new Charter({ charterId: 'express' });
    assert.equal(short.check(stateAt(express.days + 1, 0), express.minActiveRoutes), 'lost');
    assert.equal(short.reason, 'deadline');
});

test('express failing both credits and routes reports a plain deadline loss', () => {
    const express = BALANCE.charters.express;
    const charter = new Charter({ charterId: 'express' });
    const state = stateAt(express.days + 1, express.target - 1);
    assert.equal(charter.check(state, 0), 'lost');
    assert.equal(charter.reason, 'deadline');
    const copy = resultText(charter, state, 0);
    assert.match(copy, /target was not reached/);
    assert.doesNotMatch(copy, /you reached/i);
});

test('an express charter round-trips its charterId through the save payload', () => {
    const charter = new Charter({ charterId: 'express' });
    charter.check(stateAt(1, BALANCE.charters.express.target), 3);
    const restored = Charter.restore(JSON.parse(JSON.stringify(charter.serialize())));
    assert.equal(restored.charterId, 'express');
    assert.equal(restored.target, BALANCE.charters.express.target);
    assert.equal(restored.days, BALANCE.charters.express.days);
    assert.equal(restored.isWon, true);
});

test('best results are stored per charter, with charter 1 keeping its old key', () => {
    assert.equal(bestResultKey('standard'), 'astrolog-best');
    assert.equal(BEST_RESULT_KEY, 'astrolog-best');
    assert.equal(bestResultKey('express'), 'astrolog-best-express');
    assert.equal(bestResultKey('bogus'), 'astrolog-best-bogus');

    const state = stateAt(50, 2000000);
    const standard = resultFrom(new Charter({ charterId: 'standard' }), state);
    const express = resultFrom(new Charter({ charterId: 'express' }), state);
    assert.deepEqual(standard, express);
    assert.equal(isBetterResult(express, { credits: 1999999, day: 1 }), true);
    assert.equal(isBetterResult(express, { credits: 2000000, day: 49 }), false);
});

test('credits are grouped with non-breaking spaces so numbers never wrap', () => {
    assert.equal(formatCredits(1500000), '1\u00a0500\u00a0000');
    assert.equal(formatCredits(2000000), '2\u00a0000\u00a0000');
    assert.equal(formatCredits(999), '999');
    assert.equal(formatCredits(1000.9), '1\u00a0000');
    assert.doesNotMatch(formatCredits(1500000), / /);
});

test('express overlay copy names the route condition on win and on deadline loss', () => {
    const express = new Charter({ charterId: 'express' });
    express.check(stateAt(80, express.target), 3);
    const win = resultText(express, stateAt(80, express.target), 3);
    assert.match(win, /2\u00a0000\u00a0000 credits on Day 80/);
    assert.match(win, /active routes/);

    const lost = new Charter({ charterId: 'express' });
    lost.check(stateAt(101, express.target), 1);
    const loss = resultText(lost, stateAt(101, express.target), 1);
    assert.match(loss, /deadline/);
    assert.match(loss, /only had 1 active routes/);

    const standard = new Charter();
    standard.check(stateAt(120, standard.target), 1);
    assert.equal(
        resultText(standard, stateAt(120, standard.target), 1),
        `You reached ${formatCredits(standard.target)} credits on Day 120.`
    );
});

test('best result keeps the highest credits, then the earlier day', () => {
    const first = resultFrom(new Charter(), stateAt(40, 120000));
    const better = resultFrom(new Charter(), stateAt(60, 200000));
    const tieEarlier = resultFrom(new Charter(), stateAt(30, 200000));

    assert.equal(isBetterResult(first, null), true);
    assert.equal(isBetterResult(first, better), false);
    assert.equal(isBetterResult(better, first), true);
    assert.equal(isBetterResult(tieEarlier, better), true);
    assert.equal(isBetterResult(better, tieEarlier), false);
});
