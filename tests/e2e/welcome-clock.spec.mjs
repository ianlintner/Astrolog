import { expect, test } from '@playwright/test';
import { freezeClock } from './clock.mjs';

const URL = '/astrolog/?seed=42&test=1';

// Loading the page installs the game before any day tick can be observed. The
// fake clock is frozen right after load, so only runFor() advances game time.
async function openGame(page) {
    await page.clock.install();
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await freezeClock(page);
}

const day = (page) => page.evaluate(() => window.__astrolog.gameState.day);

test('first-run welcome pauses the day clock until Launch', async ({ page }) => {
    await openGame(page);
    const welcome = page.locator('#welcome-modal');
    await expect(welcome).toBeVisible();
    expect(await day(page)).toBe(1);

    // Twelve day intervals' worth of reading time on the title screen.
    await page.clock.runFor(60_000);
    expect(await day(page)).toBe(1);

    await welcome.locator('.start-button').click();
    await expect(welcome).toBeHidden();
    await page.clock.runFor(4_000);
    expect(await day(page)).toBe(1);
    await page.clock.runFor(1_000);
    expect(await day(page)).toBe(2);
});

test('Help reuses the welcome modal and pauses the clock until closed', async ({ page }) => {
    await openGame(page);
    await page.locator('#welcome-modal .start-button').click();
    const before = await day(page);

    await page.locator('#help-button').click();
    await expect(page.locator('#welcome-modal')).toBeVisible();
    await page.clock.runFor(60_000);
    expect(await day(page)).toBe(before);

    // Escape is one of the Help close paths; it must resume with a full day.
    await page.keyboard.press('Escape');
    await expect(page.locator('#welcome-modal')).toBeHidden();
    await page.clock.runFor(4_000);
    expect(await day(page)).toBe(before);
    await page.clock.runFor(1_000);
    expect(await day(page)).toBe(before + 1);
});

test('disabled buttons keep readable text and a visible edge', async ({ page }) => {
    await openGame(page);
    const style = await page.evaluate(() => {
        const button = document.getElementById('btn-buy-depot');
        button.disabled = true;
        const computed = getComputedStyle(button);
        return {
            color: computed.color,
            background: computed.backgroundColor,
            border: computed.borderTopColor,
        };
    });
    const channels = (rgb) => rgb.match(/\d+/g).slice(0, 3).map(Number);
    const luminance = (rgb) => {
        const [r, g, b] = channels(rgb).map((c) => {
            const s = c / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [light, dark] = [luminance(style.color), luminance(style.background)].sort(
        (a, b) => b - a
    );
    const contrast = (light + 0.05) / (dark + 0.05);
    expect(contrast, `disabled button text contrast (${JSON.stringify(style)})`).toBeGreaterThan(
        4.5
    );
    expect(channels(style.border)).not.toEqual(channels(style.background));
});
