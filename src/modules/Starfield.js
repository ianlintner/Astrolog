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
