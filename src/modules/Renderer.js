// Renderer.js - Canvas rendering engine
import {
    boxesOverlap,
    clampLabelBox,
    estimateLabelWidth,
    LABEL_FONT_SIZE,
    layoutLabels,
} from './LabelLayout.js';
import { aiRouteStyle, routeColorForGood, routeLegend } from './RouteColors.js';
import { tripProgress } from './Economy.js';
import { pointOnPath, visualPosition } from './Motion.js';
import { tierMarker } from './TierBuyPanel.js';
import {
    bakeNebulaCanvas,
    createNebulae,
    createStarfield,
    hexToRgba,
    starAppearanceForColor,
    STARFIELD_SEED,
    wrap,
} from './Starfield.js';

// Deep-space backdrop behind the nebula tile and the starfield.
const BACKDROP_COLOR = '#05070d';
const NEBULA_OPACITY = 0.7;

// Instruction hints (AS-LIVING:4). The wide sentence only fits when the HUD
// control row leaves room; the short forms are the contract on touch frames
// (`Pan · Pinch · Tap`) and narrow desktop frames (`Pan · Zoom · Click`).
const WIDE_HINT = 'Drag to pan | Scroll to zoom | Click systems to select';
const SHORT_HINT = 'Pan · Zoom · Click';
const TOUCH_HINT = 'Pan · Pinch · Tap';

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
        // Logical (CSS pixel) size. The backing store may be DPR-scaled; all
        // camera maths and overlays stay in CSS pixels.
        this.logicalWidth = canvas.width;
        this.logicalHeight = canvas.height;
        this.dpr = 1;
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
        // Canvas legend starts compact on touch-sized viewports; tapping its
        // pill expands it. Desktop keeps the old always-expanded behaviour.
        this.legendExpanded = !this.touchMode && this.logicalWidth > 600;

        this.eventManager = null;
        this.nebulaWidth = this.logicalWidth;
        this.nebulaHeight = this.logicalHeight;
        this.nebulae = createNebulae(STARFIELD_SEED);
        this.nebulaCanvas = this.compositeNebulaTile(this.nebulae);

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

    setViewport(width, height, dpr = 1) {
        // The compact pill layout follows either the CSS breakpoint or touch
        // capability; reset the default when that layout actually changes.
        const wasCompact = this.logicalWidth <= 600 || this.touchMode;
        this.logicalWidth = width;
        this.logicalHeight = height;
        this.dpr = dpr;
        const isCompact = width <= 600 || this.touchMode;
        if (wasCompact !== isCompact) this.legendExpanded = !isCompact;
        if (width !== this.nebulaWidth || height !== this.nebulaHeight) {
            this.nebulaWidth = width;
            this.nebulaHeight = height;
            this.nebulaCanvas = this.compositeNebulaTile(this.nebulae);
        }
    }

    setEventManager(eventManager) {
        this.eventManager = eventManager;
    }

    // Re-seed the baked gas clouds when a world is regenerated. DOM-free in
    // Node: keep the data, skip the offscreen canvas.
    // The baked bitmap is a seamless tile, premultiplied into the backdrop's
    // own colour so every wrapped copy composites like the first: a
    // translucent blit would darken where wrapped copies overlap and the
    // parallax scroll would show a seam.
    resetBackdrop(seed) {
        this.nebulae = createNebulae(Number.isFinite(seed) ? seed : STARFIELD_SEED);
        this.nebulaCanvas = this.compositeNebulaTile(this.nebulae);
    }

    compositeNebulaTile(nebulae) {
        const tile = bakeNebulaCanvas(nebulae, this.nebulaWidth, this.nebulaHeight);
        if (!tile || typeof document === 'undefined') return tile;
        const out = document.createElement('canvas');
        out.width = tile.width;
        out.height = tile.height;
        const ctx = out.getContext('2d');
        if (!ctx) return tile;
        // Flatten the tile onto the backdrop colour, then add it back with
        // 'lighter' at the scene stage. Premultiplying makes every wrapped
        // copy composite like the first (a translucent blit would darken where
        // copies overlap and expose the seam as the parallax scrolls).
        ctx.fillStyle = BACKDROP_COLOR;
        ctx.fillRect(0, 0, out.width, out.height);
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = NEBULA_OPACITY;
        ctx.drawImage(tile, 0, 0);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
        return out;
    }

    get width() {
        return this.logicalWidth;
    }

    get height() {
        return this.logicalHeight;
    }

    toggleLegend() {
        this.legendExpanded = !this.legendExpanded;
        return this.legendExpanded;
    }

    // Single source of truth for the legend's drawn rectangle. renderLegend()
    // paints exactly this box and hit-testing uses exactly the same box, so a
    // tap on the map can never toggle an invisible/collapsed legend (and vice
    // versa). Returns null when nothing would be drawn.
    legendGeometry(ctx = this.ctx, rows = this.legendRows()) {
        if (rows.length === 0) return null;
        const compact = this.logicalWidth <= 600 || this.touchMode;
        const left = compact ? 8 : 10;
        const bottom = this.logicalHeight - (compact ? 8 : 10);
        if (!this.legendExpanded) {
            const width = 108;
            const height = 40;
            return { left, top: bottom - height, right: left + width, bottom, compact };
        }
        ctx.font = 'bold 12px "Courier New", monospace';
        const textWidth = Math.max(
            ...rows.map((row) =>
                Math.max(
                    ctx.measureText(row.label).width,
                    ctx.measureText(this.legendHeader(compact)).width - 28
                )
            )
        );
        const width = textWidth + 54;
        const height = 24 + rows.length * 16 + 6;
        return { left, top: bottom - height, right: left + width, bottom, compact };
    }

    legendHeader(compact) {
        return compact ? '▾ CARGO LANES' : 'CARGO LANES';
    }

    // Screen-space hit box of the legend pill/panel (CSS pixels).
    legendHitBox() {
        const geometry = this.legendGeometry();
        if (!geometry) return null;
        const { left, top, right, bottom } = geometry;
        return { left, top, right, bottom };
    }

    isLegendHit(x, y) {
        const box = this.legendHitBox();
        if (!box) return false;
        return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    }

    setSelectedSystem(system) {
        this.selectedSystem = system;
    }

    // Route being planned: { path: [systemId...], from, to } or null.
    setPlan(plan) {
        this.plan = plan;
    }

    centerCamera(centerX, centerY) {
        this.camera.x = -(centerX - this.logicalWidth / 2);
        this.camera.y = -(centerY - this.logicalHeight / 2);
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

        // All drawing below uses CSS pixels; the backing store is DPR-scaled.
        if (this.dpr !== 1) ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        ctx.fillStyle = BACKDROP_COLOR;
        ctx.fillRect(0, 0, this.logicalWidth, this.logicalHeight);

        this.renderStarfield(ctx);
        this.refreshRivalSystems();

        ctx.save();
        ctx.translate(cam.x, cam.y);
        ctx.scale(cam.zoom, cam.zoom);

        this.renderHyperLanes(ctx);
        this.renderActiveRoutes(ctx);
        this.renderAIRoutes(ctx);
        this.renderStarSystems(ctx);
        this.renderBeacons(ctx);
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
        const width = this.logicalWidth;
        const height = this.logicalHeight;
        if (this.nebulaCanvas) {
            // One baked blit (plus wrapping copies) instead of per-frame
            // gradients; the clouds drift at a fraction of the camera pan.
            // 'lighter' adds the pre-darkened tile onto the backdrop: wrapped
            // copies compose identically, so the parallax scroll is seamless.
            const factor = 0.05;
            const offsetX = wrap(-this.camera.x * factor, width || 1);
            const offsetY = wrap(-this.camera.y * factor, height || 1);
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.drawImage(this.nebulaCanvas, offsetX, offsetY);
            if (offsetX > 0) ctx.drawImage(this.nebulaCanvas, offsetX - width, offsetY);
            if (offsetY > 0) ctx.drawImage(this.nebulaCanvas, offsetX, offsetY - height);
            if (offsetX > 0 && offsetY > 0) {
                ctx.drawImage(this.nebulaCanvas, offsetX - width, offsetY - height);
            }
            ctx.restore();
        }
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
        const now = Date.now();
        const existing = this.floaters.find(
            (floater) => floater.id === system.id && now - floater.born < 800
        );
        if (existing) {
            // Same system within 800ms: one summed readout, not a stack of
            // overlapping numbers.
            existing.amount += event.earned;
            existing.born = now;
            existing.count += 1;
        } else {
            this.floaters.push({
                id: system.id,
                x: system.x,
                y: system.y,
                amount: event.earned,
                born: now,
                count: 1,
            });
        }
        this.totalDeliveryFloaters += 1;
        if (this.floaters.length > 24) this.floaters.shift();
    }

    // Draw coalesced readouts in screen space. Floaters from the same system
    // merge inside 800ms. Every readout gets a base lane from its system's
    // rank among live floaters (so simultaneous deliveries at neighbouring
    // systems never start on the same line), and the age drift adds to that
    // lane instead of cancelling it. A collision pass using the painted glyph
    // boxes then guarantees no two numbers smear over each other.
    renderDeliveryFloaters(ctx) {
        const lifetime = 1000;
        const lane = 18;
        const now = Date.now();
        this.floaters = this.floaters.filter((floater) => now - floater.born < lifetime);
        ctx.save();
        ctx.font = 'bold 13px Courier New';
        ctx.textAlign = 'center';
        const live = this.floaters.map((floater) => {
            const age = Math.max(0, Math.min(1, (now - floater.born) / lifetime));
            const point = this.worldToScreen(floater.x, floater.y);
            const text = `+${Math.floor(floater.amount)} cr`;
            return {
                id: floater.id,
                text,
                x: point.x,
                y: point.y - 14 - age * 28,
                width: ctx.measureText(text).width,
                height: 16,
                alpha: 1 - age,
                born: floater.born,
            };
        });
        // Older floaters first so a newer one takes the lower lane.
        const order = live
            .map((glyph, index) => ({ glyph, index }))
            .sort((a, b) => a.glyph.born - b.glyph.born || a.index - b.index);
        const nextLane = new Map();
        for (const { glyph } of order) {
            const l = nextLane.get(glyph.id) ?? 0;
            glyph.y += l * lane;
            nextLane.set(glyph.id, l + 1);
        }
        const drawn = [...order].map((entry) => entry.glyph).sort((a, b) => a.y - b.y);

        // Settle each glyph below every glyph already placed above it. The
        // pass uses the same boxes fillText paints, so a 16px lane offset can
        // never be cancelled by the age drift of an older floater.
        const placed = [];
        for (const glyph of drawn) {
            const box = () => ({
                left: glyph.x - glyph.width / 2,
                right: glyph.x + glyph.width / 2,
                top: glyph.y - glyph.height,
                bottom: glyph.y + 3,
            });
            // Re-check after every push: a later neighbour may need us lower
            // still. The pass is bounded by the number of live floaters.
            for (let pass = 0; pass < drawn.length; pass++) {
                let moved = false;
                const a = box();
                for (const other of placed) {
                    const b = {
                        left: other.x - other.width / 2,
                        right: other.x + other.width / 2,
                        top: other.y - other.height,
                        bottom: other.y + 3,
                    };
                    if (
                        a.left < b.right &&
                        a.right > b.left &&
                        a.top < b.bottom &&
                        a.bottom > b.top
                    ) {
                        glyph.y = b.bottom + glyph.height;
                        moved = true;
                        break;
                    }
                }
                if (!moved) break;
            }
            placed.push(glyph);
        }

        for (const glyph of drawn) {
            ctx.globalAlpha = Math.max(0, glyph.alpha);
            ctx.fillStyle = '#8dff9f';
            ctx.fillText(glyph.text, glyph.x, glyph.y);
        }
        ctx.restore();
    }

    renderHyperLanes(ctx) {
        ctx.strokeStyle = '#1e5f45';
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

                // Dark halo first, then the good's fixed lane colour, so the
                // route stays legible over bright stars and the cyan depot.
                ctx.strokeStyle = 'rgba(2, 10, 14, 0.85)';
                ctx.lineWidth = 5;
                ctx.beginPath();
                for (let i = 0; i < route.path.length; i++) {
                    const sys = this.starSystemManager.starSystems[route.path[i]];
                    if (i === 0) ctx.moveTo(sys.x, sys.y);
                    else ctx.lineTo(sys.x, sys.y);
                }
                ctx.stroke();

                // Draw route path in the good's fixed lane colour.
                ctx.strokeStyle = color;
                ctx.lineWidth = 3;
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
                // Storms slow the visual trip exactly as they slow the sim.
                // Use the multiplier of the upcoming tick, not the currently
                // active one: the sim expires modifiers before advancing, so
                // a storm ending on this tick must not slow the interpolated
                // delta (otherwise ships jump when the day turns over).
                const events = this.eventSpeedForNextDay(route);
                const perDay = tripProgress(route.path, vehicle.speed, events);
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
                const heading = this.headingOnPath(route.path, drawnFraction);
                this.drawShip(ctx, vx, vy, heading, marker, vehicle.tier);
            }
        });
    }

    // Event multiplier for the day the simulation is about to advance into.
    // Falls back to the current multiplier when the event manager does not
    // expose the day-aware accessor (older saves / test doubles).
    eventSpeedForNextDay(route) {
        if (!this.eventManager) return 1;
        const day = this.gameState?.day;
        if (
            typeof this.eventManager.speedMultiplierForNextDay === 'function' &&
            day !== undefined
        ) {
            return this.eventManager.speedMultiplierForNextDay(route, day);
        }
        return this.eventManager.speedMultiplier?.(route) ?? 1;
    }

    // Heading of the current path segment: ships point where they are going,
    // never where they came from. Pure maths, no DOM.
    headingOnPath(path, fraction) {
        if (!Array.isArray(path) || path.length < 2) return 0;
        const systems = this.starSystemManager.starSystems;
        const segments = path.length - 1;
        const index = Math.min(segments - 1, Math.floor(fraction * segments));
        const from = systems?.[path[index]];
        const to = systems?.[path[index + 1]];
        if (!from || !to) return 0;
        return Math.atan2(to.y - from.y, to.x - from.x);
    }

    // Three distinct silhouettes, rotated to the travel heading, legible at
    // zoom 1 without opening a sidebar. Scout = dart, hauler = broad chevron,
    // liner = twin-hull barge.
    drawShip(ctx, x, y, heading, marker, tierId, outline = null) {
        const tier = String(tierId ?? '').toLowerCase();
        const shape = tier === 'hauler' ? 'hauler' : tier === 'liner' ? 'liner' : 'scout';
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(heading);
        ctx.lineJoin = 'round';
        ctx.strokeStyle = outline ?? 'rgba(2,10,14,0.9)';
        ctx.lineWidth = 2;
        ctx.fillStyle = marker.color;
        ctx.beginPath();
        if (shape === 'scout') {
            ctx.moveTo(8, 0);
            ctx.lineTo(-5, 4.5);
            ctx.lineTo(-2, 0);
            ctx.lineTo(-5, -4.5);
        } else if (shape === 'hauler') {
            ctx.moveTo(7, 0);
            ctx.lineTo(-4, 7);
            ctx.lineTo(-2, 0);
            ctx.lineTo(-4, -7);
        } else {
            ctx.moveTo(8, 2.5);
            ctx.lineTo(-6, 2.5);
            ctx.lineTo(-3, 0);
            ctx.lineTo(-6, -2.5);
            ctx.lineTo(8, -2.5);
            ctx.lineTo(4, 0);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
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
                    const events = this.eventSpeedForNextDay(route);
                    const perDay = tripProgress(route.path, vehicle.speed, events);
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

                    this.drawShip(
                        ctx,
                        vx,
                        vy,
                        this.headingOnPath(route.path, drawnFraction),
                        { color: style.color },
                        vehicle.tier
                    );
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

            // Visual hub tiers: a ring for any owned infrastructure (the UI
            // allows warehouses without a depot), plus one chevron notch per
            // warehouse level. Counts above four also get an explicit badge
            // so a fifth warehouse is never mistaken for a fourth.
            const warehouseCount = this.gameState.getWarehouseCount(system.id);
            if (hasDepot || hasWarehouse) {
                ctx.strokeStyle = 'rgba(109,255,138,0.5)';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.arc(x, y, 16, 0, Math.PI * 2);
                ctx.stroke();
                const notches = Math.min(4, warehouseCount);
                ctx.lineWidth = 2;
                ctx.strokeStyle = '#67e8f9';
                for (let i = 0; i < notches; i++) {
                    const angle = -Math.PI / 2 + (i * Math.PI * 2) / 4;
                    const nx = x + Math.cos(angle) * 19;
                    const ny = y + Math.sin(angle) * 19;
                    ctx.beginPath();
                    ctx.moveTo(nx - 2, ny - 2);
                    ctx.lineTo(nx + 2, ny);
                    ctx.lineTo(nx - 2, ny + 2);
                    ctx.stroke();
                }
                if (warehouseCount > 4) {
                    ctx.fillStyle = '#67e8f9';
                    ctx.font = 'bold 10px "Courier New", monospace';
                    ctx.textAlign = 'center';
                    ctx.fillText(`×${warehouseCount}`, x + 24, y + 4);
                }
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
                const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 420);
                ctx.strokeStyle = `rgba(255, 230, 128, ${0.35 + pulse * 0.45})`;
                ctx.lineWidth = 4;
                ctx.beginPath();
                ctx.arc(x, y, 22 + pulse * 3, 0, Math.PI * 2);
                ctx.stroke();
                ctx.strokeStyle = '#ffeb9a';
                ctx.lineWidth = 2.5;
                ctx.beginPath();
                ctx.arc(x, y, 19, 0, Math.PI * 2);
                ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(x - 28, y);
                ctx.lineTo(x - 21, y);
                ctx.moveTo(x + 21, y);
                ctx.lineTo(x + 28, y);
                ctx.moveTo(x, y - 28);
                ctx.lineTo(x, y - 21);
                ctx.moveTo(x, y + 21);
                ctx.lineTo(x, y + 28);
                ctx.stroke();
            }
        });
    }

    // Active dispatch modifiers get a pulsing ring on their target system:
    // amber for booms/contracts/crises/rivals, magenta-red for storms.
    renderBeacons(ctx) {
        const beacons = this.eventManager?.getActiveBeacons?.() ?? [];
        if (!beacons.length) return;
        const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 380);
        for (const beacon of beacons) {
            const system = this.starSystemManager.starSystems[beacon.systemId];
            if (!system) continue;
            const storm = !!beacon.isStorm;
            ctx.save();
            ctx.strokeStyle = storm
                ? `rgba(255,80,160,${0.4 + pulse * 0.5})`
                : `rgba(255,190,80,${0.35 + pulse * 0.5})`;
            ctx.lineWidth = storm ? 2.5 : 2;
            ctx.beginPath();
            ctx.arc(system.x, system.y, 24 + pulse * 5, 0, Math.PI * 2);
            ctx.stroke();
            ctx.globalAlpha = 0.5;
            ctx.beginPath();
            ctx.arc(system.x, system.y, 30 + pulse * 6, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
        }
    }

    // Screen bounds of live (non-leaving) toasts, in canvas-local CSS pixels.
    // Toast DOM sits outside the canvas, so translate by the canvas rect.
    liveToastRects() {
        if (typeof document === 'undefined') return [];
        const container = document.getElementById('toasts');
        if (!container) return [];
        const canvasRect = this.canvas.getBoundingClientRect();
        return [...container.querySelectorAll('.toast:not(.toast-leaving)')]
            .map((node) => {
                const rect = node.getBoundingClientRect();
                return {
                    left: rect.left - canvasRect.left,
                    top: rect.top - canvasRect.top,
                    right: rect.right - canvasRect.left,
                    bottom: rect.bottom - canvasRect.top,
                };
            })
            .filter((rect) => rect.right > 0 && rect.left < this.logicalWidth);
    }

    // Labels are drawn in screen space so they never scale below 12 px. Below
    // the zoom floor only selected/owned systems keep a label.
    renderLabels(ctx) {
        for (const label of this.planLabels()) {
            const box = label.box;
            const centerX = (box.left + box.right) / 2;
            ctx.font = `bold ${LABEL_FONT_SIZE}px "Courier New", monospace`;
            ctx.textAlign = 'center';
            ctx.fillStyle = 'rgba(3,8,12,0.72)';
            ctx.fillRect(
                box.left - 2,
                box.top - 1,
                box.right - box.left + 4,
                box.bottom - box.top + 2
            );
            ctx.fillStyle = label.keep ? '#eaffea' : '#a8d9b8';
            ctx.fillText(label.text, centerX, box.bottom - 2);
        }
    }

    // Decide every star label's final painted box. Pure layout (no drawing)
    // so the toast-avoidance rules can be exercised and tested directly.
    planLabels() {
        const width = this.logicalWidth;
        const height = this.logicalHeight;
        const toastRects = this.liveToastRects();
        const liveToastBottom = toastRects.length
            ? Math.max(...toastRects.map((r) => r.bottom))
            : 0;
        // The contract's breakpoint is the VIEWPORT, not the canvas: a narrow
        // canvas on a desktop window still has desktop toast placement, and a
        // phone viewport keeps the full-width toast band even if the canvas is
        // wider. Touch capability remains a phone signal.
        const compact =
            (typeof window !== 'undefined' && window.innerWidth <= 600) || this.touchMode;

        const legend = this.legendHitBox();
        // On a phone every label must clear the toast band; on desktop only
        // excluded ordinary labels and shifted kept labels need to.
        const topInset = compact ? Math.max(58, liveToastBottom + 6) : 52;
        const insets = {
            margin: 4,
            top: topInset,
            bottom: legend ? Math.max(0, height - legend.top) + 8 : 8,
        };
        const minTop = insets.margin + insets.top;
        const maxBottom = Math.max(minTop, height - insets.margin - insets.bottom);
        const candidates = [];

        for (const system of this.starSystemManager.starSystems) {
            const point = this.worldToScreen(system.x, system.y);
            // Drop stars whose anchor is off-screen: clamping their label would
            // pile unrelated names along the viewport edge. Stars just inside
            // the edge keep their label, clamped by clampLabelBox below.
            if (point.x < -4 || point.x > width + 4) continue;
            if (point.y < -4 || point.y > height + 4) continue;

            const owned =
                this.gameState.getDepotCount(system.id) > 0 ||
                this.gameState.getWarehouseCount(system.id) > 0;
            const keep =
                owned || Boolean(this.selectedSystem && this.selectedSystem.id === system.id);
            const baseline = point.y - (keep ? 21 : 16);
            const labelWidth = this.labelWidth(system.name);

            let box = clampLabelBox(
                {
                    left: point.x - labelWidth / 2,
                    right: point.x + labelWidth / 2,
                    top: baseline - LABEL_FONT_SIZE - 4,
                    bottom: baseline,
                },
                width,
                height,
                insets
            );

            if (!compact) {
                // Desktop: no toast may sit on a label. Kept labels normally
                // draw, so slide a colliding one down past the toast band
                // rather than hiding it; ordinary labels simply move too. The
                // shift is repeated against the UPDATED box: with two or three
                // stacked toasts, moving below the first can land inside the
                // second. A box that would end up below the legend/HUD is
                // dropped by the final gate; it is never silently moved to a
                // different spot.
                box = this.clearToasts(box, toastRects);
            }
            if (toastRects.some((rect) => boxesOverlap(rect, box, 0))) {
                // Still touching a toast (a seeded scene, or a phone band so
                // tall that the star's own row is inside it): labels are
                // clamped, not hidden, so search for the first clear row
                // strictly INSIDE the legal insets (down first, then up).
                // Returns null when no legal row exists.
                const moved = this.nearestClearBox(box, toastRects, minTop, maxBottom);
                if (!moved) continue;
                box = moved;
            }

            // Final painted-bounds gate: drop anything that does not fit
            // between the top inset and the legend/HUD inset. Keep the drop
            // here as the single authority so no path can paint a label over
            // the legend or off the canvas.
            if (box.top < minTop - 0.01 || box.bottom > maxBottom + 0.01 || box.bottom <= box.top) {
                continue;
            }

            candidates.push({
                id: system.id,
                text: system.name,
                x: point.x,
                y: baseline,
                keep,
                box,
            });
        }

        return layoutLabels(candidates, {
            zoom: this.camera.zoom,
            padding: 3,
            excludedRects: compact ? [] : toastRects,
        });
    }

    // Slide `box` straight down until it clears every toast rect, keeping its
    // columns and size. No clamp here: an overshoot is reported as-is and the
    // caller's painted-bounds gate drops it rather than painting over the legend.
    clearToasts(box, toastRects) {
        const boxHeight = box.bottom - box.top;
        let current = box;
        // Bounded: at most one descent per toast plus one check pass.
        for (let pass = 0; pass <= toastRects.length; pass++) {
            let nextTop = -Infinity;
            for (const rect of toastRects) {
                if (!boxesOverlap(rect, current, 3)) continue;
                nextTop = Math.max(nextTop, rect.bottom + 4);
            }
            if (!Number.isFinite(nextTop)) break;
            current = {
                left: current.left,
                top: nextTop,
                right: current.right,
                bottom: nextTop + boxHeight,
            };
        }
        return current;
    }

    // First box of the same size and column that clears every toast, searching
    // the legal rows between `minTop` and `maxBottom`: stay put if already
    // clear, else the first row below the blocker (preferred), else the last
    // row above it. Returns null when no legal row exists.
    nearestClearBox(box, toastRects, minTop, maxBottom) {
        if (!toastRects.some((rect) => boxesOverlap(rect, box, 0))) return box;
        const height = box.bottom - box.top;
        const fit = (top) => {
            const candidate = { left: box.left, top, right: box.right, bottom: top + height };
            return toastRects.some((rect) => boxesOverlap(rect, candidate, 0)) ? null : candidate;
        };
        const blockerBottom = Math.max(
            ...toastRects.filter((rect) => boxesOverlap(rect, box, 0)).map((rect) => rect.bottom)
        );
        const rows = [
            Math.max(minTop, blockerBottom),
            Math.min(maxBottom - height, blockerBottom - height),
        ];
        for (const top of rows) {
            if (top < minTop - 0.01 || top + height > maxBottom + 0.01) continue;
            const candidate = fit(top);
            if (candidate) return candidate;
        }
        return null;
    }

    legendRows() {
        const active = this.routeManager?.routes?.filter((route) => route.active) ?? [];
        const rivals = this.aiCompetitorManager ? this.aiCompetitorManager.getAllAIPlayers() : [];
        return [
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
    }

    // Small canvas legend: one swatch per good on an active player lane, plus
    // one per rival, so every line colour on the map has a name. Tapping the
    // pill collapses/expands it; desktop starts expanded.
    renderLegend(ctx) {
        const rows = this.legendRows();
        const geometry = this.legendGeometry(ctx, rows);
        if (!geometry) return;

        const { left, top, right, bottom, compact } = geometry;
        const width = right - left;
        const height = bottom - top;

        if (!this.legendExpanded) {
            ctx.fillStyle = 'rgba(4,10,14,0.86)';
            ctx.fillRect(left, top, width, height);
            ctx.strokeStyle = 'rgba(90,200,130,0.55)';
            ctx.lineWidth = 1;
            ctx.strokeRect(left + 0.5, top + 0.5, width - 1, height - 1);
            ctx.fillStyle = '#d8f3df';
            ctx.font = 'bold 14px "Courier New", monospace';
            ctx.textAlign = 'left';
            ctx.fillText(`▸ Lanes`, left + 10, top + 25);
            return;
        }

        ctx.fillStyle = 'rgba(4,10,14,0.82)';
        ctx.fillRect(left, top, width, height);
        ctx.strokeStyle = 'rgba(90,200,130,0.4)';
        ctx.lineWidth = 1;
        ctx.strokeRect(left + 0.5, top + 0.5, width - 1, height - 1);

        ctx.fillStyle = '#d8f3df';
        ctx.font = 'bold 12px "Courier New", monospace';
        ctx.textAlign = 'left';
        ctx.fillText(this.legendHeader(compact), left + 10, top + 16);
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

    // Shared with the E2E layout test so it asserts the actually drawn rect
    // rather than recomputing a hard-coded string.
    //
    // The box must never run under the fixed HUD controls: `#map-controls` is
    // `position: fixed`, so its measured left edge (converted into canvas
    // space) is what actually bounds the hint, not a guessed width. The long
    // phrase is only used when it fits with CLEARANCE px of air before the
    // row; otherwise the short phrase is used, and when even that cannot fit
    // the hint is dropped rather than drawn clipped or overflowing.
    instructionHintBox(ctx = this.ctx) {
        ctx.font = '12px "Courier New", monospace';
        // The short label is the contract's narrow-desktop/phone copy. A phone
        // always gets TOUCH_HINT; a narrow desktop gets SHORT_HINT. Wider
        // frames try the full sentence first and fall back to SHORT_HINT.
        const narrow = this.touchMode || this.logicalWidth < 620;
        const short = this.touchMode ? TOUCH_HINT : SHORT_HINT;

        // The fixed HUD row is the real bound: measure its painted left edge in
        // canvas space rather than guessing a width, and fall back to a
        // conservative CSS approximation when there is no DOM (unit tests).
        let controlsLeft = null;
        if (typeof document !== 'undefined') {
            const col = document.getElementById('map-controls');
            const rect = col?.getBoundingClientRect?.();
            const canvasRect = this.canvas?.getBoundingClientRect?.();
            if (rect && canvasRect && rect.width > 0) controlsLeft = rect.left - canvasRect.left;
        }
        if (controlsLeft === null) {
            controlsLeft = this.touchMode ? this.logicalWidth - 140 : 240;
        }

        const candidates = narrow ? [short] : [WIDE_HINT, SHORT_HINT];

        // 1) Prefer the requested label if it leaves >= 50px of air before the
        //    row. The plate is measured with the same font the hint paints in.
        const clearance = 50;
        const rightEdge = Math.max(10, controlsLeft - clearance);
        // Text starts at x=10 and the plate has 6px left + 10px right margin.
        const plateWidth = (label) => ctx.measureText(label).width + 16;
        let text = '';
        let width = 0;
        for (const candidate of candidates) {
            const needed = plateWidth(candidate);
            if (needed <= rightEdge - 6) {
                text = candidate;
                width = needed;
                break;
            }
        }
        return { left: 6, top: 6, right: 6 + width, bottom: 30, text };
    }

    renderInstructions(ctx) {
        const box = this.instructionHintBox(ctx);
        if (!box.text) return;
        ctx.fillStyle = 'rgba(3,8,12,0.62)';
        ctx.fillRect(box.left, box.top, box.right - box.left, box.bottom - box.top);
        ctx.fillStyle = '#9fe6b0';
        ctx.textAlign = 'left';
        ctx.fillText(box.text, 10, 22);
    }
    // Nearest star within a screen-space-equivalent radius (CSS px / zoom).
    findSystemAtPosition(worldX, worldY, hitRadius) {
        const radius = hitRadius ?? 14 / Math.max(0.3, this.camera.zoom);
        let best = null;
        let bestDistance = radius;
        for (const system of this.starSystemManager.starSystems) {
            const dist = Math.hypot(system.x - worldX, system.y - worldY);
            if (dist <= bestDistance) {
                best = system;
                bestDistance = dist;
            }
        }
        return best;
    }
}
