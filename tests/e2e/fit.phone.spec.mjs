import { expect, test } from '@playwright/test';

const URL = '/astrolog/?seed=42&test=1';

for (const viewport of [
    { width: 382, height: 280 },
    { width: 390, height: 664 },
    { width: 600, height: 421 },
    // Landscape phone sizes under the mobile-browser project (isMobile).
    { width: 750, height: 260 },
    { width: 750, height: 342 },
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

        if (viewport.width <= 600) {
            await page.locator('#drawer-toggle').click();
            await expect(page.locator('#drawer-toggle')).toHaveAttribute('aria-expanded', 'true');
            // The drawer animates its height (0.18s ease-out): wait until it
            // settles before measuring the expanded geometry.
            await page.waitForFunction(() => {
                const el = document.querySelector('#ui-panel');
                const h = el.getBoundingClientRect().height;
                const prev = window.__asFitLastPanelHeight;
                window.__asFitLastPanelHeight = h;
                return prev !== undefined && Math.abs(prev - h) < 0.5;
            });
        }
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
        if (viewport.width <= 600 && viewport.height <= 420) {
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
        const scrolled = await page.locator('#ui-panel').evaluate((el) => ({
            scrollTop: el.scrollTop,
            maxScroll: el.scrollHeight - el.clientHeight,
        }));
        expect(scrolled.scrollTop, `panel did not scroll at ${name}`).toBeGreaterThan(0);
        expect(scrolled.scrollTop).toBeGreaterThanOrEqual(scrolled.maxScroll - 1);
        const reset = await page.locator('#btn-reset-game').boundingBox();
        expect(
            reset.y,
            `reset button must be in view after scrolling at ${name}`
        ).toBeGreaterThanOrEqual(-0.5);
        expect(reset.y + reset.height).toBeLessThanOrEqual(viewport.height + 0.5);
        // ...and inside the panel's visible slice, not merely inside the viewport.
        const resetInPanel = await page.evaluate(() => {
            const el = document.querySelector('#ui-panel');
            const p = el.getBoundingClientRect();
            const r = document.querySelector('#btn-reset-game').getBoundingClientRect();
            return { top: p.top, bottom: p.bottom, rTop: r.top, rBottom: r.bottom };
        });
        expect(resetInPanel.rTop).toBeGreaterThanOrEqual(Math.max(resetInPanel.top, 0) - 1);
        expect(resetInPanel.rBottom).toBeLessThanOrEqual(
            Math.min(resetInPanel.bottom, viewport.height) + 1
        );
        await expect(page.locator('#btn-reset-game')).toBeVisible();
        expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
        ).toBe(true);
    });
}
