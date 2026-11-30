// Charter.js - DOM-free charter (win/lose) state machine.
import { BALANCE } from './balance.js';

export const CHARTER_RUNNING = 'running';
export const CHARTER_WON = 'won';
export const CHARTER_LOST = 'lost';

export class Charter {
    constructor(data = {}) {
        this.status = data.status ?? CHARTER_RUNNING;
        this.reason = data.reason ?? null;
        // A won charter can be continued as a sandbox; that decision survives saves.
        this.continued = data.continued ?? false;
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
    check(gameState) {
        if (!this.isRunning) return null;

        // Bankruptcy outranks the target: a bankrupt company has not "won".
        if (gameState.isBankrupt()) {
            this.status = CHARTER_LOST;
            this.reason = 'bankrupt';
            return this.status;
        }
        if (gameState.credits >= BALANCE.charterTarget && gameState.day <= BALANCE.charterDays) {
            this.status = CHARTER_WON;
            this.reason = null;
            return this.status;
        }
        if (gameState.day > BALANCE.charterDays) {
            this.status = CHARTER_LOST;
            this.reason = 'deadline';
            return this.status;
        }
        return null;
    }

    serialize() {
        return { status: this.status, reason: this.reason, continued: this.continued };
    }

    static restore(data) {
        return new Charter(data && typeof data === 'object' ? data : {});
    }
}

// Best result is the highest final credits across charters, earliest day wins a tie.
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
