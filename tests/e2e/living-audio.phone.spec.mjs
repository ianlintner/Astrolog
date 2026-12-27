// AS-LIVING:4 - phone (390x844) HUD touch targets, audio toggle geometry and
// toast/label separation in both [MUS] and [M--] states.
import { expect, test } from '@playwright/test';
import { freezeClock } from './clock.mjs';
import { shot } from './shots.mjs';

const URL = '/astrolog/?seed=42&test=1';

const geometryProbe = (page) =>
    page.evaluate(async () => {
        const { toast } = await import('/astrolog/src/modules/Notify.js');
        for (const node of document.querySelectorAll('#toasts .toast')) node.remove();
        toast('Rival expanded into a new lane', 'info', 9000);
        toast('Storm warning near the hub', 'error', 9000);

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
            text: hintBox.text,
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
                if (hit(button, other)) {
                    collisions.push(
                        `${button.id} vs ${
                            index === 0 ? 'hint' : index <= toasts.length ? 'toast' : 'label'
                        }`
                    );
                }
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
            toastTop: Math.min(...toasts.map((t) => t.top)),
        };
    });

function expectCleanGeometry(g, label) {
    expect(g.controls, `${label}: three controls`).toHaveLength(3);
    expect(g.toasts.length, `${label}: live toasts`).toBeGreaterThan(0);
    expect(g.labels, `${label}: drawn star labels`).toBeGreaterThan(0);
    expect(g.collisions, `${label}: ${g.collisions.join('; ')}`).toEqual([]);
    expect(g.hint.text, `${label}: short phone hint`).toMatch(/pan|pinch|tap/i);
    expect(g.hint.text.split('|').length).toBeLessThanOrEqual(2);
    for (const control of g.controls) {
        expect(control.width, `${control.id} width`).toBeGreaterThanOrEqual(44);
        expect(control.height, `${control.id} height`).toBeGreaterThanOrEqual(44);
        expect(control.left, `${control.id} left`).toBeGreaterThanOrEqual(-0.5);
        expect(control.top, `${control.id} top`).toBeGreaterThanOrEqual(-0.5);
        expect(control.right, `${control.id} right`).toBeLessThanOrEqual(390.5);
        expect(control.bottom, `${control.id} bottom`).toBeLessThanOrEqual(844.5);
    }
}

test('AS-LIVING phone: 44px HUD targets and zero overlap in both music states', async ({
    page,
}) => {
    const errors = [];
    page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => {
        window.__audioConstructions = 0;
        window.__oscillators = 0;
        for (const key of ['AudioContext', 'webkitAudioContext']) {
            const Original = window[key];
            if (!Original) continue;
            const createOscillator = Original.prototype.createOscillator;
            Original.prototype.createOscillator = function (...args) {
                window.__oscillators += 1;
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
    await page.clock.install();
    await page.goto(URL);
    await page.waitForFunction(
        () => window.__astrolog?.starSystemManager?.starSystems?.length === 100
    );
    await freezeClock(page);
    expect(await page.evaluate(() => window.__audioConstructions)).toBe(0);
    expect(await page.evaluate(() => window.__audioCtx?.state ?? null)).toBe(null);
    // A real touch (CDP, so pointerdown/pointerup/touchend/click all fire as
    // the browser receives them from a finger) must unlock the single shared
    // context: the old one-shot pointerdown handler created it but left it
    // suspended because a touch grants user activation on pointerup, not down.
    const cdp = await page.context().newCDPSession(page);
    const tap = async (x, y) => {
        await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchStart',
            touchPoints: [{ x, y, id: 1 }],
        });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const welcome = page.locator('#welcome-modal');
    if (await welcome.isVisible()) {
        const startBox = await welcome.locator('.start-button').boundingBox();
        await tap(startBox.x + startBox.width / 2, startBox.y + startBox.height / 2);
    }
    await expect(welcome).toBeHidden();
    await expect.poll(() => page.evaluate(() => window.__audioCtx?.state ?? null)).toBe('running');
    expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
    expect(await page.evaluate(() => window.__audioConstructions)).toBeLessThanOrEqual(1);
    expect(
        await page.evaluate(() => window.__astrolog.audio.isRunning()),
        'the first touch leaves the shared context producing sound'
    ).toBe(true);

    const music = page.locator('#btn-music');
    const unmuted = await geometryProbe(page);
    expectCleanGeometry(unmuted, '[MUS]');
    expect(unmuted.musicPressed).toBe('false');
    expect(unmuted.toastTop, 'phone toast band at top: 60px').toBeGreaterThanOrEqual(58);

    const before = await music.boundingBox();
    await music.click();
    await expect(music).toHaveAttribute('aria-pressed', 'true');
    // The visible glyph is drawn by ::before; textContent still holds the
    // original accessible label, so assert the actual rendered state.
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

    const muted = await geometryProbe(page);
    expectCleanGeometry(muted, '[M--]');
    expect(muted.musicPressed).toBe('true');
    for (const [index, box] of unmuted.controls.entries()) {
        const other = muted.controls[index];
        for (const key of ['left', 'top', 'right', 'bottom']) {
            expect(Math.abs(box[key] - other[key]), `${box.id}.${key}`).toBeLessThan(0.01);
        }
    }

    // Live output follows the toggles, not just the UI. [MUS] silences only the
    // soundtrack (SFX still start oscillators); [SND] silences both and pulls
    // the shared master gain to 0 so an in-flight SFX is cut too.
    const output = await page.evaluate(() => {
        const { audio } = window.__astrolog;
        const master = window.__audioMaster;
        const before = window.__oscillators;
        audio.play('delivery');
        const sfxWhileMusicMuted = window.__oscillators - before;
        return {
            sfxWhileMusicMuted,
            masterBefore: master?.gain.value,
            ctxState: window.__audioCtx?.state,
            hasMaster: !!master,
        };
    });
    expect(output.ctxState).toBe('running');
    expect(output.sfxWhileMusicMuted, '[MUS] mute leaves SFX audible').toBeGreaterThan(0);
    expect(output.hasMaster, 'shared SFX master gain exists').toBe(true);
    expect(output.masterBefore).toBeGreaterThan(0);

    const sound = page.locator('#btn-mute');
    await sound.click();
    await expect(sound).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => page.evaluate(() => window.__audioMaster?.gain.value)).toBe(0);
    const whileSoundMuted = await page.evaluate(() => {
        const before = window.__oscillators;
        window.__astrolog.audio.play('delivery');
        return window.__oscillators - before;
    });
    expect(whileSoundMuted, '[SND] blocks new SFX').toBe(0);
    await sound.click();
    await expect(sound).toHaveAttribute('aria-pressed', 'false');
    await expect
        .poll(() => page.evaluate(() => window.__audioMaster?.gain.value))
        .toBeGreaterThan(0);
    // Restore the soundtrack state before the screenshot: the music toggle is
    // what the capture documents.
    await music.click();
    await expect(music).toHaveAttribute('aria-pressed', 'false');
    await expect
        .poll(() =>
            page.evaluate(
                () => getComputedStyle(document.getElementById('btn-music'), '::before').content
            )
        )
        .toContain('[MUS]');

    await shot(page, 'living-hud-390.png');
    expect(errors, `console errors: ${errors.join('; ')}`).toEqual([]);
});
