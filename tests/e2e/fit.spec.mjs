import { expect, test } from '@playwright/test';
import { shot } from './shots.mjs';

const URL = '/astrolog/?seed=42&test=1';
const SIZES = [
    { width: 382, height: 280 },
    { width: 390, height: 664 },
    { width: 750, height: 260 },
    { width: 750, height: 342 },
    { width: 1024, height: 600 },
    { width: 1366, height: 768 },
];

async function boot(page, viewport) {
    await page.setViewportSize(viewport);
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await expect(page.locator('#welcome-modal')).toBeVisible();
}

// The launch control must be inside the frame without any programmatic scroll.
async function assertLaunchVisible(page, viewport) {
    const box = await page.evaluate(() => {
        const b = document.getElementById('welcome-start').getBoundingClientRect();
        const scroll = document.querySelector('.welcome-scroll');
        return {
            top: b.top,
            bottom: b.bottom,
            left: b.left,
            right: b.right,
            height: b.height,
            scrollTop: scroll.scrollTop,
        };
    });
    expect(box.scrollTop, 'welcome copy had to be scrolled').toBe(0);
    expect(box.top, `launch top ${box.top} in ${viewport.height}px frame`).toBeGreaterThanOrEqual(
        0
    );
    expect(
        box.bottom,
        `launch bottom ${box.bottom} in ${viewport.height}px frame`
    ).toBeLessThanOrEqual(viewport.height);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(viewport.width);
    expect(box.height).toBeGreaterThanOrEqual(44);
    const cards = await page.locator('#charter-options .charter-option:visible').count();
    expect(cards, 'both charters must be offered').toBe(2);
    const cardBoxes = await page
        .locator('#charter-options .charter-option:visible')
        .evaluateAll((els) => els.map((el) => el.getBoundingClientRect()));
    expect(
        Math.abs(cardBoxes[0].top - cardBoxes[1].top),
        'charters must stay side by side'
    ).toBeLessThan(2);
}

async function readSystemPanel(page, viewport) {
    const phone = viewport.width <= 600;
    if (phone) {
        await page.locator('#drawer-toggle').click();
        await expect(page.locator('#drawer-toggle')).toHaveAttribute('aria-expanded', 'true');
    }
    const panel = page.locator('#ui-panel');
    await panel.evaluate((el) => {
        const target = document.querySelector('#ui-panel > h2');
        const delta = target.getBoundingClientRect().top - el.getBoundingClientRect().top;
        el.scrollTop += delta - 4;
    });
    await expect(page.locator('#selected-system')).toContainText('Population:');
    const state = await panel.evaluate((el) => ({
        scrollTop: el.scrollTop,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        overflowY: getComputedStyle(el).overflowY,
    }));
    expect(state.overflowY).toBe('auto');
    expect(state.scrollHeight).toBeGreaterThan(state.clientHeight);
    expect(state.scrollTop).toBeGreaterThan(0);
}

for (const viewport of SIZES) {
    const name = `${viewport.width}x${viewport.height}`;
    test(`AS-FIT: launch reachable and system panel readable at ${name}`, async ({ page }) => {
        await boot(page, viewport);
        await assertLaunchVisible(page, viewport);
        await shot(page, `as-fit-welcome-${name}.png`);
        await page.locator('#welcome-start').click();
        await expect(page.locator('#welcome-modal')).toBeHidden();
        await readSystemPanel(page, viewport);
        await shot(page, `as-fit-system-${name}.png`);
    });
}

test('AS-FIT: Enter launches the selected charter', async ({ page }) => {
    await boot(page, SIZES[4]);
    await page.locator('[data-charter="express"]').click();
    await expect(page.locator('[data-charter="express"]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Enter');
    await expect(page.locator('#welcome-modal')).toBeHidden();
    expect(await page.evaluate(() => window.__astrolog.charter.charterId)).toBe('express');
});

test('AS-FIT: gamepad A launches the selected charter', async ({ page }) => {
    await page.addInitScript(() => {
        window.__asFitPad = { connected: true, buttons: [{ pressed: false }] };
        navigator.getGamepads = () => [window.__asFitPad];
    });
    await boot(page, SIZES[4]);
    await page.evaluate(() => {
        window.__asFitPad.buttons[0].pressed = true;
    });
    await expect(page.locator('#welcome-modal')).toBeHidden();
});

test('AS-FIT: 12px text floor and 44px launch target', async ({ page }) => {
    await boot(page, SIZES[0]);
    const tooSmall = await page.evaluate(() => {
        const modal = document.getElementById('welcome-modal');
        const bad = [];
        for (const el of modal.querySelectorAll('*')) {
            const style = getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') continue;
            const ownText = [...el.childNodes]
                .filter((n) => n.nodeType === Node.TEXT_NODE)
                .map((n) => n.textContent.trim())
                .join('');
            if (!ownText) continue;
            const px = parseFloat(style.fontSize);
            if (px < 12) bad.push(`${el.tagName.toLowerCase()}.${el.className}: ${px}px`);
        }
        return bad;
    });
    expect(tooSmall, `welcome text under 12px: ${tooSmall.join('; ')}`).toEqual([]);
    const button = await page.locator('#welcome-start').boundingBox();
    expect(button.height).toBeGreaterThanOrEqual(44);
    const card = await page.locator('[data-charter="standard"]').boundingBox();
    expect(card.height).toBeGreaterThanOrEqual(44);
});
