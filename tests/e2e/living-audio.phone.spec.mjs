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
        for (const key of ['AudioContext', 'webkitAudioContext']) {
            const Original = window[key];
            if (!Original) continue;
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
    await freezeClock(page);
    expect(await page.evaluate(() => window.__audioConstructions)).toBe(0);
    const welcome = page.locator('#welcome-modal');
    if (await welcome.isVisible()) await welcome.locator('.start-button').click();
    await expect(welcome).toBeHidden();
    expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
    expect(await page.evaluate(() => window.__audioConstructions)).toBeLessThanOrEqual(1);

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

    await shot(page, 'living-hud-390.png');
    expect(errors, `console errors: ${errors.join('; ')}`).toEqual([]);
});
