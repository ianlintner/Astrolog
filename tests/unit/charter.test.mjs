import assert from 'node:assert/strict';
import test from 'node:test';
import { Charter, isBetterResult, resultFrom } from '../../src/modules/Charter.js';
import { BALANCE } from '../../src/modules/balance.js';
import { GameState } from '../../src/modules/GameState.js';

function stateAt(day, credits) {
    const gameState = new GameState();
    gameState.day = day;
    gameState.credits = credits;
    return gameState;
}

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
