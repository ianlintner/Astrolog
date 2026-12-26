import { expect, test } from '@playwright/test';
import { freezeClock } from './clock.mjs';
import { shot } from './shots.mjs';

const URL = '/astrolog/?seed=42&test=1';

test('AS-LIVING phone: dispatch modal fits 390x844 and pauses the day', async ({ page }) => {
    await page.clock.install();
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await freezeClock(page);
    const welcome = page.locator('#welcome-modal');
    if (await welcome.isVisible()) await welcome.locator('.start-button').click();

    await page.evaluate(() => {
        const game = window.__astrolog;
        game.gameState.credits = 250000;
        game.eventManager.nextEventDay = game.gameState.day;
        game.eventManager.triggerEvent(game);
        game.uiManager.updateAll();
    });
    const dialog = page.locator('#event-modal');
    await expect(dialog).toBeVisible();
    const box = await page.locator('#event-modal .event-modal-content').boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
    await expect(page.locator('[data-event-choice="B"]')).toBeVisible();
    await shot(page, 'living-event-390.png');

    const day = await page.evaluate(() => window.__astrolog.gameState.day);
    await page.clock.runFor(15_000);
    expect(await page.evaluate(() => window.__astrolog.gameState.day)).toBe(day);

    await page.locator('[data-event-choice="B"]').click();
    await expect(dialog).toBeHidden();
    await page.clock.runFor(10_000);
    expect(await page.evaluate(() => window.__astrolog.gameState.day)).toBeGreaterThan(day);
});
