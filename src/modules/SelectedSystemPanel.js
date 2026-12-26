// SelectedSystemPanel.js - compact, two-column details for the selected star.
// Extracted from UIManager; selectedSystemHtml stays DOM-free for unit tests.
export function selectedSystemHtml(ctx, sys) {
    const depotCount = ctx.gameState.getDepotCount(sys.id);
    const warehouseCount = ctx.gameState.getWarehouseCount(sys.id);
    const slotCount = ctx.gameState.getPortSlots(sys.id);
    const slotsUsed = ctx.routeManager.routes.filter(
        (r) => r.active && (r.from === sys.id || r.to === sys.id)
    ).length;

    const stats = [
        ['Name', sys.name],
        ['Population', `${sys.population}M`],
        ['Depots', depotCount > 0 ? `${depotCount} · one is enough` : depotCount],
        ['Warehouses', warehouseCount],
        ['Port Slots', `${slotsUsed} / ${slotCount} in use`],
    ]
        .map(
            ([label, value]) =>
                `<div class="stat clearfix"><span class="stat-label">${label}:</span> <span class="stat-value">${value}</span></div>`
        )
        .join('');

    const goodsColumn = (label, goods, kind) => {
        const chips = goods
            .map((good) => {
                const margin = ctx.marketPressure?.marketMargin(sys.id, good.id, kind);
                const note =
                    margin === null || margin === undefined ? '' : ` · ${margin}cr/unit margin`;
                return `<span class="good-chip">${good.name}: ${good.price}cr${note}</span>`;
            })
            .join('');
        return `<div class="goods-column"><h3>${label}</h3><div class="goods-list">${chips}</div></div>`;
    };

    return `<div class="system-stats">${stats}</div><div class="system-goods">${goodsColumn(
        'Exports (Buy)',
        sys.exports,
        'export'
    )}${goodsColumn('Imports (Sell)', sys.imports, 'import')}</div>`;
}

// Every depot rule asks "is there one here?", so a second depot at the same star
// takes the money and changes nothing. Block the purchase and say why.
export function depotPurchaseBlock(ctx) {
    const sys = ctx.selectedSystem;
    if (!sys || ctx.gameState.getDepotCount(sys.id) === 0) return null;
    return `You already have a depot at ${sys.name}. Select another star to build one.`;
}

function syncDepotButton(ctx) {
    const button = document.getElementById('btn-buy-depot');
    if (!button) return;
    const reason = depotPurchaseBlock(ctx);
    button.disabled = reason !== null;

    // A greyed-out button needs its reason in plain sight: phones have no hover.
    let note = document.getElementById('depot-note');
    if (!note) {
        note = document.createElement('p');
        note.id = 'depot-note';
        note.className = 'hint';
        note.setAttribute('aria-live', 'polite');
        button.closest('.action-buttons').before(note);
        button.setAttribute('aria-describedby', note.id);
    }
    note.hidden = reason === null;
    if (note.textContent !== (reason ?? '')) note.textContent = reason ?? '';
}

export function renderSelectedSystem(ctx) {
    const container = document.getElementById('selected-system');
    syncDepotButton(ctx);
    if (!ctx.selectedSystem) {
        container.innerHTML = '<p>Click on a star system to select it</p>';
        ctx.bestTradesPanel?.clear();
        return;
    }
    container.innerHTML = selectedSystemHtml(ctx, ctx.selectedSystem);
    ctx.bestTradesPanel?.refresh();
}
