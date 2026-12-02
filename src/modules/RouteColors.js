// RouteColors.js - DOM-free palette for player cargo lanes and rival lanes.
// Colours are deliberately fixed per good id so a lane reads the same across
// sessions, seeds and screenshots. Nothing here touches the DOM or a canvas.

export const GOOD_ROUTE_PALETTE = {
    electronics: { color: '#4fc3f7', label: 'Electronics' },
    minerals: { color: '#ffb74d', label: 'Minerals' },
    food: { color: '#81c784', label: 'Food' },
    medicine: { color: '#ce93d8', label: 'Medicine' },
    machinery: { color: '#f06292', label: 'Machinery' },
    luxury: { color: '#ffd54f', label: 'Luxury Goods' },
};

const PALETTE_COLORS = Object.values(GOOD_ROUTE_PALETTE).map((entry) => entry.color);

const AI_STYLES = [
    { color: '#ff9800', dash: [5, 5] },
    { color: '#e040fb', dash: [9, 4] },
    { color: '#40c4ff', dash: [2, 4] },
    { color: '#ff5252', dash: [12, 3, 2, 3] },
];

// FNV-1a: a saved good id outside the shipped set still gets a stable colour.
function hashString(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}

export function routeColorForGood(goodId) {
    const known = GOOD_ROUTE_PALETTE[goodId];
    if (known) return known.color;
    const key = String(goodId ?? '');
    return PALETTE_COLORS[hashString(key) % PALETTE_COLORS.length];
}

// Compact legend data for the goods actually in use. Known goods keep palette
// order; unknown ids follow in first-seen order so the swatch is never a mystery.
export function routeLegend(goodIds) {
    const requested = [...new Set((goodIds || []).map((id) => String(id)))];
    const known = Object.entries(GOOD_ROUTE_PALETTE)
        .filter(([id]) => requested.includes(id))
        .map(([id, entry]) => ({ goodId: id, label: entry.label, color: entry.color }));
    const unknown = requested
        .filter((id) => !GOOD_ROUTE_PALETTE[id])
        .map((id) => ({ goodId: id, label: id, color: routeColorForGood(id) }));
    return [...known, ...unknown];
}

export function aiRouteStyle(aiIndex) {
    return AI_STYLES[Math.abs(Math.trunc(aiIndex)) % AI_STYLES.length];
}
