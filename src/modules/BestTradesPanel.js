// BestTradesPanel.js - "Best trades from here" under the selected-system details.
// The BFS lives in Planner.bestTradesFrom; this module only renders rows and
// delegates searching to a DayCache so selection/day changes are the only misses.
import { bestTradesFrom } from './Planner.js';
import { BALANCE } from './balance.js';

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

// DOM-free view model: one Planner trade -> one row.
export function bestTradeRow(trade) {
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
            : {
                  depotsNeeded: trade.depotsNeeded,
                  depotOutlay: trade.depotsNeeded * BALANCE.depotCost,
              }),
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
            const reason = row.ok
                ? ''
                : ` <span class="best-trade-reason">${escapeHtml(row.reason ?? 'Unavailable')}${hint}</span>`;
            const button = `<button type="button" data-plan-to="${row.toId}" ${
                row.ok ? '' : 'disabled'
            }>Plan</button>`;
            return `<div class="best-trade-row${row.ok ? '' : ' blocked'}">${summary}${saturation}${reason}${button}</div>`;
        })
        .join('');
    return `<h3>Best trades from here</h3>${body}`;
}

export class BestTradesPanel {
    // ctx is the shared Planner context; dayCache is a DayCache instance;
    // getSelected() returns the selected system; openPlan(toId) opens the preview.
    constructor({ ctx, dayCache, getSelected, openPlan }) {
        this.ctx = ctx;
        this.dayCache = dayCache;
        this.getSelected = getSelected;
        this.openPlan = openPlan;
        this.container = document.getElementById('best-trades');
        this.lastHtml = null;

        this.container?.addEventListener('click', (event) => {
            const button = event.target.closest('[data-plan-to]');
            if (!button || button.disabled) return;
            this.openPlan(parseInt(button.dataset.planTo, 10));
        });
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
        const trades = this.dayCache.get(this.ctx.gameState.day, selected.id, () =>
            bestTradesFrom(this.ctx, selected.id, { limit: 3 })
        );
        const html = bestTradesHtml(trades.map(bestTradeRow));
        if (html === this.lastHtml) return;
        this.container.innerHTML = html;
        this.lastHtml = html;
    }
}
