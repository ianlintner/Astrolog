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
    // Not-worse structural check against the main-branch baseline: the modal
    // must stay inside the frame, the lockup and launch button must stay
    // visible, and the frame must not grow taller than the baseline layout
    // (AS-FIT moved the launch button into a fixed footer, so the pixel diff
    // against the old baseline is expected and not a regression by itself).
    const geom = await page.evaluate(() => {
        const mc = document.querySelector('#welcome-modal .modal-content').getBoundingClientRect();
        const start = document.getElementById('welcome-start').getBoundingClientRect();
        const emblem = document
            .querySelector('#welcome-modal .title-emblem')
            .getBoundingClientRect();
        return {
            vw: window.innerWidth,
            vh: window.innerHeight,
            modalTop: mc.top,
            modalBottom: mc.bottom,
            modalHeight: mc.height,
            startTop: start.top,
            startBottom: start.bottom,
            startHeight: start.height,
            emblemHeight: emblem.height,
            overflowY:
                document.querySelector('.welcome-scroll').scrollHeight -
                document.querySelector('.welcome-scroll').clientHeight,
        };
    });
    expect(geom.modalTop, JSON.stringify(geom)).toBeGreaterThanOrEqual(0);
    expect(geom.modalBottom, JSON.stringify(geom)).toBeLessThanOrEqual(geom.vh);
    expect(geom.startTop, JSON.stringify(geom)).toBeGreaterThanOrEqual(0);
    expect(geom.startBottom, JSON.stringify(geom)).toBeLessThanOrEqual(geom.vh);
    expect(geom.startHeight, JSON.stringify(geom)).toBeGreaterThanOrEqual(44);
    expect(geom.emblemHeight, 'logo must stay visible').toBeGreaterThan(0);
    expect(geom.overflowY, 'no hidden copy at 1280').toBe(0);
    expect(
        geom.modalHeight,
        `modal grew beyond the baseline: ${JSON.stringify(geom)}`
    ).toBeLessThanOrEqual(504 + 2);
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
    // Not-worse structural check against the main-branch baseline: the modal
    // fits the frame, the logo and launch button stay on screen, and the
    // modal is not taller than the baseline 764px frame.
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
    expect(geom.emblemHeight, 'logo must stay visible').toBeGreaterThan(0);
    expect(
        geom.modalHeight,
        `modal grew beyond the baseline: ${JSON.stringify(geom)}`
    ).toBeLessThanOrEqual(764 + 2);
});
