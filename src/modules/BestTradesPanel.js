// BestTradesPanel.js - "Best trades from here" under the selected-system details.
// The BFS lives in Planner.bestTradesFrom; this module only renders rows and
// delegates searching to a DayCache so selection/day changes are the only misses.
import { bestTradesFrom, depotsMissing } from './Planner.js';
import { BALANCE } from './balance.js';
import { availableTierIds, getTier } from './VehicleTiers.js';

const fmt = (value) =>
    Math.floor(value)
        .toString()
        .replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');

// Legacy view-model fixtures predate the prospective fields; keep their exact
// text so callers that only supply netPerDay still render the classic label.
const fmtLegacy = (value) =>
    Math.floor(value)
        .toString()
        .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

const escapeHtml = (text) =>
    String(text).replace(
        /[&<>"']/g,
        (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );

// Depot stars a trade row still needs. The row lives under the selected star
// (its origin), so the destination is the only star left to look up.
function depotIdsFor(ctx, trade) {
    if (!trade) return [];
    const from = ctx.starSystemManager?.getSystem?.(trade.from);
    const to = ctx.starSystemManager?.getSystem?.(trade.to);
    if (!from || !to) return [];
    return depotsMissing(ctx, from, to).map((system) => system.id);
}

// Fallback for callers that do not wire a depot purchase (unit tests, fixtures):
// spend and build the depot here, exactly as the Buy Depot button does.
function defaultBuyDepot(ctx) {
    return (systemIds, toId) => {
        if (!hasGameState(ctx)) return;
        const { gameState } = ctx;
        for (const id of systemIds ?? (toId === undefined ? [] : [toId])) {
            if (gameState.getDepotCount(id) > 0) continue;
            if (!gameState.spend(BALANCE.depotCost)) return;
            gameState.addDepot(id);
        }
    };
}
// Only a gameState with getDepotCount is a real game state; otherwise a row's
// depot click has nowhere to spend, so the fallback does nothing.
const hasGameState = (ctx) => typeof ctx?.gameState?.getDepotCount === 'function';

// The cheapest tier the shop lists right now (offer included while it lasts):
// the one purchase a trade row's next step has to be affordable alongside.
function defaultCheapestTier() {
    const tiers = availableTierIds(Infinity, BALANCE.defaultCharter)
        .map((id) => getTier(id))
        .sort((a, b) => a.cost - b.cost);
    return tiers[0] ?? null;
}

// DOM-free view model: one Planner trade -> one row.
export function bestTradeRow(trade) {
    const depotOutlay =
        trade.depotsNeeded === undefined
            ? undefined
            : trade.depotsNeeded * (trade.depotCost ?? BALANCE.depotCost);
    return {
        toId: trade.to,
        toName: trade.toName,
        goodName: trade.goodName,
        netPerDay: trade.netPerDay,
        ...(trade.deltaNetPerDay === undefined ? {} : { deltaNetPerDay: trade.deltaNetPerDay }),
        ...(trade.saturation === undefined ? {} : { saturation: trade.saturation }),
        hops: trade.hops,
        ok: trade.ok,
        reason: trade.reason,
        ...(trade.depotsNeeded === undefined
            ? {}
            : { depotsNeeded: trade.depotsNeeded, depotOutlay }),
        ...(trade.setup
            ? {
                  setup: {
                      ...trade.setup,
                      // Older callers omit the flag; a setup naming a tier
                      // means the row counts on a freighter purchase.
                      needsFreighter: trade.setup.needsFreighter ?? Boolean(trade.setup.tierLabel),
                  },
              }
            : {}),
    };
}

export function bestTradesHtml(rows) {
    if (rows.length === 0) {
        return '<p class="best-trades-empty">No profitable trades reachable from here</p>';
    }
    const body = rows
        .map((row) => {
            const legacy = row.deltaNetPerDay === undefined;
            const money = legacy ? fmtLegacy : fmt;
            const summary = legacy
                ? `&rarr; <strong>${escapeHtml(row.toName)}</strong> · ${escapeHtml(
                      row.goodName
                  )} · <span class="${
                      row.netPerDay >= 0 ? 'profit' : 'loss'
                  }">${money(row.netPerDay)} cr/day</span> · ${row.hops} hop${
                      row.hops === 1 ? '' : 's'
                  }`
                : `&rarr; <strong>${escapeHtml(row.toName)}</strong> · ${escapeHtml(
                      row.goodName
                  )} · <span class="${
                      row.deltaNetPerDay >= 0 ? 'profit' : 'loss'
                  }" title="Prospective daily net change if this route is created">${money(
                      row.deltaNetPerDay
                  )}Δ</span> · <span class="best-trade-net-after" title="This route's net per day after saturation">${money(
                      row.netPerDay
                  )} net</span> · ${row.hops} hop${row.hops === 1 ? '' : 's'}`;
            const saturation =
                row.saturation > 0
                    ? ` <span class="best-trade-saturation" title="Adding this route saturates your existing routes, eroding their income">⚠ sat -${fmt(
                          row.saturation
                      )} cr/day</span>`
                    : '';
            const hint = row.depotsNeeded > 0 ? ` (${fmt(row.depotOutlay)} cr depots)` : '';
            // A row whose only blocker is an affordable depot is not dead: its
            // next step is that depot purchase. One button, not two: the row
            // shares the 3-line fold budget with every other row, and a second
            // button on the same line wraps the row to a 4th line (seed 1 and
            // 8 on 1280x720), which pushes #btn-plan-from below the fold. The
            // click buys the depot through the same data-buy-depot-for path
            // the row already had; data-plan-to stays on it so the row keeps
            // naming its destination star like any other row's Plan button.
            const ready = row.ok || Boolean(row.setup);
            // The tooltip differs by setup case: with a freighter already idle
            // the depot is the whole step, and without one the shop tier is
            // named alongside it.
            const setupTitle = row.setup?.needsFreighter
                ? `Buy the depot this trade needs, ${fmt(
                      row.setup.depotOutlay
                  )} cr, then pick ${escapeHtml(
                      row.setup.tierLabel
                  )} in the shop (${fmt(row.setup.tierCost)} cr) and Buy.`
                : `Buy the depot this trade needs, ${fmt(
                      row.setup?.depotOutlay
                  )} cr. Your idle freighter is ready to fly it.`;
            const setupButton =
                !row.ok && row.setup
                    ? ` <button type="button" class="best-trade-setup" data-buy-depot-for="${
                          row.toId
                      }" data-plan-to="${row.toId}" title="${setupTitle}">Buy depot <span class="best-trade-depot-cost">${fmt(
                          row.setup.depotOutlay
                      )} cr</span></button>`
                    : '';
            const reason = row.ok
                ? ''
                : ` <span class="best-trade-reason">${escapeHtml(row.reason ?? 'Unavailable')}${
                      row.setup ? '' : hint
                  }</span>`;
            const button =
                setupButton ||
                `<button type="button" data-plan-to="${row.toId}" ${
                    ready ? '' : 'disabled'
                }>Plan</button>`;
            return `<div class="best-trade-row${ready ? '' : ' blocked'}">${summary}${saturation}${reason}${button}</div>`;
        })
        .join('');
    return `<h3>Best trades from here</h3>${body}`;
}

export class BestTradesPanel {
    // ctx is the shared Planner context; dayCache is a DayCache instance;
    // getSelected() returns the selected system; openPlan(toId) opens the preview;
    // buyDepot(systemIds) buys the depots a trade row needs (default: the one
    // destination star); cheapestTier() returns the cheapest tier the shop offers
    // right now, so a row can tell the player how to reach an affordable lane.
    constructor({ ctx, dayCache, getSelected, openPlan, buyDepot, cheapestTier }) {
        this.ctx = ctx;
        this.dayCache = dayCache;
        this.getSelected = getSelected;
        this.openPlan = openPlan;
        this.buyDepot = buyDepot ?? defaultBuyDepot(ctx);
        this.cheapestTier = cheapestTier ?? defaultCheapestTier;
        this.container = document.getElementById('best-trades');
        this.lastHtml = null;

        this.container?.addEventListener('click', (event) => {
            const depotButton = event.target.closest('[data-buy-depot-for]');
            if (depotButton && !depotButton.disabled) {
                const toId = parseInt(depotButton.dataset.buyDepotFor, 10);
                const trade = this.rows().find((row) => row.to === toId);
                this.buyDepot(depotIdsFor(this.ctx, trade), toId);
                return;
            }
            const button = event.target.closest('[data-plan-to]');
            if (!button || button.disabled) return;
            this.openPlan(parseInt(button.dataset.planTo, 10));
        });
    }

    rows() {
        const selected = this.getSelected?.();
        if (!selected) return [];
        const credits = this.ctx.gameState?.credits;
        const cheapestTier = this.cheapestTier();
        // A row's next step depends on the bank, so affordability is part of
        // the cache key: the day alone would serve a stale "can afford" row.
        const key = `best:${selected.id}:${Math.floor(credits ?? 0)}:${cheapestTier?.id ?? ''}`;
        return this.dayCache.get(this.ctx.gameState.day, key, () =>
            bestTradesFrom(this.ctx, selected.id, { limit: 3, credits, cheapestTier })
        );
    }

    // A state-changing action (depot, route, freighter, day already handled by
    // the cache key) invalidates memoised rows before the next refresh.
    invalidate() {
        this.dayCache.clear();
    }

    clear() {
        if (this.container) this.container.innerHTML = '';
        this.lastHtml = null;
    }

    refresh() {
        const selected = this.getSelected?.();
        if (!selected || !this.container) {
            this.clear();
            return;
        }
        const trades = this.rows();
        const html = bestTradesHtml(trades.map(bestTradeRow));
        if (html === this.lastHtml) return;
        this.container.innerHTML = html;
        this.lastHtml = html;
    }
}
