import { expect, test } from '@playwright/test';

const URL = '/astrolog/?seed=42&test=1';

for (const viewport of [
    { width: 382, height: 280 },
    { width: 390, height: 664 },
    { width: 600, height: 421 },
]) {
    const name = `${viewport.width}x${viewport.height}`;
    test(`AS-FIT phone: drawer scrolls internally at ${name}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        expect(page.viewportSize()).toEqual(viewport);
        await page.goto(URL);
        await page.waitForFunction(
            () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
        );
        await expect(page.locator('#welcome-modal')).toBeVisible();
        await page.waitForTimeout(220);
        const launch = await page.locator('#welcome-start').boundingBox();
        expect(launch.y).toBeGreaterThanOrEqual(0);
        expect(launch.y + launch.height).toBeLessThanOrEqual(viewport.height);
        await page.locator('#welcome-start').click();
        await expect(page.locator('#welcome-modal')).toBeHidden();

        await page.locator('#drawer-toggle').click();
        await expect(page.locator('#drawer-toggle')).toHaveAttribute('aria-expanded', 'true');
        await expect
            .poll(() => page.locator('#ui-panel').evaluate((el) => getComputedStyle(el).overflowY))
            .toBe('auto');
        const state = await page.locator('#ui-panel').evaluate((el) => {
            const r = el.getBoundingClientRect();
            return {
                top: r.top,
                bottom: r.bottom,
                clientHeight: el.clientHeight,
                scrollHeight: el.scrollHeight,
                scrollWidth: el.scrollWidth,
                clientWidth: el.clientWidth,
                vh: window.innerHeight,
            };
        });
        expect(state.top).toBeGreaterThanOrEqual(-0.5);
        if (viewport.height <= 420) {
            expect(
                state.top,
                'expanded drawer must leave part of the map visible'
            ).toBeGreaterThanOrEqual(80);
        }
        expect(state.bottom).toBeLessThanOrEqual(state.vh + 0.5);
        expect(state.scrollHeight).toBeGreaterThan(state.clientHeight);
        expect(state.scrollWidth).toBeLessThanOrEqual(state.clientWidth);
        await page.locator('#ui-panel').evaluate((el) => {
            el.scrollTop = el.scrollHeight;
        });
        await expect(page.locator('#btn-reset-game')).toBeVisible();
        expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
        ).toBe(true);
    });
}
