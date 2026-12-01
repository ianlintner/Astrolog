// DayCache.js - DOM-free memo scoped to a game day.
// The map UI calls bestTradesFrom (a BFS) only on a cache miss: key changes on a
// new selection, day changes on a new day, clear() on a state-changing action.
// Mousemove and the render loop therefore never recompute a trade search.
export class DayCache {
    constructor() {
        this.day = null;
        this.entries = new Map();
    }

    get(day, key, compute) {
        if (day !== this.day) {
            this.entries.clear();
            this.day = day;
        }
        if (!this.entries.has(key)) this.entries.set(key, compute());
        return this.entries.get(key);
    }

    has(day, key) {
        return day === this.day && this.entries.has(key);
    }

    clear() {
        this.day = null;
        this.entries.clear();
    }
}
