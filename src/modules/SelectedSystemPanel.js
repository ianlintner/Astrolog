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
        ['Depots', depotCount],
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

export function renderSelectedSystem(ctx) {
    const container = document.getElementById('selected-system');
    if (!ctx.selectedSystem) {
        container.innerHTML = '<p>Click on a star system to select it</p>';
        ctx.bestTradesPanel?.clear();
        return;
    }
    container.innerHTML = selectedSystemHtml(ctx, ctx.selectedSystem);
    ctx.bestTradesPanel?.refresh();
}
