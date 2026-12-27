// UIManager.js - UI panel management
import { BALANCE } from './balance.js';
import { confirmAction, toast } from './Notify.js';
import { pulse } from './Feedback.js';
import { DayCache } from './DayCache.js';
import { hoverDetails, hoverHtml } from './HoverTooltip.js';
import {
    attachRouteCloseListener,
    renderAICompetitors,
    renderExclusiveRouteSelector,
    renderRouteList,
    renderVehicleList,
} from './AssetPanels.js';
import { renderSelectedSystem, depotPurchaseBlock } from './SelectedSystemPanel.js';
import { bestTradesFrom } from './Planner.js';
import { bestComparisonRoute, tierTradeoffs } from './TierBuyPanel.js';
import { availableTierIds, getTier } from './VehicleTiers.js';
import { resultText } from './CharterCopy.js';

export class UIManager {
    constructor(
        gameState,
        starSystemManager,
        vehicleManager,
        routeManager,
        aiCompetitorManager,
        charter,
        marketPressure = null,
        audio = null
    ) {
        this.gameState = gameState;
        this.starSystemManager = starSystemManager;
        this.vehicleManager = vehicleManager;
        this.routeManager = routeManager;
        this.aiCompetitorManager = aiCompetitorManager;
        this.charter = charter;
        this.marketPressure = marketPressure;
        this.audio = audio;
        this.overlayOpen = false;
        // The shop remembers the player's tier choice for the next purchase.
        this.selectedTierId = BALANCE.defaultVehicleTier;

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
        this.setupTierSelector();
        this.refreshTierPanel();
    }

    // The map route planner (RoutePlannerPanel) re-reads live state on every UI refresh.
    setEventManager(eventManager, onChoice = null) {
        this.eventManager = eventManager;
        this.onEventChoice = onChoice;
        this.setupEventModal();
        this.renderEventModal();
        // A dispatch restored from a save renders right here, during boot and
        // before any user gesture could unlock audio. Replay the open-edge
        // listener for that already-open modal so the chime still fires once
        // the listener exists (it is dropped by the audio layer until unlock).
        if (this.eventWasOpen && this.onDispatchOpen) this.onDispatchOpen();
    }

    // One listener for the modal's open edge: a freshly triggered dispatch and
    // one restored from a save both open through renderEventModal, so this is
    // the only hook that catches both (the restored case renders during
    // setEventManager, before any caller could observe it).
    setDispatchOpenListener(fn) {
        this.onDispatchOpen = typeof fn === 'function' ? fn : null;
    }

    isEventModalOpen() {
        const modal = document.getElementById('event-modal');
        return !!modal && modal.classList.contains('open');
    }

    setupEventModal() {
        const modal = document.getElementById('event-modal');
        if (!modal || this.eventModalWired) return;
        this.eventModalWired = true;
        modal.addEventListener('click', (event) => {
            const button = event.target.closest('[data-event-choice]');
            if (!button || button.disabled) return;
            this.onEventChoice?.(button.dataset.eventChoice);
        });
        // Keep keyboard focus inside the dialog while it is open.
        modal.addEventListener('keydown', (event) => {
            if (event.key !== 'Tab') return;
            const buttons = [...modal.querySelectorAll('[data-event-choice]:not([disabled])')];
            if (!buttons.length) return;
            const first = buttons[0];
            const last = buttons[buttons.length - 1];
            const current = document.activeElement;
            if (!buttons.includes(current)) {
                event.preventDefault();
                first.focus();
            } else if (event.shiftKey && current === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && current === last) {
                event.preventDefault();
                first.focus();
            }
        });
    }

    // Everything behind the dispatch dialog is inert while it is open: the
    // game container and the fixed #map-controls row (including its Help,
    // Mute and Music buttons) cannot be focused, clicked or tabbed to.
    // The individual button ids stay in the list for backwards compatibility
    // with callers that hold direct references to them.
    setBackgroundInert(open) {
        const background = [
            'game-container',
            'map-controls',
            'help-button',
            'btn-mute',
            'btn-music',
            'toasts',
        ];
        for (const id of background) {
            const element = document.getElementById(id);
            if (!element) continue;
            if (open) {
                element.setAttribute('inert', '');
                element.setAttribute('aria-hidden', 'true');
            } else {
                element.removeAttribute('inert');
                element.removeAttribute('aria-hidden');
            }
        }
        document.body?.classList?.toggle('event-modal-open', !!open);
    }

    renderEventModal() {
        const modal = document.getElementById('event-modal');
        if (!modal) return;
        const event = this.eventManager?.pendingEvent;
        const open = !!event;
        const wasOpen = modal.classList.contains('open');
        modal.classList.toggle('open', open);
        if (!open) {
            if (wasOpen) this.setBackgroundInert(false);
            this.eventWasOpen = false;
            return;
        }
        const day = this.gameState.day;
        document.getElementById('event-kicker').textContent = `GALACTIC DISPATCH · DAY ${day}`;
        document.getElementById('event-title').textContent = event.title;
        document.getElementById('event-description').textContent = event.description;
        const targetParts = [`system ${event.systemId}`];
        if (event.goodId != null) targetParts.push(String(event.goodId));
        if (event.target?.systemName)
            targetParts[0] = `${event.target.systemName} (#${event.systemId})`;
        document.getElementById('event-target').textContent = `Target: ${targetParts.join(' · ')}`;
        const container = document.getElementById('event-choices');
        container.innerHTML = UIManager.eventChoiceViews(event.choices, this.gameState.credits)
            .map((view) => {
                const detail = view.description
                    ? `<small class="event-effect">${UIManager.escapeHtml(view.description)}</small>`
                    : '';
                const note = view.note
                    ? `<small class="event-note">${UIManager.escapeHtml(view.note)}</small>`
                    : '';
                return `<button type="button" class="event-choice" data-event-choice="${UIManager.escapeHtml(view.key)}" ${
                    view.disabled ? 'disabled' : ''
                } aria-disabled="${view.disabled}">
                    <span class="event-choice-head"><strong>${UIManager.escapeHtml(
                        view.label
                    )}</strong><span class="event-cost">${UIManager.escapeHtml(
                        view.costText
                    )}</span></span>
                    ${detail}${note}
                </button>`;
            })
            .join('');
        const error = document.getElementById('event-error');
        if (!error.hidden) {
            error.hidden = true;
            error.textContent = '';
        }
        this.setBackgroundInert(true);
        // Move focus into the dialog (first enabled choice) whenever it opens.
        // B is always enabled; A may be disabled when credits are short.
        if (!wasOpen) {
            const first = container.querySelector('[data-event-choice]:not([disabled])');
            first?.focus?.({ preventScroll: true });
            // A dispatch is now on screen: a new one or a restored one both
            // land here, exactly once per open edge.
            this.onDispatchOpen?.();
        }
        this.eventWasOpen = true;
    }

    showEventError(message) {
        const error = document.getElementById('event-error');
        if (!error) return;
        error.textContent = message;
        error.hidden = false;
    }

    renderEventChips() {
        const container = document.getElementById('event-chips');
        if (!container) return;
        const beacons = this.eventManager?.getActiveBeacons() ?? [];
        container.innerHTML = beacons
            .map(
                (b) =>
                    `<span class="event-chip${b.isStorm ? ' storm' : ''}" title="${UIManager.escapeHtml(
                        b.label
                    )} until day ${Number.isFinite(b.expiresDay) ? b.expiresDay : 0}">${UIManager.escapeHtml(
                        b.label
                    )} · D${Number.isFinite(b.expiresDay) ? b.expiresDay : 0}</span>`
            )
            .join('');
    }

    setPlanner(planner) {
        this.planner = planner;
        this.refreshTierPanel();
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
            target: this.charter.target,
            days: this.charter.days,
            credits: this.gameState.credits,
            day: this.gameState.day,
            ctx: {
                plannerCtx: this.planner?.ctx ?? null,
                selectedSystem: this.selectedSystem,
                gameState: this.gameState,
                starSystemManager: this.starSystemManager,
                vehicleManager: this.vehicleManager,
                routeManager: this.routeManager,
                selectedTierId: this.selectedTierId,
                // The shop's tier list depends on the charter: without this
                // the hint names the courier an Express charter never offers.
                charterId: this.charter?.charterId ?? BALANCE.defaultCharter,
            },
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

    // Shop tiers the active charter offers at the current fleet size: the
    // cheapest one is what a trade row's "Buy depot" step has to afford.
    cheapestShopTier() {
        const ids = availableTierIds(
            this.vehicleManager.getCount(),
            this.charter?.charterId ?? BALANCE.defaultCharter
        );
        return ids.map((id) => getTier(id)).sort((a, b) => a.cost - b.cost)[0] ?? null;
    }

    // Buy the depots a best-trades row still needs (one per missing end) and
    // leave the row ready to plan. Same toast/sfx/onboarding path as the Buy
    // Depot button; nothing is bought that the balance cannot cover.
    buyDepotsForTrade(systemIds, toId) {
        // Older callers pass the destination star only; keep that contract so
        // the row's depot step always bought at least the star it names.
        if (!Array.isArray(systemIds) && Number.isFinite(systemIds)) {
            toId = systemIds;
            systemIds = null;
        }
        const ids = Array.isArray(systemIds)
            ? systemIds
            : Number.isFinite(toId)
              ? [toId]
              : this.selectedSystem
                ? [this.selectedSystem.id]
                : [];
        const bought = [];
        for (const id of ids) {
            const system = this.starSystemManager.getSystem(id);
            if (!system || this.gameState.getDepotCount(id) > 0) continue;
            if (!this.gameState.spend(BALANCE.depotCost)) {
                toast('Not enough credits!', 'error');
                this.sfx('error');
                break;
            }
            this.gameState.addDepot(id);
            bought.push(system.name);
        }
        if (bought.length === 0) return;
        toast(`Depot purchased at ${bought.join(' and ')}.`, 'success');
        this.sfx('purchase');
        this.notifyOnboarding('depot', { depotCount: this.gameState.getTotalDepots() });
        this.updateAll();
    }

    setCharter(charter) {
        this.charter = charter;
        this.setupCharterGoalText();
        this.refreshOnboardingPanel();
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

    // Keep the welcome copy in sync with the active charter definition.
    setupCharterGoalText() {
        const definition = this.charter.definition;
        const target = document.getElementById('charter-target-text');
        const days = document.getElementById('charter-days-text');
        if (target) target.textContent = this.formatNumber(definition.target);
        if (days) days.textContent = definition.days;
        const extra = document.getElementById('charter-goal-extra');
        if (extra) {
            extra.textContent =
                definition.minActiveRoutes > 0
                    ? ` with at least ${definition.minActiveRoutes} active routes`
                    : '';
        }
    }

    // Shared tier choice + trade-off readout. The buy button stays enabled so
    // an unaffordable purchase still uses the existing error-toast path.
    setupTierSelector() {
        const options = document.getElementById('vehicle-tier-options');
        if (!options) return;
        options.addEventListener('click', (event) => {
            const option = event.target.closest('[data-tier]');
            if (!option || !getTier(option.dataset.tier).id) return;
            this.selectVehicleTier(option.dataset.tier);
        });
    }

    selectVehicleTier(tierId) {
        const ids = availableTierIds(
            this.vehicleManager.getCount(),
            this.charter?.charterId ?? BALANCE.defaultCharter
        );
        if (!ids.includes(tierId)) return;
        const tier = getTier(tierId);
        this.selectedTierId = tier.id;
        this.refreshTierPanel();
        this.refreshOnboardingPanel();
    }

    // The comparison route: the best active player route, or the planner's best
    // candidate when the player has no route yet. All numbers come from balance.
    comparisonRoute() {
        const ctx = this.planner?.ctx ?? null;
        const candidates = ctx?.starSystemManager
            ? bestTradesFrom(
                  ctx,
                  this.selectedSystem?.id ?? ctx.starSystemManager.starSystems[0]?.id,
                  {
                      limit: 1,
                  }
              )
            : [];
        return bestComparisonRoute(this.routeManager.routes ?? [], candidates);
    }

    refreshTierPanel() {
        const ids = availableTierIds(
            this.vehicleManager.getCount(),
            this.charter?.charterId ?? BALANCE.defaultCharter
        );
        // Keep the shop's default selection (hauler) unless the saved choice
        // is gone; the starter courier is offered as an extra visible option,
        // never silently selected for the player.
        if (!ids.includes(this.selectedTierId))
            this.selectedTierId = ids.includes('hauler') ? 'hauler' : ids[0];
        const tier = getTier(this.selectedTierId);
        this.selectedTierId = tier.id;
        const name = document.getElementById('vehicle-tier-name');
        const price = document.querySelector('#btn-buy-vehicle [data-price="vehicleCost"]');
        const button = document.getElementById('btn-buy-vehicle');
        const options = document.getElementById('vehicle-tier-options');
        const readout = document.getElementById('vehicle-tier-tradeoff');

        if (name) name.textContent = tier.label;
        if (price) price.textContent = this.formatNumber(tier.cost);
        if (button) {
            const affordable = this.gameState.credits >= tier.cost;
            button.title = `Cost: ${this.formatTitleNumber(tier.cost)} credits`;
            button.classList.toggle('tier-unaffordable', !affordable);
        }
        if (options) {
            for (const option of options.querySelectorAll('[data-tier]')) {
                const available = ids.includes(option.dataset.tier);
                option.hidden = !available;
                option.setAttribute('aria-pressed', String(option.dataset.tier === tier.id));
                option.classList.toggle(
                    'tier-unaffordable',
                    available && this.gameState.credits < getTier(option.dataset.tier).cost
                );
            }
        }
        if (!readout) return;
        const route = this.comparisonRoute();
        const rows = tierTradeoffs(route, this.eventManager ?? null).filter((row) =>
            ids.includes(row.id)
        );
        const net = (row) => `${row.netPerDay >= 0 ? '+' : ''}${this.formatNumber(row.netPerDay)}`;
        const compact = (value) => `${Math.floor(value / 1000)}k`;
        readout.innerHTML = rows
            .map(
                (row) =>
                    `<div class="tier-row${row.id === tier.id ? ' tier-row-selected' : ''}" data-tier-row="${row.id}" title="${this.formatNumber(row.cost)} credits">` +
                    `<strong>${row.label}</strong> ${compact(row.cost)} cr · ` +
                    `${row.capacity}u · ${row.daysPerHop.toFixed(2)}d/hop · ${net(row)}cr/day` +
                    `</div>`
            )
            .join('');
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
            if (button) button.title = `Cost: ${this.formatTitleNumber(BALANCE[key])} credits`;
        }
    }

    // SFX are observational: no result, toast or economy value changes here.
    sfx(name) {
        this.audio?.play(name);
    }

    // Titles keep ordinary spaces so external tooling can match them exactly;
    // visible numbers use NBSP via formatNumber().
    formatTitleNumber(value) {
        return this.formatNumber(value).replace(/\u00a0/g, ' ');
    }

    // NBSP keeps grouped digits on one line inside narrow action buttons.
    formatNumber(value) {
        return Math.floor(value)
            .toString()
            .replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
    }

    setSaveManager(saveManager, saveCallback, resetCallback) {
        this.saveManager = saveManager;
        this.saveCallback = saveCallback;
        this.resetCallback = resetCallback;
        const savedTier = saveManager.loadGame()?.selectedTier;
        if (savedTier) this.selectVehicleTier(savedTier);
        this.setupSaveButtonListeners();
    }

    setupButtonListeners() {
        document
            .getElementById('btn-buy-depot')
            .addEventListener('click', (event) => this.buyDepot(event.currentTarget));
        document
            .getElementById('btn-buy-warehouse')
            .addEventListener('click', (event) => this.buyWarehouse(event.currentTarget));
        document
            .getElementById('btn-buy-vehicle')
            .addEventListener('click', (event) => this.buyVehicle(event.currentTarget));
        document
            .getElementById('btn-buy-slot')
            .addEventListener('click', (event) => this.buyPortSlot(event.currentTarget));
        document
            .getElementById('btn-create-route')
            .addEventListener('click', (event) => this.createRoute(event.currentTarget));
        document
            .getElementById('btn-buy-exclusive')
            .addEventListener('click', (event) => this.buyExclusiveRights(event.currentTarget));
    }

    // One delegated listener survives the route list being re-rendered.
    setupRouteCloseListener() {
        attachRouteCloseListener(this, () => this.updateAll());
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
        // The hint names the selected star (buy here / press Plan here), so it
        // must follow the selection rather than wait for the next day tick.
        this.refreshOnboardingPanel();
    }

    buyDepot(button) {
        if (!this.selectedSystem) {
            toast('Please select a star system first', 'error');
            this.sfx('error');
            return;
        }
        // Rendering disables the button, but programmatic calls (and stale
        // handlers) must not spend credits on a depot that changes nothing.
        const reason = depotPurchaseBlock(this);
        if (reason !== null) {
            toast(reason, 'error');
            this.sfx('error');
            return;
        }
        if (!this.gameState.spend(BALANCE.depotCost)) {
            toast('Not enough credits!', 'error');
            this.sfx('error');
            return;
        }

        this.gameState.addDepot(this.selectedSystem.id);
        toast(`Depot purchased at ${this.selectedSystem.name}.`, 'success');
        this.sfx('purchase');
        this.notifyOnboarding('depot', { depotCount: this.gameState.getTotalDepots() });
        this.updateAll();
        pulse(button);
    }

    buyWarehouse(button) {
        if (!this.selectedSystem) {
            toast('Please select a star system first', 'error');
            this.sfx('error');
            return;
        }
        if (!this.gameState.spend(BALANCE.warehouseCost)) {
            toast('Not enough credits!', 'error');
            this.sfx('error');
            return;
        }

        this.gameState.addWarehouse(this.selectedSystem.id);
        toast(`Warehouse built at ${this.selectedSystem.name}.`, 'success');
        this.sfx('purchase');
        this.updateAll();
        pulse(button);
    }

    buyVehicle(button) {
        const tier = getTier(this.selectedTierId);
        const ids = availableTierIds(
            this.vehicleManager.getCount(),
            this.charter?.charterId ?? BALANCE.defaultCharter
        );
        if (!ids.includes(tier.id)) {
            toast('That freighter is no longer available.', 'error');
            return;
        }
        if (!this.gameState.spend(tier.cost)) {
            toast('Not enough credits!', 'error');
            this.sfx('error');
            return;
        }

        const vehicle = this.vehicleManager.createVehicle(tier.id);
        toast(
            `${tier.id === BALANCE.defaultVehicleTier ? 'Freighter' : tier.label} purchased: ${vehicle.name} is now Idle.`,
            'success'
        );
        this.sfx('purchase');
        this.notifyOnboarding('freighter', { vehicleCount: this.vehicleManager.getCount() });
        this.updateAll();
        pulse(button);
    }

    buyPortSlot(button) {
        if (!this.selectedSystem) {
            toast('Please select a star system first', 'error');
            this.sfx('error');
            return;
        }
        if (!this.gameState.spend(BALANCE.portSlotCost)) {
            toast('Not enough credits!', 'error');
            this.sfx('error');
            return;
        }

        this.gameState.addPortSlot(this.selectedSystem.id);
        toast(`Port slot added at ${this.selectedSystem.name}.`, 'success');
        this.sfx('purchase');
        this.updateAll();
        pulse(button);
    }

    createRoute(button) {
        const fromId = parseInt(document.getElementById('route-from').value);
        const toId = parseInt(document.getElementById('route-to').value);
        const goodId = document.getElementById('route-good').value;
        const vehicleId = parseInt(document.getElementById('route-vehicle').value);

        if (isNaN(fromId) || isNaN(toId) || !goodId || isNaN(vehicleId)) {
            toast('Please fill all route fields', 'error');
            this.sfx('error');
            return;
        }

        const result = this.routeManager.createRoute(fromId, toId, goodId, vehicleId);

        if (!result.success) {
            toast(result.error, 'error');
            this.sfx('error');
            return;
        }

        const from = this.starSystemManager.getSystem(fromId)?.name ?? fromId;
        const to = this.starSystemManager.getSystem(toId)?.name ?? toId;
        const good = this.gameState.getGoodByName(goodId)?.name ?? goodId;
        toast(`Route created: ${from} → ${to} (${good})`, 'success');
        this.sfx('route');
        this.notifyOnboarding('route', { routeId: result.route.id });
        this.updateAll();
        pulse(button);
    }

    updateAll() {
        this.renderEventModal();
        this.renderEventChips();
        // State-changing actions invalidate both trade searches; day changes are
        // handled by DayCache itself. updateSelectedSystemUI() then refreshes rows.
        this.bestTradesPanel?.invalidate();
        this.tooltipCache.clear();
        this.updateStats();
        this.updateSelectedSystemUI();
        this.updateRouteSelectors();
        this.updateRouteList();
        this.updateVehicleList();
        this.refreshTierPanel();
        this.planner?.refresh();
    }

    updateStats() {
        this.renderEventChips();
        const creditsValue = Math.floor(this.gameState.credits);
        const incomeValue = Math.floor(this.routeManager.calculateDailyIncome());
        const creditsEl = document.getElementById('credits');
        const incomeEl = document.getElementById('daily-income');
        if (creditsEl) {
            creditsEl.textContent = creditsValue;
            this.setSignedValueClass(creditsEl, creditsValue);
        }
        if (incomeEl) {
            incomeEl.textContent = incomeValue;
            this.setSignedValueClass(incomeEl, incomeValue);
        }
        document.getElementById('day').textContent = this.gameState.day;
        document.getElementById('vehicle-count').textContent = this.vehicleManager.getCount();
        document.getElementById('depot-count').textContent = this.gameState.getTotalDepots();
        document.getElementById('warehouse-count').textContent =
            this.gameState.getTotalWarehouses();
        document.getElementById('route-count').textContent =
            this.routeManager.getActiveRoutes().length;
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

    // A day tick moves credits past tier prices: refresh the shop's
    // affordability classes after any state change (purchase, day tick,
    // reload) or they go stale until the next click. Kept separate from
    // updateStats so callers that only need the counters do not rerun the
    // best-trades comparison twice.
    refreshShop() {
        this.refreshTierPanel();
    }

    // Semantic HUD colour: warning (amber) for a positive-but-thin buffer,
    // negative (coral) for a loss. Positive values keep the terminal green.
    setSignedValueClass(element, value) {
        element.classList.remove('value-positive', 'value-negative', 'value-warning');
        if (value < 0) element.classList.add('value-negative');
        else if (value === 0) element.classList.add('value-warning');
        else element.classList.add('value-positive');
    }

    // Short red-days counter next to the charter bar; hidden while solvent.
    updateBankruptcyWarning() {
        const badge = document.getElementById('bankruptcy-warning');
        if (!badge) return;
        const days = this.gameState.negativeCreditDays ?? 0;
        // Mirror the counter under the ticket's `negativeDays` name for callers
        // that read the HUD-facing property; GameState remains untouched.
        this.gameState.negativeDays = days;
        badge.hidden = days <= 0;
        if (days > 0) {
            badge.textContent = `In the red: ${days}/${BALANCE.bankruptDays} days`;
            badge.setAttribute('role', 'status');
        } else {
            badge.textContent = '';
        }
    }

    updateCharter() {
        this.refreshOnboardingPanel();
        this.updateBankruptcyWarning();
        const text = document.getElementById('charter-progress-text');
        const fill = document.getElementById('charter-bar-fill');
        if (!text || !fill) return;

        const definition = this.charter.definition;
        text.textContent = `${this.formatNumber(Math.max(0, this.gameState.credits))} / ${this.formatNumber(
            definition.target
        )} cr · Day ${this.gameState.day} / ${definition.days}`;
        const percent = Math.max(
            0,
            Math.min(100, (this.gameState.credits / definition.target) * 100)
        );
        fill.style.width = `${percent}%`;
        fill.style.background = this.charter?.isLost ? '#f00' : '#0f0';
    }

    isCharterOverlayOpen() {
        return this.overlayOpen;
    }

    // DOM-free view of both dispatch choices: the trade-off in exact numbers.
    // Choice B is always free (cost 0) and is never disabled, even when the
    // player is in the red; only Choice A can be unaffordable.
    static eventChoiceViews(choices, credits) {
        const cursor = Number.isFinite(credits) ? credits : 0;
        return (choices ?? []).map((choice) => {
            const key = String(choice.key);
            const cost = key === 'B' ? 0 : Number.isFinite(choice.cost) ? choice.cost : 0;
            const unaffordable = key === 'A' && cost > cursor;
            const format = (value) =>
                String(Math.floor(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
            const description = choice.description ?? '';
            const price = cost > 0 ? `${format(cost)} cr` : '0 cr';
            // The effect and the cost have their own lines; the note only adds what they do not say.
            const note = unaffordable
                ? `Requires ${format(cost)} cr — you have ${format(Math.max(0, cursor))} cr`
                : key === 'B' && !description
                  ? 'Free action — always available'
                  : '';
            return {
                key,
                label: choice.label ?? '',
                cost,
                description,
                costText: price,
                disabled: unaffordable,
                note,
            };
        });
    }

    // DOM-free helpers, unit-tested for ranked order and best-run wording.
    static rankedStandings(players, credits) {
        return [
            ...(players ?? []).map((p) => ({ name: p.name, credits: p.credits, isPlayer: false })),
            { name: 'Your company', credits, isPlayer: true },
        ].sort((a, b) => b.credits - a.credits);
    }

    static bestResultText(best) {
        const grouped = Math.floor(best.credits)
            .toString()
            .replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
        return best.credits < 0
            ? `Best run so far: ${grouped} cr (Day ${best.day})`
            : `Best result: ${grouped} cr on Day ${best.day}`;
    }

    // Escape generated names before embedding them in render HTML.
    static escapeHtml(value) {
        return String(value).replace(
            /[&<>"']/g,
            (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
        );
    }

    showCharterOverlay(charter, best) {
        const overlay = document.getElementById('charter-overlay');
        if (!overlay) return;

        const won = charter.isWon;
        overlay.classList.toggle('charter-won', won);
        overlay.classList.toggle('charter-lost', !won);
        const activeRoutes = this.routeManager.getActiveRoutes().length;
        document.getElementById('charter-result-title').textContent = won
            ? '[+] Charter complete — you won!'
            : '[!] Charter failed — you lost';
        document.getElementById('charter-result-reason').textContent = resultText(
            charter,
            this.gameState,
            activeRoutes
        );

        const stats = document.getElementById('charter-stats');
        stats.innerHTML = `
            <div><span class="stat-label">Final credits:</span> <span class="stat-value">${this.formatNumber(
                this.gameState.credits
            )} cr</span></div>
            <div><span class="stat-label">Day:</span> <span class="stat-value">${this.gameState.day}</span></div>
            <div><span class="stat-label">Active routes:</span> <span class="stat-value">${
                activeRoutes
            }</span></div>
            <div><span class="stat-label">Freighters:</span> <span class="stat-value">${this.vehicleManager.getCount()}</span></div>`;

        const rivals = document.getElementById('charter-rivals');
        const players = this.aiCompetitorManager?.getAllAIPlayers() ?? [];
        const standings = UIManager.rankedStandings(players, this.gameState.credits);
        // Names are escaped above; only the fixed markup and formatted numbers
        // reach innerHTML, so rival names cannot inject markup.
        rivals.innerHTML = standings
            .map(
                (entry, index) =>
                    `<div class="standing-row${entry.isPlayer ? ' standing-player' : ''}">` +
                    `<span class="standing-rank">${index + 1}.</span> ` +
                    `<span class="standing-name">${UIManager.escapeHtml(entry.name)}</span>` +
                    `<span class="standing-credits">${this.formatNumber(entry.credits)} cr</span>` +
                    `</div>`
            )
            .join('');

        const bestElement = document.getElementById('charter-best');
        const bestResult = best ?? {
            credits: this.gameState.credits,
            day: this.gameState.day,
        };
        bestElement.textContent = UIManager.bestResultText(bestResult);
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
        renderSelectedSystem(this);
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
        renderRouteList(this);
    }

    updateVehicleList() {
        renderVehicleList(this);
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

    buyExclusiveRights(button) {
        const routeIdStr = document.getElementById('exclusive-route').value;
        if (!routeIdStr) {
            toast('Please select a route', 'error');
            this.sfx('error');
            return;
        }
        const routeId = parseInt(routeIdStr);

        const result = this.routeManager.purchaseExclusiveRights(routeId);

        if (!result.success) {
            toast(result.error, 'error');
            this.sfx('error');
            return;
        }

        toast(
            'Exclusive trade rights purchased! Rivals are evicted from this lane and cannot route it while you pay maintenance.',
            'success'
        );
        this.sfx('purchase');
        this.updateAll();
        pulse(button);
    }

    updateExclusiveRouteSelector() {
        renderExclusiveRouteSelector(this);
    }

    updateAICompetitors() {
        renderAICompetitors(this);
    }
}
