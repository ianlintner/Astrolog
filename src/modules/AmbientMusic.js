// AmbientMusic.js - zero-asset procedural WebAudio soundtrack (AS-LIVING:4).
// The soundtrack reuses Audio.js's single lazily-created AudioContext; this
// module never constructs one. All nodes are oscillators/filters/gains, so no
// external audio files are fetched and the drone stays below -24 dB.

export const MUSIC_MUTE_KEY = 'astrolog-music-muted';

const MASTER_MUSIC_GAIN = 0.06;
const MOODS = ['calm', 'storm', 'urgent'];
const PENTATONIC = [146.83, 174.61, 196, 220, 261.63, 293.66, 349.23, 392];

export function readMusicMuted(storage) {
    try {
        return storage?.getItem(MUSIC_MUTE_KEY) === '1';
    } catch {
        return false;
    }
}

export function writeMusicMuted(storage, muted) {
    try {
        storage?.setItem(MUSIC_MUTE_KEY, muted ? '1' : '0');
    } catch {
        // Blocked storage must never break playback.
    }
}

/**
 * Build the ambient soundtrack around an existing audio controller.
 * @param {ReturnType<import('./Audio.js').createAudio>} audio
 * @param {Storage|null} [storage] injected in unit tests; defaults to localStorage
 */
export function createAmbientMusic(audio, storage) {
    let store = storage;
    if (store === undefined) {
        try {
            store = typeof localStorage === 'undefined' ? null : localStorage;
        } catch {
            store = null;
        }
    }
    let muted = readMusicMuted(store);
    let mood = 'calm';
    let nodes = null;
    let arpTimer = null;
    let arpIndex = 0;
    let stopped = false;

    function clearNodes() {
        if (arpTimer !== null) {
            clearInterval(arpTimer);
            arpTimer = null;
        }
        if (!nodes) return;
        const { ctx, voices, master } = nodes;
        nodes = null;
        try {
            for (const { oscillators, gain } of voices) {
                for (const osc of oscillators) {
                    try {
                        osc.stop();
                    } catch {
                        // Already stopped.
                    }
                }
                gain.disconnect();
            }
            master.disconnect();
        } catch {
            // Teardown is best-effort.
        }
        void ctx;
    }

    // Smoothly approach each mood's filter/level/arp settings. Every
    // automation ramps over 1.2s instead of jumping.
    function applyMood() {
        if (!nodes) return;
        const { ctx, filter, droneGain, droneOscillators, master } = nodes;
        const settings = {
            calm: { cutoff: 480, level: 0.55, detune: 0, gain: 1 },
            storm: { cutoff: 300, level: 0.75, detune: -8, gain: 0.85 },
            urgent: { cutoff: 720, level: 0.65, detune: 5, gain: 0.9 },
        }[mood];
        const now = ctx.currentTime;
        const ramp = (param, value) => {
            try {
                param.cancelScheduledValues(now);
                param.setValueAtTime(param.value ?? value, now);
                param.linearRampToValueAtTime(value, now + 1.2);
            } catch {
                try {
                    param.value = value;
                } catch {
                    // Node may be closed.
                }
            }
        };
        ramp(filter.frequency, settings.cutoff);
        ramp(droneGain.gain, settings.level);
        ramp(master.gain, effectiveGain() * settings.gain);
        for (const osc of droneOscillators) ramp(osc.detune, settings.detune);
    }

    let hidden = false;
    const onVisibility = () => {
        hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
        if (hidden) {
            // Silence alone is not enough: a running arpeggio interval would
            // keep creating oscillator nodes in a hidden tab. Ramp the master
            // down (if a graph exists), then tear down the whole graph
            // including the timer; show rebuilds it via start().
            if (nodes) applyMood();
            clearNodes();
            return;
        }
        start();
    };
    if (typeof document !== 'undefined' && document.addEventListener) {
        document.addEventListener('visibilitychange', onVisibility);
    }

    function effectiveGain() {
        return audio?.isMuted?.() || muted || hidden ? 0 : MASTER_MUSIC_GAIN;
    }

    function start() {
        if (stopped || nodes || effectiveGain() === 0) return;
        const ctx = audio?.getContext?.();
        if (!ctx || typeof ctx.createOscillator !== 'function') return;
        try {
            const master = ctx.createGain();
            master.gain.value = effectiveGain();
            const filter = ctx.createBiquadFilter();
            filter.type = 'lowpass';
            filter.frequency.value = 480;
            filter.Q.value = 0.6;

            const droneGain = ctx.createGain();
            droneGain.gain.value = 0.55;
            filter.connect(droneGain);
            droneGain.connect(master);
            master.connect(ctx.destination);

            // Two detuned sine/saw voices a fifth apart give a warm space drone.
            const voices = [];
            const droneOscillators = [];
            for (const [type, frequency] of [
                ['sine', 73.42],
                ['triangle', 110],
            ]) {
                const osc = ctx.createOscillator();
                osc.type = type;
                osc.frequency.value = frequency;
                osc.detune.value = 0;
                const voiceGain = ctx.createGain();
                voiceGain.gain.value = type === 'sine' ? 0.6 : 0.35;
                osc.connect(voiceGain);
                voiceGain.connect(filter);
                osc.start();
                voices.push({ oscillators: [osc], gain: voiceGain });
                droneOscillators.push(osc);
            }
            nodes = { ctx, master, filter, droneGain, voices, droneOscillators };
            applyMood();

            // Sparse pentatonic notes; the timer is recreated on unlock so a
            // suspended context never accumulates timers.
            const step = () => {
                if (!nodes || effectiveGain() === 0) return;
                try {
                    const { ctx: live } = nodes;
                    const note = PENTATONIC[arpIndex % PENTATONIC.length];
                    arpIndex += 1;
                    const osc = live.createOscillator();
                    const gain = live.createGain();
                    osc.type = 'sine';
                    osc.frequency.value = note * (mood === 'urgent' ? 1.5 : 1);
                    const now = live.currentTime;
                    gain.gain.setValueAtTime(0.0001, now);
                    gain.gain.linearRampToValueAtTime(0.09, now + 0.35);
                    gain.gain.exponentialRampToValueAtTime(0.0001, now + 2.4);
                    osc.connect(gain);
                    gain.connect(filter);
                    osc.start(now);
                    osc.stop(now + 2.5);
                } catch {
                    // Restricted headless environments must never emit errors.
                }
            };
            arpTimer = setInterval(step, mood === 'urgent' ? 1700 : 2600);
        } catch {
            clearNodes();
        }
    }

    const unsubscribe =
        audio?.onStateChange?.(() => {
            if (stopped || hidden) return;
            // On unlock (and on any mute change) re-evaluate the shared
            // context and the effective music gain in the same tick.
            applyMood();
            start();
        }) ?? (() => {});

    // If a context already existed when this module was created (e.g. a
    // controller constructed before boot), start from that shared context.
    if (audio?.getContext?.()) start();

    return {
        isMuted() {
            return muted;
        },
        setMuted(value) {
            muted = !!value;
            writeMusicMuted(store, muted);
            applyMood();
        },
        toggleMute() {
            this.setMuted(!muted);
            return muted;
        },
        getMood() {
            return mood;
        },
        setMood(next) {
            if (!MOODS.includes(next) || next === mood) return;
            mood = next;
            applyMood();
        },
        /** Derive mood from live game state; unknown shapes fall back to calm. */
        syncMood({ eventManager, charter, gameState } = {}) {
            let next = 'calm';
            try {
                if (eventManager?.isStormActive?.()) next = 'storm';
                else if (charter?.isRunning) {
                    // Shipped Charter exposes `days`, not `daysRemaining`.
                    // Honour the contract's method when present, otherwise
                    // derive the same value from the charter duration.
                    const remaining =
                        typeof charter.daysRemaining === 'function'
                            ? charter.daysRemaining(gameState?.day)
                            : Number.isFinite(charter.days) && Number.isFinite(gameState?.day)
                              ? charter.days - gameState.day
                              : Infinity;
                    if (remaining <= 15) next = 'urgent';
                }
            } catch {
                next = 'calm';
            }
            this.setMood(next);
        },
        stop() {
            clearNodes();
        },
        destroy() {
            stopped = true;
            unsubscribe();
            if (typeof document !== 'undefined' && document.removeEventListener) {
                document.removeEventListener('visibilitychange', onVisibility);
            }
            clearNodes();
        },
    };
}
