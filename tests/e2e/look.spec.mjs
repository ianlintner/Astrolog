import { expect, test } from '@playwright/test';
import { shot } from './shots.mjs';

const URL = '/astrolog/?seed=42&test=1';

test('title view: Astrolog branding, readable type and no horizontal overflow', async ({
    page,
}) => {
    const errors = [];
    page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));

    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );

    await expect(page).toHaveTitle('Astrolog — Space Logistics Tycoon');
    await expect(page.locator('#ui-panel h1')).toContainText('Astrolog');
    await expect(page.locator('#ui-panel .panel-subtitle')).toHaveText('Space Logistics Tycoon');
    await expect(page.locator('#welcome-modal')).toBeVisible();
    await expect(page.locator('#welcome-modal h2')).toContainText('Astrolog');

    const smallText = await page.evaluate(() => {
        const panel = document.getElementById('ui-panel');
        const bad = [];
        for (const el of [panel, ...panel.querySelectorAll('*')]) {
            const size = parseFloat(getComputedStyle(el).fontSize);
            if (size < 12) {
                bad.push(`${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}=${size}px`);
            }
        }
        return bad;
    });
    expect(smallText, `font sizes below 12px: ${smallText.join(', ')}`).toEqual([]);

    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth).toBeLessThanOrEqual(1280);

    await shot(page, 'look-title-1280.png');
    expect(errors, `page/console errors: ${errors.join('; ')}`).toEqual([]);
});
