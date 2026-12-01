// HoverTooltip.js - DOM-free tooltip content for map hover. Best net/day is
// memoised per day by the caller so mousemove never triggers a BFS.
import { bestTradesFrom } from './Planner.js';

const fmt = (value) =>
    Math.floor(value)
        .toString()
        .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

const escapeHtml = (text) =>
    String(text).replace(
        /[&<>"']/g,
        (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );

export function hoverDetails(ctx, system, day, cache) {
    const depots = ctx.gameState.getDepotCount(system.id);
    const activeRoutes = (ctx.routeManager?.routes ?? []).filter((route) => route.active);
    const slotsUsed = activeRoutes.filter(
        (route) => route.from === system.id || route.to === system.id
    ).length;

    let bestNetPerDay = null;
    if (depots > 0) {
        const trades = cache.get(day, system.id, () =>
            bestTradesFrom(ctx, system.id, { limit: 1 })
        );
        bestNetPerDay = trades[0]?.netPerDay ?? null;
    }

    return {
        name: system.name,
        population: system.population,
        depots,
        warehouses: ctx.gameState.getWarehouseCount(system.id),
        slotsUsed,
        slots: ctx.gameState.getPortSlots(system.id),
        exports: system.exports.map((good) => good.name),
        imports: system.imports.map((good) => good.name),
        bestNetPerDay,
    };
}

export function hoverHtml(details) {
    const best =
        details.bestNetPerDay === null
            ? ''
            : `<br>Best: <span class="${details.bestNetPerDay >= 0 ? 'profit' : 'loss'}">${fmt(
                  details.bestNetPerDay
              )} cr/day</span>`;
    return `<strong>${escapeHtml(details.name)}</strong><br>
        Pop: ${details.population}M<br>
        Depots: ${details.depots}<br>
        Warehouses: ${details.warehouses}<br>
        Port Slots: ${details.slotsUsed} / ${details.slots} in use<br>
        Exports: ${details.exports.map(escapeHtml).join(', ')}<br>
        Imports: ${details.imports.map(escapeHtml).join(', ')}${best}`;
}
