// AS-LIVING:4 - desktop audio/geometry contract at 1280x720 and 750x342.
import { expect, test } from '@playwright/test';
import { freezeClock } from './clock.mjs';
import { shot } from './shots.mjs';

const URL = '/astrolog/?seed=42&test=1';

async function instrument(page) {
    await page.addInitScript(() => {
        window.__audioConstructions = 0;
        window.__audioOscillators = 0;
        for (const key of ['AudioContext', 'webkitAudioContext']) {
            const Original = window[key];
            if (!Original) continue;
            const createOscillator = Original.prototype.createOscillator;
            Original.prototype.createOscillator = function (...args) {
                window.__audioOscillators += 1;
                return createOscillator.apply(this, args);
            };
            const createGain = Original.prototype.createGain;
            Original.prototype.createGain = function (...args) {
                const gain = createGain.apply(this, args);
                // Audio.js's first gain is the shared SFX/SND master.
                if (!window.__audioMaster) window.__audioMaster = gain;
                return gain;
            };
            window[key] = class extends Original {
                constructor(...args) {
                    super(...args);
                    window.__audioConstructions += 1;
                    window.__audioCtx = this;
                }
            };
        }
    });
}

async function boot(page, width, height) {
    await instrument(page);
    await page.setViewportSize({ width, height });
    await page.clock.install();
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await freezeClock(page);
}

async function dismissWelcome(page) {
    const welcome = page.locator('#welcome-modal');
    if (await welcome.isVisible()) await welcome.locator('.start-button').click();
    await expect(welcome).toBeHidden();
}

// The same geometry probe is used in both toggle states so a label-width
// change in [M--] cannot slip through.
const geometryProbe = (page) =>
    page.evaluate(async () => {
        const { toast } = await import('/astrolog/src/modules/Notify.js');
        for (const node of document.querySelectorAll('#toasts .toast')) node.remove();
        toast('Rival contest: lane under pressure', 'info', 9000);
        toast('Galactic Dispatch: storm warning', 'warning', 9000);

        const game = window.__astrolog;
        const renderer = game.renderer;
        const canvasRect = renderer.canvas.getBoundingClientRect();
        const rect = (node) => {
            const r = node.getBoundingClientRect();
            return {
                left: r.left,
                top: r.top,
                right: r.right,
                bottom: r.bottom,
                width: r.width,
                height: r.height,
            };
        };
        const controls = [...document.querySelectorAll('#map-controls button')].map((node) => ({
            id: node.id,
            ...rect(node),
        }));
        const hintBox = renderer.instructionHintBox(renderer.ctx);
        const hint = {
            left: canvasRect.left + hintBox.left,
            top: canvasRect.top + hintBox.top,
            right: canvasRect.left + hintBox.right,
            bottom: canvasRect.top + hintBox.bottom,
        };
        const toasts = [...document.querySelectorAll('#toasts .toast:not(.toast-leaving)')].map(
            rect
        );

        const plates = [];
        const ctx = renderer.ctx;
        const original = ctx.fillRect.bind(ctx);
        ctx.fillRect = (x, y, w, h) => {
            if (String(ctx.fillStyle).replace(/\s/g, '') === 'rgba(3,8,12,0.72)') {
                plates.push({
                    left: canvasRect.left + x,
                    top: canvasRect.top + y,
                    right: canvasRect.left + x + w,
                    bottom: canvasRect.top + y + h,
                });
            }
            original(x, y, w, h);
        };
        try {
            renderer.render();
            renderer.renderLabels(ctx);
        } finally {
            ctx.fillRect = original;
        }

        const hit = (a, b) =>
            a.left < b.right - 0.5 &&
            a.right > b.left + 0.5 &&
            a.top < b.bottom - 0.5 &&
            a.bottom > b.top + 0.5;
        const collisions = [];
        const others = [hint, ...toasts, ...plates];
        for (const button of controls) {
            for (const [index, other] of others.entries()) {
                if (hit(button, other))
                    collisions.push(
                        `${button.id} vs ${index < 1 ? 'hint' : index < 1 + toasts.length ? 'toast' : 'label'}`
                    );
            }
        }
        // Toasts must also stay clear of the hint bar and every star-label
        // plate; AS-LIVING:3's clamp is what guarantees this.
        for (const [ti, toastRect] of toasts.entries()) {
            if (hit(toastRect, hint)) collisions.push(`toast${ti} vs hint`);
            for (const [li, plate] of plates.entries()) {
                if (hit(toastRect, plate)) collisions.push(`toast${ti} vs label${li}`);
            }
        }
        return {
            controls,
            hint,
            toasts,
            labels: plates.length,
            collisions,
            musicPressed: document.getElementById('btn-music').getAttribute('aria-pressed'),
            musicKey: localStorage.getItem('astrolog-music-muted'),
            masterKey: localStorage.getItem('astrolog-muted'),
        };
    });

function expectCleanGeometry(geometry, label, width) {
    expect(geometry.controls, `${label}: three controls`).toHaveLength(3);
    expect(geometry.toasts.length, `${label}: live toasts`).toBeGreaterThan(0);
    expect(geometry.labels, `${label}: drawn star labels`).toBeGreaterThan(0);
    expect(geometry.collisions, `${label}: ${geometry.collisions.join('; ')}`).toEqual([]);
    for (const control of geometry.controls) {
        expect(control.width, `${control.id} width`).toBeGreaterThanOrEqual(44);
        expect(control.height, `${control.id} height`).toBeGreaterThanOrEqual(44);
        expect(control.left, `${control.id} left`).toBeGreaterThanOrEqual(-0.5);
        expect(control.right, `${control.id} right`).toBeLessThanOrEqual(width + 0.5);
    }
}

for (const [width, height] of [
    [1280, 720],
    [750, 342],
]) {
    test(`AS-LIVING audio/geometry: ${width}x${height} lazy context, toggles and zero overlap`, async ({
        page,
    }) => {
        const errors = [];
        page.on('console', (msg) => {
            if (msg.type() === 'error') errors.push(msg.text());
        });
        page.on('pageerror', (error) => errors.push(error.message));
        await boot(page, width, height);
        expect(await page.evaluate(() => window.__audioConstructions)).toBe(0);
        await dismissWelcome(page);
        expect(await page.evaluate(() => window.__audioConstructions)).toBeLessThanOrEqual(1);

        const music = page.locator('#btn-music');
        const sound = page.locator('#btn-mute');
        await expect(music).toHaveAttribute('aria-pressed', 'false');
        const before = await music.boundingBox();
        await music.click();
        await expect(music).toHaveAttribute('aria-pressed', 'true');
        await expect
            .poll(() =>
                page.evaluate(
                    () => getComputedStyle(document.getElementById('btn-music'), '::before').content
                )
            )
            .toContain('[M--]');
        const after = await music.boundingBox();
        expect(Math.abs(before.width - after.width)).toBeLessThan(0.01);
        expect(Math.abs(before.x - after.x)).toBeLessThan(0.01);
        expect(await page.evaluate(() => localStorage.getItem('astrolog-music-muted'))).toBe('1');

        const muted = await geometryProbe(page);
        expectCleanGeometry(muted, `${width}x${height} [M--]`, width);
        expect(muted.musicPressed).toBe('true');
        expect(muted.musicKey).toBe('1');

        await music.click();
        await expect(music).toHaveAttribute('aria-pressed', 'false');
        const unmuted = await geometryProbe(page);
        expectCleanGeometry(unmuted, `${width}x${height} [MUS]`, width);
        expect(unmuted.musicKey).toBe('0');
        // The unmuted music toggle itself never changes any control's box.
        for (const [index, box] of muted.controls.entries()) {
            const other = unmuted.controls[index];
            for (const key of ['left', 'top', 'right', 'bottom']) {
                expect(Math.abs(box[key] - other[key]), `${box.id}.${key}`).toBeLessThan(0.01);
            }
        }

        // Screenshot while the live toasts are still present and the map has
        // just been painted - the reload check below clears the toast band.
        if (width === 1280) await shot(page, 'living-hud-1280.png');

        // Master [SND] mutes everything: no SFX or music oscillators may start
        // AND the shared master gain drops to 0 so an in-flight cue is cut.
        await sound.click();
        await expect(sound).toHaveAttribute('aria-pressed', 'true');
        await expect.poll(() => page.evaluate(() => window.__audioMaster?.gain.value)).toBe(0);
        const oscillators = await page.evaluate(() => {
            window.__audioOscillators = 0;
            const game = window.__astrolog;
            game.audio.play('delivery');
            game.audio.play('dispatch');
            game.audio.play('rival');
            return window.__audioOscillators;
        });
        expect(oscillators).toBe(0);
        await sound.click();
        await expect(sound).toHaveAttribute('aria-pressed', 'false');
        await expect
            .poll(() => page.evaluate(() => window.__audioMaster?.gain.value))
            .toBeGreaterThan(0);
        // SFX audible again through the restored master gain.
        expect(
            await page.evaluate(() => {
                const before = window.__audioOscillators;
                window.__astrolog.audio.play('dispatch');
                return window.__audioOscillators - before;
            }),
            'unmuting [SND] restores SFX output'
        ).toBeGreaterThan(0);

        // Music mute survives a reload without changing master mute.
        await music.click();
        await expect(music).toHaveAttribute('aria-pressed', 'true');
        await page.reload();
        await page.waitForFunction(
            () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
        );
        await expect(music).toHaveAttribute('aria-pressed', 'true');
        expect(await page.evaluate(() => localStorage.getItem('astrolog-music-muted'))).toBe('1');
        expect(await page.evaluate(() => localStorage.getItem('astrolog-muted'))).toBe('0');
        // A persisted [MUS] mute leaves the first gesture silent for the
        // soundtrack (no music graph), and clicking [MUS] to unmute must
        // actually start it: the old bug flipped the UI and the saved
        // preference without ever building the synth graph.
        const welcome = page.locator('#welcome-modal');
        if (await welcome.isVisible()) await welcome.locator('.start-button').click();
        await expect(welcome).toBeHidden();
        // Reload dropped the tested context: the next gesture must unlock a
        // fresh single context (music still muted, so no music graph yet).
        await page.evaluate(() => {
            window.__audioOscillators = 0;
        });
        const canvasBox = await page.locator('#gameCanvas').boundingBox();
        await page.mouse.click(
            canvasBox.x + canvasBox.width / 2,
            canvasBox.y + canvasBox.height / 2
        );
        await expect
            .poll(() => page.evaluate(() => window.__audioCtx?.state ?? null))
            .toBe('running');
        expect(
            await page.evaluate(() => window.__audioOscillators),
            'persisted [MUS] keeps the soundtrack silent until unmuted'
        ).toBe(0);
        await music.click();
        await expect(music).toHaveAttribute('aria-pressed', 'false');
        await expect.poll(() => page.evaluate(() => window.__audioOscillators)).toBeGreaterThan(0);
        expect(await page.evaluate(() => localStorage.getItem('astrolog-music-muted'))).toBe('0');

        expect(errors, `console errors: ${errors.join('; ')}`).toEqual([]);
    });
}

// The dispatch chime must survive the boot path: a dispatch restored from a
// save opens its modal at page load, before any gesture could create the
// AudioContext, so the cue is recorded as pending and replayed as soon as the
// first real gesture makes the shared context audible.
test('AS-LIVING: a restored dispatch plays its chime after the first gesture', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await boot(page, 1280, 720);
    await dismissWelcome(page);
    // Stage a fresh dispatch through the real day loop and save it.
    const fired = await page.evaluate(() => {
        const game = window.__astrolog;
        game.gameState.credits = 250000;
        game.eventManager.nextEventDay = game.gameState.day;
        const event = game.eventManager.triggerEvent(game);
        game.uiManager.updateAll();
        game.saveGame();
        return { id: event?.id ?? null };
    });
    expect(fired.id).not.toBeNull();
    await expect(page.locator('#event-modal')).toBeVisible();

    await page.reload();
    await page.waitForFunction(
        (id) => window.__astrolog?.eventManager?.pendingEvent?.id === id,
        fired.id
    );
    await freezeClock(page);
    await expect(page.locator('#event-modal')).toBeVisible();
    expect(await page.evaluate(() => window.__audioConstructions)).toBe(0);

    // Record the cue names the audio controller is asked for.
    await page.evaluate(() => {
        window.__cueNames = [];
        const audio = window.__astrolog.audio;
        const play = audio.play.bind(audio);
        audio.play = (name) => {
            window.__cueNames.push(name);
            return play(name);
        };
    });
    // One real gesture (the enabled free choice B) unlocks the context, and
    // the pending chime must land in the same state change.
    await page.locator('[data-event-choice="B"]').click();
    await expect.poll(() => page.evaluate(() => window.__audioCtx?.state ?? null)).toBe('running');
    await expect.poll(() => page.evaluate(() => window.__cueNames)).toContain('dispatch');
    expect(errors, `page errors: ${errors.join('; ')}`).toEqual([]);
});

// Only a lane contest gets the rival cue: an ordinary expansion alert must not
// play it, and several contest notices in one day still produce one cue.
test('AS-LIVING: the rival cue fires for a contest notice, never for expansion alone', async ({
    page,
}) => {
    await boot(page, 1280, 720);
    await dismissWelcome(page);
    // The welcome tap unlocked audio; make sure the shared context is running
    // and record play() names from here on.
    await expect.poll(() => page.evaluate(() => window.__audioCtx?.state ?? null)).toBe('running');
    await page.evaluate(() => {
        window.__cueNames = [];
        const audio = window.__astrolog.audio;
        const play = audio.play.bind(audio);
        audio.play = (name) => {
            window.__cueNames.push(name);
            return play(name);
        };
    });
    const expansionOnly = await page.evaluate(() => {
        const game = window.__astrolog;
        const manager = game.aiCompetitorManager;
        for (const ai of manager.getAllAIPlayers()) ai.lastAlertDay = null;
        window.__cueNames.length = 0;
        manager.queueAlert(
            manager.getAllAIPlayers()[0],
            'Rival opened a hub',
            game.gameState.day,
            'expansion'
        );
        game.advanceDay();
        return window.__cueNames.slice();
    });
    expect(expansionOnly, 'an expansion-only day plays no rival cue').not.toContain('rival');

    const contest = await page.evaluate(() => {
        const game = window.__astrolog;
        const manager = game.aiCompetitorManager;
        const rivals = manager.getAllAIPlayers();
        for (const ai of rivals) ai.lastAlertDay = null;
        window.__cueNames.length = 0;
        manager.queueAlert(rivals[0], 'Rival contests a lane', game.gameState.day, 'contest');
        manager.queueAlert(
            rivals[1],
            'Second rival contests a lane',
            game.gameState.day,
            'contest'
        );
        game.advanceDay();
        return window.__cueNames.slice();
    });
    expect(
        contest.filter((name) => name === 'rival'),
        'one cue for the day'
    ).toHaveLength(1);
});

// The paused charter result must hear calm, not the urgent day that ended it.
test('AS-LIVING: the mood relaxes to calm when the charter ends on its deadline', async ({
    page,
}) => {
    await boot(page, 1280, 720);
    await dismissWelcome(page);
    const moods = await page.evaluate(() => {
        const game = window.__astrolog;
        game.eventManager.activeModifiers = [];
        const out = {};
        // Put the charter at its deadline with the target unmet, then run the
        // real day advance that triggers the loss.
        game.charter.status = 'running';
        game.gameState.day = game.charter.days;
        game.gameState.credits = 0;
        game.eventManager.nextEventDay = 99999;
        game.syncMusicMood();
        out.beforeEnd = game.ambientMusic.getMood();
        game.charter.status = 'running';
        game.gameState.day = game.charter.days + 1;
        game.advanceDay();
        out.afterEnd = game.ambientMusic.getMood();
        out.charterRunning = game.charter.isRunning;
        return out;
    });
    expect(moods.afterEnd, 'urgent deadline mood settles once the charter is over').toBe('calm');
    expect(moods.charterRunning).toBe(false);
});

// The hint must stay present and clear of the HUD row across the narrow
// desktop range, including the 620px breakpoint band where the short label is
// chosen by width rather than by touch capability. When a squeezed frame
// leaves no room at all, the hint is dropped rather than drawn under the
// controls; every drawn hint must keep >= 50px of clearance in both states.
test('AS-LIVING: the hint stays visible and clear of the controls in the narrow desktop band', async ({
    page,
}) => {
    const measure = () =>
        page.evaluate(() => {
            const game = window.__astrolog;
            const renderer = game.renderer;
            const canvasRect = renderer.canvas.getBoundingClientRect();
            const box = renderer.instructionHintBox(renderer.ctx);
            const controlsLeft = Math.min(
                ...[...document.querySelectorAll('#map-controls button')].map(
                    (b) => b.getBoundingClientRect().left
                )
            );
            return {
                text: box.text,
                clearance: controlsLeft - (canvasRect.left + box.right),
            };
        });
    await boot(page, 750, 720);
    await dismissWelcome(page);
    const music = page.locator('#btn-music');
    await expect(music).toHaveAttribute('aria-pressed', 'false');
    for (const width of [620, 650, 700, 750, 900, 1024]) {
        await page.setViewportSize({ width, height: 720 });
        // The installed fake clock freezes rAF/timer-driven polling, so size
        // the canvas synchronously instead of waiting on the resize event.
        await page.evaluate(() => window.__astrolog.resizeCanvas());
        for (const state of ['[MUS]', '[M--]']) {
            const geometry = await measure();
            if (geometry.text) {
                expect(geometry.text, `hint text at ${width} ${state}`).toMatch(/pan|zoom|click/i);
                expect(
                    geometry.clearance,
                    `hint clearance at ${width} ${state}`
                ).toBeGreaterThanOrEqual(50);
            } else if ([750, 900, 1024].includes(width)) {
                throw new Error(`hint missing at ${width} ${state}`);
            }
            await music.click();
            await expect(music).toHaveAttribute(
                'aria-pressed',
                state === '[MUS]' ? 'true' : 'false'
            );
        }
    }
});
