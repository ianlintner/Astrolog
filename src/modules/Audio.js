// Audio.js - synthesized WebAudio SFX with strict lazy unlock.
// The pure storage/recipe helpers stay DOM-free so node --test can import
// this module directly; no AudioContext is constructed at module load.

export const MUTE_KEY = 'astrolog-muted';

export function readMuted(storage) {
    try {
        return storage?.getItem(MUTE_KEY) === '1';
    } catch {
        return false;
    }
}

export function writeMuted(storage, muted) {
    try {
        storage?.setItem(MUTE_KEY, muted ? '1' : '0');
    } catch {
        // Blocked storage must never break play: the in-memory toggle still works.
    }
}

// Each recipe: oscillator type, start/end frequency, duration, optional
// second voice for a fuller chime/fanfare. No external audio files.
export const SFX_RECIPES = {
    delivery: {
        type: 'sine',
        from: 660,
        to: 990,
        duration: 0.18,
        layers: [{ type: 'sine', from: 990, to: 1320, duration: 0.2, delay: 0.07 }],
    },
    purchase: {
        type: 'triangle',
        from: 523,
        to: 784,
        duration: 0.16,
        layers: [{ type: 'triangle', from: 784, to: 1046, duration: 0.18, delay: 0.06 }],
    },
    route: {
        type: 'square',
        from: 392,
        to: 587,
        duration: 0.14,
        layers: [{ type: 'sine', from: 587, to: 880, duration: 0.16, delay: 0.05 }],
    },
    error: {
        type: 'sawtooth',
        from: 220,
        to: 110,
        duration: 0.24,
        layers: [],
    },
    win: {
        type: 'triangle',
        from: 523,
        to: 1046,
        duration: 0.3,
        layers: [
            { type: 'sine', from: 659, to: 1318, duration: 0.34, delay: 0.1 },
            { type: 'triangle', from: 784, to: 1568, duration: 0.4, delay: 0.2 },
        ],
    },
    lose: {
        type: 'sawtooth',
        from: 330,
        to: 110,
        duration: 0.45,
        layers: [],
    },
    // AS-POLISH:4 - short low double pulse for a negative cash balance. The
    // second voice is a delayed oscillator, so no audio asset is involved.
    warning: {
        type: 'triangle',
        from: 196,
        to: 160,
        duration: 0.12,
        layers: [{ type: 'triangle', from: 175, to: 140, duration: 0.14, delay: 0.2 }],
    },
    // AS-LIVING:4 - crisp two-note alert when Galactic Dispatch opens.
    dispatch: {
        type: 'sine',
        from: 880,
        to: 1320,
        duration: 0.14,
        layers: [{ type: 'sine', from: 1174, to: 1760, duration: 0.16, delay: 0.1 }],
    },
    // AS-LIVING:4 - low-mid tension cue when a rival contests a lane.
    rival: {
        type: 'triangle',
        from: 196,
        to: 146,
        duration: 0.28,
        layers: [{ type: 'sine', from: 98, to: 73, duration: 0.3, delay: 0.06 }],
    },
};

const MASTER_GAIN = 0.15;

/** Safe access to localStorage: blocked/throwing environments yield null. */
export function defaultStorage() {
    try {
        return typeof localStorage === 'undefined' ? null : localStorage;
    } catch {
        return null;
    }
}

/**
 * Build the browser-side audio controller. `unlock()` must be called from a
 * user-gesture handler; before that, `play()` is a silent no-op.
 */
export function createAudio({ storage } = {}) {
    const store = storage ?? defaultStorage();
    let muted = readMuted(store);
    let ctx = null;
    let master = null;
    let unlocked = false;
    const subscribers = new Set();

    function notify() {
        for (const fn of [...subscribers]) {
            try {
                fn();
            } catch {
                // A broken subscriber must never break audio controls.
            }
        }
    }

    // Suspending the shared master gain, not just skipping new tones: a note
    // that is already scheduled keeps sounding through its gain envelope, so
    // [SND] must pull the master down for live audio to stop immediately.
    function applyMasterGain() {
        if (!master) return;
        try {
            master.gain.value = muted ? 0 : MASTER_GAIN;
        } catch {
            // A closed context has nothing left to silence.
        }
    }

    function tone(recipe, delay = 0) {
        const start = ctx.currentTime + delay;
        const oscillator = ctx.createOscillator();
        const gain = ctx.createGain();
        oscillator.type = recipe.type;
        oscillator.frequency.setValueAtTime(recipe.from, start);
        oscillator.frequency.exponentialRampToValueAtTime(
            Math.max(1, recipe.to),
            start + recipe.duration
        );
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.5, start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + recipe.duration);
        oscillator.connect(gain);
        gain.connect(master);
        oscillator.start(start);
        oscillator.stop(start + recipe.duration + 0.02);
    }

    return {
        // The one lazily-created context; null until the first user gesture.
        getContext() {
            return ctx;
        },
        onStateChange(fn) {
            if (typeof fn !== 'function') return () => {};
            subscribers.add(fn);
            return () => subscribers.delete(fn);
        },
        // True while the shared context is producing sound. AmbientMusic uses
        // this instead of reading `ctx.state` directly: a context can be
        // created inside a gesture that has not resumed it yet, and it must
        // never start timers or voices while it is not actually running.
        isRunning() {
            return unlocked && !!ctx && !muted && ctx.state === 'running';
        },
        // The context exists and is un-paused, whether or not [SND] silences
        // it. Used to retire the one-shot unlock listeners once a gesture
        // actually granted activation (a muted first gesture still counts).
        isContextRunning() {
            return unlocked && !!ctx && ctx.state === 'running';
        },
        unlock() {
            try {
                if (!unlocked) {
                    const Ctor = globalThis.AudioContext ?? globalThis.webkitAudioContext;
                    if (!Ctor) return;
                    ctx = new Ctor();
                    master = ctx.createGain();
                    master.gain.value = muted ? 0 : MASTER_GAIN;
                    master.connect(ctx.destination);
                    unlocked = true;
                }
                if (ctx.state === 'suspended') ctx.resume().catch(() => {});
                applyMasterGain();
                notify();
            } catch {
                ctx = null;
                master = null;
                unlocked = false;
            }
        },
        play(name) {
            try {
                if (muted || !unlocked || !ctx || ctx.state !== 'running') return;
                const recipe = SFX_RECIPES[name];
                if (!recipe) return;
                tone(recipe);
                for (const layer of recipe.layers ?? []) tone(layer, layer.delay ?? 0);
            } catch {
                // Restricted headless environments must never emit errors.
            }
        },
        // The frozen contract says subscribers are notified on every
        // setMuted()/toggleMute(), not only when the value flips: a caller
        // that re-asserts the persisted state still gets the state change
        // event it subscribed to. Writing/ramping is skipped when unchanged.
        setMuted(value) {
            const next = !!value;
            if (next !== muted) {
                muted = next;
                writeMuted(store, muted);
                applyMasterGain();
            }
            notify();
        },
        toggleMute() {
            this.setMuted(!muted);
            return muted;
        },
        isMuted() {
            return muted;
        },
    };
}
