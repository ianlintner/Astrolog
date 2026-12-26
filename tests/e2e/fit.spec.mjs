import { expect, test } from '@playwright/test';
import { shot } from './shots.mjs';
import { expandDrawerAndSettle } from './drawer.mjs';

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
    // Let the 180ms modal entrance finish before measuring box geometry.
    await page.waitForTimeout(220);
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

// Scroll the panel so that the "Selected System" heading and its first stats
// sit in the panel's visible slice (clear of the sticky phone drawer handle).
// The panel's own scrollTop can only move within its real scroll range, so at
// very short heights the heading may not be able to reach the top edge: the
// assertion below uses what is genuinely visible from the panel's top edge,
// never the panel's hidden overflow box.
async function readSystemPanel(page, viewport) {
    const phone = viewport.width <= 600;
    if (phone) {
        await expandDrawerAndSettle(page);
    }
    const panel = page.locator('#ui-panel');
    // Scroll the heading to the top of the visible slice, re-measuring after
    // any layout settle, and stop once the heading can go no higher.
    for (let pass = 0; pass < 3; pass += 1) {
        const moved = await panel.evaluate((el) => {
            const handle = document.querySelector('#drawer-handle');
            const cover = handle && getComputedStyle(handle).display !== 'none' ? handle : null;
            const limit = cover
                ? cover.getBoundingClientRect().bottom
                : el.getBoundingClientRect().top;
            const target = el.querySelector(':scope > h2');
            const before = el.scrollTop;
            const delta = target.getBoundingClientRect().top - limit - 4;
            el.scrollTop = Math.max(0, el.scrollTop + delta);
            return el.scrollTop - before;
        });
        if (Math.abs(moved) < 1) break;
    }
    await expect(page.locator('#selected-system')).toContainText('Population:');
    const visible = await page.evaluate(() => {
        const el = document.querySelector('#ui-panel');
        const handle = document.querySelector('#drawer-handle');
        const cover = handle && getComputedStyle(handle).display !== 'none' ? handle : null;
        const limit = cover ? cover.getBoundingClientRect().bottom : el.getBoundingClientRect().top;
        const panelBottom = el.getBoundingClientRect().bottom;
        // The slice the player can actually see: below the sticky handle and
        // above the panel's bottom edge (clipped to the viewport).
        const sliceTop = Math.max(limit, el.getBoundingClientRect().top);
        const sliceBottom = Math.min(panelBottom, window.innerHeight);
        const stats = [...document.querySelectorAll('#selected-system .stat-label')];
        const pop = stats.find((s) => s.textContent.includes('Population:'));
        const h = el.querySelector(':scope > h2');
        const hr = h.getBoundingClientRect();
        const pr = pop.getBoundingClientRect();
        return {
            h2Top: hr.top,
            h2Bottom: hr.bottom,
            popTop: pr.top,
            popBottom: pr.bottom,
            sliceTop,
            sliceBottom,
            limit,
            panelBottom,
            visible: pr.top >= sliceTop - 1 && pr.bottom <= sliceBottom + 1,
        };
    });
    expect(
        visible.h2Top,
        `Selected System heading behind handle: ${JSON.stringify(visible)}`
    ).toBeGreaterThanOrEqual(visible.limit - 1);
    expect(
        visible.popTop,
        `Population hidden behind panel handle: ${JSON.stringify(visible)}`
    ).toBeGreaterThanOrEqual(visible.sliceTop - 1);
    expect(
        visible.popBottom,
        `Population clipped below the visible panel: ${JSON.stringify(visible)}`
    ).toBeLessThanOrEqual(visible.sliceBottom + 1);
    // The heading and the whole Population line must fit inside the visible
    // slice together — a scroll that hides the heading behind the handle would
    // otherwise leave a "read" of a line the player cannot see.
    expect(
        visible.h2Top >= visible.sliceTop - 1 && visible.h2Bottom <= visible.sliceBottom + 1,
        `Selected System heading not in the visible slice together with Population: ${JSON.stringify(visible)}`
    ).toBe(true);
    expect(
        visible.visible,
        `Population line not in the visible slice: ${JSON.stringify(visible)}`
    ).toBe(true);
    const state = await panel.evaluate((el) => ({
        scrollTop: el.scrollTop,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        overflowY: getComputedStyle(el).overflowY,
        overflowX: getComputedStyle(el).overflowX,
    }));
    expect(state.overflowY).toBe('auto');
    expect(state.scrollHeight).toBeGreaterThan(state.clientHeight);
    expect(state.scrollTop).toBeGreaterThan(0);
    expect(state.overflowX, 'the side panel must not scroll sideways').toBe('hidden');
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

// The footer must stay pinned even in the tall-frame case where the copy
// overflows (just above the short-frame media query threshold).
test('AS-FIT: pinned footer works with overflowing copy at the 700px boundary', async ({
    page,
}) => {
    await boot(page, { width: 700, height: 701 });
    const state = await page.evaluate(() => ({
        lockupVisible: getComputedStyle(document.querySelector('.title-lockup')).display !== 'none',
    }));
    expect(state.lockupVisible, 'tall frames keep the original lockup').toBe(true);
    // Force the tall-frame copy to overflow so the pinned footer is exercised
    // on the non-short side of the media query boundary.
    await page.locator('.title-tagline').evaluate((el) => {
        el.textContent = 'Long charter briefing. '.repeat(40);
    });
    const overflow = await page.evaluate(() => {
        const scroll = document.querySelector('.welcome-scroll');
        return { scrollHeight: scroll.scrollHeight, clientHeight: scroll.clientHeight };
    });
    expect(
        overflow.scrollHeight,
        'copy should overflow to exercise the scroll container'
    ).toBeGreaterThan(overflow.clientHeight);
    await assertLaunchVisible(page, { width: 700, height: 701 });
    const pinned = await page.evaluate(() => {
        const scroll = document.querySelector('.welcome-scroll');
        scroll.scrollTop = scroll.scrollHeight;
        const button = document.getElementById('welcome-start').getBoundingClientRect();
        return { top: button.top, bottom: button.bottom, vh: window.innerHeight };
    });
    expect(pinned.top).toBeGreaterThanOrEqual(0);
    expect(pinned.bottom).toBeLessThanOrEqual(pinned.vh);
});

test('AS-FIT: short-frame copy reflects the media query at 600x421', async ({ page }) => {
    await boot(page, { width: 600, height: 421 });
    const state = await page.evaluate(() => ({
        lockup: getComputedStyle(document.querySelector('.title-lockup')).display,
        logo: getComputedStyle(document.querySelector('.title-emblem')).display,
        name: document.querySelector('#welcome-modal h2').textContent.trim(),
        verbose: getComputedStyle(document.querySelector('.title-tagline')).display,
        cards: [...document.querySelectorAll('#charter-options .charter-option')].map((el) =>
            el.getBoundingClientRect()
        ),
    }));
    expect(state.lockup).not.toBe('none');
    expect(state.logo).not.toBe('none');
    expect(state.name).toBe('ASTROLOG');
    expect(state.verbose).toBe('none');
    expect(Math.abs(state.cards[0].top - state.cards[1].top)).toBeLessThan(2);
    await assertLaunchVisible(page, { width: 600, height: 421 });
});

// Help in every frame: the modal must carry real help content (not just a
// title and a Close button), stay inside the frame and keep Close Help
// reachable. Short frames (max-height: 700px) trim the manual prose but keep
// the charter brief and the ESC hint; tall frames keep the full manual copy.
const HELP_FRAMES = [
    { width: 382, height: 280, short: true },
    { width: 750, height: 260, short: true },
    { width: 750, height: 342, short: true },
    { width: 1024, height: 600, short: true },
    { width: 1366, height: 768, short: false },
];

test('AS-FIT: Help keeps real content and a visible Close Help at every frame', async ({
    browser,
}) => {
    for (const frame of HELP_FRAMES) {
        // A fresh context per frame: onboarding is remembered in localStorage,
        // so a second boot on the same page would skip the welcome modal.
        const context = await browser.newContext({
            viewport: { width: frame.width, height: frame.height },
        });
        const page = await context.newPage();
        await boot(page, frame);
        await page.locator('#welcome-start').click();
        await expect(page.locator('#welcome-modal')).toBeHidden();
        await page.locator('#help-button').click();
        await expect(page.locator('#welcome-modal')).toBeVisible();
        await expect(page.locator('#welcome-start')).toHaveText(/CLOSE HELP/);
        await expect(page.locator('#welcome-modal')).toContainText('Your charter:');
        await expect(page.locator('#welcome-esc-hint')).toBeVisible();
        const info = await page.evaluate(() => {
            const mc = document
                .querySelector('#welcome-modal .modal-content')
                .getBoundingClientRect();
            const start = document.getElementById('welcome-start').getBoundingClientRect();
            const scroll = document.querySelector('.welcome-scroll');
            const visible = (el) =>
                getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0;
            return {
                mode: document.getElementById('welcome-modal').dataset.welcomeMode,
                top: mc.top,
                bottom: mc.bottom,
                startTop: start.top,
                startBottom: start.bottom,
                scrollH: scroll.scrollHeight,
                clientH: scroll.clientHeight,
                manualProse: [...document.querySelectorAll('#welcome-modal .welcome-verbose')]
                    .filter((p) => p.className.includes('welcome-verbose'))
                    .filter(visible).length,
                escHint: visible(document.getElementById('welcome-esc-hint')),
                vh: window.innerHeight,
            };
        });
        const label = `${frame.width}x${frame.height}: ${JSON.stringify(info)}`;
        expect(info.mode, label).toBe('help');
        expect(info.top, label).toBeGreaterThanOrEqual(-0.5);
        expect(info.bottom, label).toBeLessThanOrEqual(info.vh + 0.5);
        expect(info.startTop, label).toBeGreaterThanOrEqual(-0.5);
        expect(info.startBottom, label).toBeLessThanOrEqual(info.vh + 0.5);
        expect(info.escHint, `ESC hint hidden at ${label}`).toBe(true);
        expect(info.scrollH, `Help body collapsed at ${label}`).toBeGreaterThan(20);
        if (frame.short) {
            expect(
                info.manualProse,
                `short-frame Help should trim the manual prose: ${label}`
            ).toBe(0);
        } else {
            expect(
                info.manualProse,
                `tall-frame Help should keep the manual: ${label}`
            ).toBeGreaterThan(1);
        }
        await context.close();
    }
});

test('AS-FIT: Enter with body focus launches the selected charter', async ({ page }) => {
    await boot(page, SIZES[4]);
    await page.locator('[data-charter="express"]').click();
    await expect(page.locator('[data-charter="express"]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Enter');
    await expect(page.locator('#welcome-modal')).toBeHidden();
    expect(await page.evaluate(() => window.__astrolog.charter.charterId)).toBe('express');
});

test('AS-FIT: Enter on the focused launch button launches the selected charter once', async ({
    page,
}) => {
    await boot(page, SIZES[4]);
    await page.locator('[data-charter="express"]').click();
    await expect(page.locator('[data-charter="express"]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#welcome-start').focus();
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('welcome-start');
    await page.keyboard.press('Enter');
    await expect(page.locator('#welcome-modal')).toBeHidden();
    expect(await page.evaluate(() => window.__astrolog.charter.charterId)).toBe('express');
});

test('AS-FIT: Enter on a focused card launches the selected charter, not the card', async ({
    page,
}) => {
    await boot(page, SIZES[4]);
    // Standard is selected; Express only owns focus. Enter must launch the
    // *selected* charter (Standard) and never the card that happens to be
    // focused (that was the PR #41 review bug).
    await page.locator('[data-charter="express"]').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#welcome-modal')).toBeHidden();
    expect(await page.evaluate(() => window.__astrolog.charter.charterId)).toBe('standard');
});

test('AS-FIT: keyboard-only user Space-selects a card then Enter launches it', async ({ page }) => {
    await boot(page, SIZES[4]);
    // First Tab lands on the standard card; second Tab on Express.
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => document.activeElement?.dataset?.charter);
    expect(focused, `expected Express card to own focus, got ${focused}`).toBe('express');
    // Space is the card's native button activation: it selects only.
    await page.keyboard.press('Space');
    await expect(page.locator('[data-charter="express"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#welcome-modal')).toBeVisible();
    // Enter launches the now-selected charter, even though the card owns focus.
    await page.keyboard.press('Enter');
    await expect(page.locator('#welcome-modal')).toBeHidden();
    expect(await page.evaluate(() => window.__astrolog.charter.charterId)).toBe('express');
});

test('AS-FIT: modified Enter does not launch with body focus', async ({ page }) => {
    await boot(page, SIZES[4]);
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Control+Enter');
    await expect(page.locator('#welcome-modal')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.locator('#welcome-modal')).toBeHidden();
});

test('AS-FIT: Enter does not close Help', async ({ page }) => {
    await boot(page, SIZES[4]);
    await page.locator('#welcome-start').click();
    await expect(page.locator('#welcome-modal')).toBeHidden();
    await page.locator('#help-button').click();
    await expect(page.locator('#welcome-start')).toHaveText(/CLOSE HELP/);
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Enter');
    await expect(page.locator('#welcome-modal')).toBeVisible();
});

const mockGamepad = (page, initialPressed = false) =>
    page.addInitScript((pressed) => {
        window.__asFitPads = [{ index: 0, connected: true, buttons: [{ pressed }] }];
        navigator.getGamepads = () => window.__asFitPads;
    }, initialPressed);

const setPad = (page, pressed, index = 0) =>
    page.evaluate(
        ({ value, idx }) => {
            const pad = window.__asFitPads.find((p) => p?.index === idx) ?? window.__asFitPads[idx];
            pad.buttons[0].pressed = value;
        },
        { value: pressed, idx: index }
    );

test('AS-FIT: gamepad A requires a fresh press, then launches', async ({ page }) => {
    await mockGamepad(page, true);
    await boot(page, SIZES[4]);
    // A held from page load must not launch on the opening frame.
    await page.waitForTimeout(120);
    await expect(page.locator('#welcome-modal')).toBeVisible();
    await setPad(page, false);
    await page.waitForTimeout(60);
    await setPad(page, true);
    await expect(page.locator('#welcome-modal')).toBeHidden();
});

test('AS-FIT: gamepad polling stops when the modal closes', async ({ page }) => {
    await mockGamepad(page);
    await boot(page, SIZES[4]);
    expect(await page.evaluate(() => window.__astrolog.welcome.gamepadFrame)).not.toBeNull();
    await page.locator('#welcome-start').click();
    await expect(page.locator('#welcome-modal')).toBeHidden();
    expect(await page.evaluate(() => window.__astrolog.welcome.gamepadFrame)).toBeNull();
    expect(await page.evaluate(() => window.__astrolog.welcome.gamepadPressed.size)).toBe(0);
    // No further polling means a later press cannot trigger anything.
    await setPad(page, true);
    await page.waitForTimeout(120);
    await expect(page.locator('#welcome-modal')).toBeHidden();
});

test('AS-FIT: gamepad A in Help closes Help without restarting the charter', async ({ page }) => {
    await mockGamepad(page);
    await boot(page, SIZES[4]);
    await page.locator('#welcome-start').click();
    await expect(page.locator('#welcome-modal')).toBeHidden();
    const charter = await page.evaluate(() => window.__astrolog.charter.charterId);
    await page.locator('#help-button').click();
    await expect(page.locator('#welcome-start')).toHaveText(/CLOSE HELP/);
    await setPad(page, false);
    await page.waitForTimeout(60);
    await setPad(page, true);
    await expect(page.locator('#welcome-modal')).toBeHidden();
    expect(await page.evaluate(() => window.__astrolog.charter.charterId)).toBe(charter);
});

test('AS-FIT: an absent controller is not a release for another controller', async ({ page }) => {
    await mockGamepad(page, true);
    await page.addInitScript(() => {
        window.__asFitPads[0].index = 1;
    });
    await boot(page, SIZES[4]);
    await page.waitForTimeout(80);
    // Pad index 1 leaves getGamepads while A stays held. When it returns at a
    // different slot, its stable index must not look like a fresh controller.
    await page.evaluate(() => {
        window.__asFitPads = [null, window.__asFitPads[0]];
    });
    await page.waitForTimeout(80);
    await page.evaluate(() => {
        window.__asFitPads = window.__asFitPads.filter(Boolean);
    });
    await page.waitForTimeout(80);
    await expect(page.locator('#welcome-modal')).toBeVisible();
    await setPad(page, false);
    await page.waitForTimeout(80);
    await setPad(page, true);
    await expect(page.locator('#welcome-modal')).toBeHidden();
});

test('AS-FIT: anonymous pads do not inherit edge state when slots are reused', async ({ page }) => {
    await page.addInitScript(() => {
        // Controller objects without `index`: only object identity is stable.
        window.__asFitPads = [{ connected: true, buttons: [{ pressed: true }] }];
        navigator.getGamepads = () => window.__asFitPads;
    });
    await boot(page, SIZES[4]);
    await page.waitForTimeout(120);
    await page.evaluate(() => {
        window.__asFitPads = [{ connected: true, buttons: [{ pressed: true }] }];
    });
    await page.waitForTimeout(120);
    await expect(page.locator('#welcome-modal')).toBeVisible();
    await page.evaluate(() => {
        window.__asFitPads[0].buttons[0].pressed = false;
    });
    await page.waitForTimeout(80);
    await page.evaluate(() => {
        window.__asFitPads[0].buttons[0].pressed = true;
    });
    await expect(page.locator('#welcome-modal')).toBeHidden();
});

test('AS-FIT: a fresh press on the second controller launches', async ({ page }) => {
    await mockGamepad(page, false);
    await boot(page, SIZES[4]);
    await page.evaluate(() => {
        window.__asFitPads.push({ index: 1, connected: true, buttons: [{ pressed: false }] });
    });
    await page.waitForTimeout(80);
    await setPad(page, true, 1);
    await expect(page.locator('#welcome-modal')).toBeHidden();
});

test('AS-FIT: a controller first reported with A held cannot launch or close Help', async ({
    page,
}) => {
    await mockGamepad(page);
    await boot(page, SIZES[4]);
    await page.locator('#welcome-start').click();
    await page.locator('#help-button').click();
    await expect(page.locator('#welcome-start')).toHaveText(/CLOSE HELP/);
    await page.evaluate(() => {
        window.__asFitPads.push({ index: 1, connected: true, buttons: [{ pressed: true }] });
    });
    await page.waitForTimeout(120);
    await expect(page.locator('#welcome-modal')).toBeVisible();
    await setPad(page, false, 1);
    await page.waitForTimeout(80);
    await setPad(page, true, 1);
    await expect(page.locator('#welcome-modal')).toBeHidden();
});

const assertTextFloor = (page) =>
    page.evaluate(() => {
        const modal = document.getElementById('welcome-modal');
        const bad = [];
        for (const el of modal.querySelectorAll('*')) {
            const style = getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') continue;
            if (el.closest('[hidden]')) continue;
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

test('AS-FIT: 12px text floor and 44px launch target in short and tall frames', async ({
    page,
}) => {
    await boot(page, SIZES[0]);
    let tooSmall = await assertTextFloor(page);
    expect(tooSmall, `short-frame text under 12px: ${tooSmall.join('; ')}`).toEqual([]);
    let button = await page.locator('#welcome-start').boundingBox();
    expect(button.height).toBeGreaterThanOrEqual(44);
    let card = await page.locator('[data-charter="standard"]').boundingBox();
    expect(card.height).toBeGreaterThanOrEqual(44);

    await boot(page, { width: 1280, height: 768 });
    tooSmall = await assertTextFloor(page);
    expect(tooSmall, `tall-frame text under 12px: ${tooSmall.join('; ')}`).toEqual([]);
    button = await page.locator('#welcome-start').boundingBox();
    expect(button.height).toBeGreaterThanOrEqual(44);
    card = await page.locator('[data-charter="standard"]').boundingBox();
    expect(card.height).toBeGreaterThanOrEqual(44);
});

const PANEL_CONTROLS = [
    '#onboarding-checklist-summary',
    '#onboarding-dismiss',
    '#btn-plan-from',
    '#btn-buy-depot',
    '#btn-buy-exclusive',
    '#route-from',
    '#route-to',
    '#exclusive-route',
    '#section-actions > summary',
    '#section-routes > summary',
];

// Controls that live outside #ui-panel: the fixed HUD buttons and the
// confirm dialog (built by Notify.js at click time). The 44px floor applies
// to them at every width, not just inside the phone media query.
const HUD_CONTROLS = ['#help-button', '#btn-mute'];

const measureHudControls = (page) =>
    page.evaluate(() => {
        const out = [];
        // Read the size the label is actually painted at: #btn-mute sets
        // font-size: 0 on the element and paints `[SND]` from ::before at
        // --font-xs, so the ::before computed style is the real label size.
        const labelFontSize = (el) => {
            const own = parseFloat(getComputedStyle(el).fontSize);
            if (own > 0) return own;
            return parseFloat(getComputedStyle(el, '::before').fontSize);
        };
        for (const el of document.querySelectorAll('#help-button, #btn-mute')) {
            const style = getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') continue;
            const r = el.getBoundingClientRect();
            const px = labelFontSize(el);
            if (r.height < 44 || r.width < 44 || !(px >= 12)) {
                out.push(
                    `${el.tagName.toLowerCase()}#${el.id}: ${Math.round(r.width)}x${Math.round(r.height)}/${px}px`
                );
            }
        }
        return out;
    });

// Open the confirm dialog through the panel's own New Game button and measure
// its two buttons. The dialog runs a 180ms scale-in animation
// (transform: scale(0.97) -> 1), so wait for the computed transform to settle
// before reading geometry — a mid-animation rect reads ~3% small and would
// pass/fail on the wrong number. On a phone-width frame the collapsed drawer
// sits over #btn-reset-game, so the test expands the drawer first and this
// helper reads the panel's own state rather than relying on click geometry.
const measureConfirmControls = (page) =>
    page.evaluate(async () => {
        const settleAnimations = async (root) => {
            const anims = root.getAnimations?.({ subtree: true }) ?? [];
            await Promise.allSettled(anims.map((a) => a.finished));
        };
        const reset = document.getElementById('btn-reset-game');
        if (!reset) throw new Error('btn-reset-game missing');
        reset.click();
        for (let i = 0; i < 100; i += 1) {
            if (document.getElementById('confirm-ok')) break;
            await new Promise((r) => setTimeout(r, 10));
        }
        const modal = document.getElementById('confirm-modal');
        if (!modal || getComputedStyle(modal).display === 'none') {
            throw new Error('confirm dialog did not open');
        }
        await settleAnimations(modal);
        const out = [];
        for (const el of modal.querySelectorAll('button')) {
            const r = el.getBoundingClientRect();
            if (r.width === 0 && r.height === 0) continue;
            const px = parseFloat(getComputedStyle(el).fontSize);
            if (r.height < 44 || r.width < 44 || px < 12) {
                out.push(
                    `${el.id || el.className}: ${Math.round(r.width)}x${Math.round(r.height)}/${px}px`
                );
            }
        }
        const count = modal.querySelectorAll('button').length;
        document.getElementById('confirm-cancel').click();
        await new Promise((r) => setTimeout(r, 60));
        return { count, out };
    });

// Every interactive control in the panel, not a hand-picked sample: if a new
// control is added without the touch floor the test catches it.
const measurePanelControls = (page) =>
    page.evaluate(() => {
        // Collapsed <details> must not silently exempt a control from the
        // floor: open every section before measuring.
        for (const details of document.querySelectorAll('#ui-panel details')) details.open = true;
        const out = [];
        const els = document.querySelectorAll(
            '#ui-panel button, #ui-panel select, #ui-panel details > summary, #ui-panel .tier-option, #ui-panel .best-trade-plan'
        );
        for (const el of els) {
            const style = getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') continue;
            const r = el.getBoundingClientRect();
            if (r.width === 0 && r.height === 0) continue;
            const px = parseFloat(style.fontSize);
            if (r.height < 44 || px < 12) {
                out.push(
                    `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : '.' + el.className}: ${Math.round(r.height)}px/${px}px`
                );
            }
        }
        return { count: els.length, bad: out };
    });

// Touch frames: emulated phones and short landscape windows. The 1366x768
// desktop frame uses a mouse pointer and keeps its original compact panel —
// but the fixed HUD buttons and the confirm dialog are checked at every size.
for (const viewport of SIZES) {
    test(`AS-FIT: panel controls are 44px at ${viewport.width}x${viewport.height}`, async ({
        page,
    }) => {
        await boot(page, viewport);
        await page.locator('#welcome-start').click();
        if (viewport.width <= 600) {
            await expandDrawerAndSettle(page);
        }
        const hud = await measureHudControls(page);
        expect(
            hud,
            `small HUD controls at ${viewport.width}x${viewport.height}: ${hud.join('; ')}`
        ).toEqual([]);
        const namedHud = await page.evaluate(
            (sels) => sels.filter((sel) => !document.querySelector(sel)),
            HUD_CONTROLS
        );
        expect(namedHud, 'expected HUD controls missing').toEqual([]);
        const confirm = await measureConfirmControls(page);
        expect(confirm.count, 'confirm dialog did not open').toBeGreaterThanOrEqual(2);
        expect(
            confirm.out,
            `small confirm controls at ${viewport.width}x${viewport.height}: ${confirm.out.join('; ')}`
        ).toEqual([]);
        // The 1366x768 desktop frame keeps its original compact panel; the
        // short and phone frames must meet the panel floor as well.
        if (viewport.height <= 700 || viewport.width <= 600) {
            const { count, bad } = await measurePanelControls(page);
            expect(count, 'no panel controls were measured').toBeGreaterThan(5);
            const named = await page.evaluate(
                (sels) => sels.filter((sel) => !document.querySelector(sel)),
                PANEL_CONTROLS
            );
            expect(
                named,
                `expected panel controls missing at ${viewport.width}x${viewport.height}`
            ).toEqual([]);
            expect(
                bad,
                `small panel controls at ${viewport.width}x${viewport.height}: ${bad.join('; ')}`
            ).toEqual([]);
        }
    });
}
