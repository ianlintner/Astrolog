// RoutePlannerPanel.js - map route planner UI: pick A, pick B, preview, create.
// State machine: idle -> origin(A) -> preview(A,B). All economics come from Planner.js.
import { previewRoute } from './Planner.js';
import { eventAccessors, fuelCost, netDailyIncome, tripDays } from './Economy.js';
import { toast } from './Notify.js';

const fmt = (value) =>
    Math.floor(value)
        .toString()
        .replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');

const escapeHtml = (text) =>
    String(text).replace(
        /[&<>"']/g,
        (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );

export class RoutePlannerPanel {
    // ctx = Planner context ({ starSystemManager, gameState, vehicleManager, routeManager,
    // marketPressure }); getSelected() returns the selected system; onChange() refreshes the UI.
    constructor({ ctx, renderer, getSelected, onChange, onRouteCreated, onStateChange, onSfx }) {
        this.ctx = ctx;
        this.renderer = renderer;
        this.getSelected = getSelected;
        this.onChange = onChange ?? (() => {});
        this.onRouteCreated = onRouteCreated ?? (() => {});
        this.onStateChange = onStateChange ?? (() => {});
        this.onSfx = onSfx ?? (() => {});

        this.state = 'idle';
        this.fromId = null;
        this.toId = null;
        this.goodId = null;
        this.vehicleId = null;
        this.lastHtml = null;

        this.panel = document.getElementById('route-preview');
        this.startButton = document.getElementById('btn-plan-from');
        this.startButton?.addEventListener('click', () => this.start());
        this.panel?.addEventListener('click', (event) => this.onPanelClick(event));
        this.panel?.addEventListener('change', (event) => this.onPanelChange(event));
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && this.state !== 'idle') this.cancel();
        });
        this.render();
    }

    get active() {
        return this.state !== 'idle';
    }

    start() {
        const origin = this.getSelected?.();
        if (!origin) {
            toast('Select a star system first', 'error');
            return;
        }
        this.state = 'origin';
        this.fromId = origin.id;
        this.toId = null;
        this.goodId = null;
        this.vehicleId = null;
        this.render();
    }

    // Open the preview directly for a known pair (used by BestTradesPanel's Plan button).
    startPair(fromId, toId) {
        const from = this.ctx.starSystemManager.getSystem(fromId);
        const to = this.ctx.starSystemManager.getSystem(toId);
        if (!from || !to || fromId === toId) {
            this.start();
            return;
        }
        this.state = 'preview';
        this.fromId = fromId;
        this.toId = toId;
        this.goodId = null;
        this.vehicleId = null;
        this.render();
    }

    cancel() {
        this.state = 'idle';
        this.fromId = null;
        this.toId = null;
        this.render();
    }

    // Map click while planning. Returns true when the click was consumed.
    handleSystemClick(system) {
        if (!this.active) return false;
        if (system.id !== this.fromId) {
            this.toId = system.id;
            this.goodId = null;
            this.state = 'preview';
            this.render();
        }
        return true;
    }

    swap() {
        if (this.state !== 'preview') return;
        [this.fromId, this.toId] = [this.toId, this.fromId];
        this.goodId = null;
        this.render();
    }

    onPanelClick(event) {
        const button = event.target.closest('button');
        if (!button) return;
        if (button.id === 'btn-plan-cancel') this.cancel();
        else if (button.id === 'btn-plan-swap') this.swap();
        else if (button.id === 'btn-plan-create') this.create();
    }

    onPanelChange(event) {
        const input = event.target;
        if (input.name === 'plan-good') this.goodId = input.value;
        else if (input.id === 'plan-vehicle') this.vehicleId = parseInt(input.value, 10);
        else return;
        this.render();
    }

    selectedVehicle(idle) {
        return idle.find((v) => v.id === this.vehicleId) ?? idle[0] ?? null;
    }

    create() {
        if (this.state !== 'preview') return;
        const idle = this.ctx.vehicleManager.getAvailableVehicles();
        const vehicle = this.selectedVehicle(idle);
        const preview = previewRoute(this.ctx, this.fromId, this.toId, { vehicle });
        const option = preview.options.find((o) => o.good === this.goodId) ?? preview.options[0];
        if (!preview.ok || !option || !vehicle) {
            toast(preview.reason ?? 'Route cannot be created', 'error');
            this.onSfx('error');
            return;
        }
        const result = this.ctx.routeManager.createRoute(
            this.fromId,
            this.toId,
            option.good,
            vehicle.id
        );
        if (!result.success) {
            toast(result.error, 'error');
            this.onSfx('error');
            return;
        }
        toast(
            `Route created: ${preview.fromName} → ${preview.toName} (${option.goodName})`,
            'success'
        );
        this.onSfx('route');
        this.onRouteCreated(result.route.id);
        this.cancel();
        this.onChange();
    }

    // Re-derive the panel from live game state (prices, idle freighters, depots).
    refresh() {
        if (this.active && !this.ctx.starSystemManager.getSystem(this.fromId)) this.cancel();
        else this.render();
    }

    render() {
        if (!this.panel) return;
        let html = '';
        let plan = null;
        if (this.state === 'origin') {
            const from = this.ctx.starSystemManager.getSystem(this.fromId);
            html = `<h3>Plan route</h3>
                <p>From <strong>${escapeHtml(from.name)}</strong>: click the destination system on the map.</p>
                <button type="button" id="btn-plan-cancel">Cancel</button>`;
        } else if (this.state === 'preview') {
            const built = this.renderPreview();
            html = built.html;
            plan = built.plan;
        }
        this.panel.style.display = this.state === 'idle' ? 'none' : 'block';
        this.renderer?.setPlan?.(plan);
        this.onStateChange(this.state);
        if (html === this.lastHtml) return;
        this.lastHtml = html;
        this.panel.innerHTML = html;
    }

    renderPreview() {
        const idle = this.ctx.vehicleManager.getAvailableVehicles();
        const vehicle = this.selectedVehicle(idle);
        this.vehicleId = vehicle?.id ?? null;
        const preview = previewRoute(this.ctx, this.fromId, this.toId, { vehicle });
        const options = preview.options;
        if (!options.some((o) => o.good === this.goodId)) this.goodId = options[0]?.good ?? null;

        const rows = options
            .map(
                (o) => `<tr>
                    <td><input type="radio" name="plan-good" value="${escapeHtml(o.good)}" ${
                        o.good === this.goodId ? 'checked' : ''
                    } aria-label="${escapeHtml(o.goodName)}"></td>
                    <td>${escapeHtml(o.goodName)}</td>
                    <td>${fmt(o.margin)}cr/unit</td>
                    <td>${fmt(o.netPerTrip)}cr</td>
                    <td class="plan-net-day">${fmt(o.netPerDay)}cr</td>
                    <td class="plan-delta-day">${fmt(o.deltaNetPerDay)}cr</td>
                </tr>`
            )
            .join('');
        const table = options.length
            ? `<table class="plan-options">
                <tr><th></th><th>Good</th><th>Margin</th><th>Net/trip</th><th>Net/day (delivery)</th><th title="Change to Daily Income (net) after saturation">Δ net/day</th></tr>${rows}</table>`
            : '';
        const freighter = idle.length
            ? `<label>Freighter <select id="plan-vehicle">${idle
                  .map(
                      (v) =>
                          `<option value="${v.id}" ${v.id === this.vehicleId ? 'selected' : ''}>${escapeHtml(v.name)}</option>`
                  )
                  .join('')}</select></label>`
            : '';
        const reason = preview.ok
            ? ''
            : `<p class="plan-reason" id="plan-reason">${escapeHtml(preview.reason ?? '')}</p>`;
        // Trip summary for the selected good, with today's dispatch modifiers
        // (same accessors the payouts use): trip days, fuel and the modifier notes.
        const selected = options.find((o) => o.good === this.goodId) ?? options[0] ?? null;
        let route = '';
        if (preview.path) {
            const shown = {
                from: this.fromId,
                to: this.toId,
                good: selected?.good ?? null,
                path: preview.path,
            };
            const events = eventAccessors(shown, this.ctx.eventManager);
            const notes = [];
            if (events.speed !== 1) notes.push(`speed ×${events.speed}`);
            if (events.fuel !== 1) notes.push(`fuel ×${events.fuel}`);
            if (events.margin !== 1) notes.push(`margin ×${events.margin}`);
            const modifierNote = notes.length
                ? ` <span class="plan-events" id="plan-events">Dispatch: ${escapeHtml(
                      notes.join(' · ')
                  )}</span>`
                : '';
            route = `<p id="plan-summary">${preview.hops} hop${preview.hops === 1 ? '' : 's'} · ${tripDays(
                preview.path,
                events.speed
            )} days/trip · fuel ${fmt(fuelCost(preview.path, events.fuel))}cr/trip${modifierNote}</p>`;
        }

        // Planner.deltaNetPerDay is on the netDailyIncome basis (no warehouse
        // bonus), so adding it to the HUD's Daily Income (net) is consistent.
        const currentNet = netDailyIncome(
            this.ctx.routeManager?.routes ?? [],
            this.ctx.vehicleManager?.vehicles ?? [],
            this.ctx.gameState?.tradeRights?.length ?? 0,
            this.ctx.eventManager ?? null
        );
        const note = selected
            ? `<p class="plan-prospective" id="plan-prospective">Prospective net after creating: ${fmt(
                  currentNet + selected.deltaNetPerDay
              )}cr/day (${selected.deltaNetPerDay >= 0 ? '+' : ''}${fmt(
                  selected.deltaNetPerDay
              )}cr/day change)${
                  selected.saturation > 0
                      ? `<br><span class="plan-saturation" id="plan-saturation">Saturates existing lane (${fmt(
                            selected.saturation
                        )}cr/day lost on current routes); total net: ${fmt(
                            currentNet + selected.deltaNetPerDay
                        )}cr/day</span>`
                      : ''
              }</p>`
            : '';

        const html = `<h3>Plan route</h3>
            <p><strong>${escapeHtml(preview.fromName ?? '?')}</strong> → <strong>${escapeHtml(
                preview.toName ?? '?'
            )}</strong></p>
            ${route}${table}${freighter}${note}${reason}
            <div>
                <button type="button" id="btn-plan-create" ${preview.ok ? '' : 'disabled'}>Create</button>
                <button type="button" id="btn-plan-swap">Swap</button>
                <button type="button" id="btn-plan-cancel">Cancel</button>
            </div>`;
        const to = this.ctx.starSystemManager.getSystem(this.toId);
        return {
            html,
            plan: preview.path ? { path: preview.path, from: this.fromId, to: to.id } : null,
        };
    }
}
