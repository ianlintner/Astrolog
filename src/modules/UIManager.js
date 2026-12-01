// UIManager.js - UI panel management
import { BALANCE } from './balance.js';
import { netPerTrip, routeMargin, tripDays } from './Economy.js';
import { confirmAction, toast } from './Notify.js';
import { routeNetPerDay } from './Planner.js';
import { DayCache } from './DayCache.js';
import { hoverDetails, hoverHtml } from './HoverTooltip.js';

export class UIManager {
    constructor(
        gameState,
        starSystemManager,
        vehicleManager,
        routeManager,
        aiCompetitorManager,
        charter,
        marketPressure = null
    ) {
        this.gameState = gameState;
        this.starSystemManager = starSystemManager;
        this.vehicleManager = vehicleManager;
        this.routeManager = routeManager;
        this.aiCompetitorManager = aiCompetitorManager;
        this.charter = charter;
        this.marketPressure = marketPressure;
        this.overlayOpen = false;

        this.selectedSystem = null;
        this.tooltip = document.getElementById('tooltip');
        this.tooltipCache = new DayCache();
        this.bestTradesPanel = null;

        this.saveManager = null;
        this.saveCallback = null;
        this.resetCallback = null;
        this.newCharterCallback = null;
        this.keepTradingCallback = null;

        this.setupButtonListeners();
        this.setupRouteCloseListener();
        this.setupCharterListeners();
        this.setupCharterGoalText();
        this.setupPriceText();
    }

    // The map route planner (RoutePlannerPanel) re-reads live state on every UI refresh.
    setPlanner(planner) {
        this.planner = planner;
    }

    // The onboarding state and its panel are owned by Game; UIManager only wires
    // gameplay actions to state transitions and refreshes the panel on UI updates.
    setOnboarding(onboarding, panel) {
        this.onboarding = onboarding;
        this.onboardingPanel = panel;
        this.refreshOnboardingPanel();
    }

    notifyOnboarding(event, payload = {}) {
        const completed = this.onboarding?.observe(event, payload) ?? [];
        for (const { label } of completed) toast(`${label} complete!`, 'success');
        return completed;
    }

    refreshOnboardingPanel() {
        if (!this.onboardingPanel || !this.onboarding) return;
        this.onboardingPanel.render(this.onboarding.state, {
            target: BALANCE.charterTarget,
            days: BALANCE.charterDays,
            credits: this.gameState.credits,
            day: this.gameState.day,
        });
    }

    // Short CSS pulse on the credits readout when a delivery pays out.
    pulseCredits() {
        const credits = document.getElementById('credits');
        if (!credits) return;
        credits.classList.remove('credits-pulse');
        void credits.offsetWidth;
        credits.classList.add('credits-pulse');
        setTimeout(() => credits.classList.remove('credits-pulse'), 600);
    }

    // The best-trades panel is a focused module; UIManager only wires refresh calls.
    setBestTradesPanel(panel) {
        this.bestTradesPanel = panel;
    }

    setCharter(charter) {
        this.charter = charter;
    }

    setCharterCallbacks(newCharterCallback, keepTradingCallback) {
        this.newCharterCallback = newCharterCallback;
        this.keepTradingCallback = keepTradingCallback;
    }

    setupCharterListeners() {
        document
            .getElementById('btn-charter-restart')
            .addEventListener('click', () => this.newCharterCallback?.());
        document
            .getElementById('btn-charter-continue')
            .addEventListener('click', () => this.keepTradingCallback?.());
    }

    // Keep the welcome copy in sync with the tunable charter constants.
    setupCharterGoalText() {
        const target = document.getElementById('charter-target-text');
        const days = document.getElementById('charter-days-text');
        if (target) target.textContent = this.formatNumber(BALANCE.charterTarget);
        if (days) days.textContent = BALANCE.charterDays;
    }

    // Prices shown in buttons and help text come from BALANCE, never from the HTML.
    setupPriceText() {
        for (const el of document.querySelectorAll('[data-price]')) {
            const value = BALANCE[el.dataset.price];
            if (value !== undefined) el.textContent = this.formatNumber(value);
        }
        const titles = {
            'btn-buy-depot': 'depotCost',
            'btn-buy-warehouse': 'warehouseCost',
            'btn-buy-vehicle': 'vehicleCost',
            'btn-buy-slot': 'portSlotCost',
        };
        for (const [id, key] of Object.entries(titles)) {
            const button = document.getElementById(id);
            if (button) button.title = `Cost: ${this.formatNumber(BALANCE[key])} credits`;
        }
    }

    formatNumber(value) {
        return Math.floor(value)
            .toString()
            .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    }

    setSaveManager(saveManager, saveCallback, resetCallback) {
        this.saveManager = saveManager;
        this.saveCallback = saveCallback;
        this.resetCallback = resetCallback;
        this.setupSaveButtonListeners();
    }

    setupButtonListeners() {
        document.getElementById('btn-buy-depot').addEventListener('click', () => this.buyDepot());
        document
            .getElementById('btn-buy-warehouse')
            .addEventListener('click', () => this.buyWarehouse());
        document
            .getElementById('btn-buy-vehicle')
            .addEventListener('click', () => this.buyVehicle());
        document.getElementById('btn-buy-slot').addEventListener('click', () => this.buyPortSlot());
        document
            .getElementById('btn-create-route')
            .addEventListener('click', () => this.createRoute());
        document
            .getElementById('btn-buy-exclusive')
            .addEventListener('click', () => this.buyExclusiveRights());
    }

    // One delegated listener survives the route list being re-rendered.
    setupRouteCloseListener() {
        const list = document.getElementById('route-list');
        if (!list) return;
        list.addEventListener('click', async (event) => {
            const button = event.target.closest('[data-close-route]');
            if (!button) return;
            const routeId = parseInt(button.dataset.closeRoute, 10);
            const route = this.routeManager.routes.find((r) => r.id === routeId);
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
            const result = this.routeManager.closeRoute(routeId);
            if (!result.success) {
                toast(result.error, 'error');
            } else {
                const from = this.starSystemManager.getSystem(route.from)?.name ?? route.from;
                const to = this.starSystemManager.getSystem(route.to)?.name ?? route.to;
                toast(`Route closed: ${from} → ${to}.`, 'success');
            }
            this.updateAll();
        });
    }

    setupSaveButtonListeners() {
        const saveBtn = document.getElementById('btn-save-game');
        const resetBtn = document.getElementById('btn-reset-game');

        if (saveBtn) {
            saveBtn.addEventListener('click', () => this.saveGame());
        }
        if (resetBtn) {
            resetBtn.addEventListener('click', () => this.resetGame());
        }
    }

    saveGame() {
        if (this.saveCallback) {
            const success = this.saveCallback();
            if (success) {
                toast('Game saved successfully!', 'success');
            } else {
                toast('Failed to save game.', 'error');
            }
        }
    }

    async resetGame() {
        if (!this.resetCallback) return;
        const confirmed = await confirmAction({
            title: 'Start a new game?',
            message:
                'Are you sure you want to start a new game? Your current progress will be lost.',
            confirmLabel: 'New Game',
            cancelLabel: 'Cancel',
        });
        if (confirmed) this.resetCallback();
    }

    setSelectedSystem(system) {
        this.selectedSystem = system;
        this.updateSelectedSystemUI();
        this.updateRouteSelectors();
    }

    buyDepot() {
        if (!this.selectedSystem) {
            toast('Please select a star system first', 'error');
            return;
        }
        if (!this.gameState.spend(BALANCE.depotCost)) {
            toast('Not enough credits!', 'error');
            return;
        }

        this.gameState.addDepot(this.selectedSystem.id);
        toast(`Depot purchased at ${this.selectedSystem.name}.`, 'success');
        this.notifyOnboarding('depot', { depotCount: this.gameState.getTotalDepots() });
        this.updateAll();
    }

    buyWarehouse() {
        if (!this.selectedSystem) {
            toast('Please select a star system first', 'error');
            return;
        }
        if (!this.gameState.spend(BALANCE.warehouseCost)) {
            toast('Not enough credits!', 'error');
            return;
        }

        this.gameState.addWarehouse(this.selectedSystem.id);
        toast(`Warehouse built at ${this.selectedSystem.name}.`, 'success');
        this.updateAll();
    }

    buyVehicle() {
        if (!this.gameState.spend(BALANCE.vehicleCost)) {
            toast('Not enough credits!', 'error');
            return;
        }

        const vehicle = this.vehicleManager.createVehicle();
        toast(`Transport purchased: ${vehicle.name} is now Idle.`, 'success');
        this.notifyOnboarding('freighter', { vehicleCount: this.vehicleManager.getCount() });
        this.updateAll();
    }

    buyPortSlot() {
        if (!this.selectedSystem) {
            toast('Please select a star system first', 'error');
            return;
        }
        if (!this.gameState.spend(BALANCE.portSlotCost)) {
            toast('Not enough credits!', 'error');
            return;
        }

        this.gameState.addPortSlot(this.selectedSystem.id);
        toast(`Port slot added at ${this.selectedSystem.name}.`, 'success');
        this.updateAll();
    }

    createRoute() {
        const fromId = parseInt(document.getElementById('route-from').value);
        const toId = parseInt(document.getElementById('route-to').value);
        const goodId = document.getElementById('route-good').value;
        const vehicleId = parseInt(document.getElementById('route-vehicle').value);

        if (isNaN(fromId) || isNaN(toId) || !goodId || isNaN(vehicleId)) {
            toast('Please fill all route fields', 'error');
            return;
        }

        const result = this.routeManager.createRoute(fromId, toId, goodId, vehicleId);

        if (!result.success) {
            toast(result.error, 'error');
            return;
        }

        const from = this.starSystemManager.getSystem(fromId)?.name ?? fromId;
        const to = this.starSystemManager.getSystem(toId)?.name ?? toId;
        const good = this.gameState.getGoodByName(goodId)?.name ?? goodId;
        toast(`Route created: ${from} → ${to} (${good})`, 'success');
        this.notifyOnboarding('route', { routeId: result.route.id });
        this.updateAll();
    }

    updateAll() {
        // State-changing actions invalidate both trade searches; day changes are
        // handled by DayCache itself. updateSelectedSystemUI() then refreshes rows.
        this.bestTradesPanel?.invalidate();
        this.tooltipCache.clear();
        this.updateStats();
        this.updateSelectedSystemUI();
        this.updateRouteSelectors();
        this.updateRouteList();
        this.updateVehicleList();
        this.planner?.refresh();
    }

    updateStats() {
        document.getElementById('credits').textContent = this.gameState.credits;
        document.getElementById('day').textContent = this.gameState.day;
        document.getElementById('vehicle-count').textContent = this.vehicleManager.getCount();
        document.getElementById('depot-count').textContent = this.gameState.getTotalDepots();
        document.getElementById('warehouse-count').textContent =
            this.gameState.getTotalWarehouses();
        document.getElementById('route-count').textContent =
            this.routeManager.getActiveRoutes().length;
        document.getElementById('daily-income').textContent =
            this.routeManager.calculateDailyIncome();
        document.getElementById('trade-rights-count').textContent =
            this.gameState.tradeRights.length;
        document.getElementById('maintenance-cost').textContent =
            this.gameState.getTradeRightsMaintenance();

        const vehicleSelect = document.getElementById('route-vehicle');
        vehicleSelect.innerHTML = '<option value="">Select Vehicle...</option>';
        this.vehicleManager.getAvailableVehicles().forEach((v) => {
            vehicleSelect.innerHTML += `<option value="${v.id}">${v.name}</option>`;
        });

        this.updateExclusiveRouteSelector();
        this.updateAICompetitors();
        this.updateCharter();
    }

    updateCharter() {
        this.refreshOnboardingPanel();
        const text = document.getElementById('charter-progress-text');
        const fill = document.getElementById('charter-bar-fill');
        if (!text || !fill) return;

        text.textContent = `${this.formatNumber(Math.max(0, this.gameState.credits))} / ${this.formatNumber(
            BALANCE.charterTarget
        )} cr · Day ${this.gameState.day} / ${BALANCE.charterDays}`;
        const percent = Math.max(
            0,
            Math.min(100, (this.gameState.credits / BALANCE.charterTarget) * 100)
        );
        fill.style.width = `${percent}%`;
        fill.style.background = this.charter?.isLost ? '#f00' : '#0f0';
    }

    isCharterOverlayOpen() {
        return this.overlayOpen;
    }

    showCharterOverlay(charter, best) {
        const overlay = document.getElementById('charter-overlay');
        if (!overlay) return;

        const won = charter.isWon;
        document.getElementById('charter-result-title').textContent = won
            ? '🏆 Charter complete — you won!'
            : '☠️ Charter failed — you lost';
        document.getElementById('charter-result-reason').textContent = won
            ? `You reached ${this.formatNumber(BALANCE.charterTarget)} credits on Day ${this.gameState.day}.`
            : charter.reason === 'bankrupt'
              ? 'Your company went bankrupt (three consecutive days in the red).'
              : `The deadline was Day ${BALANCE.charterDays}; the target was not reached.`;

        const stats = document.getElementById('charter-stats');
        stats.innerHTML = `
            <div><span class="stat-label">Final credits:</span> <span class="stat-value">${this.formatNumber(
                this.gameState.credits
            )} cr</span></div>
            <div><span class="stat-label">Day:</span> <span class="stat-value">${this.gameState.day}</span></div>
            <div><span class="stat-label">Active routes:</span> <span class="stat-value">${
                this.routeManager.getActiveRoutes().length
            }</span></div>
            <div><span class="stat-label">Freighters:</span> <span class="stat-value">${this.vehicleManager.getCount()}</span></div>`;

        const rivals = document.getElementById('charter-rivals');
        const players = this.aiCompetitorManager?.getAllAIPlayers() ?? [];
        rivals.innerHTML = players.length
            ? players
                  .map(
                      (player) =>
                          `<div>${player.name}: ${this.formatNumber(player.credits)} cr</div>`
                  )
                  .join('')
            : '<div>No rivals</div>';

        document.getElementById('charter-best').textContent = best
            ? `Best result: ${this.formatNumber(best.credits)} cr on Day ${best.day}`
            : `Best result: ${this.formatNumber(this.gameState.credits)} cr on Day ${this.gameState.day}`;
        document.getElementById('btn-charter-continue').style.display = won ? 'block' : 'none';

        overlay.style.display = 'flex';
        this.overlayOpen = true;
    }

    hideCharterOverlay() {
        const overlay = document.getElementById('charter-overlay');
        if (overlay) overlay.style.display = 'none';
        this.overlayOpen = false;
    }

    updateSelectedSystemUI() {
        const container = document.getElementById('selected-system');
        if (!this.selectedSystem) {
            container.innerHTML = '<p>Click on a star system to select it</p>';
            this.bestTradesPanel?.clear();
            return;
        }

        const sys = this.selectedSystem;
        const depotCount = this.gameState.getDepotCount(sys.id);
        const warehouseCount = this.gameState.getWarehouseCount(sys.id);
        const slotCount = this.gameState.getPortSlots(sys.id);
        const slotsUsed = this.routeManager.routes.filter(
            (r) => r.active && (r.from === sys.id || r.to === sys.id)
        ).length;

        let html = `
            <div class="stat clearfix">
                <span class="stat-label">Name:</span>
                <span class="stat-value">${sys.name}</span>
            </div>
            <div class="stat clearfix">
                <span class="stat-label">Population:</span>
                <span class="stat-value">${sys.population}M</span>
            </div>
            <div class="stat clearfix">
                <span class="stat-label">Depots:</span>
                <span class="stat-value">${depotCount}</span>
            </div>
            <div class="stat clearfix">
                <span class="stat-label">Warehouses:</span>
                <span class="stat-value">${warehouseCount}</span>
            </div>
            <div class="stat clearfix">
                <span class="stat-label">Port Slots:</span>
                <span class="stat-value">${slotsUsed} / ${slotCount} in use</span>
            </div>
            <h3>Exports (Buy)</h3>
        `;

        sys.exports.forEach((good) => {
            const margin = this.marketPressure?.marketMargin(sys.id, good.id, 'export');
            const note =
                margin === null || margin === undefined ? '' : ` · ${margin}cr/unit margin`;
            html += `<div class="item">${good.name}: ${good.price}cr${note}</div>`;
        });

        html += '<h3>Imports (Sell)</h3>';
        sys.imports.forEach((good) => {
            const margin = this.marketPressure?.marketMargin(sys.id, good.id, 'import');
            const note =
                margin === null || margin === undefined ? '' : ` · ${margin}cr/unit margin`;
            html += `<div class="item">${good.name}: ${good.price}cr${note}</div>`;
        });

        container.innerHTML = html;
        this.bestTradesPanel?.refresh();
    }

    updateRouteSelectors() {
        const fromSelect = document.getElementById('route-from');
        const toSelect = document.getElementById('route-to');
        const goodSelect = document.getElementById('route-good');

        fromSelect.innerHTML = '<option value="">From System...</option>';
        toSelect.innerHTML = '<option value="">To System...</option>';

        this.starSystemManager.starSystems.forEach((sys) => {
            const hasDepot = this.gameState.getDepotCount(sys.id) > 0;
            if (hasDepot) {
                fromSelect.innerHTML += `<option value="${sys.id}">${sys.name}</option>`;
                toSelect.innerHTML += `<option value="${sys.id}">${sys.name}</option>`;
            }
        });

        goodSelect.innerHTML = '<option value="">Select Good...</option>';
        this.gameState.goodsTypes.forEach((good) => {
            goodSelect.innerHTML += `<option value="${good.id}">${good.name}</option>`;
        });
    }

    updateRouteList() {
        const container = document.getElementById('route-list');
        const routes = this.routeManager.getActiveRoutes();

        if (routes.length === 0) {
            container.innerHTML = '<p style="color: #666;">No active routes</p>';
            return;
        }

        let html = '';
        routes.forEach((route) => {
            const fromSystem = this.starSystemManager.getSystem(route.from);
            const toSystem = this.starSystemManager.getSystem(route.to);
            const good = this.gameState.getGoodByName(route.good);
            const vehicle = this.vehicleManager.getVehicle(route.vehicleId);
            const tripLength = tripDays(route.path);
            const net = netPerTrip(route, vehicle);
            const margin = routeMargin(route);
            const marginText =
                margin === route.profit
                    ? `${margin}cr/unit`
                    : `${margin}cr/unit effective (base ${route.profit})`;
            const profitClass = net > 0 ? 'profit' : 'loss';
            const exclusiveBadge = route.hasExclusiveRights
                ? '<span style="color: #ff0;">🔒 Exclusive</span><br>'
                : '';

            html += `
                <div class="item">
                    <strong>${vehicle.name}</strong><br>
                    ${fromSystem.name} → ${toSystem.name}<br>
                    ${good.name}<br>
                    ${exclusiveBadge}
                    Trip: ${tripLength} day${tripLength === 1 ? '' : 's'}<br>
                    <span class="${profitClass}">Net/trip: ${net}cr</span> (after fuel)<br>
                    <span class="${profitClass}">Net/day: ${routeNetPerDay(route, vehicle)} cr</span><br>
                    <span class="${profitClass}">Margin: ${marginText}</span><br>
                    <button type="button" data-close-route="${route.id}">Close</button>
                </div>
            `;
        });

        container.innerHTML = html;
    }

    updateVehicleList() {
        const container = document.getElementById('vehicle-list');

        if (this.vehicleManager.vehicles.length === 0) {
            container.innerHTML = '<p style="color: #666;">No vehicles</p>';
            return;
        }

        let html = '';
        this.vehicleManager.vehicles.forEach((v) => {
            const status = v.assignedRoute !== null ? 'Active' : 'Idle';
            const statusColor = v.assignedRoute !== null ? '#0f0' : '#f80';

            html += `
                <div class="item">
                    <strong>${v.name}</strong><br>
                    Capacity: ${v.capacity} units<br>
                    Status: <span style="color: ${statusColor}">${status}</span>
                </div>
            `;
        });

        container.innerHTML = html;
    }

    showTooltip(system, x, y) {
        if (!system) {
            this.hideTooltip();
            return;
        }
        const ctx = {
            starSystemManager: this.starSystemManager,
            gameState: this.gameState,
            vehicleManager: this.vehicleManager,
            routeManager: this.routeManager,
            marketPressure: this.marketPressure,
        };
        const details = hoverDetails(ctx, system, this.gameState.day, this.tooltipCache);
        this.tooltip.innerHTML = hoverHtml(details);
        this.tooltip.style.display = 'block';

        // Tooltip is absolutely positioned inside #canvas-container: clamp to it.
        const rect = document.getElementById('canvas-container').getBoundingClientRect();
        const left = Math.min(
            Math.max(x - rect.left + 15, 0),
            Math.max(0, rect.width - this.tooltip.offsetWidth)
        );
        const top = Math.min(
            Math.max(y - rect.top + 15, 0),
            Math.max(0, rect.height - this.tooltip.offsetHeight)
        );
        this.tooltip.style.left = left + 'px';
        this.tooltip.style.top = top + 'px';
    }

    hideTooltip() {
        this.tooltip.style.display = 'none';
    }

    buyExclusiveRights() {
        const routeIdStr = document.getElementById('exclusive-route').value;
        if (!routeIdStr) {
            toast('Please select a route', 'error');
            return;
        }
        const routeId = parseInt(routeIdStr);

        const result = this.routeManager.purchaseExclusiveRights(routeId);

        if (!result.success) {
            toast(result.error, 'error');
            return;
        }

        toast(
            'Exclusive trade rights purchased! Rivals are evicted from this lane and cannot route it while you pay maintenance.',
            'success'
        );
        this.updateAll();
    }

    updateExclusiveRouteSelector() {
        const select = document.getElementById('exclusive-route');
        select.innerHTML = '<option value="">Select Your Route...</option>';

        const routes = this.routeManager.getActiveRoutes();
        routes.forEach((route) => {
            if (!route.hasExclusiveRights) {
                const fromSystem = this.starSystemManager.getSystem(route.from);
                const toSystem = this.starSystemManager.getSystem(route.to);
                const good = this.gameState.getGoodByName(route.good);
                select.innerHTML += `<option value="${route.id}">${fromSystem.name} → ${toSystem.name} (${good.name})</option>`;
            }
        });
    }

    updateAICompetitors() {
        const container = document.getElementById('ai-competitors');
        if (!this.aiCompetitorManager) {
            container.innerHTML = '<p style="color: #666;">No AI competitors</p>';
            return;
        }

        const aiPlayers = this.aiCompetitorManager.getAllAIPlayers();
        if (aiPlayers.length === 0) {
            container.innerHTML = '<p style="color: #666;">No AI competitors</p>';
            return;
        }

        let html = '';
        aiPlayers.forEach((ai) => {
            const depots = this.aiCompetitorManager.getAIDepotCount(ai);
            const warehouses = this.aiCompetitorManager.getAIWarehouseCount(ai);
            const routes = this.aiCompetitorManager.getAIActiveRoutesCount(ai);

            html += `
                <div class="item">
                    <strong>${ai.name}</strong><br>
                    Credits: ${Math.floor(ai.credits)}cr<br>
                    Vehicles: ${ai.vehicles.length}<br>
                    Depots: ${depots}<br>
                    Warehouses: ${warehouses}<br>
                    Routes: ${routes}<br>
                    Trade Rights: ${ai.tradeRights.length}
                </div>
            `;
        });

        container.innerHTML = html;
    }
}
