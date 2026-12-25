import { expect, test } from '@playwright/test';
import { shot } from './shots.mjs';
import { comparePng } from './png-diff.mjs';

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
    await expect(page.locator('#welcome-modal h2')).toHaveText('ASTROLOG');
    await expect(page.locator('#welcome-modal .modal-subtitle')).toHaveText(
        'SPACE LOGISTICS TYCOON'
    );
    await expect(page.locator('#welcome-modal .title-emblem')).toBeVisible();
    await expect(page.locator('#welcome-modal .title-tagline')).toContainText(
        'Build an interstellar trade network'
    );

    // Every digit of the charter target must render on one text line.
    const numberUnwrapped = await page.evaluate(() => {
        const span = document.getElementById('charter-target-text');
        const text = span.firstChild;
        const tops = [];
        for (let i = 0; i < text.length; i += 1) {
            const range = document.createRange();
            range.setStart(text, i);
            range.setEnd(text, i + 1);
            tops.push(Math.round(range.getBoundingClientRect().top));
        }
        return { text: text.textContent, tops };
    });
    expect(numberUnwrapped.text).toContain('\u00a0');
    expect(new Set(numberUnwrapped.tops).size, `target wrapped: ${numberUnwrapped}`).toBe(1);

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
    const diff1280 = await comparePng(
        page,
        'docs/screenshots/look-title-1280.png',
        await page.screenshot({ animations: 'disabled' })
    );
    expect(diff1280, '1280px title must not regress visually').toBeLessThan(0.02);
    expect(errors, `page/console errors: ${errors.join('; ')}`).toEqual([]);
});

test('title view at 390x844: branding fits and credit values stay on one line', async ({
    page,
}) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await expect(page.locator('#welcome-modal')).toBeVisible();
    // The committed 390px baseline was captured with the full lockup; assert
    // that state before comparing, so a stale/altered render cannot pass.
    await expect(page.locator('#welcome-modal .title-emblem')).toBeVisible();
    await expect(page.locator('#welcome-modal .modal-subtitle')).toBeVisible();

    const layout = await page.evaluate(() => {
        const modal = document.querySelector('#welcome-modal .modal-content');
        const box = modal.getBoundingClientRect();
        const span = document.getElementById('charter-target-text');
        const text = span.firstChild;
        const tops = [];
        for (let i = 0; i < text.length; i += 1) {
            const range = document.createRange();
            range.setStart(text, i);
            range.setEnd(text, i + 1);
            tops.push(Math.round(range.getBoundingClientRect().top));
        }
        return {
            left: box.left,
            right: box.right,
            scrollWidth: modal.scrollWidth,
            clientWidth: modal.clientWidth,
            tops,
        };
    });
    expect(layout.left, `title overflows left: ${JSON.stringify(layout)}`).toBeGreaterThanOrEqual(
        0
    );
    expect(layout.right, `title overflows right: ${JSON.stringify(layout)}`).toBeLessThanOrEqual(
        390
    );
    expect(
        layout.scrollWidth,
        `title has horizontal overflow: ${JSON.stringify(layout)}`
    ).toBeLessThanOrEqual(layout.clientWidth);
    expect(new Set(layout.tops).size, `target wrapped: ${JSON.stringify(layout)}`).toBe(1);

    await shot(page, 'look-title-390.png');
    const diff390 = await comparePng(
        page,
        'docs/screenshots/look-title-390.png',
        await page.screenshot({ animations: 'disabled' })
    );
    expect(diff390, '390px title must not regress visually').toBeLessThan(0.02);
});
