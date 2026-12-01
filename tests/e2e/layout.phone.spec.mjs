import { expect, test } from '@playwright/test';

// The phone project in playwright.config.mjs owns this file. Later AS-LOOK
// tickets extend it with touch, drawer and route checks.
test('phone layout boots at 390x844 without page or console errors', async ({ page }) => {
    const errors = [];
    page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));

    expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
    await page.goto('/astrolog/?seed=42&test=1');
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await expect(page.locator('#welcome-modal')).toBeVisible();
    await expect(page.locator('#ui-panel h1')).toContainText('Astrolog');

    expect(errors, `page/console errors: ${errors.join('; ')}`).toEqual([]);
});
