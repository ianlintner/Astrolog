import { expect, test } from '@playwright/test';

const URL = '/astrolog/?seed=42&test=1';

test('audio: lazy unlock, persisted mute, silent purchase, and layout at both sizes', async ({
    page,
}) => {
    const consoleErrors = [];
    const pageErrors = [];
    const dialogs = [];
    page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.on('dialog', (dialog) => {
        dialogs.push(`${dialog.type()}: ${dialog.message()}`);
        dialog.dismiss();
    });

    await page.addInitScript(() => {
        window.__audioConstructions = 0;
        for (const key of ['AudioContext', 'webkitAudioContext']) {
            window.__audioOscillators = 0;
            const Original = window[key];
            if (!Original) continue;
            const createOscillator = Original.prototype.createOscillator;
            Original.prototype.createOscillator = function (...args) {
                window.__audioOscillators += 1;
                return createOscillator.apply(this, args);
            };
            window[key] = class extends Original {
                constructor(...args) {
                    super(...args);
                    window.__audioConstructions += 1;
                }
            };
        }
    });

    await page.clock.install();
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    // Strict lazy unlock: no context exists after load, before any input.
    expect(await page.evaluate(() => window.__audioConstructions)).toBe(0);

    await page.locator('#welcome-start').click();
    await expect(page.locator('#welcome-modal')).toBeHidden();

    const mute = page.locator('#btn-mute');
    await expect(mute).toHaveAttribute('aria-pressed', 'false');
    await mute.click();
    await expect(mute).toHaveAttribute('aria-pressed', 'true');
    await expect(mute).toHaveText('[OFF]');

    await page.reload();
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await expect(mute).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => localStorage.getItem('astrolog-muted'))).toBe('1');

    if (await page.locator('#welcome-modal').isVisible()) {
        await page.locator('#welcome-start').click();
        await expect(page.locator('#welcome-modal')).toBeHidden();
    }
    // A star that already has a depot refuses a second one, so each purchase
    // below needs its own unowned star.
    const selectUnownedSystem = () =>
        page.evaluate(() => {
            const { starSystemManager, gameState, uiManager } = window.__astrolog;
            const target = starSystemManager.starSystems.find(
                (s) => gameState.getDepotCount(s.id) === 0 && s.id !== uiManager.selectedSystem?.id
            );
            uiManager.setSelectedSystem(target);
            return target.id;
        });
    await selectUnownedSystem();

    // A purchase while muted must be silent and leave economics unchanged.
    const before = await page.evaluate(() => {
        window.__audioOscillators = 0;
        return window.__astrolog.gameState.credits;
    });
    await page.locator('#btn-buy-depot').click();
    await expect(
        page.locator('.toast-success').filter({ hasText: 'Depot purchased' })
    ).toBeVisible();
    const afterMuted = await page.evaluate(() => ({
        credits: window.__astrolog.gameState.credits,
        oscillators: window.__audioOscillators,
        depotCount: window.__astrolog.gameState.getTotalDepots(),
    }));
    expect(afterMuted.credits).toBeLessThan(before);
    expect(afterMuted.depotCount).toBe(3);
    // Mute must silence the sound itself, not merely unlock no context.
    expect(afterMuted.oscillators).toBe(0);

    // Unmute and perform another purchase: the unlocked context may play, but
    // must never emit console/page errors in a restricted headless browser.
    await mute.click();
    await expect(mute).toHaveAttribute('aria-pressed', 'false');
    const secondId = await selectUnownedSystem();
    await page.locator('#btn-buy-depot').click();
    await expect(page.locator('.toast-success').filter({ hasText: 'Depot purchased' })).toHaveCount(
        2
    );
    const afterUnmuted = await page.evaluate(() => ({
        credits: window.__astrolog.gameState.credits,
        depotCount: window.__astrolog.gameState.getTotalDepots(),
        oscillators: window.__audioOscillators,
        selectedId: window.__astrolog.uiManager.selectedSystem.id,
    }));
    // The new toast must come from a *new* purchase at the second star, not
    // from the still-visible first toast after selecting the same star again.
    expect(afterUnmuted.selectedId).toBe(secondId);
    expect(afterUnmuted.depotCount).toBe(4);
    expect(afterUnmuted.credits).toBeLessThan(afterMuted.credits);
    expect(await page.evaluate(() => window.__audioConstructions)).toBeGreaterThan(0);
    expect(afterUnmuted.oscillators).toBeGreaterThan(0);

    const assertLayout = async (width, height) => {
        await page.setViewportSize({ width, height });
        const boxes = await page.evaluate(() => {
            const rect = (id) => {
                const r = document.getElementById(id).getBoundingClientRect();
                return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
            };
            return {
                mute: rect('btn-mute'),
                help: rect('help-button'),
                scrollWidth: document.documentElement.scrollWidth,
                innerWidth: window.innerWidth,
            };
        });
        const m = boxes.mute;
        expect(m.left, `mute left ${m.left}`).toBeGreaterThanOrEqual(0);
        expect(m.top, `mute top ${m.top}`).toBeGreaterThanOrEqual(0);
        expect(m.right, `mute right ${m.right}`).toBeLessThanOrEqual(width + 0.5);
        expect(m.bottom, `mute bottom ${m.bottom}`).toBeLessThanOrEqual(height + 0.5);
        const h = boxes.help;
        const overlap = !(
            m.right <= h.left ||
            m.left >= h.right ||
            m.bottom <= h.top ||
            m.top >= h.bottom
        );
        expect(overlap, `mute overlaps help: ${JSON.stringify(boxes)}`).toBe(false);
        expect(boxes.scrollWidth, `scrollWidth ${boxes.scrollWidth}`).toBeLessThanOrEqual(
            boxes.innerWidth
        );
    };

    await assertLayout(1280, 720);
    await assertLayout(390, 844);

    expect(consoleErrors, `console errors: ${consoleErrors.join('; ')}`).toEqual([]);
    expect(pageErrors, `page errors: ${pageErrors.join('; ')}`).toEqual([]);
    expect(dialogs, `dialogs: ${dialogs.join('; ')}`).toEqual([]);
});
