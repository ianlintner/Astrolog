// Charter.js - DOM-free charter (win/lose) state machine.
import { getCharter } from './balance.js';

export const CHARTER_RUNNING = 'running';
export const CHARTER_WON = 'won';
export const CHARTER_LOST = 'lost';

export class Charter {
    constructor(data = {}) {
        this.charterId = getCharter(data.charterId).id;
        this.status = data.status ?? CHARTER_RUNNING;
        this.reason = data.reason ?? null;
        // A won charter can be continued as a sandbox; that decision survives saves.
        this.continued = data.continued ?? false;
    }

    get definition() {
        return getCharter(this.charterId);
    }
    get target() {
        return this.definition.target;
    }
    get days() {
        return this.definition.days;
    }

    get isRunning() {
        return this.status === CHARTER_RUNNING;
    }
    get isWon() {
        return this.status === CHARTER_WON;
    }
    get isLost() {
        return this.status === CHARTER_LOST;
    }
    get hasEnded() {
        return !this.isRunning;
    }

    // Evaluate once per day, after running costs and deliveries. Returns the new
    // status on a transition, or null. Terminal states never transition again.
    // `activeRoutes` is the player's active route count, supplied by the caller
    // (the game and the headless sim both have a RouteManager at hand).
    check(gameState, activeRoutes = 0) {
        if (!this.isRunning) return null;

        // Bankruptcy outranks the target: a bankrupt company has not "won".
        if (gameState.isBankrupt()) {
            this.status = CHARTER_LOST;
            this.reason = 'bankrupt';
            return this.status;
        }
        const { target, days, minActiveRoutes } = this.definition;
        const routesOk = activeRoutes >= minActiveRoutes;
        if (gameState.credits >= target && gameState.day <= days && routesOk) {
            this.status = CHARTER_WON;
            this.reason = null;
            return this.status;
        }
        if (gameState.day > days) {
            this.status = CHARTER_LOST;
            // A route shortfall is only worth mentioning when the credits were
            // actually reached; otherwise the player missed both conditions and
            // the copy must not claim the target was met.
            this.reason = gameState.credits >= target && !routesOk ? 'deadline-routes' : 'deadline';
            return this.status;
        }
        return null;
    }

    serialize() {
        return {
            charterId: this.charterId,
            status: this.status,
            reason: this.reason,
            continued: this.continued,
        };
    }

    static restore(data) {
        return new Charter(data && typeof data === 'object' ? data : {});
    }
}

// Best result is the highest final credits across runs of the same charter,
// earliest day wins a tie. The standard charter keeps its original storage key.
export function bestResultKey(charterId) {
    return charterId === 'standard' ? 'astrolog-best' : `astrolog-best-${charterId}`;
}

// Best result across all charters still has a home for older saves/readers.
export const BEST_RESULT_KEY = bestResultKey('standard');

export function resultFrom(charter, gameState) {
    return {
        credits: Math.floor(gameState.credits),
        day: gameState.day,
        status: charter.status,
    };
}

export function isBetterResult(candidate, current) {
    if (!current) return true;
    if (candidate.credits !== current.credits) return candidate.credits > current.credits;
    return candidate.day < current.day;
}
