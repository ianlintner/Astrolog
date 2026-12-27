// Game.js - Main game coordinator
import { GameState } from './modules/GameState.js';
import { StarSystemManager } from './modules/StarSystem.js';
import { VehicleManager } from './modules/Vehicle.js';
import { RouteManager } from './modules/Route.js';
import { Renderer } from './modules/Renderer.js';
import { InputHandler } from './modules/InputHandler.js';
import { UIManager } from './modules/UIManager.js';
import { RoutePlannerPanel } from './modules/RoutePlannerPanel.js';
import { BestTradesPanel } from './modules/BestTradesPanel.js';
import { DayCache } from './modules/DayCache.js';
import { AICompetitorManager } from './modules/AICompetitor.js';
import { SaveManager } from './modules/SaveManager.js';
import { Random, seedFromSearch } from './modules/Random.js';
import { EventManager } from './modules/Events.js';
import { createAudio, defaultStorage } from './modules/Audio.js';
import { createAmbientMusic } from './modules/AmbientMusic.js';
import { Charter, isBetterResult, resultFrom, bestResultKey } from './modules/Charter.js';
import { Onboarding } from './modules/Onboarding.js';
import { OnboardingPanel } from './modules/OnboardingPanel.js';
import { WelcomeModal, readOnboarded, clearOnboarded } from './modules/Welcome.js';
import { MarketPressure } from './modules/Economy.js';
import { advanceWorldDay, startNewWorld } from './modules/World.js';
import { DAY_MS, dayProgress } from './modules/Motion.js';
import { PanelSections } from './modules/PanelSections.js';
import { PhoneDrawer } from './modules/PhoneDrawer.js';
import { toast } from './modules/Notify.js';

class Game {
    constructor() {
        this.canvas = document.getElementById('gameCanvas');

        // AS-FEEL:3 - synthesized SFX. createAudio only reads storage; the
        // AudioContext is constructed on the first user gesture, never at load.
        this.audio = createAudio({ storage: defaultStorage() });
        this.ambientMusic = createAmbientMusic(this.audio);
        // Touch-only players get their user activation on pointerup/click, not
        // on pointerdown (a touch pointerdown does not grant activation and,
        // in some builds, leaves the context suspended), so every gesture type
        // gets a chance to unlock. unlock() is idempotent, and the handler
        // removes itself once the context is actually running.
        const unlock = () => {
            this.audio.unlock();
            if (this.audio.isContextRunning?.()) {
                for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
                    document.removeEventListener(type, unlock, true);
                }
            }
        };
        for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
            document.addEventListener(type, unlock, { capture: true });
        }
        this.setupMuteButton();
        this.setupMusicButton();

        // Collapsible panel sections restore their saved open/closed state.
        this.panelSections = new PanelSections();

        // On phones the panel becomes a bottom drawer. Canvas resize follows
        // its layout changes so the backing store always matches the viewport.
        this.phoneDrawer = new PhoneDrawer({
            onToggle: () => this.resizeCanvas(),
        });
        if (typeof ResizeObserver !== 'undefined') {
            this.canvasResizeObserver = new ResizeObserver(() => this.resizeCanvas());
            this.canvasResizeObserver.observe(document.getElementById('canvas-container'));
        }

        // Resize canvas to fit container
        this.resizeCanvas();
        window.addEventListener('resize', () => this.resizeCanvas());

        // Initialize save manager and the seeded generator. A saved game keeps its seed
        // (and generator position); otherwise use ?seed=<int> or a fresh random seed.
        this.saveManager = new SaveManager();
        const savedGame = this.saveManager.loadGame();
        const urlSeed = seedFromSearch(window.location.search);
        const seed =
            savedGame?.rng?.seed ?? urlSeed ?? crypto.getRandomValues(new Uint32Array(1))[0];
        this.random = new Random(seed);
        if (savedGame?.rng?.state !== undefined) {
            this.random.setState(savedGame.rng.state);
        }
        this.charter = Charter.restore(savedGame?.charter);

        // Initialize modules
        this.gameState = new GameState();
        this.starSystemManager = new StarSystemManager(this.gameState, this.random);
        this.vehicleManager = new VehicleManager();
        // One pressure model shared by player and AI routes; no DOM, no timers.
        this.marketPressure = new MarketPressure();
        this.eventManager = new EventManager(seed);
        if (savedGame?.events) this.eventManager.restore(savedGame.events);
        this.marketPressure.eventManager = this.eventManager;
        this.routeManager = new RouteManager(
            this.gameState,
            this.starSystemManager,
            this.vehicleManager,
            this.marketPressure
        );
        this.routeManager.eventManager = this.eventManager;

        // Initialize AI competitor manager
        this.aiCompetitorManager = new AICompetitorManager(
            this.gameState,
            this.starSystemManager,
            this.vehicleManager,
            this.routeManager,
            this.random,
            this.marketPressure
        );
        this.routeManager.aiCompetitorManager = this.aiCompetitorManager;
        this.marketPressure.sourceFns = [
            () => this.routeManager.routes,
            () => this.aiCompetitorManager.aiPlayers.flatMap((ai) => ai.routes),
        ];

        // Try to load saved game, otherwise start new game
        if (savedGame) {
            this.loadSavedGame(savedGame);
        } else {
            this.startNewGame();
        }
        // Checklist state is captured after the starter world exists, so the
        // depot/freighter baselines come from the real starting package.
        this.onboarding = new Onboarding(savedGame?.onboarding, {
            starterDepots: this.starterDepots,
            starterVehicles: this.starterVehicles,
        });
        this.marketPressure.refresh();

        // Initialize renderer
        this.renderer = new Renderer(
            this.canvas,
            this.starSystemManager,
            this.gameState,
            this.vehicleManager,
            this.routeManager,
            this.aiCompetitorManager
        );
        this.renderer.setEventManager(this.eventManager);
        // The renderer is created after startNewGame()/loadSavedGame(), so
        // their resetBackdrop() calls are no-ops on a cold boot. Bake the
        // backdrop from the active world seed here as well; both launch paths
        // (fresh ?seed= and save reload) then share the same cloud layout as
        // an in-place New Charter.
        this.renderer.resetBackdrop(this.random.seed);

        // Keep the canvas CSS size and backing store in sync after the
        // renderer exists so camera maths uses logical (CSS) pixels.
        this.resizeCanvas();
        // Frame the player's starting system (and its depot/route) rather than
        // the middle of the grid, so the selected star is visible on load.
        const start = this.initialStartingSystem;
        if (start) this.renderer.centerCamera(start.x, start.y);
        else this.renderer.centerCamera(750, 750);

        // Initialize UI manager
        this.uiManager = new UIManager(
            this.gameState,
            this.starSystemManager,
            this.vehicleManager,
            this.routeManager,
            this.aiCompetitorManager,
            this.charter,
            this.marketPressure,
            this.audio
        );
        // AS-LIVING:4 - every dispatch open (newly triggered or restored from
        // a save) plays the same alert chime. UIManager reports the modal's
        // open edge once, from renderEventModal: a restored dispatch renders
        // during setEventManager, before any caller could observe it.
        // Before the first gesture no AudioContext exists yet, so play() would
        // drop the cue; remember it as pending and replay it once the shared
        // context is actually running, if the dispatch is still on screen.
        this.uiManager.setDispatchOpenListener(() => {
            if (this.audio.isRunning()) {
                this.audio.play('dispatch');
            } else {
                this.pendingDispatchCue = true;
            }
        });
        this.audio.onStateChange?.(() => this.flushPendingDispatchCue?.());
        this.uiManager.setEventManager(this.eventManager, (key) => this.resolveEvent(key));
        this.syncMusicMood();

        // Pass save/reset functions to UI manager
        this.uiManager.setSaveManager(
            this.saveManager,
            () => this.saveGame(),
            () => this.resetGame()
        );
        this.uiManager.setCharterCallbacks(
            () => this.newCharter(),
            () => this.keepTrading()
        );

        this.onboardingPanel = new OnboardingPanel({
            onDismiss: () => {
                this.onboarding.dismiss();
                this.uiManager.refreshOnboardingPanel();
                this.saveGame();
            },
        });
        this.uiManager.setOnboarding(this.onboarding, this.onboardingPanel);

        // Shared DOM-free context for the planner, best trades and hover tooltip.
        this.plannerCtx = {
            starSystemManager: this.starSystemManager,
            gameState: this.gameState,
            vehicleManager: this.vehicleManager,
            routeManager: this.routeManager,
            marketPressure: this.marketPressure,
            eventManager: this.eventManager,
        };

        this.routePlanner = new RoutePlannerPanel({
            ctx: this.plannerCtx,
            renderer: this.renderer,
            getSelected: () => this.uiManager.selectedSystem,
            onChange: () => {
                this.uiManager.updateAll();
                this.updateDrawerSummary();
            },
            onRouteCreated: (routeId) => this.uiManager.notifyOnboarding('route', { routeId }),
            onStateChange: (step) => this.phoneDrawer.applyPlannerStep(step),
            onSfx: (name) => this.audio.play(name),
        });
        this.uiManager.setPlanner(this.routePlanner);

        this.bestTradesPanel = new BestTradesPanel({
            ctx: this.plannerCtx,
            dayCache: new DayCache(),
            getSelected: () => this.uiManager.selectedSystem,
            openPlan: (toId) => this.planFromBestTrade(toId),
            buyDepot: (systemIds, toId) => this.uiManager.buyDepotsForTrade(systemIds, toId),
            cheapestTier: () => this.uiManager.cheapestShopTier(),
        });
        this.uiManager.setBestTradesPanel(this.bestTradesPanel);

        // Initialize input handler
        this.inputHandler = new InputHandler(
            this.canvas,
            this.renderer,
            (system) => this.onSystemSelect(system),
            (system, x, y) => {
                if (system) this.uiManager.showTooltip(system, x, y);
                else this.uiManager.hideTooltip();
            }
        );

        // Keyboard map navigation uses the same renderer/uiManager selection path.
        this.setupKeyboardMapNav();

        // Select initial system if this is a new game
        if (this.initialStartingSystem) {
            this.renderer.setSelectedSystem(this.initialStartingSystem);
            this.uiManager.setSelectedSystem(this.initialStartingSystem);
        }

        // Initial UI update
        this.uiManager.updateAll();
        this.updateDrawerSummary();

        // The modal opens on a brand-new first run; a saved game never reopens it,
        // and #help-button still opens it on demand. Choosing a different charter
        // on Start restarts the world with that definition.
        this.welcome = new WelcomeModal({
            onStart: (charterId) => {
                if (charterId !== this.charter.charterId) this.newCharter(charterId, true);
                this.uiManager.updateAll();
                this.updateDrawerSummary();
            },
            // Pause on open and resume with a fresh full day on close. This
            // covers first-run, Help, Escape and gamepad launch paths.
            onVisibilityChange: () => this.syncDayClock(),
        });
        if (!savedGame && !readOnboarded()) this.welcome.show(this.charter.charterId);

        // Help reuses the welcome copy but locks the charter choice: the game in
        // progress must never be wiped by picking a different charter here.
        document.getElementById('help-button')?.addEventListener('click', () => {
            this.welcome.showHelp(this.charter.charterId);
        });

        // An ended charter reopens on its result overlay (unless the player chose sandbox).
        if (this.charter.hasEnded && !this.charter.continued) {
            this.uiManager.showCharterOverlay(this.charter, this.readBestResult());
        }
        // Day-cycle timing is purely visual: the 5000 ms tick and the day
        // logic stay unchanged. `dayStartedAt` anchors the interpolation and
        // `frozenDayProgress` holds the value while the charter overlay pauses.
        this.dayStartedAt = this.lastTime;
        this.frozenDayProgress = null;
        this.dayCycleTimer = null;
        this.dayTimerPaused = false;
        // Re-sync the day timer now that the UI manager knows whether the
        // result overlay, a restored pending dispatch or nothing is open.
        // `syncDayClock()` is the single owner of the pause flag and timer.
        this.syncDayClock();

        // Start the game loop after the clock is armed so a paused restore
        // never schedules a day tick.
        this.lastTime = Date.now();
        this.gameLoop();

        // Auto-save every 30 seconds
        this.autoSaveInterval = setInterval(() => this.saveGame(), 30000);
    }

    // The mute toggle is visible from page load and persists separately from
    // the save file. The button's own click also unlocks audio when muted off.
    // Both HUD toggles re-render from the controller's state change, so the
    // `[SND]`/`[OFF]` glyph (drawn by CSS ::before) and the music glyph stay
    // in step whoever flipped the mute (a click, a restore, or a test hook).
    setupMuteButton() {
        const button = document.getElementById('btn-mute');
        if (!button) return;
        const render = () => {
            const muted = this.audio.isMuted();
            button.setAttribute('aria-pressed', String(muted));
            button.textContent = muted ? '[OFF]' : '[SND]';
            button.title = muted ? 'Unmute sound' : 'Mute sound';
        };
        render();
        this.audio.onStateChange?.(render);
        button.addEventListener('click', () => {
            this.audio.unlock();
            this.audio.setMuted(!this.audio.isMuted());
        });
    }

    // Independent [MUS] toggle: only the soundtrack is silenced; SFX keep
    // playing. The fixed-width CSS glyph ([MUS]/[M--]) keeps geometry stable.
    setupMusicButton() {
        const button = document.getElementById('btn-music');
        if (!button) return;
        const render = () => {
            const muted = this.ambientMusic.isMuted();
            button.setAttribute('aria-pressed', String(muted));
            button.title = muted ? 'Unmute music' : 'Mute music';
        };
        render();
        button.addEventListener('click', () => {
            this.audio.unlock();
            this.ambientMusic.toggleMute();
            render();
        });
    }

    // Replay the dispatch chime that arrived before the shared context was
    // running (a dispatch restored from a save, opened at page load). Fires
    // once per open edge, and only while the modal is still showing.
    flushPendingDispatchCue() {
        if (!this.pendingDispatchCue) return;
        if (!this.uiManager?.isEventModalOpen?.()) {
            this.pendingDispatchCue = false;
            return;
        }
        if (!this.audio.isRunning()) return;
        this.pendingDispatchCue = false;
        this.audio.play('dispatch');
    }

    // One place derives the soundtrack mood from the live game; every state
    // transition that can change it calls this.
    syncMusicMood() {
        this.ambientMusic?.syncMood({
            eventManager: this.eventManager,
            charter: this.charter,
            gameState: this.gameState,
        });
    }

    // Lightweight keyboard map navigation. Form controls and modal overlays
    // keep their own key handling; [ / ] cycle systems, c recenters.
    setupKeyboardMapNav() {
        document.addEventListener('keydown', (event) => {
            if (event.altKey || event.ctrlKey || event.metaKey) return;
            const target = event.target;
            if (target?.isContentEditable) return;
            if (target && ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(target.tagName)) {
                return;
            }
            if (this.uiManager?.isCharterOverlayOpen() || this.uiManager?.isEventModalOpen())
                return;
            for (const id of ['welcome-modal', 'confirm-modal']) {
                const overlay = document.getElementById(id);
                if (overlay && getComputedStyle(overlay).display !== 'none') return;
            }

            const key = event.key;
            const systems = this.starSystemManager?.starSystems ?? [];
            if (!systems.length) return;
            const selected = this.uiManager?.selectedSystem;

            if (key === 'c' || key === 'C') {
                if (!selected) return;
                event.preventDefault();
                this.renderer.centerCamera(selected.x, selected.y);
                return;
            }
            if (key !== '[' && key !== ']') return;

            const owned = systems.filter((s) => this.gameState.getDepotCount(s.id) > 0);
            const pool = owned.length ? owned : systems;
            const currentIndex = selected ? pool.findIndex((s) => s.id === selected.id) : -1;
            const step = key === ']' ? 1 : -1;
            const next = pool[(currentIndex + step + pool.length) % pool.length];
            event.preventDefault();
            this.renderer.setSelectedSystem(next);
            this.uiManager.setSelectedSystem(next);
            this.renderer.centerCamera(next.x, next.y);
            this.updateDrawerSummary();
        });
    }

    startNewGame() {
        // Rivals, galaxy and starter package: shared with the headless balance sim.
        this.initialStartingSystem = startNewWorld(this);
        this.starterDepots = this.gameState.getTotalDepots();
        this.starterVehicles = this.vehicleManager.getCount();
        this.renderer?.resetBackdrop(this.random.seed);
    }

    loadSavedGame(savedGame) {
        // Restore all game state from saved data
        this.saveManager.restoreGameState(this.gameState, savedGame.gameState);
        this.saveManager.restoreStarSystems(this.starSystemManager, savedGame.starSystems);
        this.saveManager.restoreVehicles(this.vehicleManager, savedGame.vehicles);
        this.saveManager.restoreRoutes(this.routeManager, savedGame.routes);
        this.saveManager.restoreAIPlayers(this.aiCompetitorManager, savedGame.aiPlayers);
        this.starterDepots = savedGame.onboarding?.starterDepots ?? this.gameState.getTotalDepots();
        this.starterVehicles =
            savedGame.onboarding?.starterVehicles ?? this.vehicleManager.getCount();
        this.renderer?.resetBackdrop(this.random.seed);
        this.syncMusicMood();
    }

    saveGame() {
        return this.saveManager.saveGame(
            this.gameState,
            this.starSystemManager,
            this.vehicleManager,
            this.routeManager,
            this.aiCompetitorManager,
            this.random,
            this.charter,
            this.onboarding,
            this.uiManager?.selectedTierId,
            this.eventManager
        );
    }

    resetGame() {
        // Delete saved game and the onboarding flag: the next load is a first run.
        this.saveManager.deleteSave();
        clearOnboarded();
        // Reload the page to start fresh
        window.location.reload();
    }

    resizeCanvas() {
        const container = document.getElementById('canvas-container');
        const width = container.clientWidth;
        const height = container.clientHeight;
        const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
        this.canvas.style.width = `${width}px`;
        this.canvas.style.height = `${height}px`;
        this.canvas.width = Math.round(width * dpr);
        this.canvas.height = Math.round(height * dpr);
        if (this.renderer) this.renderer.setViewport(width, height, dpr);
    }

    updateDrawerSummary() {
        const summary = document.getElementById('drawer-summary');
        if (!summary) return;
        const credits = Math.floor(this.gameState.credits)
            .toString()
            .replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
        const percent = Math.round(
            Math.max(0, Math.min(100, (this.gameState.credits / this.charter.target) * 100))
        );
        summary.textContent = `${credits} cr · Day ${this.gameState.day} · ${percent}%`;
    }

    // A tap on the map keeps the phone map usable by peeking the drawer.
    onSystemSelect(system) {
        this.phoneDrawer.collapseForMap();
        if (this.routePlanner.handleSystemClick(system)) return;
        this.renderer.setSelectedSystem(system);
        this.uiManager.setSelectedSystem(system);
    }

    // A Best trades row opens the AS-UX:3 preview for the selected pair.
    planFromBestTrade(toId) {
        const from = this.uiManager.selectedSystem;
        if (!from) return;
        this.routePlanner.startPair(from.id, toId);
    }

    // True while a modal owns the clock: the charter result overlay, a pending
    // Galactic Dispatch or the welcome/Help modal. All three stop the day timer
    // and the visual day, so reading the rules never costs charter days.
    isClockPaused() {
        return !!(
            this.uiManager?.isCharterOverlayOpen() ||
            this.uiManager?.isEventModalOpen() ||
            this.welcome?.isVisible
        );
    }

    startDayClock() {
        if (this.dayCycleTimer) return;
        this.dayClockToken = (this.dayClockToken ?? 0) + 1;
        const token = this.dayClockToken;
        this.dayCycleTimer = setTimeout(() => this.onDayTick(token), DAY_MS);
    }

    stopDayClock() {
        if (!this.dayCycleTimer) return;
        clearTimeout(this.dayCycleTimer);
        this.dayCycleTimer = null;
    }

    // One day per tick. A tick that opens a pause (charter result overlay or a
    // Galactic Dispatch) clears the timer from inside the callback; the resume
    // path in syncDayClock() then schedules the next tick. A tick that leaves
    // the clock running chains a fresh timer from the callback, so the pause
    // check always sits between ticks instead of inside an interval callback
    // whose clear/re-arm would be invisible to a fake clock.
    onDayTick(token) {
        if (token !== this.dayClockToken) return;
        this.dayCycleTimer = null;
        this.advanceDay();
        if (token !== this.dayClockToken) return;
        if (this.dayCycleTimer || this.isClockPaused()) return;
        this.startDayClock();
    }

    // Keep the timer aligned with the pause state. Pausing clears it outright;
    // resuming starts a fresh full interval from now, so the next day lands a
    // full 5 s after the choice that resumed the clock.
    syncDayClock() {
        const paused = this.isClockPaused();
        if (paused) {
            // Always clear while paused: a timer armed just before the modal
            // opened must not fire, and a stale handle must not mask the pause.
            if (this.dayTimerPaused !== true || this.dayCycleTimer) {
                this.dayTimerPaused = true;
                this.stopDayClock();
                // Freeze the visual day at the instant of the pause instead of
                // waiting for the next animation frame: a modal opened by a day
                // tick must hold that day's progress even in a frozen clock.
                this.frozenDayProgress = dayProgress(Date.now(), this.dayStartedAt);
            }
            return;
        }
        if (this.dayTimerPaused || !this.dayCycleTimer) {
            this.dayTimerPaused = false;
            this.stopDayClock();
            this.startDayClock();
            this.dayStartedAt = Date.now();
            this.frozenDayProgress = null;
        }
    }

    advanceDay() {
        // The result overlay or an open dispatch pauses both the player
        // economy and the AI rivals.
        if (this.isClockPaused()) return;

        advanceWorldDay(this);

        // Rival expansion and lane contests are observational: the headless
        // sim never drains alerts, the browser surfaces them as info toasts.
        // Only a lane contest gets the tension cue; an ordinary hub opening
        // does not, and several contests in one day still produce one cue.
        const alertEntries = this.aiCompetitorManager.drainAlertEntries();
        for (const entry of alertEntries) toast(entry.message, 'info');
        if (alertEntries.some((entry) => entry.kind === 'contest')) this.audio.play('rival');
        this.syncMusicMood();
        // AS-POLISH:4 - negative cash flow gets a low procedural double pulse
        // once per day while the charter is still running. Audio.play already
        // no-ops when locked or muted; no external asset is loaded.
        if (this.gameState.credits < 0 && this.charter.isRunning) this.audio.play('warning');

        // Per-delivery events are observational only: economy numbers above stay
        // exactly as they were in the headless sim.
        const deliveries = this.routeManager.lastDeliveries ?? [];
        if (deliveries.length) {
            for (const delivery of deliveries) {
                this.renderer.queueDeliveryFloater(delivery);
                this.uiManager.notifyOnboarding('delivery', { routeId: delivery.routeId });
            }
            this.uiManager.pulseCredits();
            this.audio.play('delivery');
        }

        this.uiManager.updateStats();
        // A day tick moves credits past tier prices: refresh the shop's
        // affordability classes here or they go stale until the next click.
        this.uiManager.refreshShop();
        this.uiManager.updateRouteList();
        this.uiManager.updateSelectedSystemUI();
        this.updateDrawerSummary();

        // Only a successful day resets the visual interpolation anchor.
        this.dayStartedAt = Date.now();
        this.frozenDayProgress = null;

        const transition = this.charter.check(
            this.gameState,
            this.routeManager.getActiveRoutes().length
        );
        if (transition) this.onCharterEnd();
        else if (
            this.charter.isRunning &&
            this.eventManager.shouldTrigger(this.gameState.day, this.charter)
        ) {
            this.eventManager.triggerEvent(this);
            this.uiManager.updateAll();
            this.saveGame();
        }
        // Derived AFTER the charter transition and any dispatch mutation: a
        // deadline loss or bankruptcy flips the charter out of `running`, and
        // the paused result screen must hear calm, not the urgent day that
        // triggered it. syncMusicMood is idempotent, so the earlier call above
        // (needed before the modal opens) is harmless.
        this.syncMusicMood();
        // Opening (or closing) a dispatch stops (or restarts) the day timer.
        this.syncDayClock();
    }

    // Choice A may be disabled in the modal; the manager is the authority on
    // affordability so an out-of-date button can never spend unavailable cr.
    resolveEvent(key) {
        const result = this.eventManager.resolveChoice(key, this);
        if (!result.ok) {
            this.uiManager.showEventError(result.error);
            return result;
        }
        this.marketPressure.reapply();
        this.uiManager.updateAll();
        // A dispatch resolved before the first gesture must never replay its
        // deferred chime later: the modal it belonged to is gone.
        this.pendingDispatchCue = false;
        // The phone drawer repeats the credits/day readout; a dispatch choice
        // pays out (or spends) and grants depots on the spot, so it must
        // refresh on the same day too.
        this.updateDrawerSummary();
        this.saveGame();
        this.syncMusicMood();
        // Resume the day clock: a fresh full interval and a full visual day.
        this.syncDayClock();
        return result;
    }

    onCharterEnd() {
        const result = resultFrom(this.charter, this.gameState);
        const best = this.readBestResult();
        if (isBetterResult(result, best)) this.writeBestResult(result);
        this.saveGame();
        this.uiManager.showCharterOverlay(this.charter, this.readBestResult());
        this.syncMusicMood();
        this.syncDayClock();
        this.audio.play(this.charter.isWon ? 'win' : 'lose');
    }

    bestResultKey() {
        return bestResultKey(this.charter.charterId);
    }

    readBestResult() {
        try {
            const raw = localStorage.getItem(this.bestResultKey());
            return raw ? JSON.parse(raw) : null;
        } catch {
            return null;
        }
    }

    writeBestResult(result) {
        try {
            localStorage.setItem(this.bestResultKey(), JSON.stringify(result));
        } catch {
            // Best result is a nicety; blocked storage must not break play.
        }
    }

    // Win only: close the overlay and carry on sandbox play with the charter marked won.
    keepTrading() {
        if (!this.charter.isWon) return;
        this.charter.continued = true;
        this.uiManager.hideCharterOverlay();
        // A continued (won) charter runs in sandbox mode: it is no longer
        // `running`, so the urgent deadline mood must relax back to calm.
        this.syncMusicMood();
        this.syncDayClock();
        this.saveGame();
    }

    // Fresh world, new random seed and no page reload: reuse the manager instances.
    // `keepWelcomeHidden` is used when the choice came from the welcome modal itself.
    newCharter(charterId = 'standard', keepWelcomeHidden = false) {
        this.saveManager.deleteSave();
        this.random = new Random(crypto.getRandomValues(new Uint32Array(1))[0]);
        this.eventManager.reset(this.random.seed);
        this.starSystemManager.random = this.random;
        this.aiCompetitorManager.random = this.random;

        this.gameState.reset();
        this.starSystemManager.starSystems = [];
        this.starSystemManager.hyperLanes = [];
        this.vehicleManager.vehicles = [];
        this.routeManager.routes = [];
        this.aiCompetitorManager.aiPlayers = [];
        this.aiCompetitorManager.alerts = [];
        this.aiCompetitorManager.alertKinds = [];
        this.marketPressure.reset();
        // A fresh charter carries no pending dispatch or modifiers; the modal
        // closes and the background stops being inert.
        this.pendingDispatchCue = false;
        this.uiManager?.renderEventModal?.();
        document.getElementById('event-modal')?.classList.remove('open');
        document.body?.classList?.remove('event-modal-open');
        for (const id of [
            'game-container',
            'map-controls',
            'help-button',
            'btn-mute',
            'btn-music',
            'toasts',
        ]) {
            const element = document.getElementById(id);
            element?.removeAttribute?.('inert');
            element?.removeAttribute?.('aria-hidden');
        }
        this.charter = new Charter({ charterId });

        this.uiManager.setCharter(this.charter);
        this.uiManager.hideCharterOverlay();

        this.startNewGame();
        this.onboarding.reset({
            starterDepots: this.starterDepots,
            starterVehicles: this.starterVehicles,
        });
        this.renderer.setSelectedSystem(null);
        if (this.initialStartingSystem) {
            this.renderer.centerCamera(this.initialStartingSystem.x, this.initialStartingSystem.y);
        } else {
            this.renderer.centerCamera(750, 750);
        }
        this.uiManager.setSelectedSystem(this.initialStartingSystem);
        this.uiManager.updateAll();
        this.syncMusicMood();
        this.syncDayClock();
        if (!keepWelcomeHidden) this.welcome.show(this.charter.charterId);
        this.saveGame();
    }

    gameLoop() {
        const now = Date.now();
        const dt = (now - this.lastTime) / 1000;
        this.lastTime = now;

        // Freeze motion while the charter result overlay is open. On resume,
        // shift the anchor by the paused wall-clock duration so the freighter
        // continues from the same visual point instead of jumping forward.
        const paused = this.isClockPaused();
        if (paused) {
            if (this.frozenDayProgress === null) {
                this.frozenDayProgress = dayProgress(now, this.dayStartedAt);
            }
            this.renderer.dayProgress = this.frozenDayProgress;
        } else {
            if (this.frozenDayProgress !== null) {
                this.dayStartedAt = now - this.frozenDayProgress * DAY_MS;
                this.frozenDayProgress = null;
            }
            this.renderer.dayProgress = dayProgress(now, this.dayStartedAt);
        }

        this.renderer.updateCamera();
        this.renderer.render();

        requestAnimationFrame(() => this.gameLoop());
    }
}

// Initialize game when page loads
window.addEventListener('load', () => {
    const game = new Game();
    // Test-only handle for the Playwright core-loop smoke; no behavior change otherwise.
    if (new URLSearchParams(window.location.search).get('test') === '1') {
        window.__astrolog = game;
    }
});
