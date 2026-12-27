// AssetPanels.js - renders the lower, collapsible asset and rival sections.
// Extracted from UIManager without behaviour changes; ctx is the UIManager,
// which owns the game managers these views read from.
import { eventAccessors, fuelCost, tripDays, trueMargin } from './Economy.js';
import { confirmAction, toast } from './Notify.js';
import { routeNetPerDay } from './Planner.js';
import { getTier } from './VehicleTiers.js';
import { aiStrategyLabel } from './AICompetitor.js';

export function renderRouteList(ctx) {
    const container = document.getElementById('route-list');
    const routes = ctx.routeManager.getActiveRoutes();

    if (routes.length === 0) {
        container.innerHTML = '<p class="empty-note">No active routes</p>';
        return;
    }

    let html = '';
    routes.forEach((route) => {
        const fromSystem = ctx.starSystemManager.getSystem(route.from);
        const toSystem = ctx.starSystemManager.getSystem(route.to);
        const good = ctx.gameState.getGoodByName(route.good);
        const vehicle = ctx.vehicleManager.getVehicle(route.vehicleId);
        const events = eventAccessors(route, ctx.eventManager);
        const tripLength = tripDays(route.path, events.speed);
        // Same payout as deliveryProfit: warehouse bonus at both ends, floored.
        const warehouseBonus =
            ((ctx.gameState?.getWarehouseCount?.(route.from) ?? 0) +
                (ctx.gameState?.getWarehouseCount?.(route.to) ?? 0)) *
            0.1;
        // Same true integer margin netDailyIncome uses (base profit x pressure x
        // dispatch modifiers); effectiveProfit is that same number once refreshed.
        // The cached/true margin is the single source every surface reads
        // (MarketPressure.apply writes it before any updateAll); marketPressure
        // may be absent or a bare stub in tests, so use the economy helper.
        const margin = trueMargin(route, ctx.eventManager);
        // One accounting basis for all three surfaces: route list, planner and
        // HUD Daily Income all derive from the same effective margin, fuel and
        // speed multipliers.
        const net =
            Math.floor(margin * vehicle.capacity * (1 + warehouseBonus)) -
            fuelCost(route.path, events.fuel);
        const marginText =
            margin === route.profit
                ? `${margin}cr/unit`
                : `${margin}cr/unit effective (base ${route.profit})`;
        const profitClass = net > 0 ? 'profit' : 'loss';
        const exclusiveBadge = route.hasExclusiveRights
            ? '<span class="exclusive-badge">🔒 Exclusive</span><br>'
            : '';

        html += `
            <div class="item">
                <strong>${vehicle.name}</strong><br>
                ${fromSystem.name} → ${toSystem.name}<br>
                ${good.name}<br>
                ${exclusiveBadge}
                Trip: ${tripLength} day${tripLength === 1 ? '' : 's'}<br>
                <span class="${profitClass}">Net/trip: ${net}cr</span> (after fuel)<br>
                <span class="${profitClass}">Net/day: ${routeNetPerDay(
                    route,
                    vehicle,
                    warehouseBonus,
                    ctx.eventManager,
                    margin
                )} cr</span><br>
                <span class="${profitClass}">Margin: ${marginText}</span><br>
                <button type="button" data-close-route="${route.id}">Close</button>
            </div>
        `;
    });

    container.innerHTML = html;
}

export function renderVehicleList(ctx) {
    const container = document.getElementById('vehicle-list');

    if (ctx.vehicleManager.vehicles.length === 0) {
        container.innerHTML = '<p class="empty-note">No vehicles</p>';
        return;
    }

    let html = '';
    ctx.vehicleManager.vehicles.forEach((v) => {
        const status = v.assignedRoute !== null ? 'Active' : 'Idle';
        const statusClass = v.assignedRoute !== null ? 'status-active' : 'status-idle';
        const tier = getTier(v.tier);

        html += `
            <div class="item">
                <strong>${v.name}</strong> <span class="fleet-tier">${tier.label}</span><br>
                Capacity: ${v.capacity} units<br>
                Status: <span class="${statusClass}">${status}</span>
            </div>
        `;
    });

    container.innerHTML = html;
}

export function renderAICompetitors(ctx) {
    const container = document.getElementById('ai-competitors');
    if (!ctx.aiCompetitorManager) {
        container.innerHTML = '<p class="empty-note">No AI competitors</p>';
        return;
    }

    const aiPlayers = ctx.aiCompetitorManager.getAllAIPlayers();
    if (aiPlayers.length === 0) {
        container.innerHTML = '<p class="empty-note">No AI competitors</p>';
        return;
    }

    let html = '<p class="hint">Rival Intelligence — live strategies and assets.</p>';
    aiPlayers.forEach((ai) => {
        const depots = ctx.aiCompetitorManager.getAIDepotCount(ai);
        const warehouses = ctx.aiCompetitorManager.getAIWarehouseCount(ai);
        const routes = ctx.aiCompetitorManager.getAIActiveRoutesCount(ai);
        const idle = ai.vehicles.filter((v) => v.assignedRoute === null).length;

        html += `
            <div class="item">
                <strong>${ai.name}</strong> <span class="fleet-tier">${aiStrategyLabel(ai.strategy)}</span><br>
                Credits: ${Math.floor(ai.credits)}cr<br>
                Vehicles: ${ai.vehicles.length} (${idle} idle)<br>
                Depots: ${depots}<br>
                Warehouses: ${warehouses}<br>
                Routes: ${routes}<br>
                Trade Rights: ${ai.tradeRights.length}
            </div>
        `;
    });

    container.innerHTML = html;
}

export function renderExclusiveRouteSelector(ctx) {
    const select = document.getElementById('exclusive-route');
    select.innerHTML = '<option value="">Select Your Route...</option>';

    ctx.routeManager.getActiveRoutes().forEach((route) => {
        if (!route.hasExclusiveRights) {
            const fromSystem = ctx.starSystemManager.getSystem(route.from);
            const toSystem = ctx.starSystemManager.getSystem(route.to);
            const good = ctx.gameState.getGoodByName(route.good);
            select.innerHTML += `<option value="${route.id}">${fromSystem.name} → ${toSystem.name} (${good.name})</option>`;
        }
    });
}

// One delegated listener survives the route list being re-rendered.
export function attachRouteCloseListener(ctx, onChanged) {
    const list = document.getElementById('route-list');
    if (!list) return;
    list.addEventListener('click', async (event) => {
        const button = event.target.closest('[data-close-route]');
        if (!button) return;
        const routeId = parseInt(button.dataset.closeRoute, 10);
        const route = ctx.routeManager.routes.find((r) => r.id === routeId);
        const notice = route?.hasExclusiveRights
            ? '\nExclusive trade rights on this lane will be dropped.'
            : '';
        const confirmed = await confirmAction({
            title: 'Close this route?',
            message: `Close this route? Its freighter will become Idle.${notice}`,
            confirmLabel: 'Close Route',
            cancelLabel: 'Cancel',
        });
        if (!confirmed) return;
        const result = ctx.routeManager.closeRoute(routeId);
        if (!result.success) {
            toast(result.error, 'error');
        } else {
            const from = ctx.starSystemManager.getSystem(route.from)?.name ?? route.from;
            const to = ctx.starSystemManager.getSystem(route.to)?.name ?? route.to;
            toast(`Route closed: ${from} → ${to}.`, 'success');
        }
        onChanged();
    });
}
