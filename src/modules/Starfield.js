// Starfield.js - DOM-free procedural map art data. Layer positions, star tints
// and glow classes are pure values so they can be generated once and tested.
import { Random } from './Random.js';

export const STARFIELD_SEED = 20261201;
export const STARFIELD_TILE = 2048;

const LAYERS = [
    { factor: 0.08, count: 300, minRadius: 0.35, maxRadius: 0.8, alpha: 0.3 },
    { factor: 0.18, count: 200, minRadius: 0.5, maxRadius: 1.1, alpha: 0.45 },
    { factor: 0.34, count: 120, minRadius: 0.7, maxRadius: 1.5, alpha: 0.65 },
];

const TINTS = ['#cfe8ff', '#ffffff', '#ffe9c4', '#d8c8ff'];

// Deep-space gas clouds. Low alpha keeps route colours and star labels legible;
// only three hues are used so the map never reads as a rainbow.
const NEBULA_HUES = [
    { color: '#312a6b', alpha: 0.22 }, // indigo
    { color: '#124b52', alpha: 0.19 }, // teal
    { color: '#6b4522', alpha: 0.13 }, // amber
];
const NEBULA_COUNT = 4;

const STAR_APPEARANCE = {
    '#fff': { radius: 4.2, haloRadius: 15, glowAlpha: 0.55 },
    '#ffa': { radius: 4.6, haloRadius: 18, glowAlpha: 0.6 },
    '#aaf': { radius: 4.0, haloRadius: 16, glowAlpha: 0.5 },
    '#faa': { radius: 4.8, haloRadius: 19, glowAlpha: 0.62 },
    '#faf': { radius: 4.4, haloRadius: 17, glowAlpha: 0.58 },
};

const DEFAULT_APPEARANCE = { radius: 4.3, haloRadius: 15, glowAlpha: 0.5 };

export function wrap(value, size) {
    return ((value % size) + size) % size;
}

export function createStarfield(seed = STARFIELD_SEED, tile = STARFIELD_TILE) {
    const layers = LAYERS.map((layer, index) => {
        const random = new Random((seed + index * 0x9e3779b1) >>> 0);
        const stars = [];
        for (let i = 0; i < layer.count; i++) {
            const alpha = layer.alpha * (0.6 + random.next() * 0.4);
            const color = TINTS[random.int(TINTS.length)];
            stars.push({
                x: random.next() * tile,
                y: random.next() * tile,
                radius: layer.minRadius + random.next() * (layer.maxRadius - layer.minRadius),
                alpha,
                color,
                // Pre-baked tint: the renderer sets fillStyle once per star
                // instead of changing globalAlpha every draw call.
                tint: hexToRgba(color, alpha),
            });
        }
        return { factor: layer.factor, stars };
    });
    return { tile, layers };
}

// Three to four soft clouds, deterministically derived from the world seed.
// Positions and radii are normalised so the same data bakes into any viewport.
export function createNebulae(seed = STARFIELD_SEED) {
    const count = NEBULA_COUNT - ((seed >>> 3) & 1);
    const nebulae = [];
    for (let index = 0; index < count; index++) {
        const random = new Random((seed + 0x5bf03635 + index * 0x9e3779b1) >>> 0);
        const hue = NEBULA_HUES[index % NEBULA_HUES.length];
        nebulae.push({
            x: 0.12 + random.next() * 0.76,
            y: 0.12 + random.next() * 0.76,
            radius: 0.24 + random.next() * 0.2,
            aspect: 0.65 + random.next() * 0.65,
            rotation: random.next() * Math.PI,
            color: hue.color,
            alpha: hue.alpha * (0.85 + random.next() * 0.3),
        });
    }
    return nebulae;
}

// Bake once onto an offscreen canvas; the renderer blits it each frame instead
// of allocating radial gradients per frame. Node has no document: return null.
//
// The renderer wraps this bitmap as a parallax layer, so it must be a seamless
// tile. Every cloud is painted from a periodic array: its own position plus
// the nearest labelled copy on either side (dx, dy in {-1, 0, 1}) only when
// that copy can reach the tile, and only as far as its radius covers. A cloud
// crossing the right edge therefore continues at the left edge with the same
// gradient value at the join, with no fade band.
export function bakeNebulaCanvas(nebulae, width, height) {
    if (typeof document === 'undefined' || !(width > 0) || !(height > 0)) return null;
    const w = Math.max(1, Math.ceil(width));
    const h = Math.max(1, Math.ceil(height));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    // Paint the cloud on a torus: every one-tile copy that can reach the tile.
    // For x in [0, w) the copy at dx = -w, 0 or +w is the only candidate, so
    // each pixel inside a cloud's reach gets exactly ONE gradient sample (no
    // overlap darkening, no alpha pile-up), and the value at x = 0 continues
    // the value at x = w - 1. The result is seamless when blitted 1:1 as a
    // wrapped tile; it is not meant to be resampled to another size.
    for (const cloud of nebulae) {
        const extremes = cloudExtents(cloud, w, h);
        for (const dx of [-w, 0, w]) {
            for (const dy of [-h, 0, h]) {
                const cx = extremes.centerX + dx;
                const cy = extremes.centerY + dy;
                // Copy centre must be within one radius of the tile in the
                // local scaled frame; the axis-aligned reach is conservative.
                if (cx + extremes.halfX < 0 || cx - extremes.halfX > w) continue;
                if (cy + extremes.halfY < 0 || cy - extremes.halfY > h) continue;
                paintCloud(ctx, cx, cy, extremes.radius, cloud);
            }
        }
    }
    return canvas;
}

// Axis-aligned reach of one rotated, scaled cloud so copies are only painted
// when they can overlap the tile.
export function cloudExtents(cloud, width, height) {
    const radius = cloud.radius * Math.min(width, height) * 2;
    const cos = Math.abs(Math.cos(cloud.rotation));
    const sin = Math.abs(Math.sin(cloud.rotation));
    const aspect = cloud.aspect;
    // Exact half-extents of the rotated ellipse (semi-axes `radius` along the
    // local x axis and `radius * aspect` along local y): the support function
    // of an ellipse is sqrt((a cos)^2 + (b sin)^2), not max(...), which would
    // under-estimate reach and cull a wrapped copy that DOES touch the tile.
    return {
        centerX: cloud.x * width,
        centerY: cloud.y * height,
        radius,
        halfX: radius * Math.hypot(cos, aspect * sin),
        halfY: radius * Math.hypot(sin, aspect * cos),
    };
}

function paintCloud(ctx, cx, cy, radius, cloud) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(cloud.rotation);
    ctx.scale(1, cloud.aspect);
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
    gradient.addColorStop(0, hexToRgba(cloud.color, cloud.alpha));
    gradient.addColorStop(0.45, hexToRgba(cloud.color, cloud.alpha * 0.5));
    gradient.addColorStop(1, hexToRgba(cloud.color, 0));
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}

// StarSystem stores a colour but no spectral type. Deriving the glow class from
// that colour keeps the save format untouched while giving each hue a distinct
// size and halo.
export function starAppearanceForColor(color) {
    return STAR_APPEARANCE[String(color ?? '').toLowerCase()] || DEFAULT_APPEARANCE;
}

export function hexToRgba(color, alpha) {
    const raw = String(color ?? '')
        .trim()
        .replace(/^#/, '');
    const hex = raw.length === 3 ? [...raw].map((digit) => digit + digit).join('') : raw;
    const red = parseInt(hex.slice(0, 2), 16);
    const green = parseInt(hex.slice(2, 4), 16);
    const blue = parseInt(hex.slice(4, 6), 16);
    return `rgba(${red},${green},${blue},${alpha})`;
}
