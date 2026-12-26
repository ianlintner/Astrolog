import { expect } from '@playwright/test';

/**
 * Expand the phone drawer via its toggle and wait for the height transition to
 * finish for *this* expansion (the drawer animates height over 0.18s ease-out).
 * The wait is bound to a `transitionend` listener installed before the click, so
 * measuring geometry afterwards never reads a mid-transition height, and it
 * leaves no state on the page's global object.
 */
export async function expandDrawerAndSettle(page) {
    const result = await page.evaluate(async () => {
        const el = document.querySelector('#ui-panel');
        const button = document.querySelector('#drawer-toggle');
        const before = el.getBoundingClientRect().height;
        const duration = parseFloat(getComputedStyle(el).transitionDuration);
        let finish = () => {};
        const settled = new Promise((resolve, reject) => {
            const timer = setTimeout(
                () => reject(new Error('drawer height transition never finished')),
                2000
            );
            finish = () => {
                clearTimeout(timer);
                resolve(el.getBoundingClientRect().height);
            };
            el.addEventListener('transitionend', (e) => {
                if (e.propertyName === 'height' && e.target === el) finish();
            });
        });
        button.click();
        // Wait for the click to take effect (the first style recalc may land
        // after the click task) before deciding whether a transition runs.
        const start = performance.now();
        let after = el.getBoundingClientRect().height;
        while (Math.abs(after - before) < 0.5 && performance.now() - start < 500) {
            await new Promise((r) => requestAnimationFrame(r));
            after = el.getBoundingClientRect().height;
        }
        // No height change or reduced motion: no transition event will fire.
        if (Math.abs(after - before) < 0.5 || duration === 0) {
            settled.catch(() => {});
            return { height: after, settled: false };
        }
        const height = await settled;
        return { height, settled: true };
    });
    await expect(page.locator('#drawer-toggle')).toHaveAttribute('aria-expanded', 'true');
    expect(result.height, 'drawer did not reach the expanded height').toBeGreaterThan(56);
    return result;
}
