import { expect, test } from '@playwright/test';

// The new checklist hint and depot copy pushed the planner to 750px on seed 1
// and 730-735px on several others. One seed cannot catch that regression.
const ABOVE_FOLD_SEEDS = [1, 5, 7, 8, 9, 10, 42];

async function startGame(page, seed = 42) {
    await page.goto(`/astrolog/?seed=${seed}&test=1`);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    const welcome = page.locator('#welcome-modal .start-button');
    if (await welcome.isVisible()) {
        await welcome.click();
        await expect(page.locator('#welcome-modal')).toBeHidden();
    }
}

test('layout: actionable panel block fits above the fold at 1280x720', async ({ page }) => {
    const errors = [];
    page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));

    for (const seed of ABOVE_FOLD_SEEDS) {
        await startGame(page, seed);
        // A first-run player starts with the starting system selected.
        await page.evaluate(() => {
            const game = window.__astrolog;
            game.uiManager.setSelectedSystem(
                game.initialStartingSystem ?? game.starSystemManager.starSystems[0]
            );
        });
        await expect(page.locator('#selected-system')).toContainText('Population:');
        await expect(page.locator('#charter-hud')).toBeVisible();
        await expect(page.locator('#btn-plan-from')).toBeVisible();

        const bounds = await page.evaluate(() => {
            const bottom = (id) => document.getElementById(id).getBoundingClientRect().bottom;
            return {
                hud: bottom('charter-hud'),
                checklist: bottom('onboarding-checklist'),
                selected: bottom('selected-system'),
                trades: bottom('best-trades'),
                plan: bottom('btn-plan-from'),
                scrollWidth: document.documentElement.scrollWidth,
            };
        });
        expect(bounds.hud, `seed ${seed}: #charter-hud bottom ${bounds.hud}px`).toBeLessThanOrEqual(
            720
        );
        expect(
            bounds.plan,
            `seed ${seed}: #btn-plan-from bottom ${bounds.plan}px`
        ).toBeLessThanOrEqual(720);
        expect(
            bounds.scrollWidth,
            `seed ${seed}: scrollWidth ${bounds.scrollWidth}px`
        ).toBeLessThanOrEqual(1280);
    }
    expect(errors, `page/console errors: ${errors.join('; ')}`).toEqual([]);
});

const selectStartingSystem = (page) =>
    page.evaluate(() => {
        const game = window.__astrolog;
        game.uiManager.setSelectedSystem(
            game.initialStartingSystem ?? game.starSystemManager.starSystems[0]
        );
    });

test('layout: panel content stays inside the 1280px viewport', async ({ page }) => {
    await startGame(page);
    await selectStartingSystem(page);
    await expect(page.locator('#selected-system')).toContainText('Population:');

    const overflow = await page.evaluate(() => {
        const panel = document.getElementById('ui-panel');
        const bad = [];
        for (const el of [panel, ...panel.querySelectorAll('*')]) {
            const style = getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') continue;
            const rect = el.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) continue;
            if (rect.right > window.innerWidth + 0.5 || rect.left < -0.5) {
                bad.push(
                    `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''} [${Math.round(rect.left)},${Math.round(rect.right)}]`
                );
            }
        }
        return { bad, clientWidth: panel.clientWidth, scrollWidth: panel.scrollWidth };
    });
    expect(overflow.bad, `panel descendants outside 1280px: ${overflow.bad.join('; ')}`).toEqual(
        []
    );
    expect(
        overflow.scrollWidth,
        `#ui-panel scrollWidth ${overflow.scrollWidth} > clientWidth ${overflow.clientWidth}`
    ).toBeLessThanOrEqual(overflow.clientWidth);
});

test('AS-POLISH:4 keyboard [ ] cycles systems and c recenters without touching form inputs', async ({
    page,
}) => {
    await startGame(page);

    const initial = await page.evaluate(() => window.__astrolog.uiManager.selectedSystem?.id);
    await page.keyboard.press(']');
    const next = await page.evaluate(() => ({
        id: window.__astrolog.uiManager.selectedSystem?.id,
        camera: { ...window.__astrolog.renderer.camera },
    }));
    expect(next.id).not.toBe(initial);

    await page.keyboard.press('[');
    expect(await page.evaluate(() => window.__astrolog.uiManager.selectedSystem?.id)).toBe(initial);

    // Focus inside a form control must swallow the shortcuts: the camera must
    // not recenter (a native select may still change its own value).
    await page.locator('#route-form-advanced > summary').click();
    await page.locator('#route-from').focus();
    const beforeFormKey = await page.evaluate(() => ({
        x: window.__astrolog.renderer.camera.targetX,
        y: window.__astrolog.renderer.camera.targetY,
    }));
    await page.keyboard.press(']');
    const afterFormKey = await page.evaluate(() => ({
        x: window.__astrolog.renderer.camera.targetX,
        y: window.__astrolog.renderer.camera.targetY,
    }));
    expect(afterFormKey).toEqual(beforeFormKey);

    await page.evaluate(() => document.activeElement?.blur());

    // c recenters on the selected system even after a manual pan.
    await page.evaluate(() => {
        const game = window.__astrolog;
        game.renderer.panCamera(500, 500);
    });
    await page.keyboard.press('c');
    const centered = await page.evaluate(() => {
        const game = window.__astrolog;
        return {
            targetX: game.renderer.camera.targetX,
            targetY: game.renderer.camera.targetY,
            system: game.uiManager.selectedSystem,
            width: game.renderer.logicalWidth,
            height: game.renderer.logicalHeight,
        };
    });
    expect(Math.abs(centered.targetX + centered.system.x - centered.width / 2)).toBeLessThan(1);
    expect(Math.abs(centered.targetY + centered.system.y - centered.height / 2)).toBeLessThan(1);
});

test('layout: collapsed sections open on click and remember their state', async ({ page }) => {
    await startGame(page);

    const competitors = page.locator('#section-competitors');
    await expect(competitors).not.toHaveJSProperty('open', true);
    await expect(page.locator('#ai-competitors')).toBeHidden();
    await competitors.locator('> summary').click();
    await expect(competitors).toHaveJSProperty('open', true);
    await expect(page.locator('#ai-competitors')).toBeVisible();

    await page.reload();
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await expect(page.locator('#section-competitors')).toHaveJSProperty('open', true);

    // A default-open section can be collapsed too, and that also persists.
    const routes = page.locator('#section-routes');
    await expect(routes).toHaveJSProperty('open', true);
    await routes.locator('> summary').click();
    await expect(routes).not.toHaveJSProperty('open', true);
    await page.reload();
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await expect(page.locator('#section-routes')).not.toHaveJSProperty('open', true);
});
