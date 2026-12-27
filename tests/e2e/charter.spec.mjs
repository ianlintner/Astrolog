import { expect, test } from '@playwright/test';
import { freezeClock } from './clock.mjs';
import { shot } from './shots.mjs';

const URL = '/astrolog/?seed=42&test=1';

async function startGame(page) {
    await page.clock.install();
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    // Exact-day assertions below: only runFor() may advance the game.
    await freezeClock(page);
    await page.locator('#welcome-modal .start-button').click();
    await expect(page.locator('#welcome-modal')).toBeHidden();
}

function watchPage(page) {
    const errors = [];
    const dialogs = [];
    page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));
    // A native dialog is never acceptable: record it and dismiss so the test
    // can finish and report the regression at the end.
    page.on('dialog', (dialog) => {
        dialogs.push(`${dialog.type()}: ${dialog.message()}`);
        dialog.dismiss();
    });
    return { errors, dialogs };
}

// Read the target from the HUD so the fixture stays valid when AS-PLAY:5 retunes it.
async function charterTarget(page) {
    const text = await page.locator('#charter-progress-text').textContent();
    // "10 000 / 1 500 000 cr · Day 1 / 120": the target is what sits before " cr".
    const target = text.split('/')[1].split('cr')[0];
    return Number(target.replace(/[^\d]/g, ''));
}

test('charter win: reaching the target shows the result overlay and captures 1280x720', async ({
    page,
}) => {
    const { errors, dialogs } = watchPage(page);
    await startGame(page);

    await expect(page.locator('#charter-progress-text')).toContainText('10 000');
    const target = await charterTarget(page);
    await page.evaluate((value) => {
        window.__astrolog.gameState.credits = value;
    }, target + 100000); // headroom over one day of upkeep

    await page.clock.runFor(5000); // one 5-second day
    const overlay = page.locator('#charter-overlay');
    await expect(overlay).toBeVisible();
    await expect(overlay.locator('#charter-result-title')).toContainText('won');
    await expect(overlay.locator('#charter-result-reason')).toContainText('credits on Day');
    await expect(overlay.locator('#btn-charter-continue')).toBeVisible();
    await expect(overlay.locator('#charter-best')).toContainText('Best result:');

    await shot(page, 'charter-win-1280.png');

    const saved = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('space-logistics-tycoon-save'))
    );
    expect(saved.version).toBe(7);
    expect(saved.charter.status).toBe('won');
    expect(
        await page.evaluate(() => JSON.parse(localStorage.getItem('astrolog-best')).credits)
    ).toBeGreaterThanOrEqual(target);
    expect(errors).toEqual([]);
    expect(dialogs, `native dialogs: ${dialogs.join('; ')}`).toEqual([]);
});

test('charter loss: deadline overlay, New charter restarts in place, captures 1280x720', async ({
    page,
}) => {
    const { errors, dialogs } = watchPage(page);
    await startGame(page);

    // Fresh game with no player routes. Jump near the deadline instead of idling
    // for ten real minutes of virtual time; the day still ticks past 120 below.
    await page.evaluate(() => {
        const game = window.__astrolog;
        game.routeManager.routes = [];
        game.vehicleManager.vehicles.forEach((vehicle) => {
            vehicle.assignedRoute = null;
        });
        game.gameState.day = 119;
    });
    await page.clock.runFor(2 * 5000);

    const overlay = page.locator('#charter-overlay');
    await expect(overlay).toBeVisible();
    await expect(overlay.locator('#charter-result-title')).toContainText('lost');
    await expect(overlay.locator('#charter-result-reason')).toContainText('deadline');
    await expect(overlay.locator('#btn-charter-continue')).toBeHidden();
    await expect(overlay.locator('#charter-stats')).toContainText('Final credits:');
    await expect(overlay.locator('#charter-stats')).toContainText('Freighters:');
    await expect(overlay.locator('#charter-rivals')).toContainText('StarCorp Industries');

    await shot(page, 'charter-lose-1280.png');

    // Overlay pauses the world: the day must not move while it is open.
    await page.clock.runFor(3 * 5000);
    expect(await page.evaluate(() => window.__astrolog.gameState.day)).toBe(121);

    // New charter must not depend on a page reload.
    const before = await page.evaluate(() => {
        window.__charterMarker = 'still-here';
        return window.__astrolog.random.seed;
    });
    await overlay.locator('#btn-charter-restart').click();

    await expect(overlay).toBeHidden();
    await expect(page.locator('#day')).toHaveText('1');
    await expect(page.locator('#credits')).toHaveText('10000');
    const after = await page.evaluate(() => ({
        marker: window.__charterMarker,
        seed: window.__astrolog.random.seed,
        status: window.__astrolog.charter.status,
        routes: window.__astrolog.routeManager.routes.length,
    }));
    expect(after.marker).toBe('still-here');
    expect(after.seed).not.toBe(before);
    expect(after.status).toBe('running');
    expect(after.routes).toBe(1);

    // New charter reopens the welcome screen; the clock stays paused while the
    // player reads it, so Launch is required before the next day can tick.
    await page.locator('#welcome-modal .start-button').click();
    await expect(page.locator('#welcome-modal')).toBeHidden();
    await page.clock.runFor(5000);
    await expect(page.locator('#day')).toHaveText('2');
    expect(errors).toEqual([]);
    expect(dialogs, `native dialogs: ${dialogs.join('; ')}`).toEqual([]);
});

test('keep trading continues the sandbox with a won charter', async ({ page }) => {
    const { errors, dialogs } = watchPage(page);
    await startGame(page);

    const target = await charterTarget(page);
    await page.evaluate((value) => {
        window.__astrolog.gameState.credits = value;
    }, target + 100000); // headroom over one day of upkeep
    await page.clock.runFor(5000);

    await expect(page.locator('#charter-overlay')).toBeVisible();
    await page.locator('#btn-charter-continue').click();
    await expect(page.locator('#charter-overlay')).toBeHidden();
    expect(await page.evaluate(() => window.__astrolog.charter.status)).toBe('won');
    expect(await page.evaluate(() => window.__astrolog.charter.continued)).toBe(true);

    await page.clock.runFor(5000);
    const after = await page.evaluate(() => ({
        day: window.__astrolog.gameState.day,
        saved: JSON.parse(localStorage.getItem('space-logistics-tycoon-save')).charter,
    }));
    expect(after.day).toBe(3);
    expect(after.saved.continued).toBe(true);
    expect(errors).toEqual([]);
    expect(dialogs, `native dialogs: ${dialogs.join('; ')}`).toEqual([]);
});

test('AS-POLISH:4 negative balance gets semantic colours, badge and warning SFX', async ({
    page,
}) => {
    await startGame(page);
    await page.evaluate(() => {
        const game = window.__astrolog;
        game.audio.unlock();
        game.routeManager.routes = [];
        game.gameState.credits = -1000;
        game.gameState.negativeCreditDays = 1;
        game.uiManager.updateAll();
        const played = [];
        const original = game.audio.play.bind(game.audio);
        game.audio.play = (name) => {
            played.push(name);
            original(name);
        };
        window.__played = played;
    });

    await expect(page.locator('#credits')).toHaveClass(/value-negative/);
    await expect(page.locator('#daily-income')).toHaveClass(/value-negative/);
    await expect(page.locator('#bankruptcy-warning')).toBeVisible();
    await expect(page.locator('#bankruptcy-warning')).toHaveText('In the red: 1/3 days');
    const colours = await page.evaluate(() => ({
        credits: getComputedStyle(document.getElementById('credits')).color,
        income: getComputedStyle(document.getElementById('daily-income')).color,
    }));
    expect(colours.credits).toBe('rgb(255, 107, 107)');
    expect(colours.income).toBe('rgb(255, 107, 107)');

    await page.clock.runFor(5000);
    expect(await page.evaluate(() => window.__played)).toContain('warning');

    await page.evaluate(() => {
        const game = window.__astrolog;
        game.gameState.credits = 10000;
        game.gameState.negativeCreditDays = 0;
        game.uiManager.updateAll();
    });
    await expect(page.locator('#credits')).toHaveClass(/value-positive/);
    await expect(page.locator('#bankruptcy-warning')).toBeHidden();
});

test('AS-POLISH:4 loss overlay uses coral styling and ranked standings', async ({ page }) => {
    await startGame(page);
    await page.evaluate(() => {
        const game = window.__astrolog;
        game.routeManager.routes = [];
        game.vehicleManager.vehicles.forEach((v) => {
            v.assignedRoute = null;
        });
        game.gameState.day = 119;
        game.gameState.credits = -4400;
        localStorage.setItem(
            'astrolog-best',
            JSON.stringify({ credits: -4400, day: 5, status: 'lost' })
        );
    });
    await page.clock.runFor(2 * 5000);

    const overlay = page.locator('#charter-overlay');
    await expect(overlay).toBeVisible();
    await expect(overlay).toHaveClass(/charter-lost/);
    await expect(overlay).not.toHaveClass(/charter-won/);
    const headingColour = await overlay
        .locator('#charter-result-title')
        .evaluate((el) => getComputedStyle(el).color);
    expect(headingColour).toBe('rgb(255, 107, 107)');

    const rows = await overlay.locator('#charter-rivals .standing-row').allTextContents();
    expect(rows.length).toBeGreaterThan(1);
    expect(rows.some((row) => row.includes('Your company'))).toBe(true);
    const ranked = await page.evaluate(() =>
        [...document.querySelectorAll('#charter-rivals .standing-row')].map((row) =>
            Number(row.querySelector('.standing-credits').textContent.replace(/[^0-9-]/g, ''))
        )
    );
    expect(ranked).toEqual([...ranked].sort((a, b) => b - a));
    await expect(overlay.locator('#charter-best')).toContainText('Best run so far:');
    await expect(overlay.locator('#charter-best')).toContainText('Day 5');
});

test('AS-POLISH:4 price spans never break a grouped number at 1280x720', async ({ page }) => {
    await startGame(page);
    await page.evaluate(() => {
        window.__astrolog.uiManager.setSelectedSystem(window.__astrolog.initialStartingSystem);
    });
    const prices = await page.evaluate(() =>
        [...document.querySelectorAll('#ui-panel [data-price]')]
            .filter((el) => el.getClientRects().length)
            .map((el) => {
                const range = document.createRange();
                range.selectNodeContents(el);
                return {
                    text: el.textContent,
                    rects: range.getClientRects().length,
                    nowrap: getComputedStyle(el).whiteSpace,
                };
            })
    );
    expect(prices.length).toBeGreaterThan(0);
    for (const price of prices) {
        expect(price.nowrap, price.text).toBe('nowrap');
        expect(price.rects, `price split across lines: ${price.text}`).toBe(1);
    }
});
