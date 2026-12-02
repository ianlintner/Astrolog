import { expect, test } from '@playwright/test';

const URL = '/astrolog/?seed=42&test=1';

async function startGame(page) {
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await page.locator('#welcome-modal .start-button').click();
    await expect(page.locator('#welcome-modal')).toBeHidden();
}

test('layout: actionable panel block fits above the fold at 1280x720', async ({ page }) => {
    const errors = [];
    page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));

    await startGame(page);
    // A first-run player starts with the starting system selected.
    await page.evaluate(() => {
        const game = window.__astrolog;
        game.uiManager.setSelectedSystem(
            game.initialStartingSystem ?? game.starSystemManager.starSystems[0]
        );
    });
    await expect(page.locator('#selected-system')).toContainText('Population:');
    await expect(page.locator('#charter-hud')).toBeVisible();
    await expect(page.locator('#btn-plan-from')).toBeVisible();

    const bounds = await page.evaluate(() => {
        const bottom = (id) => document.getElementById(id).getBoundingClientRect().bottom;
        return {
            hud: bottom('charter-hud'),
            checklist: bottom('onboarding-checklist'),
            selected: bottom('selected-system'),
            trades: bottom('best-trades'),
            plan: bottom('btn-plan-from'),
            scrollWidth: document.documentElement.scrollWidth,
        };
    });
    expect(bounds.hud, `#charter-hud bottom ${bounds.hud}px`).toBeLessThanOrEqual(720);
    expect(bounds.plan, `#btn-plan-from bottom ${bounds.plan}px`).toBeLessThanOrEqual(720);
    expect(bounds.scrollWidth, `scrollWidth ${bounds.scrollWidth}px`).toBeLessThanOrEqual(1280);
    expect(errors, `page/console errors: ${errors.join('; ')}`).toEqual([]);
});

test('layout: collapsed sections open on click and remember their state', async ({ page }) => {
    await startGame(page);

    const competitors = page.locator('#section-competitors');
    await expect(competitors).not.toHaveJSProperty('open', true);
    await expect(page.locator('#ai-competitors')).toBeHidden();
    await competitors.locator('> summary').click();
    await expect(competitors).toHaveJSProperty('open', true);
    await expect(page.locator('#ai-competitors')).toBeVisible();

    await page.reload();
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await expect(page.locator('#section-competitors')).toHaveJSProperty('open', true);

    // A default-open section can be collapsed too, and that also persists.
    const routes = page.locator('#section-routes');
    await expect(routes).toHaveJSProperty('open', true);
    await routes.locator('> summary').click();
    await expect(routes).not.toHaveJSProperty('open', true);
    await page.reload();
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await expect(page.locator('#section-routes')).not.toHaveJSProperty('open', true);
});
