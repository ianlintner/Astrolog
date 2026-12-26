import { expect, test } from '@playwright/test';
import { shot } from './shots.mjs';
import { comparePng } from './png-diff.mjs';

const URL = '/astrolog/?seed=42&test=1';

// Max distance between the rendered title screen and its committed baseline.
// The baselines were refreshed for the AS-FIT layout (pinned footer); the
// image diff keeps guarding colours, glyphs and layout against drift.
const MAX_PIXEL_DIFF = 0.02;

// The welcome modal may be at most as tall as the frame minus the modal's
// top/bottom margin (max-height: calc(100dvh - 2 * var(--space-3))), derived
// from the viewport rather than a captured pixel number.
const modalHeightCap = (page) =>
    page.evaluate(() => {
        const root = getComputedStyle(document.documentElement);
        const space3 = parseFloat(root.getPropertyValue('--space-3')) || 12;
        return window.innerHeight - 2 * space3 + 1; // 1px rounding
    });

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
    // Pixel regression gate against the committed baseline (refreshed for the
    // pinned-footer layout): catches repainted colours, missing glyphs or
    // shifted layout, not just "strange geometry".
    const diff1280 = await comparePng(
        page,
        'docs/screenshots/look-title-1280.png',
        await page.screenshot({ animations: 'disabled' })
    );
    expect(diff1280, '1280px title must not regress visually').toBeLessThan(MAX_PIXEL_DIFF);

    // Structural guard on top of the pixel gate: modal fits the frame, logo
    // and launch button visible, no copy hidden inside .welcome-scroll.
    const geom = await page.evaluate(() => {
        const mc = document.querySelector('#welcome-modal .modal-content').getBoundingClientRect();
        const start = document.getElementById('welcome-start').getBoundingClientRect();
        const emblem = document
            .querySelector('#welcome-modal .title-emblem')
            .getBoundingClientRect();
        const scroll = document.querySelector('.welcome-scroll');
        return {
            vh: window.innerHeight,
            modalTop: mc.top,
            modalBottom: mc.bottom,
            modalHeight: mc.height,
            startTop: start.top,
            startBottom: start.bottom,
            startHeight: start.height,
            emblemHeight: emblem.height,
            hiddenCopy: Math.max(0, scroll.scrollHeight - scroll.clientHeight),
        };
    });
    expect(geom.modalTop, JSON.stringify(geom)).toBeGreaterThanOrEqual(0);
    expect(geom.modalBottom, JSON.stringify(geom)).toBeLessThanOrEqual(geom.vh);
    expect(geom.startTop, JSON.stringify(geom)).toBeGreaterThanOrEqual(0);
    expect(geom.startBottom, JSON.stringify(geom)).toBeLessThanOrEqual(geom.vh);
    expect(geom.startHeight, JSON.stringify(geom)).toBeGreaterThanOrEqual(44);
    expect(geom.emblemHeight, 'logo must stay visible').toBeGreaterThanOrEqual(24);
    expect(geom.hiddenCopy, `copy is hidden at 1280: ${JSON.stringify(geom)}`).toBeLessThanOrEqual(
        1
    );
    expect(
        geom.modalHeight,
        `modal exceeds the viewport cap: ${JSON.stringify(geom)}`
    ).toBeLessThanOrEqual(await modalHeightCap(page));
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
    // Pixel regression gate against the committed baseline (refreshed for the
    // pinned-footer layout).
    const diff390 = await comparePng(
        page,
        'docs/screenshots/look-title-390.png',
        await page.screenshot({ animations: 'disabled' })
    );
    expect(diff390, '390px title must not regress visually').toBeLessThan(MAX_PIXEL_DIFF);

    // Structural guard on top of the pixel gate: modal fits the frame, logo
    // and launch button stay on screen, modal no taller than the viewport cap.
    const geom = await page.evaluate(() => {
        const mc = document.querySelector('#welcome-modal .modal-content').getBoundingClientRect();
        const start = document.getElementById('welcome-start').getBoundingClientRect();
        const emblem = document
            .querySelector('#welcome-modal .title-emblem')
            .getBoundingClientRect();
        return {
            vh: window.innerHeight,
            modalTop: mc.top,
            modalBottom: mc.bottom,
            modalHeight: mc.height,
            startTop: start.top,
            startBottom: start.bottom,
            startHeight: start.height,
            emblemHeight: emblem.height,
        };
    });
    expect(geom.modalTop, JSON.stringify(geom)).toBeGreaterThanOrEqual(0);
    expect(geom.modalBottom, JSON.stringify(geom)).toBeLessThanOrEqual(geom.vh);
    expect(geom.startTop, JSON.stringify(geom)).toBeGreaterThanOrEqual(0);
    expect(geom.startBottom, JSON.stringify(geom)).toBeLessThanOrEqual(geom.vh);
    expect(geom.startHeight, JSON.stringify(geom)).toBeGreaterThanOrEqual(44);
    expect(geom.emblemHeight, 'logo must stay visible').toBeGreaterThanOrEqual(24);
    expect(
        geom.modalHeight,
        `modal exceeds the viewport cap: ${JSON.stringify(geom)}`
    ).toBeLessThanOrEqual(await modalHeightCap(page));
});
