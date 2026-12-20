// CharterCopy.js - DOM-free charter goal and result copy.
// UIManager only puts these strings into the existing hooks; all wording and
// charter numbers live here (numbers come from the active definition).
import { getCharter } from './balance.js';

export function formatCredits(value) {
    return Math.floor(value)
        .toString()
        .replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
}

// Short requirement line for the welcome modal / charter HUD. Routes must be
// active on the day the target is reached; the charter can end before the
// deadline, so "at the deadline" would misdescribe the win condition.
export function goalText(charterId) {
    const { target, days, minActiveRoutes } = getCharter(charterId);
    const routes = minActiveRoutes > 0 ? ` with at least ${minActiveRoutes} active routes` : '';
    return `${formatCredits(target)} credits by Day ${days}${routes}`;
}

// Explanation line under the result title. `activeRoutes` is the count at the
// moment the charter ended (used to explain an express route-condition loss).
export function resultText(charter, gameState, activeRoutes = 0) {
    const { target, days, minActiveRoutes } = charter.definition;
    if (charter.isWon) {
        const condition =
            minActiveRoutes > 0
                ? `, with ${activeRoutes} active routes as the Express charter requires`
                : '';
        return `You reached ${formatCredits(target)} credits on Day ${gameState.day}${condition}.`;
    }
    if (charter.reason === 'bankrupt') {
        return 'Your company went bankrupt (three consecutive days in the red).';
    }
    if (charter.reason === 'deadline-routes') {
        return `The deadline was Day ${days} and you reached ${formatCredits(target)} credits, but only had ${activeRoutes} active routes — the Express charter needs ${minActiveRoutes}.`;
    }
    if (gameState.credits >= target && minActiveRoutes > 0) {
        // A save from an earlier reason convention: the credits were reached but
        // the route condition was not.
        return `The deadline was Day ${days} and you reached ${formatCredits(target)} credits, but only had ${activeRoutes} active routes — the Express charter needs ${minActiveRoutes}.`;
    }
    return `The deadline was Day ${days}; the target was not reached.`;
}
