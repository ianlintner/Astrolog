import { expect, test } from '@playwright/test';
import { freezeClock } from './clock.mjs';
import { shot } from './shots.mjs';

const URL = '/astrolog/?seed=42&test=1';

async function boot(page) {
    await page.clock.install();
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await freezeClock(page);
    const welcome = page.locator('#welcome-modal');
    if (await welcome.isVisible()) await welcome.locator('.start-button').click();
}

test('AS-LIVING: dispatch pauses the clock, syncs the UI and resumes on choice', async ({
    page,
}) => {
    await boot(page);
    const dialog = page.locator('#event-modal');
    await expect(dialog).toBeHidden();

    // Trigger a trade boom on a real route and open the modal exactly as the
    // day loop does, including the save that makes it survive a reload.
    const offered = await page.evaluate(() => {
        const game = window.__astrolog;
        game.gameState.credits = 250000;
        game.eventManager.nextEventDay = game.gameState.day;
        const event = game.eventManager.triggerEvent(game);
        game.uiManager.updateAll();
        game.saveGame();
        return event;
    });
    expect(offered).not.toBeNull();
    await expect(dialog).toBeVisible();
    await expect(page.locator('#event-title')).toHaveText(offered.title);

    // Clock and animation are frozen while the modal is open. Read the visual
    // anchor after the dialog is visible so the opening frame is not counted.
    const day = await page.evaluate(() => window.__astrolog.gameState.day);
    await page.waitForTimeout(100);
    const progress = await page.evaluate(() => window.__astrolog.renderer.dayProgress);
    await page.clock.runFor(20_000);
    expect(await page.evaluate(() => window.__astrolog.gameState.day)).toBe(day);
    expect(
        Math.abs((await page.evaluate(() => window.__astrolog.renderer.dayProgress)) - progress)
    ).toBeLessThan(0.02);

    // Reload restores the pending event from the v7 save, still paused.
    await page.reload();
    await page.waitForFunction(() => window.__astrolog?.eventManager?.pendingEvent);
    await expect(dialog).toBeVisible();
    await expect(page.locator('#event-title')).toHaveText(offered.title);

    // Choice A is disabled when credits cannot cover it; B is always free.
    if (offered.id !== 'fuel_subsidy' && offered.id !== 'emergency_medical') {
        await page.evaluate(() => {
            window.__astrolog.gameState.credits = 0;
            window.__astrolog.uiManager.renderEventModal();
        });
        await expect(page.locator('[data-event-choice="A"]')).toBeDisabled();
        await expect(page.locator('[data-event-choice="B"]')).toBeEnabled();
        await expect(page.locator('[data-event-choice="A"] small')).toContainText('Requires');
    }

    await page.evaluate(() => {
        window.__astrolog.gameState.credits = 250000;
        window.__astrolog.uiManager.renderEventModal();
    });
    await shot(page, 'living-event-1280.png');
    await page.locator('[data-event-choice="A"]').click();
    await expect(dialog).toBeHidden();
    const state = await page.evaluate(() => ({
        pending: window.__astrolog.eventManager.pendingEvent,
        resolved: window.__astrolog.eventManager.resolvedCount,
        chips: document.querySelectorAll('#event-chips .event-chip').length,
        saved: JSON.parse(localStorage.getItem('space-logistics-tycoon-save')).version,
    }));
    expect(state.pending).toBeNull();
    expect(state.resolved).toBe(1);
    expect(state.chips).toBeGreaterThan(0);
    expect(state.saved).toBe(7);

    await page.clock.runFor(10_000);
    expect(await page.evaluate(() => window.__astrolog.gameState.day)).toBeGreaterThan(day);
});

test('AS-LIVING: the real day loop triggers a dispatch and pauses motion', async ({ page }) => {
    await boot(page);
    // Arm the cadence without calling triggerEvent directly: the day loop must
    // be the one that notices, opens the modal and freezes the visual clock.
    await page.evaluate(() => {
        const game = window.__astrolog;
        game.eventManager.nextEventDay = game.gameState.day + 1;
    });
    await page.clock.runFor(5_000);
    await expect(page.locator('#event-modal')).toBeVisible();
    const state = await page.evaluate(() => ({
        day: window.__astrolog.gameState.day,
        pending: window.__astrolog.eventManager.pendingEvent,
        frozen: window.__astrolog.frozenDayProgress,
        running: window.__astrolog.charter.isRunning,
    }));
    expect(state.pending).not.toBeNull();
    expect(state.frozen).not.toBeNull();
    await page.clock.runFor(15_000);
    expect(await page.evaluate(() => window.__astrolog.gameState.day)).toBe(state.day);
    await page.locator('[data-event-choice="B"]').click();
    await expect(page.locator('#event-modal')).toBeHidden();
    expect(await page.evaluate(() => window.__astrolog.frozenDayProgress)).toBeNull();
    await page.clock.runFor(5_000);
    expect(await page.evaluate(() => window.__astrolog.gameState.day)).toBeGreaterThan(state.day);
});

test('AS-LIVING: unaffordable A is rejected by the manager, not just the button', async ({
    page,
}) => {
    await boot(page);
    const result = await page.evaluate(() => {
        const game = window.__astrolog;
        game.eventManager.nextEventDay = game.gameState.day;
        game.eventManager.triggerEvent(game);
        game.gameState.credits = 0;
        return game.eventManager.resolveChoice('A', game);
    });
    expect(result).toEqual({ ok: false, error: 'Insufficient credits' });
    expect(await page.evaluate(() => window.__astrolog.eventManager.pendingEvent)).not.toBeNull();
});

test('AS-LIVING: keyboard map navigation is guarded while a dispatch is open', async ({ page }) => {
    await boot(page);
    const selected = await page.evaluate(() => window.__astrolog.uiManager.selectedSystem?.id);
    await page.evaluate(() => {
        const game = window.__astrolog;
        game.eventManager.nextEventDay = game.gameState.day;
        game.eventManager.triggerEvent(game);
        game.uiManager.updateAll();
    });
    await page.keyboard.press(']');
    expect(await page.evaluate(() => window.__astrolog.uiManager.selectedSystem?.id)).toBe(
        selected
    );
});

test('AS-LIVING: 750x342 dispatch modal fits its frame', async ({ page }) => {
    await page.setViewportSize({ width: 750, height: 342 });
    await boot(page);
    await page.evaluate(() => {
        const game = window.__astrolog;
        game.eventManager.nextEventDay = game.gameState.day;
        game.eventManager.triggerEvent(game);
        game.uiManager.updateAll();
    });
    const box = await page.locator('#event-modal .event-modal-content').boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(342);
});
