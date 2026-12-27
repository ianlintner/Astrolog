// LabelLayout.js - DOM-free label sizing and overlap decisions for the map.
// The renderer owns the canvas; this module only decides which labels may be
// drawn, so the same rules can be unit-tested without a browser.

export const LABEL_FONT_SIZE = 12;
export const LABEL_MIN_ZOOM = 0.7;

// Courier New is close to 0.62 em per glyph; the padding covers the faint
// backing plate drawn behind each label. Bounding boxes stay deterministic.
export function estimateLabelWidth(text, fontSize = LABEL_FONT_SIZE) {
    return Math.ceil([...String(text)].length * fontSize * 0.62) + 8;
}

// A label is centred above its star; `baselineY` is where its text sits.
export function labelBox(text, centerX, baselineY, fontSize = LABEL_FONT_SIZE) {
    const width = estimateLabelWidth(text, fontSize);
    const height = fontSize + 4;
    return {
        left: centerX - width / 2,
        top: baselineY - height,
        right: centerX + width / 2,
        bottom: baselineY,
    };
}

// Keep a label inside the visible canvas (with a small margin). Renderer
// supplies top/bottom insets so labels clear the HUD buttons and the legend.
export function clampLabelBox(box, width, height, { margin = 4, top = 0, bottom = 0 } = {}) {
    const minLeft = margin;
    const maxRight = Math.max(minLeft, width - margin);
    const minTop = margin + top;
    const maxBottom = Math.max(minTop, height - margin - bottom);
    const boxWidth = box.right - box.left;
    const boxHeight = box.bottom - box.top;
    let left = Math.min(Math.max(box.left, minLeft), Math.max(minLeft, maxRight - boxWidth));
    let topEdge = Math.min(Math.max(box.top, minTop), Math.max(minTop, maxBottom - boxHeight));
    left = Math.max(minLeft, left);
    topEdge = Math.max(minTop, topEdge);
    return {
        left,
        top: topEdge,
        right: left + boxWidth,
        bottom: topEdge + boxHeight,
    };
}

export function boxesOverlap(a, b, padding = 0) {
    return (
        a.left - padding < b.right &&
        a.right + padding > b.left &&
        a.top - padding < b.bottom &&
        a.bottom + padding > b.top
    );
}

export function showLabelsForZoom(zoom) {
    return zoom >= LABEL_MIN_ZOOM;
}

// Candidates are `{ id, text, box, keep }`. Kept labels (selected or player-
// owned systems) always draw and reserve their boxes first; ordinary labels
// are then added when clear, and disappear altogether below the zoom floor.
// `excludedRects` are hard blocks (toasts, HUD): ordinary labels never draw
// inside one, checked against the rects themselves rather than the kept-label
// list so the exclusion still holds when no kept label is nearby.
export function layoutLabels(candidates, { zoom = 1, padding = 2, excludedRects = [] } = {}) {
    const kept = candidates.filter((item) => item.keep);
    const drawn = new Set(kept);
    const placed = kept.map((item) => item.box);

    if (showLabelsForZoom(zoom)) {
        for (const item of candidates) {
            if (item.keep) continue;
            if (excludedRects.some((rect) => boxesOverlap(rect, item.box, padding))) continue;
            if (placed.some((box) => boxesOverlap(box, item.box, padding))) continue;
            placed.push(item.box);
            drawn.add(item);
        }
    }

    return candidates.filter((item) => drawn.has(item));
}
