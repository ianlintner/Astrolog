// SaveManager.js - Handles saving and loading game state to/from localStorage
import { BALANCE } from './balance.js';
import { tripDays } from './Economy.js';
import { completedOnboardingState } from './Onboarding.js';
import { normalizeAIStrategy, normalizeAlertDay, normalizeContest } from './AICompetitor.js';

export const SAVE_VERSION = 7;

// Pure migrations. v2-v4 saves also get the completed onboarding checklist;
// v2-v5 saves predate charter selection and are pinned to the original charter.
// v1 and future versions are rejected.
export function migrateSaveData(parsed, currentVersion = SAVE_VERSION) {
    if (!parsed || typeof parsed.version !== 'number') return null;
    if (parsed.version < 2 || parsed.version > currentVersion) return null;
    if (parsed.version < 5) parsed.onboarding = completedOnboardingState();
    if (parsed.version < 6) {
        if (parsed.charter && typeof parsed.charter === 'object') {
            parsed.charter.charterId = 'standard';
        } else {
            parsed.charter = { charterId: 'standard' };
        }
    }
    if (parsed.version < 7) {
        const savedDay = parsed.gameState?.day ?? 1;
        parsed.events = {
            rngState: ((parsed.rng?.seed ?? 42) ^ 0x9e3779b9) >>> 0,
            nextEventDay: savedDay < 14 ? 14 : savedDay + 5,
            lastEventId: null,
            resolvedCount: 0,
            pendingEvent: null,
            activeModifiers: [],
        };
    }
    // Stamp the current version once, after every migration has run.
    parsed.version = currentVersion;
    return parsed;
}

export class SaveManager {
    constructor() {
        this.storageKey = 'space-logistics-tycoon-save';
        // v6 persists the chosen charter; migrated v2-v5 saves start standard.
        this.version = SAVE_VERSION;
    }

    /**
     * Check if a saved game exists
     * @returns {boolean}
     */
    hasSavedGame() {
        return localStorage.getItem(this.storageKey) !== null;
    }

    /**
     * Save the complete game state to localStorage
     * @param {Object} gameState - GameState instance
     * @param {Object} starSystemManager - StarSystemManager instance
     * @param {Object} vehicleManager - VehicleManager instance
     * @param {Object} routeManager - RouteManager instance
     * @param {Object} aiCompetitorManager - AICompetitorManager instance
     * @param {Object} random - Seeded Random instance used for world/AI decisions
     * @param {Object} charter - Charter instance (win/lose state)
     * @param {Object} onboarding - Onboarding instance (first-run checklist)
     * @param {string} selectedTier - Shop tier selected by the player (UI preference)
     * @returns {boolean} - Whether save was successful
     */
    saveGame(
        gameState,
        starSystemManager,
        vehicleManager,
        routeManager,
        aiCompetitorManager,
        random,
        charter,
        onboarding = null,
        selectedTier = BALANCE.defaultVehicleTier,
        eventManager = null
    ) {
        try {
            const saveData = {
                version: this.version,
                timestamp: Date.now(),
                rng: random ? { seed: random.seed, state: random.getState() } : null,
                charter: charter ? charter.serialize() : null,
                onboarding: onboarding ? onboarding.serialize() : null,
                selectedTier: selectedTier ?? BALANCE.defaultVehicleTier,
                gameState: this.serializeGameState(gameState),
                starSystems: this.serializeStarSystems(starSystemManager),
                vehicles: this.serializeVehicles(vehicleManager),
                routes: this.serializeRoutes(routeManager),
                aiPlayers: this.serializeAIPlayers(aiCompetitorManager),
                events: eventManager ? eventManager.serialize() : null,
            };

            localStorage.setItem(this.storageKey, JSON.stringify(saveData));
            return true;
        } catch (error) {
            console.error('Failed to save game:', error);
            return false;
        }
    }

    /**
     * Load saved game state from localStorage
     * @returns {Object|null} - Saved game data or null if no save exists
     */
    loadGame() {
        try {
            const savedData = localStorage.getItem(this.storageKey);
            if (!savedData) {
                return null;
            }

            const parsed = JSON.parse(savedData);

            const migrated = migrateSaveData(parsed, this.version);
            if (!migrated) {
                console.warn('Save file version mismatch, starting new game');
                return null;
            }

            return migrated;
        } catch (error) {
            console.error('Failed to load game:', error);
            return null;
        }
    }

    /**
     * Delete the saved game from localStorage
     * @returns {boolean} - Whether deletion was successful
     */
    deleteSave() {
        try {
            localStorage.removeItem(this.storageKey);
            return true;
        } catch (error) {
            console.error('Failed to delete save:', error);
            return false;
        }
    }

    // Serialization methods

    serializeGameState(gameState) {
        return {
            credits: gameState.credits,
            day: gameState.day,
            negativeCreditDays: gameState.negativeCreditDays,
            depots: { ...gameState.depots },
            warehouses: { ...gameState.warehouses },
            portSlots: { ...gameState.portSlots },
            tradeRights: [...gameState.tradeRights],
        };
    }

    serializeStarSystems(starSystemManager) {
        return {
            starSystems: starSystemManager.starSystems.map((sys) => ({
                id: sys.id,
                name: sys.name,
                x: sys.x,
                y: sys.y,
                population: sys.population,
                exports: sys.exports.map((exp) => ({ ...exp })),
                imports: sys.imports.map((imp) => ({ ...imp })),
                color: sys.color,
            })),
            hyperLanes: starSystemManager.hyperLanes.map((lane) => ({
                from: lane.from,
                to: lane.to,
            })),
        };
    }

    serializeVehicles(vehicleManager) {
        return vehicleManager.vehicles.map((v) => ({
            id: v.id,
            name: v.name,
            tier: v.tier ?? BALANCE.defaultVehicleTier,
            capacity: v.capacity,
            speed: v.speed,
            assignedRoute: v.assignedRoute,
            position: v.position,
        }));
    }

    serializeRoutes(routeManager) {
        return routeManager.routes.map((r) => ({
            id: r.id,
            from: r.from,
            to: r.to,
            good: r.good,
            vehicleId: r.vehicleId,
            path: [...r.path],
            buyPrice: r.buyPrice,
            sellPrice: r.sellPrice,
            profit: r.profit,
            tripDays: r.tripDays ?? tripDays(r.path),
            active: r.active,
            hasExclusiveRights: r.hasExclusiveRights,
            owner: r.owner ?? 'player',
        }));
    }

    serializeAIPlayers(aiCompetitorManager) {
        return aiCompetitorManager.aiPlayers.map((ai) => ({
            id: ai.id,
            name: ai.name,
            strategy: normalizeAIStrategy(ai.strategy, ai.aggression <= 0.3 ? 'easy' : 'medium'),
            credits: ai.credits,
            aggression: ai.aggression,
            efficiency: ai.efficiency,
            lastAlertDay: normalizeAlertDay(ai.lastAlertDay),
            depots: { ...ai.depots },
            warehouses: { ...ai.warehouses },
            vehicles: ai.vehicles.map((v) => ({
                id: v.id,
                name: v.name,
                tier: v.tier ?? BALANCE.defaultVehicleTier,
                capacity: v.capacity,
                speed: v.speed,
                assignedRoute: v.assignedRoute,
                position: v.position,
            })),
            routes: ai.routes.map((r) => ({
                id: r.id,
                from: r.from,
                to: r.to,
                good: r.good,
                vehicleId: r.vehicleId,
                path: [...r.path],
                buyPrice: r.buyPrice,
                sellPrice: r.sellPrice,
                profit: r.profit,
                tripDays: r.tripDays ?? tripDays(r.path),
                active: r.active,
                hasExclusiveRights: r.hasExclusiveRights,
                owner: r.owner ?? 'rival',
                contest: normalizeContest(r.contest),
            })),
            tradeRights: ai.tradeRights.map((tr) => ({ ...tr })),
        }));
    }

    // Deserialization/restoration methods

    /**
     * Restore GameState from saved data
     * @param {Object} gameState - GameState instance to restore
     * @param {Object} savedGameState - Saved game state data
     */
    restoreGameState(gameState, savedGameState) {
        gameState.credits = savedGameState.credits;
        gameState.day = savedGameState.day;
        gameState.negativeCreditDays = savedGameState.negativeCreditDays ?? 0;
        gameState.depots = { ...savedGameState.depots };
        gameState.warehouses = { ...savedGameState.warehouses };
        gameState.portSlots = { ...savedGameState.portSlots };
        gameState.tradeRights = [...savedGameState.tradeRights];
    }

    /**
     * Restore StarSystemManager from saved data
     * @param {Object} starSystemManager - StarSystemManager instance to restore
     * @param {Object} savedStarSystems - Saved star systems data
     */
    restoreStarSystems(starSystemManager, savedStarSystems) {
        starSystemManager.starSystems = savedStarSystems.starSystems.map((sys) => ({
            id: sys.id,
            name: sys.name,
            x: sys.x,
            y: sys.y,
            population: sys.population,
            exports: sys.exports.map((exp) => ({ ...exp })),
            imports: sys.imports.map((imp) => ({ ...imp })),
            color: sys.color,
        }));
        starSystemManager.hyperLanes = savedStarSystems.hyperLanes.map((lane) => ({
            from: lane.from,
            to: lane.to,
        }));
    }

    /**
     * Restore VehicleManager from saved data
     * @param {Object} vehicleManager - VehicleManager instance to restore
     * @param {Array} savedVehicles - Saved vehicles data
     */
    restoreVehicles(vehicleManager, savedVehicles) {
        vehicleManager.vehicles = savedVehicles.map((v) => ({
            id: v.id,
            name: v.name,
            tier: v.tier ?? BALANCE.defaultVehicleTier,
            capacity: v.capacity,
            speed: v.speed,
            assignedRoute: v.assignedRoute,
            position: v.position,
        }));
    }

    /**
     * Restore RouteManager from saved data
     * @param {Object} routeManager - RouteManager instance to restore
     * @param {Array} savedRoutes - Saved routes data
     */
    routeOwner(r, listOwner) {
        // Persist ownership; legacy saves without it take the owner of the
        // list the route was loaded from. Never inferred from the id shape.
        if (r.owner === 'player' || r.owner === 'rival') return r.owner;
        return listOwner;
    }

    restoreRoutes(routeManager, savedRoutes) {
        routeManager.routes = savedRoutes.map((r) => ({
            id: r.id,
            from: r.from,
            to: r.to,
            good: r.good,
            vehicleId: r.vehicleId,
            path: [...r.path],
            buyPrice: r.buyPrice,
            sellPrice: r.sellPrice,
            profit: r.profit,
            tripDays: r.tripDays ?? tripDays(r.path),
            active: r.active,
            hasExclusiveRights: r.hasExclusiveRights,
            owner: this.routeOwner(r, 'player'),
        }));
    }

    /**
     * Restore AICompetitorManager from saved data
     * @param {Object} aiCompetitorManager - AICompetitorManager instance to restore
     * @param {Array} savedAIPlayers - Saved AI players data
     */
    restoreAIPlayers(aiCompetitorManager, savedAIPlayers) {
        // A future alert day would silently suppress every later notice, so a
        // restored day is validated against the current day when known.
        const nowDay = Number.isFinite(aiCompetitorManager?.gameState?.day)
            ? aiCompetitorManager.gameState.day
            : null;
        aiCompetitorManager.aiPlayers = savedAIPlayers.map((ai) => ({
            id: ai.id,
            name: ai.name,
            // Ticket-1 v7 saves have neither field: backfill deterministically
            // from the difficulty signature so they load without migration.
            strategy: normalizeAIStrategy(ai.strategy, ai.aggression <= 0.3 ? 'easy' : 'medium'),
            credits: ai.credits,
            aggression: ai.aggression,
            efficiency: ai.efficiency,
            lastAlertDay: normalizeAlertDay(ai.lastAlertDay, nowDay),
            depots: { ...ai.depots },
            warehouses: { ...ai.warehouses },
            vehicles: ai.vehicles.map((v) => ({
                id: v.id,
                name: v.name,
                tier: v.tier ?? BALANCE.defaultVehicleTier,
                capacity: v.capacity,
                speed: v.speed,
                assignedRoute: v.assignedRoute,
                position: v.position,
            })),
            routes: ai.routes.map((r) => ({
                id: r.id,
                from: r.from,
                to: r.to,
                good: r.good,
                vehicleId: r.vehicleId,
                path: [...r.path],
                buyPrice: r.buyPrice,
                sellPrice: r.sellPrice,
                profit: r.profit,
                tripDays: r.tripDays ?? tripDays(r.path),
                active: r.active,
                hasExclusiveRights: r.hasExclusiveRights,
                owner: this.routeOwner(r, 'rival'),
                contest: normalizeContest(r.contest),
            })),
            tradeRights: ai.tradeRights.map((tr) => ({ ...tr })),
        }));
        // Queued notices belong to the old world and must not surface after a
        // load. A contest still waiting for its turn is kept on its route.
        aiCompetitorManager.alerts = [];
        aiCompetitorManager.alertKinds = [];
    }
}
