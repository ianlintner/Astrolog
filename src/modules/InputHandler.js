// InputHandler.js - Pointer (mouse + touch) input handling.
// Gesture classification lives in the DOM-free Gestures.js helper.
import { classifyGesture, pointerDistance } from './Gestures.js';

export class InputHandler {
    constructor(canvas, renderer, onSystemSelect, onSystemHover) {
        this.canvas = canvas;
        this.renderer = renderer;
        this.onSystemSelect = onSystemSelect;
        this.onSystemHover = onSystemHover;

        this.canvas.style.touchAction = 'none';

        // id -> { id, clientX, clientY, x, y, time, type, originX, originY, ... }
        this.pointers = new Map();
        this.dragStart = null;
        this.pinchStartDistance = null;
        this.hadPinch = false;

        this.setupEventListeners();
    }

    setupEventListeners() {
        this.canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
        this.canvas.addEventListener('pointermove', (e) => this.onPointerMove(e));
        this.canvas.addEventListener('pointerup', (e) => this.onPointerUp(e));
        this.canvas.addEventListener('pointercancel', (e) => this.onPointerCancel(e));
        this.canvas.addEventListener('pointerleave', (e) => this.onPointerLeave(e));
        this.canvas.addEventListener('wheel', (e) => this.onWheel(e));
    }

    localPoint(e) {
        const rect = this.canvas.getBoundingClientRect();
        return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    }

    systemAt(e, pointerType) {
        const { x, y } = this.localPoint(e);
        if (this.renderer.isLegendHit?.(x, y)) return null;
        const world = this.renderer.screenToWorld(x, y);
        const touch = pointerType === 'touch' || pointerType === 'pen';
        const radiusPx = touch ? 22 : 14;
        return this.renderer.findSystemAtPosition(
            world.x,
            world.y,
            radiusPx / Math.max(0.3, this.renderer.camera.zoom)
        );
    }

    // A tap on the canvas legend toggles it without selecting a star behind it.
    toggleLegendAt(e) {
        const { x, y } = this.localPoint(e);
        if (!this.renderer.isLegendHit?.(x, y)) return false;
        this.renderer.toggleLegend();
        return true;
    }

    activePointers() {
        return [...this.pointers.values()].map((p) => ({
            id: p.id,
            x: p.clientX,
            y: p.clientY,
            time: p.time,
        }));
    }

    onPointerDown(e) {
        const point = this.localPoint(e);
        const isMouse = e.pointerType === 'mouse';
        const pointer = {
            id: e.pointerId,
            type: e.pointerType,
            clientX: e.clientX,
            clientY: e.clientY,
            x: point.x,
            y: point.y,
            time: e.timeStamp || Date.now(),
            originClientX: e.clientX,
            originClientY: e.clientY,
            originX: point.x,
            originY: point.y,
            originTime: e.timeStamp || Date.now(),
        };
        this.pointers.set(e.pointerId, pointer);
        try {
            this.canvas.setPointerCapture(e.pointerId);
        } catch {
            // Capture is optional; synthetic events in tests may not support it.
        }

        if (isMouse) {
            if (this.toggleLegendAt(e)) return;
            const system = this.systemAt(e, e.pointerType);
            if (system) {
                // Desktop keeps immediate click-to-select.
                this.onSystemSelect(system);
                this.dragStart = null;
            } else {
                this.dragStart = { x: e.clientX, y: e.clientY };
                this.onSystemHover?.(null, e.clientX, e.clientY);
            }
            return;
        }

        // Touch pointers never show the hover tooltip.
        this.onSystemHover?.(null, e.clientX, e.clientY);

        if (this.pointers.size === 1) {
            this.dragStart = { x: e.clientX, y: e.clientY };
        } else if (this.pointers.size === 2) {
            const [a, b] = this.activePointers();
            this.pinchStartDistance = pointerDistance(a, b);
            this.hadPinch = true;
            this.dragStart = null;
        }
    }

    onPointerMove(e) {
        const pointer = this.pointers.get(e.pointerId);
        const isMouse = e.pointerType === 'mouse';

        if (isMouse && !pointer) {
            // Plain mouse hover when no button is held.
            const system = this.systemAt(e, e.pointerType);
            this.onSystemHover?.(system, e.clientX, e.clientY);
            return;
        }
        if (!pointer) return;

        pointer.clientX = e.clientX;
        pointer.clientY = e.clientY;
        const point = this.localPoint(e);
        pointer.x = point.x;
        pointer.y = point.y;

        if (isMouse) {
            if (this.dragStart) {
                const dx = e.clientX - this.dragStart.x;
                const dy = e.clientY - this.dragStart.y;
                this.renderer.panCamera(dx, dy);
                this.dragStart = { x: e.clientX, y: e.clientY };
                this.onSystemHover?.(null, e.clientX, e.clientY);
                return;
            }
            const system = this.systemAt(e, e.pointerType);
            this.onSystemHover?.(system, e.clientX, e.clientY);
            return;
        }

        if (this.pointers.size >= 2) {
            const active = this.activePointers();
            const gesture = classifyGesture(
                active,
                Object.fromEntries(active.map((p) => [p.id, p])),
                this.pinchStartDistance,
                e.timeStamp || Date.now()
            );
            if (gesture.kind === 'pinch') {
                const rect = this.canvas.getBoundingClientRect();
                this.renderer.zoomCamera(gesture.ratio, {
                    x: gesture.focal.x - rect.left,
                    y: gesture.focal.y - rect.top,
                });
                // zoomCamera is incremental, so rebase the pinch on each step.
                this.pinchStartDistance = pointerDistance(active[0], active[1]);
                this.dragStart = null;
                return;
            }
        }

        if (this.dragStart) {
            const dx = pointer.clientX - this.dragStart.x;
            const dy = pointer.clientY - this.dragStart.y;
            if (dx !== 0 || dy !== 0) {
                this.renderer.panCamera(dx, dy);
                this.dragStart = { x: pointer.clientX, y: pointer.clientY };
            }
        }
    }

    onPointerUp(e) {
        const pointer = this.pointers.get(e.pointerId);
        this.pointers.delete(e.pointerId);
        try {
            this.canvas.releasePointerCapture(e.pointerId);
        } catch {
            // Ignore synthetic pointer events.
        }

        // A gesture that ever had two fingers is a pinch, never a tap.
        if (pointer && pointer.type !== 'mouse' && this.pointers.size === 0 && !this.hadPinch) {
            const now = e.timeStamp || Date.now();
            const sample = {
                id: pointer.id,
                x: e.clientX,
                y: e.clientY,
                time: now,
            };
            const origin = {
                id: pointer.id,
                x: pointer.originClientX,
                y: pointer.originClientY,
                time: pointer.originTime,
            };
            const gesture = classifyGesture([sample], { [pointer.id]: origin }, null, now);
            if (gesture.kind === 'tap') {
                if (!this.toggleLegendAt(e)) {
                    const system = this.systemAt(e, e.pointerType);
                    if (system) this.onSystemSelect(system);
                    else this.onSystemHover?.(null, e.clientX, e.clientY);
                }
            }
        }

        if (this.pointers.size < 2) this.pinchStartDistance = null;
        if (this.pointers.size === 0) this.hadPinch = false;
        this.dragStart = null;
        // Do not hide the tooltip here: pointerleave/wheel already manage it.
    }

    onPointerCancel(e) {
        this.pointers.delete(e.pointerId);
        if (this.pointers.size < 2) this.pinchStartDistance = null;
        if (this.pointers.size === 0) this.hadPinch = false;
        this.dragStart = null;
    }

    onPointerLeave(e) {
        if (e.pointerType === 'mouse' && !this.pointers.has(e.pointerId)) {
            this.onSystemHover?.(null, e.clientX, e.clientY);
        }
    }

    onWheel(e) {
        e.preventDefault();
        const delta = e.deltaY > 0 ? 0.9 : 1.1;
        this.renderer.zoomCamera(delta);
    }
}
