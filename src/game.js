// Game.js - Main game coordinator
import { GameState } from './modules/GameState.js';
import { StarSystemManager } from './modules/StarSystem.js';
import { VehicleManager } from './modules/Vehicle.js';
import { RouteManager } from './modules/Route.js';
import { Renderer } from './modules/Renderer.js';
import { InputHandler } from './modules/InputHandler.js';
import { UIManager } from './modules/UIManager.js';
import { AICompetitorManager } from './modules/AICompetitor.js';
import { SaveManager } from './modules/SaveManager.js';
import { Random, seedFromSearch } from './modules/Random.js';
import { Charter, isBetterResult, resultFrom } from './modules/Charter.js';
import { dailyUpkeep, MarketPressure } from './modules/Economy.js';

const BEST_RESULT_KEY = 'astrolog-best';

class Game {
    constructor() {
        this.canvas = document.getElementById('gameCanvas');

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
        this.routeManager = new RouteManager(
            this.gameState,
            this.starSystemManager,
            this.vehicleManager,
            this.marketPressure
        );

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

        // Center camera on the star field
        const gridSize = 10;
        const cellSize = 150;
        this.renderer.centerCamera((gridSize * cellSize) / 2, (gridSize * cellSize) / 2);

        // Initialize UI manager
        this.uiManager = new UIManager(
            this.gameState,
            this.starSystemManager,
            this.vehicleManager,
            this.routeManager,
            this.aiCompetitorManager,
            this.charter,
            this.marketPressure
        );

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

        // Initialize input handler
        this.inputHandler = new InputHandler(this.canvas, this.renderer, (system) =>
            this.onSystemSelect(system)
        );

        // Select initial system if this is a new game
        if (this.initialStartingSystem) {
            this.renderer.setSelectedSystem(this.initialStartingSystem);
            this.uiManager.setSelectedSystem(this.initialStartingSystem);
        }

        // Initial UI update
        this.uiManager.updateAll();

        // An ended charter reopens on its result overlay (unless the player chose sandbox).
        if (this.charter.hasEnded && !this.charter.continued) {
            this.uiManager.showCharterOverlay(this.charter, this.readBestResult());
        }

        // Start game loop
        this.lastTime = Date.now();
        this.gameLoop();

        // Start day cycle (every 5 seconds = 1 day)
        this.dayCycleInterval = setInterval(() => this.advanceDay(), 5000);

        // Auto-save every 30 seconds
        this.autoSaveInterval = setInterval(() => this.saveGame(), 30000);
    }

    startNewGame() {
        // Create AI competitors
        this.aiCompetitorManager.createAIPlayer('StarCorp Industries', 'medium');
        this.aiCompetitorManager.createAIPlayer('Galactic Express', 'easy');

        // Generate game world
        this.starSystemManager.generateStarSystems();
        this.starSystemManager.generateHyperLanes();
        this.starSystemManager.assignSystemEconomies();

        // Set up initial player infrastructure
        this.setupInitialPlayerState();
    }

    loadSavedGame(savedGame) {
        // Restore all game state from saved data
        this.saveManager.restoreGameState(this.gameState, savedGame.gameState);
        this.saveManager.restoreStarSystems(this.starSystemManager, savedGame.starSystems);
        this.saveManager.restoreVehicles(this.vehicleManager, savedGame.vehicles);
        this.saveManager.restoreRoutes(this.routeManager, savedGame.routes);
        this.saveManager.restoreAIPlayers(this.aiCompetitorManager, savedGame.aiPlayers);
    }

    saveGame() {
        return this.saveManager.saveGame(
            this.gameState,
            this.starSystemManager,
            this.vehicleManager,
            this.routeManager,
            this.aiCompetitorManager,
            this.random,
            this.charter
        );
    }

    resetGame() {
        // Delete saved game
        this.saveManager.deleteSave();
        // Reload the page to start fresh
        window.location.reload();
    }

    resizeCanvas() {
        const container = document.getElementById('canvas-container');
        this.canvas.width = container.clientWidth;
        this.canvas.height = container.clientHeight;
    }

    onSystemSelect(system) {
        this.renderer.setSelectedSystem(system);
        this.uiManager.setSelectedSystem(system);
    }

    advanceDay() {
        // The result overlay pauses both the player economy and the AI rivals.
        if (this.uiManager?.isCharterOverlayOpen()) return;

        this.gameState.advanceDay();

        // Smoothed market pressure decays daily; today's trips use today's margins.
        this.marketPressure.refresh();

        // Player maintains trade rights
        this.gameState.maintainTradeRights(this.routeManager);

        // Every owned freighter costs upkeep each day, assigned or idle.
        this.gameState.chargeRunningCost(dailyUpkeep(this.vehicleManager.getCount()));

        // Process player routes
        this.routeManager.processRoutes();

        // Process AI turns
        const aiPlayers = this.aiCompetitorManager.getAllAIPlayers();
        aiPlayers.forEach((aiPlayer) => {
            // AI processes routes to earn income
            this.aiCompetitorManager.processAIRoutes(aiPlayer);

            // AI takes actions (every 3 days to reduce frequency)
            if (this.gameState.day % 3 === 0) {
                this.aiCompetitorManager.processAITurn(aiPlayer);
            }
        });

        this.uiManager.updateStats();
        this.uiManager.updateRouteList();
        this.uiManager.updateSelectedSystemUI();

        const transition = this.charter.check(this.gameState);
        if (transition) this.onCharterEnd();
    }

    onCharterEnd() {
        const result = resultFrom(this.charter, this.gameState);
        const best = this.readBestResult();
        if (isBetterResult(result, best)) this.writeBestResult(result);
        this.saveGame();
        this.uiManager.showCharterOverlay(this.charter, this.readBestResult());
    }

    readBestResult() {
        try {
            const raw = localStorage.getItem(BEST_RESULT_KEY);
            return raw ? JSON.parse(raw) : null;
        } catch {
            return null;
        }
    }

    writeBestResult(result) {
        try {
            localStorage.setItem(BEST_RESULT_KEY, JSON.stringify(result));
        } catch {
            // Best result is a nicety; blocked storage must not break play.
        }
    }

    // Win only: close the overlay and carry on sandbox play with the charter marked won.
    keepTrading() {
        if (!this.charter.isWon) return;
        this.charter.continued = true;
        this.uiManager.hideCharterOverlay();
        this.saveGame();
    }

    // Fresh world, new random seed and no page reload: reuse the manager instances.
    newCharter() {
        this.saveManager.deleteSave();
        this.random = new Random(crypto.getRandomValues(new Uint32Array(1))[0]);
        this.starSystemManager.random = this.random;
        this.aiCompetitorManager.random = this.random;

        this.gameState.reset();
        this.starSystemManager.starSystems = [];
        this.starSystemManager.hyperLanes = [];
        this.vehicleManager.vehicles = [];
        this.routeManager.routes = [];
        this.aiCompetitorManager.aiPlayers = [];
        this.marketPressure.reset();
        this.charter = new Charter();

        this.uiManager.setCharter(this.charter);
        this.uiManager.hideCharterOverlay();

        this.startNewGame();
        this.renderer.setSelectedSystem(null);
        this.renderer.centerCamera(750, 750);
        this.uiManager.setSelectedSystem(this.initialStartingSystem);
        this.uiManager.updateAll();
        this.saveGame();
    }

    gameLoop() {
        const now = Date.now();
        const dt = (now - this.lastTime) / 1000;
        this.lastTime = now;

        this.renderer.updateCamera();
        this.renderer.render();

        requestAnimationFrame(() => this.gameLoop());
    }

    setupInitialPlayerState() {
        // Find two nearby connected systems with compatible exports/imports
        const systems = this.starSystemManager.starSystems;
        let startRoute = null;

        // Search for a good starting route between nearby systems
        for (let i = 0; i < systems.length && !startRoute; i++) {
            const sys1 = systems[i];
            // Find connected systems through hyperlanes
            const connectedIds = this.starSystemManager.hyperLanes
                .filter((lane) => lane.from === sys1.id || lane.to === sys1.id)
                .map((lane) => (lane.from === sys1.id ? lane.to : lane.from));

            for (const sys2Id of connectedIds) {
                // Find system by ID (don't assume array index equals system ID)
                const sys2 = systems.find((s) => s.id === sys2Id);
                if (!sys2) continue;

                // Check if sys1 exports something sys2 imports
                for (const exp of sys1.exports) {
                    const imp = sys2.imports.find((i) => i.id === exp.id);
                    if (imp && imp.price - exp.price > 0) {
                        startRoute = {
                            from: sys1,
                            to: sys2,
                            good: exp.id,
                            profit: imp.price - exp.price,
                        };
                        break;
                    }
                }
                if (startRoute) break;
            }
        }

        // Fallback: if no profitable route found, search for any valid export/import match
        if (!startRoute && systems.length >= 2) {
            for (let i = 0; i < systems.length && !startRoute; i++) {
                const sys1 = systems[i];
                if (!sys1.exports || sys1.exports.length === 0) continue;

                for (let j = 0; j < systems.length && !startRoute; j++) {
                    if (i === j) continue;
                    const sys2 = systems[j];
                    if (!sys2.imports) continue;

                    for (const exp of sys1.exports) {
                        const imp = sys2.imports.find((item) => item.id === exp.id);
                        if (imp) {
                            startRoute = {
                                from: sys1,
                                to: sys2,
                                good: exp.id,
                                profit: Math.max(imp.price - exp.price, 10),
                            };
                            break;
                        }
                    }
                }
            }
        }

        // If still no route found (shouldn't happen), skip initial setup
        if (!startRoute) {
            return;
        }

        // Add depots in both systems
        this.gameState.addDepot(startRoute.from.id);
        this.gameState.addDepot(startRoute.to.id);

        // Create two vehicles: one for the route, one spare for expansion
        const vehicle1 = this.vehicleManager.createVehicle();
        this.vehicleManager.createVehicle(); // Spare vehicle (result not needed)

        // Create the initial route
        this.routeManager.createRoute(
            startRoute.from.id,
            startRoute.to.id,
            startRoute.good,
            vehicle1.id
        );

        // Store starting system to select after renderer is ready
        this.initialStartingSystem = startRoute.from;

        // Note: The initial infrastructure is a starter bonus - costs are not deducted
        // Cost reference: Depots = 500cr each, Vehicles = 2000cr each (defined in UIManager.js)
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
