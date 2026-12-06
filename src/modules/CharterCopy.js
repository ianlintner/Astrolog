// CharterCopy.js - DOM-free charter goal and result copy.
// UIManager only puts these strings into the existing hooks; all wording and
// charter numbers live here (numbers come from the active definition).
import { CHARTERS } from './balance.js';

export function formatCredits(value) {
    return Math.floor(value)
        .toString()
        .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

// Short requirement line for the welcome modal / charter HUD.
export function goalText(charterId) {
    const { target, days, minActiveRoutes } = CHARTERS[charterId] ?? CHARTERS.standard;
    const routes =
        minActiveRoutes > 0 ? ` and keep ${minActiveRoutes} routes active at the deadline` : '';
    return `${formatCredits(target)} credits by Day ${days}${routes}`;
}

// Explanation line under the result title. `activeRoutes` is the count at the
// moment the charter ended (used to explain an express route-condition loss).
export function resultText(charter, gameState, activeRoutes = 0) {
    const { target, days, minActiveRoutes } = charter.definition;
    if (charter.isWon) {
        const condition =
            minActiveRoutes > 0
                ? ` with all ${Math.max(activeRoutes, minActiveRoutes)} active routes required by the Express charter`
                : '';
        return `You reached ${formatCredits(target)} credits on Day ${gameState.day}${condition}.`;
    }
    if (charter.reason === 'bankrupt') {
        return 'Your company went bankrupt (three consecutive days in the red).';
    }
    if (charter.reason === 'deadline-routes') {
        return `The deadline was Day ${days} and you reached ${formatCredits(target)} credits, but only had ${activeRoutes} active routes — the Express charter needs ${minActiveRoutes}.`;
    }
    return `The deadline was Day ${days}; the target was not reached.`;
}
