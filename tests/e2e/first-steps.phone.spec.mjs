// A new player's first clicks: Buy Depot on the starting star must not burn
// 4 000 of the 10 000 starting credits on a depot that does nothing.
import { expect, test } from '@playwright/test';
import { freezeClock } from './clock.mjs';
import { shot } from './shots.mjs';
import { expandDrawerAndSettle } from './drawer.mjs';

const URL = '/astrolog/?seed=42&test=1';

const money = (page) =>
    page.evaluate(() => {
        const { gameState, uiManager } = window.__astrolog;
        return {
            credits: gameState.credits,
            here: gameState.getDepotCount(uiManager.selectedSystem.id),
        };
    });

test('first steps on a phone: the drawer says how, and a second depot is refused', async ({
    page,
}) => {
    await page.clock.install();
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await page.locator('#welcome-start').click();
    // The drawer animation needs a running clock, so freeze only afterwards.
    await expandDrawerAndSettle(page);
    await freezeClock(page);

    const buy = page.locator('#btn-buy-depot');
    const hint = page.locator('#onboarding-hint');
    await expect(hint).toBeVisible();
    await expect(hint).toContainText('Buy Depot');
    expect(await hint.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThan(
        11.9
    );
    // The full sentence must be readable on a phone drawer too.
    const fit = await hint.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
    }));
    expect(fit.scrollWidth, 'the onboarding hint is clipped').toBeLessThanOrEqual(fit.clientWidth);
    await shot(page, 'first-steps-390.png');

    // The starting star already has a depot.
    const start = await money(page);
    expect(start.here).toBe(1);
    await expect(page.locator('#selected-system')).toContainText('1 · enough');
    await expect(buy).toBeDisabled();
    await expect(page.locator('#depot-note')).toContainText('You already have a depot at');
    await buy.click({ force: true });
    expect(await money(page)).toEqual(start);
    await page.evaluate(() => window.__astrolog.uiManager.buyDepot(null));
    expect(await money(page)).toEqual(start);
    expect(await page.evaluate(() => window.__astrolog.onboarding.state.steps.depot)).toBe(false);
    await expect(page.locator('#onboarding-checklist [data-step="depot"]')).toHaveClass(/pending/);

    // The star the hint points at takes the depot, and the advice moves on.
    await page.evaluate(() => {
        const { starSystemManager, uiManager } = window.__astrolog;
        const row = [...document.querySelectorAll('.best-trade-row')].find((el) =>
            el.textContent.includes('Needs a depot at')
        );
        const id = Number(row.querySelector('[data-plan-to]').dataset.planTo);
        uiManager.setSelectedSystem(starSystemManager.getSystem(id));
    });
    await expect(buy).toBeEnabled();
    await expect(page.locator('#depot-note')).toBeHidden();
    await buy.click();
    expect((await money(page)).here).toBe(1);
    await expect(buy).toBeDisabled();
    await expect(hint).toContainText('press Plan');
});
