// Gestures.js - DOM-free pointer gesture classification.
// Samples are plain objects: { id, x, y, time, type? }. `x`/`y` are client
// coordinates in CSS pixels and `time` is a monotonically increasing ms value.

export const TAP_SLOP_PX = 8;
export const TAP_MAX_MS = 300;

export function pointerDistance(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
}

export function pointerMidpoint(a, b) {
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

// Classification for a single active pointer from its down sample to its
// latest sample. Returns 'tap' only when both the slop and duration hold.
export function classifySingle(origin, current, now) {
    if (pointerDistance(origin, current) > TAP_SLOP_PX) return 'drag';
    if (now - origin.time > TAP_MAX_MS) return 'drag';
    return 'tap';
}

// Two active pointers always form a pinch. `startDistance` is the distance
// at the moment the second pointer went down; `distance` is the current one.
// A zero start distance is treated as no zoom rather than infinity.
export function pinchZoomRatio(startDistance, distance) {
    if (!(startDistance > 0) || !(distance > 0)) return 1;
    return distance / startDistance;
}

// Classify a whole gesture from pointer samples. `active` is the current
// array of live pointers; `origins` maps id -> down sample; `pinchStart` is
// the distance when the second pointer joined (null before that).
export function classifyGesture(active, origins, pinchStart, now) {
    if (active.length >= 2) {
        const [a, b] = active;
        return {
            kind: 'pinch',
            ratio: pinchZoomRatio(pinchStart, pointerDistance(a, b)),
            focal: pointerMidpoint(a, b),
        };
    }
    if (active.length === 1) {
        const pointer = active[0];
        const origin = origins[pointer.id] || pointer;
        return {
            kind: classifySingle(origin, pointer, now),
            focal: { x: pointer.x, y: pointer.y },
        };
    }
    return { kind: 'none', focal: null };
}
