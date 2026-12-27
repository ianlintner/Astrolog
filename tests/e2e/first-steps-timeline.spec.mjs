// Seed-42 regression for AS-START:4: on a fresh charter the best-trades panel
// must keep offering an enabled next step, and natural income (no injected
// credits) must unlock the Starter Courier so a third lane is flying before
// day 10. The journey follows the best-trades panel at each step: depot ->
// plan/create -> courier -> port slot -> plan/create.
import { expect, test } from '@playwright/test';
import { freezeClock } from './clock.mjs';

const URL = '/astrolog/?seed=42&test=1';

async function boot(page) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.clock.install();
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await freezeClock(page);
    await page.locator('#welcome-modal .start-button').click();
    await expect(page.locator('#welcome-modal')).toBeHidden();
    // Autosave must not race the explicit actions below.
    await page.evaluate(() => clearInterval(window.__astrolog.autoSaveInterval));
    return errors;
}

const state = (page) =>
    page.evaluate(() => {
        const g = window.__astrolog;
        return {
            day: g.gameState.day,
            credits: g.gameState.credits,
            activeRoutes: g.routeManager.routes.filter((r) => r.active).length,
            idle: g.vehicleManager.getAvailableVehicles().length,
        };
    });

test('seed 42: natural income unlocks the courier and a third lane before day 10', async ({
    page,
}) => {
    const errors = await boot(page);
    const trades = page.locator('#best-trades');
    await expect(trades).toContainText('Best trades from here');

    // Day 1, decision 1: the best trade whose blocker is only an affordable
    // depot (seed 42: Fomalhaut) offers that depot as an enabled next step —
    // its Plan button opens the preview instead of being disabled behind
    // "Needs a depot". The 4 000 cr depot is the second spend of the charter.
    const setupRow = trades
        .locator('.best-trade-row')
        .filter({ has: page.locator('[data-buy-depot-for]') })
        .first();
    await expect(setupRow).toBeVisible();
    await expect(setupRow).toContainText('Needs a depot at');
    // With an idle freighter on the pad, buying the depot is the whole next
    // step: the tooltip must not ask for a freighter purchase too.
    await expect(setupRow.locator('[data-buy-depot-for]')).toHaveAttribute(
        'title',
        /idle freighter is ready/
    );
    await expect(setupRow.locator('[data-plan-to]')).toBeEnabled();
    const depotButton = setupRow.locator('[data-buy-depot-for]');
    const depotTo = Number(await depotButton.getAttribute('data-buy-depot-for'));
    const beforeDepot = await state(page);
    await depotButton.click();
    expect(
        await page.evaluate((id) => window.__astrolog.gameState.getDepotCount(id), depotTo)
    ).toBe(1);
    const afterDepot = await state(page);
    expect(beforeDepot.credits - afterDepot.credits).toBe(4000);

    // Still day 1, decision 2: the bought depot made that lane the top trade;
    // Plan opens a create-able preview and Create flies the idle freighter.
    const topPlan = trades.locator('.best-trade-row').first().locator('[data-plan-to]');
    await expect(trades.locator('.best-trade-row').first()).not.toContainText('Needs a depot');
    await topPlan.click();
    await expect(page.locator('#btn-plan-create')).toBeEnabled();
    await page.locator('#btn-plan-create').click();
    const twoLanes = await state(page);
    expect(twoLanes.activeRoutes).toBe(2);
    expect(twoLanes.idle).toBe(0);

    // Advance virtual days on natural income only until the one-time Starter
    // Courier offer is affordable; a dispatch modal, if any, takes its first
    // enabled choice so the clock can move on.
    let courierDay = null;
    for (let guard = 0; guard < 120 && courierDay === null; guard++) {
        const modal = page.locator('#event-modal.open');
        if (await modal.count()) {
            const choice = modal.locator('[data-event-choice]:not([disabled])').first();
            if (await choice.count()) await choice.click();
            continue;
        }
        const s = await state(page);
        if (s.credits >= 50000) {
            courierDay = s.day;
            break;
        }
        await page.clock.runFor(5000);
    }
    expect(
        courierDay,
        'the Starter Courier must become affordable on natural income'
    ).not.toBeNull();
    expect(courierDay, 'the first freighter must land before day 10').toBeLessThan(10);

    // Decision 3: the shop advertises the offer and the hint names it (not the
    // Hauler); buying it puts an idle freighter on the pad before day 10.
    const starter = page.locator('#vehicle-tier-options [data-tier="starter"]');
    await expect(starter).toBeVisible();
    await expect(page.locator('#onboarding-hint')).toContainText('Starter Courier');
    await starter.click();
    await expect(page.locator('#btn-buy-vehicle')).toContainText('Starter Courier');
    await page.locator('#btn-buy-vehicle').click();
    const afterBuy = await state(page);
    expect(afterBuy.idle).toBe(1);
    expect(afterBuy.day).toBe(courierDay);
    // The one-time offer retires once the fleet leaves the starter size.
    await expect(starter).toBeHidden();

    // The new freighter keeps the wait filled: the two starter lanes already
    // use both port slots at Centauri, so the next best-trade step is a port
    // slot (30 000 cr) — the row says so, and nothing asks for a depot that
    // would not open the lane while the port stays full.
    const rowsAfterCourier = trades.locator('.best-trade-row');
    await expect(rowsAfterCourier.first()).toContainText('Port slots full at Centauri');
    await expect(
        rowsAfterCourier.filter({ has: page.locator('[data-buy-depot-for]') })
    ).toHaveCount(0);
    await expect(page.locator('#btn-buy-slot')).toBeVisible();

    // Save up on natural income only for the port slot, buy it, then plan and
    // fly the idle freighter: decision 4 (slot) and decision 5 (third lane),
    // both before day 10.
    let slotDay = null;
    for (let guard = 0; guard < 120 && slotDay === null; guard++) {
        const modal = page.locator('#event-modal.open');
        if (await modal.count()) {
            const choice = modal.locator('[data-event-choice]:not([disabled])').first();
            if (await choice.count()) await choice.click();
            continue;
        }
        const s = await state(page);
        if (s.credits >= 30000) {
            slotDay = s.day;
            break;
        }
        await page.clock.runFor(5000);
    }
    expect(slotDay, 'the port slot must become affordable on natural income').not.toBeNull();
    await page.locator('#btn-buy-slot').click();
    const afterSlot = await state(page);
    expect(afterSlot.credits).toBeLessThan(30000);

    // The top trade is plan-able now that a slot is free; Create flies the
    // idle courier into the third lane.
    const slotPlan = trades.locator('.best-trade-row [data-plan-to]:not([disabled])').first();
    await expect(slotPlan).toBeVisible();
    await slotPlan.click();
    const create = page.locator('#btn-plan-create');
    await expect(create).toBeEnabled();
    await create.click();
    const threeLanes = await state(page);
    expect(threeLanes.activeRoutes).toBe(3);
    expect(threeLanes.idle).toBe(0);
    expect(threeLanes.day).toBeLessThan(10);
    expect(errors).toEqual([]);
});
