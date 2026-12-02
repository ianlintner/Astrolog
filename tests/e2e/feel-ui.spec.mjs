// AS-FEEL:2 - snappy overlays/toasts/purchase feedback and reduced motion.
import { expect, test } from '@playwright/test';
import { freezeClock } from './clock.mjs';

const URL = '/astrolog/?seed=42&test=1';

function watchErrors(page) {
    const consoleErrors = [];
    const pageErrors = [];
    page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (error) => pageErrors.push(error.message));
    return { consoleErrors, pageErrors };
}

async function loadGame(page) {
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
}

async function selectUnownedSystem(page) {
    await page.evaluate(() => {
        const game = window.__astrolog;
        const target = game.starSystemManager.starSystems.find(
            (system) => game.gameState.getDepotCount(system.id) === 0
        );
        game.uiManager.setSelectedSystem(target);
    });
}

test('reduced motion disables overlay and toast animation/transition', async ({ page }) => {
    const { consoleErrors, pageErrors } = watchErrors(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.install();
    await loadGame(page);
    await freezeClock(page);
    await page.locator('#welcome-modal .start-button').click();
    await selectUnownedSystem(page);
    await page.locator('#btn-buy-depot').click();

    const motion = await page.evaluate(() => {
        const styles = (selector) => {
            const style = getComputedStyle(document.querySelector(selector));
            return {
                animationName: style.animationName,
                transitionDuration: style.transitionDuration,
                opacity: style.opacity,
            };
        };
        return {
            toast: styles('.toast'),
            modal: styles('#charter-overlay .modal-content'),
            credits: styles('#credits'),
            button: styles('#btn-buy-depot'),
        };
    });

    expect(motion.toast.animationName).toBe('none');
    expect(motion.toast.transitionDuration).toBe('0s');
    expect(motion.modal.animationName).toBe('none');
    expect(motion.modal.transitionDuration).toBe('0s');
    expect(motion.credits.animationName).toBe('none');
    expect(motion.button.transitionDuration).toBe('0s');
    expect(motion.toast.opacity).toBe('1');
    expect(consoleErrors, `console errors: ${consoleErrors.join('; ')}`).toEqual([]);
    expect(pageErrors, `page errors: ${pageErrors.join('; ')}`).toEqual([]);
});

test('successful depot purchase re-triggers and clears the button pulse', async ({ page }) => {
    const { consoleErrors, pageErrors } = watchErrors(page);
    await page.clock.install();
    await loadGame(page);
    await freezeClock(page);
    await page.locator('#welcome-modal .start-button').click();
    await selectUnownedSystem(page);

    const button = page.locator('#btn-buy-depot');
    await button.click();
    await expect(button).toHaveClass(/purchase-pulse/);
    // The fallback timer uses the mocked clock, so one step clears the class
    // whether or not CSS animationend fires under fake time.
    await page.clock.runFor(300);
    await expect(button).not.toHaveClass(/purchase-pulse/);

    // A second purchase re-triggers the same class from a clean state.
    await selectUnownedSystem(page);
    await button.click();
    await expect(button).toHaveClass(/purchase-pulse/);
    expect(consoleErrors, `console errors: ${consoleErrors.join('; ')}`).toEqual([]);
    expect(pageErrors, `page errors: ${pageErrors.join('; ')}`).toEqual([]);
});

test('help button opens the welcome modal and its start button stays clickable', async ({
    page,
}) => {
    const { consoleErrors, pageErrors } = watchErrors(page);
    await page.clock.install();
    await loadGame(page);
    await freezeClock(page);
    await page.locator('#welcome-modal .start-button').click();
    await expect(page.locator('#welcome-modal')).toBeHidden();

    await page.locator('#help-button').click();
    const welcome = page.locator('#welcome-modal');
    await expect(welcome).toBeVisible();
    await expect(welcome.locator('#welcome-start')).toBeVisible();
    await welcome.locator('#welcome-start').click();
    await expect(welcome).toBeHidden();
    expect(consoleErrors, `console errors: ${consoleErrors.join('; ')}`).toEqual([]);
    expect(pageErrors, `page errors: ${pageErrors.join('; ')}`).toEqual([]);
});
