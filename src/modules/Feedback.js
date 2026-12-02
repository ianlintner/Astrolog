// Feedback.js - tiny, reusable UI feedback helpers.
// `pulsePlan` is DOM-free so it can be unit-tested with `node --test` and
// reused by any element that needs a re-triggerable one-shot class.

export const PURCHASE_PULSE = 'purchase-pulse';

// Returns true when a pulse should start. A missing element or reduced-motion
// preference skips the animation entirely without changing visibility.
export function pulsePlan(element, cls, reducedMotion) {
    return Boolean(element?.classList) && !reducedMotion && Boolean(cls);
}

/**
 * Re-trigger a one-shot animation class on an element. The class is removed
 * on animationend (with a short fallback for blocked/stopped animations), so
 * repeated purchases each get their own pulse. Removal never changes layout
 * or visibility.
 */
export function pulse(element, cls = PURCHASE_PULSE, fallbackMs = 250) {
    if (
        !pulsePlan(
            element,
            cls,
            globalThis.matchMedia?.(`(prefers-reduced-motion: reduce)`)?.matches
        )
    ) {
        return;
    }
    const classList = element.classList;
    classList.remove(cls);
    // Force a style flush so removing/re-adding always restarts the animation.
    void element.offsetWidth;
    classList.add(cls);

    let done = false;
    const finish = () => {
        if (done) return;
        done = true;
        element.removeEventListener('animationend', onEnd);
        clearTimeout(timer);
        classList.remove(cls);
    };
    const onEnd = (event) => {
        if (event.target === element) finish();
    };
    element.addEventListener('animationend', onEnd);
    const timer = setTimeout(finish, fallbackMs);
}
