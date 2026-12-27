// Unit tests for the zero-asset procedural ambient soundtrack (AS-LIVING:4).
import assert from 'node:assert/strict';
import test from 'node:test';
import { createAudio } from '../../src/modules/Audio.js';
import {
    MUSIC_MUTE_KEY,
    createAmbientMusic,
    readMusicMuted,
    writeMusicMuted,
} from '../../src/modules/AmbientMusic.js';

function memoryStorage() {
    const map = new Map();
    return {
        getItem: (key) => map.get(key) ?? null,
        setItem: (key, value) => map.set(key, value),
        map,
    };
}

function fakeContext(state) {
    const gains = [];
    const ramps = [];
    let oscillatorCount = 0;
    const param = () => ({
        value: 0,
        setValueAtTime(v) {
            this.value = v;
        },
        linearRampToValueAtTime(v) {
            this.value = v;
            ramps.push(v);
        },
        exponentialRampToValueAtTime(v) {
            this.value = v;
            ramps.push(v);
        },
        cancelScheduledValues() {},
    });
    return {
        gains,
        ramps,
        get oscillatorCount() {
            return oscillatorCount;
        },
        state: 'running',
        currentTime: 0,
        destination: {},
        createOscillator() {
            oscillatorCount += 1;
            return {
                type: 'sine',
                frequency: param(),
                detune: param(),
                connect() {},
                start() {},
                stop() {},
            };
        },
        createBiquadFilter() {
            return { type: 'lowpass', frequency: param(), Q: param(), connect() {} };
        },
        createGain() {
            const gain = { gain: param(), connect() {}, disconnect() {} };
            gains.push(gain);
            return gain;
        },
        resume() {
            return Promise.resolve();
        },
        ...state,
    };
}

function setup({ storage = memoryStorage(), constructed = { count: 0 } } = {}) {
    const ctx = fakeContext();
    const Fake = class {
        constructor() {
            constructed.count += 1;
            return ctx;
        }
    };
    globalThis.AudioContext = Fake;
    const audio = createAudio({ storage });
    const music = createAmbientMusic(audio, storage);
    return { storage, audio, music, ctx, constructed };
}

test('music mute persists independently under MUSIC_MUTE_KEY', () => {
    const storage = memoryStorage();
    assert.equal(MUSIC_MUTE_KEY, 'astrolog-music-muted');
    assert.equal(readMusicMuted(storage), false);
    writeMusicMuted(storage, true);
    assert.equal(readMusicMuted(storage), true);
    assert.equal(storage.getItem('astrolog-muted'), null);

    const { audio, music } = setup({ storage });
    assert.equal(music.isMuted(), true);
    audio.setMuted(true);
    assert.equal(music.isMuted(), true, 'master mute does not overwrite music key');
    music.setMuted(false);
    assert.equal(readMusicMuted(storage), false);
    assert.equal(audio.isMuted(), true, 'music mute does not overwrite master key');
    music.toggleMute();
    assert.equal(music.isMuted(), true);
    music.destroy();
});

test('no AudioContext is constructed at import, creation or before unlock', () => {
    const constructed = { count: 0 };
    const { audio, music, ctx } = setup({ constructed });
    try {
        assert.equal(constructed.count, 0, 'createAmbientMusic stays lazy');
        assert.equal(audio.getContext(), null);
        audio.unlock();
        assert.equal(constructed.count, 1, 'only audio unlock constructs a context');
        assert.equal(audio.getContext(), ctx);
        audio.unlock();
        assert.equal(constructed.count, 1, 'repeated unlock reuses the context');
    } finally {
        music.destroy();
        delete globalThis.AudioContext;
    }
});

test('music gain never exceeds 0.06 and master mute subordinates music', () => {
    const { audio, music, ctx } = setup();
    try {
        audio.unlock();
        assert.ok(ctx.gains.length > 0, 'unlock starts the drone graph');
        // gain[0] is Audio.js's SFX master; gain[1] is the music master and
        // must never exceed -24 dB.
        const master = ctx.gains[1];
        assert.ok(master.gain.value <= 0.06, `music master ${master.gain.value} > 0.06`);
        audio.setMuted(true);
        assert.equal(master.gain.value, 0, 'master mute silences music');
        audio.setMuted(false);
        assert.ok(master.gain.value > 0 && master.gain.value <= 0.06);
        music.setMuted(true);
        assert.equal(master.gain.value, 0, '[MUS] mute silences music');
        assert.equal(audio.isMuted(), false, 'SFX remain unmuted');
        music.setMuted(false);
        assert.ok(master.gain.value <= 0.06);
        music.setMood('urgent');
        assert.ok(master.gain.value <= 0.06, 'mood changes never lift the cap');
    } finally {
        music.destroy();
        delete globalThis.AudioContext;
    }
});

test('mood transitions are smooth and derived from storm/charter state', () => {
    const { music } = setup();
    try {
        assert.equal(music.getMood(), 'calm');
        music.setMood('storm');
        assert.equal(music.getMood(), 'storm');
        music.setMood('urgent');
        assert.equal(music.getMood(), 'urgent');
        music.setMood('nonsense');
        assert.equal(music.getMood(), 'urgent', 'unknown mood is ignored');

        const charter = { isRunning: true, daysRemaining: (day) => 42 - day };
        music.syncMood({ charter, gameState: { day: 1 } });
        assert.equal(music.getMood(), 'calm');
        music.syncMood({ charter, gameState: { day: 30 } });
        assert.equal(music.getMood(), 'urgent');
        music.syncMood({ charter: { isRunning: true, days: 42 }, gameState: { day: 30 } });
        assert.equal(music.getMood(), 'urgent', 'days fallback also detects the deadline');
        music.syncMood({
            eventManager: { isStormActive: () => true },
            charter,
            gameState: { day: 30 },
        });
        assert.equal(music.getMood(), 'storm', 'storm outranks urgent');
        music.syncMood({
            eventManager: { isStormActive: () => false },
            charter: { isRunning: false },
        });
        assert.equal(music.getMood(), 'calm');
        music.syncMood();
        assert.equal(music.getMood(), 'calm', 'missing state never throws');
    } finally {
        music.destroy();
        delete globalThis.AudioContext;
    }
});

test('page visibility tears down the synth and restores it on show', () => {
    const listeners = new Map();
    const fakeDocument = {
        visibilityState: 'visible',
        addEventListener(type, fn) {
            listeners.set(type, fn);
        },
        removeEventListener(type, fn) {
            if (listeners.get(type) === fn) listeners.delete(type);
        },
    };
    const previousDocument = globalThis.document;
    const realSetInterval = globalThis.setInterval;
    const realClearInterval = globalThis.clearInterval;
    const timers = new Map();
    let nextTimer = 1;
    globalThis.setInterval = (fn) => {
        const id = nextTimer++;
        timers.set(id, fn);
        return id;
    };
    globalThis.clearInterval = (id) => timers.delete(id);
    globalThis.document = fakeDocument;
    const { audio, music, ctx } = setup();
    try {
        audio.unlock();
        assert.equal(timers.size, 1, 'visible unlock starts the arpeggio timer');
        assert.equal(ctx.oscillatorCount, 2, 'drone has two voices');
        assert.ok(ctx.gains[1].gain.value > 0);

        fakeDocument.visibilityState = 'hidden';
        listeners.get('visibilitychange')();
        assert.equal(timers.size, 0, 'hidden tab clears the arpeggio interval');
        assert.equal(ctx.gains[1].gain.value, 0, 'hidden tab ramps music to silence');
        const createdWhileHidden = ctx.oscillatorCount;
        // Even if a stale timer callback were invoked, no node may be created.
        for (const fn of timers.values()) fn();
        assert.equal(ctx.oscillatorCount, createdWhileHidden, 'no synthesis while hidden');

        const gainsBeforeShow = ctx.gains.length;
        fakeDocument.visibilityState = 'visible';
        listeners.get('visibilitychange')();
        assert.equal(timers.size, 1, 'returning to the tab restarts the arpeggio');
        assert.ok(ctx.oscillatorCount > createdWhileHidden, 'drone is rebuilt on show');
        const master = ctx.gains[gainsBeforeShow];
        assert.ok(master.gain.value > 0 && master.gain.value <= 0.06);
        music.destroy();
        assert.equal(timers.size, 0, 'teardown clears the timer');
        assert.equal(listeners.has('visibilitychange'), false, 'teardown removes the listener');
    } finally {
        globalThis.setInterval = realSetInterval;
        globalThis.clearInterval = realClearInterval;
        delete globalThis.AudioContext;
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
    }
});

test('destroy unsubscribes and stops all synth voices', () => {
    let stopped = 0;
    const { audio, music, ctx } = setup();
    try {
        const original = ctx.createOscillator;
        ctx.createOscillator = () => {
            const osc = original();
            const stop = osc.stop;
            osc.stop = (...args) => {
                stopped += 1;
                return stop(...args);
            };
            return osc;
        };
        audio.unlock();
        music.destroy();
        assert.ok(stopped >= 2, 'drone voices stopped on destroy');
        audio.setMuted(true);
        audio.setMuted(false);
        assert.equal(stopped >= 2, true, 'destroyed music no longer reacts');
    } finally {
        delete globalThis.AudioContext;
    }
});
