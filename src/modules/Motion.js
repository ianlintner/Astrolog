// Motion.js - pure, DOM-free visual interpolation helpers.
//
// All positions here are FRACTIONS along a route's whole path, not simulation
// state. Nothing in this module mutates a vehicle, route or game state.

export const DAY_MS = 5000;

// Fraction of the current 5-second day that has elapsed, clamped to 0..1.
// Out-of-range `now` (before the day starts, or after it ends) is clamped, so
// a stalled tab or a backwards clock cannot make a freighter leave its path.
export function dayProgress(nowMs, dayStartMs, dayMs = DAY_MS) {
    if (!Number.isFinite(nowMs) || !Number.isFinite(dayStartMs) || !(dayMs > 0)) return 0;
    return Math.max(0, Math.min(1, (nowMs - dayStartMs) / dayMs));
}

// Drawn fraction along a trip between day ticks. Simulation `position` is the
// value at the last tick and `perDayDelta` how far the next tick advances it.
//
// Policy at trip completion: CLAMP to the destination (1) rather than wrap to
// 0. Wrapping would make a freighter teleport back to its origin before the
// tick that actually starts the next trip; clamping keeps the visual honest
// and lets the next day's state change snap it back to the start atomically.
// Degenerate (0-length / 1-node) paths report a zero delta from callers, so
// this always returns a finite number in 0..1.
export function visualPosition(position, perDayDelta, progress) {
    const start = Number.isFinite(position) ? position : 0;
    const delta = Number.isFinite(perDayDelta) ? perDayDelta : 0;
    const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
    return Math.max(0, Math.min(1, start + delta * p));
}

// World point at `fraction` along `path` (an array of system ids) using the
// `systems` id-keyed lookup. Matches the previous duplicated Renderer lerp.
// Degenerate paths, missing systems and non-finite fractions fall back to a
// finite {x: 0, y: 0} rather than NaN so canvas draws never break.
export function pointOnPath(path, systems, fraction) {
    if (!Array.isArray(path) || path.length < 2) return { x: 0, y: 0 };
    const f = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
    const segments = path.length - 1;
    const scaled = f * segments;
    const index = Math.min(segments - 1, Math.floor(scaled));
    const t = scaled - index;
    const sys1 = systems?.[path[index]];
    const sys2 = systems?.[path[index + 1]];
    if (!sys1 || !sys2) return { x: 0, y: 0 };
    return {
        x: sys1.x + (sys2.x - sys1.x) * t,
        y: sys1.y + (sys2.y - sys1.y) * t,
    };
}
