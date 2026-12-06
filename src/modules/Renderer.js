// Renderer.js - Canvas rendering engine
import { estimateLabelWidth, LABEL_FONT_SIZE, layoutLabels } from './LabelLayout.js';
import { aiRouteStyle, routeColorForGood, routeLegend } from './RouteColors.js';
import { tripProgress } from './Economy.js';
import { pointOnPath, visualPosition } from './Motion.js';
import { tierMarker } from './TierBuyPanel.js';
import {
    createStarfield,
    hexToRgba,
    starAppearanceForColor,
    STARFIELD_SEED,
    wrap,
} from './Starfield.js';

export class Renderer {
    constructor(
        canvas,
        starSystemManager,
        gameState,
        vehicleManager,
        routeManager,
        aiCompetitorManager
    ) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.starSystemManager = starSystemManager;
        this.gameState = gameState;
        this.vehicleManager = vehicleManager;
        this.routeManager = routeManager;
        this.aiCompetitorManager = aiCompetitorManager;

        this.camera = {
            x: 0,
            y: 0,
            zoom: 1,
            targetX: 0,
            targetY: 0,
        };

        // Touch hint wording is shorter so it clears the fixed Help button.
        this.touchMode =
            typeof window !== 'undefined' &&
            (window.matchMedia?.('(max-width: 600px)').matches ||
                (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0));

        this.selectedSystem = null;
        this.plan = null;

        // Procedural art is generated once. Both caches are keyed so panning and
        // zooming never allocate gradients or re-measure label text per frame.
        this.starfield = createStarfield(STARFIELD_SEED);
        this.glowCache = new Map();
        this.labelWidthCache = new Map();
        this.rivalSystems = new Map();

        // Delivery floaters: small canvas-drawn "+N cr" labels. No DOM per floater.
        this.floaters = [];
        this.totalDeliveryFloaters = 0;

        // Visual-only day progress set by Game each frame. Test hook: the
        // world point drawn for each active player vehicle this frame.
        this.dayProgress = 0;
        this.lastVehiclePoints = new Map();
    }

    setSelectedSystem(system) {
        this.selectedSystem = system;
    }

    // Route being planned: { path: [systemId...], from, to } or null.
    setPlan(plan) {
        this.plan = plan;
    }

    centerCamera(centerX, centerY) {
        this.camera.x = -(centerX - this.canvas.width / 2);
        this.camera.y = -(centerY - this.canvas.height / 2);
        this.camera.targetX = this.camera.x;
        this.camera.targetY = this.camera.y;
    }

    updateCamera() {
        const smoothing = 0.1;
        this.camera.x += (this.camera.targetX - this.camera.x) * smoothing;
        this.camera.y += (this.camera.targetY - this.camera.y) * smoothing;
    }

    panCamera(dx, dy) {
        this.camera.targetX = this.camera.x + dx;
        this.camera.targetY = this.camera.y + dy;
        this.camera.x = this.camera.targetX;
        this.camera.y = this.camera.targetY;
    }

    // `focal` is an optional screen point (canvas-local CSS px). When given,
    // the world point under it stays fixed while zooming. Omitting it keeps
    // the original behaviour of zooming around the canvas origin.
    zoomCamera(delta, focal) {
        const previous = this.camera.zoom;
        const next = Math.max(0.3, Math.min(2, previous * delta));
        if (!focal || next === previous) {
            this.camera.zoom = next;
            return;
        }
        const world = this.screenToWorld(focal.x, focal.y);
        this.camera.zoom = next;
        this.camera.x = focal.x - world.x * next;
        this.camera.y = focal.y - world.y * next;
        // updateCamera() runs every frame and eases x/y toward these targets;
        // without syncing them the focal point drifts back on the next frame.
        this.camera.targetX = this.camera.x;
        this.camera.targetY = this.camera.y;
    }

    worldToScreen(worldX, worldY) {
        return {
            x: worldX * this.camera.zoom + this.camera.x,
            y: worldY * this.camera.zoom + this.camera.y,
        };
    }

    screenToWorld(screenX, screenY) {
        return {
            x: (screenX - this.camera.x) / this.camera.zoom,
            y: (screenY - this.camera.y) / this.camera.zoom,
        };
    }

    render() {
        const ctx = this.ctx;
        const cam = this.camera;

        ctx.fillStyle = '#05070d';
        ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

        this.renderStarfield(ctx);
        this.refreshRivalSystems();

        ctx.save();
        ctx.translate(cam.x, cam.y);
        ctx.scale(cam.zoom, cam.zoom);

        this.renderHyperLanes(ctx);
        this.renderActiveRoutes(ctx);
        this.renderAIRoutes(ctx);
        this.renderStarSystems(ctx);
        this.renderPlan(ctx);

        ctx.restore();

        // Screen-space overlays keep their pixel size at every zoom level.
        this.renderLabels(ctx);
        this.renderLegend(ctx);
        this.renderDeliveryFloaters(ctx);
        this.renderInstructions(ctx);
    }

    // Three deterministic layers scroll at fractions of the camera pan. Stars
    // wrap inside a tile, so the field is endless without generating per frame.
    renderStarfield(ctx) {
        const { tile, layers } = this.starfield;
        const { width, height } = this.canvas;
        for (const layer of layers) {
            const offsetX = wrap(-this.camera.x * layer.factor, tile);
            const offsetY = wrap(-this.camera.y * layer.factor, tile);
            ctx.fillStyle = layer.stars[0]?.tint || '#ffffff';
            for (const star of layer.stars) {
                const x = wrap(star.x + offsetX, tile);
                const y = wrap(star.y + offsetY, tile);
                if (x > width || y > height) continue;
                ctx.fillStyle = star.tint;
                ctx.fillRect(x, y, star.radius, star.radius);
            }
        }
    }

    refreshRivalSystems() {
        this.rivalSystems.clear();
        if (!this.aiCompetitorManager) return;
        this.aiCompetitorManager.getAllAIPlayers().forEach((ai, index) => {
            Object.entries(ai.depots || {}).forEach(([id, count]) => {
                if (count > 0 && !this.rivalSystems.has(Number(id))) {
                    this.rivalSystems.set(Number(id), index);
                }
            });
        });
    }

    glowGradient(ctx, color, haloRadius, glowAlpha) {
        const key = `${color}|${haloRadius}|${glowAlpha}`;
        let gradient = this.glowCache.get(key);
        if (!gradient) {
            gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, haloRadius);
            gradient.addColorStop(0, hexToRgba(color, glowAlpha));
            gradient.addColorStop(0.3, hexToRgba(color, glowAlpha * 0.35));
            gradient.addColorStop(1, hexToRgba(color, 0));
            this.glowCache.set(key, gradient);
        }
        return gradient;
    }

    labelWidth(text) {
        const key = `${Math.round(this.camera.zoom * 10)}|${text}`;
        let width = this.labelWidthCache.get(key);
        if (width === undefined) {
            width = estimateLabelWidth(text, LABEL_FONT_SIZE);
            if (this.labelWidthCache.size > 600) this.labelWidthCache.clear();
            this.labelWidthCache.set(key, width);
        }
        return width;
    }

    // Queue a floater from a RouteManager delivery event. Coordinates are
    // captured at queue time; the label is drawn in screen space in render().
    queueDeliveryFloater(event) {
        if (!event || !Number.isFinite(event.earned)) return;
        const system = this.starSystemManager.starSystems[event.to];
        if (!system) return;
        this.floaters.push({
            x: system.x,
            y: system.y,
            amount: event.earned,
            born: Date.now(),
        });
        this.totalDeliveryFloaters += 1;
        if (this.floaters.length > 24) this.floaters.shift();
    }

    renderDeliveryFloaters(ctx) {
        const lifetime = 1000;
        const now = Date.now();
        this.floaters = this.floaters.filter((floater) => now - floater.born < lifetime);
        for (const floater of this.floaters) {
            const age = Math.max(0, Math.min(1, (now - floater.born) / lifetime));
            const point = this.worldToScreen(floater.x, floater.y);
            ctx.save();
            ctx.globalAlpha = 1 - age;
            ctx.fillStyle = '#8dff9f';
            ctx.font = 'bold 13px Courier New';
            ctx.textAlign = 'center';
            ctx.fillText(`+${Math.floor(floater.amount)} cr`, point.x, point.y - 14 - age * 28);
            ctx.restore();
        }
    }

    renderHyperLanes(ctx) {
        ctx.strokeStyle = '#12432f';
        ctx.lineWidth = 1;
        this.starSystemManager.hyperLanes.forEach((lane) => {
            const sys1 = this.starSystemManager.starSystems[lane.from];
            const sys2 = this.starSystemManager.starSystems[lane.to];

            ctx.beginPath();
            ctx.moveTo(sys1.x, sys1.y);
            ctx.lineTo(sys2.x, sys2.y);
            ctx.stroke();
        });
    }

    renderActiveRoutes(ctx) {
        this.routeManager.routes.forEach((route) => {
            if (route.active) {
                const vehicle = this.vehicleManager.getVehicle(route.vehicleId);
                const color = routeColorForGood(route.good);

                // Draw route path in the good's fixed lane colour.
                ctx.strokeStyle = color;
                ctx.lineWidth = 2.5;
                ctx.beginPath();

                for (let i = 0; i < route.path.length - 1; i++) {
                    const sys1 = this.starSystemManager.starSystems[route.path[i]];
                    const sys2 = this.starSystemManager.starSystems[route.path[i + 1]];

                    if (i === 0) {
                        ctx.moveTo(sys1.x, sys1.y);
                    }
                    ctx.lineTo(sys2.x, sys2.y);
                }
                ctx.stroke();

                // Draw vehicle at its smoothly interpolated VISUAL position.
                // vehicle.position (simulation state) is never mutated here.
                const perDay = tripProgress(route.path, vehicle.speed);
                const drawnFraction = visualPosition(vehicle.position, perDay, this.dayProgress);
                const { x: vx, y: vy } = pointOnPath(
                    route.path,
                    this.starSystemManager.starSystems,
                    drawnFraction
                );
                this.lastVehiclePoints.set(route.vehicleId, {
                    x: vx,
                    y: vy,
                    fraction: drawnFraction,
                });

                const marker = tierMarker(vehicle.tier);
                ctx.fillStyle = marker.color;
                ctx.beginPath();
                ctx.arc(vx, vy, marker.radius, 0, Math.PI * 2);
                ctx.fill();
                ctx.strokeStyle = color;
                ctx.lineWidth = 1;
                ctx.stroke();
            }
        });
    }

    renderAIRoutes(ctx) {
        if (!this.aiCompetitorManager) return;

        const aiPlayers = this.aiCompetitorManager.getAllAIPlayers();

        aiPlayers.forEach((aiPlayer, aiIndex) => {
            const style = aiRouteStyle(aiIndex);

            aiPlayer.routes.forEach((route) => {
                if (route.active) {
                    const vehicle = aiPlayer.vehicles.find((v) => v.id === route.vehicleId);
                    if (!vehicle) return;

                    // Dashed lanes plus a rival-specific dash rhythm and hue.
                    ctx.strokeStyle = style.color;
                    ctx.lineWidth = 1.5;
                    ctx.setLineDash(style.dash);
                    ctx.beginPath();

                    for (let i = 0; i < route.path.length - 1; i++) {
                        const sys1 = this.starSystemManager.starSystems[route.path[i]];
                        const sys2 = this.starSystemManager.starSystems[route.path[i + 1]];

                        if (i === 0) {
                            ctx.moveTo(sys1.x, sys1.y);
                        }
                        ctx.lineTo(sys2.x, sys2.y);
                    }
                    ctx.stroke();
                    ctx.setLineDash([]);

                    // Draw AI vehicle at an interpolated visual position only.
                    if (!route.path || route.path.length < 2) return;
                    const perDay = tripProgress(route.path, vehicle.speed);
                    const drawnFraction = visualPosition(
                        vehicle.position,
                        perDay,
                        this.dayProgress
                    );
                    const { x: vx, y: vy } = pointOnPath(
                        route.path,
                        this.starSystemManager.starSystems,
                        drawnFraction
                    );

                    ctx.fillStyle = style.color;
                    ctx.beginPath();
                    ctx.arc(vx, vy, 3, 0, Math.PI * 2);
                    ctx.fill();
                }
            });
        });
    }

    renderStarSystems(ctx) {
        this.starSystemManager.starSystems.forEach((system) => {
            const hasDepot = this.gameState.getDepotCount(system.id) > 0;
            const hasWarehouse = this.gameState.getWarehouseCount(system.id) > 0;
            const appearance = starAppearanceForColor(system.color);
            const { x, y } = system;

            // Halo: a cached gradient painted from the star's centre.
            ctx.save();
            ctx.translate(x, y);
            ctx.fillStyle = this.glowGradient(
                ctx,
                system.color,
                appearance.haloRadius,
                appearance.glowAlpha
            );
            ctx.beginPath();
            ctx.arc(0, 0, appearance.haloRadius, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();

            // Bright core.
            ctx.fillStyle = system.color;
            ctx.beginPath();
            ctx.arc(x, y, appearance.radius, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = 'rgba(255,255,255,0.75)';
            ctx.beginPath();
            ctx.arc(x, y, appearance.radius * 0.4, 0, Math.PI * 2);
            ctx.fill();

            // Player depot: green diamond. Distinct shapes (not just rings)
            // separate owned infrastructure from rival presence at a glance.
            if (hasDepot) {
                ctx.strokeStyle = '#6dff8a';
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.moveTo(x, y - 9);
                ctx.lineTo(x + 9, y);
                ctx.lineTo(x, y + 9);
                ctx.lineTo(x - 9, y);
                ctx.closePath();
                ctx.stroke();
            }

            // Player warehouse: cyan square outside the depot diamond.
            if (hasWarehouse) {
                ctx.strokeStyle = '#67e8f9';
                ctx.lineWidth = 1.5;
                ctx.strokeRect(x - 12, y - 12, 24, 24);
            }

            // Rival depots: dashed ring in that rival's lane colour.
            const rivalIndex = this.rivalSystems.get(system.id);
            if (rivalIndex !== undefined) {
                ctx.strokeStyle = aiRouteStyle(rivalIndex).color;
                ctx.lineWidth = 1.5;
                ctx.setLineDash([3, 3]);
                ctx.beginPath();
                ctx.arc(x, y, 15, 0, Math.PI * 2);
                ctx.stroke();
                ctx.setLineDash([]);
            }

            // Highlight selected system (kept from the original renderer).
            if (this.selectedSystem && this.selectedSystem.id === system.id) {
                ctx.strokeStyle = '#ffe680';
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.arc(x, y, 19, 0, Math.PI * 2);
                ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(x - 24, y);
                ctx.lineTo(x - 20, y);
                ctx.moveTo(x + 20, y);
                ctx.lineTo(x + 24, y);
                ctx.stroke();
            }
        });
    }

    // Labels are drawn in screen space so they never scale below 12 px. Below
    // the zoom floor only selected/owned systems keep a label.
    renderLabels(ctx) {
        const { width, height } = this.canvas;
        const candidates = [];

        for (const system of this.starSystemManager.starSystems) {
            const point = this.worldToScreen(system.x, system.y);
            if (point.x < -80 || point.x > width + 80) continue;
            if (point.y < -30 || point.y > height + 30) continue;

            const owned =
                this.gameState.getDepotCount(system.id) > 0 ||
                this.gameState.getWarehouseCount(system.id) > 0;
            const keep =
                owned || Boolean(this.selectedSystem && this.selectedSystem.id === system.id);
            const baseline = point.y - (keep ? 21 : 16);
            const labelWidth = this.labelWidth(system.name);

            candidates.push({
                id: system.id,
                text: system.name,
                x: point.x,
                y: baseline,
                keep,
                box: {
                    left: point.x - labelWidth / 2,
                    right: point.x + labelWidth / 2,
                    top: baseline - LABEL_FONT_SIZE - 4,
                    bottom: baseline,
                },
            });
        }

        ctx.font = `bold ${LABEL_FONT_SIZE}px "Courier New", monospace`;
        ctx.textAlign = 'center';
        for (const label of layoutLabels(candidates, { zoom: this.camera.zoom, padding: 3 })) {
            const box = label.box;
            ctx.fillStyle = 'rgba(3,8,12,0.72)';
            ctx.fillRect(
                box.left - 2,
                box.top - 1,
                box.right - box.left + 4,
                box.bottom - box.top + 2
            );
            ctx.fillStyle = label.keep ? '#eaffea' : '#a8d9b8';
            ctx.fillText(label.text, label.x, label.y);
        }
    }

    // Small canvas legend: one swatch per good on an active player lane, plus
    // one per rival, so every line colour on the map has a name.
    renderLegend(ctx) {
        const active = this.routeManager.routes.filter((route) => route.active);
        const rivals = this.aiCompetitorManager ? this.aiCompetitorManager.getAllAIPlayers() : [];
        if (active.length === 0 && rivals.length === 0) return;

        const rows = [
            ...routeLegend(active.map((route) => route.good)).map((entry) => ({
                color: entry.color,
                label: entry.label,
                dash: [],
            })),
            ...rivals.map((ai, index) => ({
                color: aiRouteStyle(index).color,
                label: ai.name,
                dash: aiRouteStyle(index).dash,
            })),
        ];

        ctx.font = 'bold 12px "Courier New", monospace';
        ctx.textAlign = 'left';
        const textWidth = Math.max(...rows.map((row) => ctx.measureText(row.label).width));
        const panelWidth = textWidth + 54;
        const panelHeight = 24 + rows.length * 16 + 6;
        const left = 10;
        const top = this.canvas.height - panelHeight - 10;

        ctx.fillStyle = 'rgba(4,10,14,0.82)';
        ctx.fillRect(left, top, panelWidth, panelHeight);
        ctx.strokeStyle = 'rgba(90,200,130,0.4)';
        ctx.lineWidth = 1;
        ctx.strokeRect(left + 0.5, top + 0.5, panelWidth - 1, panelHeight - 1);

        ctx.fillStyle = '#d8f3df';
        ctx.fillText('CARGO LANES', left + 10, top + 16);
        rows.forEach((row, index) => {
            const y = top + 34 + index * 16;
            ctx.strokeStyle = row.color;
            ctx.lineWidth = 2;
            ctx.setLineDash(row.dash);
            ctx.beginPath();
            ctx.moveTo(left + 10, y - 4);
            ctx.lineTo(left + 30, y - 4);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = '#cfe6d5';
            ctx.font = '12px "Courier New", monospace';
            ctx.fillText(row.label, left + 38, y);
        });
    }

    // Highlighted A -> B path with a yellow ring on A and a magenta ring on B.
    renderPlan(ctx) {
        if (!this.plan) return;
        const systems = this.starSystemManager.starSystems;
        ctx.strokeStyle = '#0ff';
        ctx.lineWidth = 4;
        ctx.beginPath();
        this.plan.path.forEach((id, i) => {
            const sys = systems[id];
            if (i === 0) ctx.moveTo(sys.x, sys.y);
            else ctx.lineTo(sys.x, sys.y);
        });
        ctx.stroke();

        const rings = [
            [this.plan.from, '#ff0'],
            [this.plan.to, '#f0f'],
        ];
        for (const [id, color] of rings) {
            ctx.strokeStyle = color;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(systems[id].x, systems[id].y, 14, 0, Math.PI * 2);
            ctx.stroke();
        }
    }

    renderInstructions(ctx) {
        ctx.fillStyle = '#9fe6b0';
        ctx.font = '12px "Courier New", monospace';
        ctx.textAlign = 'left';
        const hint = this.touchMode
            ? 'Drag to pan | Pinch to zoom | Tap a system'
            : 'Drag to pan | Scroll to zoom | Click systems to select';
        ctx.fillText(hint, 10, 20);
    }

    findSystemAtPosition(worldX, worldY) {
        for (const system of this.starSystemManager.starSystems) {
            const dist = Math.hypot(system.x - worldX, system.y - worldY);
            if (dist < 8) {
                return system;
            }
        }
        return null;
    }
}
