// AmbientMusic.js - zero-asset procedural WebAudio soundtrack (AS-LIVING:4).
// The soundtrack reuses Audio.js's single lazily-created AudioContext; this
// module never constructs one. All nodes are oscillators/filters/gains, so no
// external audio files are fetched and the drone stays below -24 dB.

export const MUSIC_MUTE_KEY = 'astrolog-music-muted';

const MASTER_MUSIC_GAIN = 0.06;
const MOODS = ['calm', 'storm', 'urgent'];
const PENTATONIC = [146.83, 174.61, 196, 220, 261.63, 293.66, 349.23, 392];

// Per-mood drone settings and arpeggio cadence. The cadence is part of the
// mood, not of graph construction: changing mood must re-time the running
// timer so calm->urgent actually gets faster (and urgent->calm slower).
const MOOD_SETTINGS = {
    calm: { cutoff: 480, level: 0.55, detune: 0, gain: 1, interval: 2600, octave: 1 },
    storm: { cutoff: 300, level: 0.75, detune: -8, gain: 0.85, interval: 2200, octave: 1 },
    urgent: { cutoff: 720, level: 0.65, detune: 5, gain: 0.9, interval: 1700, octave: 1.5 },
};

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
    let hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    let stopped = false;

    // Notes that are still ringing are tracked so [MUS], [SND], a hidden tab
    // and destroy() can silence them immediately instead of waiting for the
    // 2.4s exponential tail.
    const liveNotes = new Set();

    function killNote(note) {
        liveNotes.delete(note);
        try {
            note.osc.stop();
        } catch {
            // Already stopped or never started.
        }
        try {
            note.gain.disconnect();
        } catch {
            // Already disconnected.
        }
    }

    function killAllNotes() {
        for (const note of [...liveNotes]) killNote(note);
    }

    function clearArpTimer() {
        if (arpTimer !== null) {
            clearInterval(arpTimer);
            arpTimer = null;
        }
    }

    function clearNodes() {
        clearArpTimer();
        killAllNotes();
        if (!nodes) return;
        const { voices, master } = nodes;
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
    }

    function effectiveGain() {
        return audio?.isMuted?.() || muted || hidden ? 0 : MASTER_MUSIC_GAIN;
    }

    function rampParam(param, value, now) {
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
    }

    // Smoothly approach each mood's filter/level/arp settings. Every
    // automation ramps over 1.2s instead of jumping.
    function applyMood() {
        if (!nodes) return;
        const { ctx, filter, droneGain, droneOscillators, master } = nodes;
        const settings = MOOD_SETTINGS[mood];
        const now = ctx.currentTime;
        rampParam(filter.frequency, settings.cutoff, now);
        rampParam(droneGain.gain, settings.level, now);
        rampParam(master.gain, effectiveGain() * settings.gain, now);
        for (const osc of droneOscillators) rampParam(osc.detune, settings.detune, now);
    }

    // The arpeggio cadence follows the mood: retime the timer whenever the mood
    // changes so the running graph is never stuck at the old tempo.
    function retimeArp() {
        if (!nodes) return;
        clearArpTimer();
        if (effectiveGain() === 0 || !audio?.isRunning?.()) return;
        arpTimer = setInterval(step, MOOD_SETTINGS[mood].interval);
    }

    function step() {
        if (!nodes || effectiveGain() === 0 || !audio?.isRunning?.()) return;
        try {
            const { ctx: live, filter } = nodes;
            const note = PENTATONIC[arpIndex % PENTATONIC.length];
            arpIndex += 1;
            const osc = live.createOscillator();
            const gain = live.createGain();
            osc.type = 'sine';
            osc.frequency.value = note * MOOD_SETTINGS[mood].octave;
            const now = live.currentTime;
            gain.gain.setValueAtTime(0.0001, now);
            gain.gain.linearRampToValueAtTime(0.09, now + 0.35);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + 2.4);
            osc.connect(gain);
            gain.connect(filter);
            osc.start(now);
            osc.stop(now + 2.5);
            const entry = { osc, gain };
            liveNotes.add(entry);
            osc.onended = () => liveNotes.delete(entry);
        } catch {
            // Restricted headless environments must never emit errors.
        }
    }

    // The graph only exists while the shared context is actually running and
    // the music is audible. A context that is still suspended (or a music mute
    // that arrived before the first gesture) simply leaves `nodes` null; the
    // next state change builds it.
    function start() {
        if (stopped || nodes || effectiveGain() === 0) return;
        if (!audio?.isRunning?.()) return;
        const ctx = audio?.getContext?.();
        if (!ctx || typeof ctx.createOscillator !== 'function') return;
        try {
            const master = ctx.createGain();
            master.gain.value = effectiveGain() * MOOD_SETTINGS[mood].gain;
            const filter = ctx.createBiquadFilter();
            filter.type = 'lowpass';
            filter.frequency.value = MOOD_SETTINGS[mood].cutoff;
            filter.Q.value = 0.6;

            const droneGain = ctx.createGain();
            droneGain.gain.value = MOOD_SETTINGS[mood].level;
            filter.connect(droneGain);
            droneGain.connect(master);
            master.connect(ctx.destination);

            // Two detuned sine/triangle voices a fifth apart give a warm space drone.
            const voices = [];
            const droneOscillators = [];
            for (const [type, frequency] of [
                ['sine', 73.42],
                ['triangle', 110],
            ]) {
                const osc = ctx.createOscillator();
                osc.type = type;
                osc.frequency.value = frequency;
                osc.detune.value = MOOD_SETTINGS[mood].detune;
                const voiceGain = ctx.createGain();
                voiceGain.gain.value = type === 'sine' ? 0.6 : 0.35;
                osc.connect(voiceGain);
                voiceGain.connect(filter);
                osc.start();
                voices.push({ oscillators: [osc], gain: voiceGain });
                droneOscillators.push(osc);
            }
            nodes = { ctx, master, filter, droneGain, voices, droneOscillators };
            arpTimer = setInterval(step, MOOD_SETTINGS[mood].interval);
            applyMood();
        } catch {
            clearNodes();
        }
    }

    // Single place that reconciles the live graph with (running, muted, hidden,
    // mood). Called on unlock, mute changes, visibility changes and mood edges.
    function sync() {
        if (stopped) return;
        if (effectiveGain() === 0 || !audio?.isRunning?.() || hidden) {
            // Silence the graph and the timer; keep `nodes` null so the next
            // sync rebuilds it from scratch, including any notes in flight.
            clearNodes();
            return;
        }
        if (!nodes) start();
        else applyMood();
    }

    const onVisibility = () => {
        hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
        sync();
    };
    if (typeof document !== 'undefined' && document.addEventListener) {
        document.addEventListener('visibilitychange', onVisibility);
    }

    const unsubscribe =
        audio?.onStateChange?.(() => {
            sync();
        }) ?? (() => {});

    // If a context already existed and was running when this module was
    // created (e.g. a controller constructed before boot), start from it.
    sync();

    return {
        isMuted() {
            return muted;
        },
        setMuted(value) {
            muted = !!value;
            writeMusicMuted(store, muted);
            sync();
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
            retimeArp();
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
