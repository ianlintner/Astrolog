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

function fakeContext() {
    const gains = [];
    const ramps = [];
    const oscillators = [];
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
    const ctx = {
        gains,
        ramps,
        oscillators,
        get oscillatorCount() {
            return oscillators.length;
        },
        state: 'running',
        currentTime: 0,
        destination: {},
        createOscillator() {
            const osc = {
                type: 'sine',
                frequency: param(),
                detune: param(),
                started: false,
                stopped: false,
                connect() {},
                start() {
                    osc.started = true;
                },
                stop() {
                    osc.stopped = true;
                },
            };
            oscillators.push(osc);
            return osc;
        },
        createBiquadFilter() {
            return { type: 'lowpass', frequency: param(), Q: param(), connect() {} };
        },
        createGain() {
            const gain = {
                gain: param(),
                connectedToDestination: false,
                connect(destination) {
                    if (destination === ctx.destination) gain.connectedToDestination = true;
                },
                disconnect() {},
            };
            gains.push(gain);
            return gain;
        },
        resume() {
            return Promise.resolve();
        },
    };
    return ctx;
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

// The music master is the gain whose chain leads straight to the AudioContext
// destination. Audio.js's sfx master is gains[0] at 0.15 (audible SFX level),
// so every *later* destination-tied gain is a soundtrack master and must stay
// under -24 dB. Each node behind it is an internal stage (drone level, voice
// levels) whose output the master bounds.
const musicMasters = (ctx) =>
    ctx.gains.filter((gain, index) => index > 0 && gain.connectedToDestination);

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
        assert.equal(ctx.oscillatorCount, 0, 'no voices before the first gesture');
        audio.unlock();
        assert.equal(constructed.count, 1, 'only audio unlock constructs a context');
        assert.equal(audio.getContext(), ctx);
        assert.ok(ctx.oscillatorCount >= 2, 'unlock starts the drone graph');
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
        assert.ok(musicMasters(ctx).length > 0, 'the drone graph exists after unlock');
        for (const gain of musicMasters(ctx)) {
            assert.ok(gain.gain.value <= 0.06, `music gain ${gain.gain.value} > 0.06`);
        }

        audio.setMuted(true);
        assert.equal(audio.isRunning(), false, 'master mute makes the context inaudible');
        assert.equal(ctx.gains[0].gain.value, 0, 'master mute pulls the SFX master to 0');
        assert.ok(
            ctx.oscillators.every((osc) => !osc.started || osc.stopped),
            'master mute stops every started music voice immediately'
        );
        const voicesWhileMuted = ctx.oscillatorCount;
        audio.setMuted(false);
        assert.ok(ctx.oscillatorCount > voicesWhileMuted, 'unmute rebuilds the graph');
        for (const gain of musicMasters(ctx)) {
            assert.ok(gain.gain.value <= 0.06, 'unmute never lifts the cap');
        }

        music.setMuted(true);
        assert.equal(audio.isMuted(), false, 'SFX remain unmuted');
        assert.ok(
            ctx.oscillators.every((osc) => !osc.started || osc.stopped),
            '[MUS] stops the music voices immediately'
        );
        const voicesWhileMusicMuted = ctx.oscillatorCount;
        music.setMuted(false);
        assert.ok(ctx.oscillatorCount > voicesWhileMusicMuted, 'unmute rebuilds the graph');
        music.setMood('urgent');
        for (const gain of musicMasters(ctx)) {
            assert.ok(gain.gain.value <= 0.06, 'mood changes never lift the cap');
        }
    } finally {
        music.destroy();
        delete globalThis.AudioContext;
    }
});

test('a persisted music mute does not start a graph until the music is unmuted', () => {
    const storage = memoryStorage();
    storage.setItem(MUSIC_MUTE_KEY, '1');
    const { audio, music, ctx } = setup({ storage });
    try {
        audio.unlock();
        assert.equal(ctx.oscillatorCount, 0, 'muted music builds nothing on unlock');
        music.setMuted(false);
        assert.ok(ctx.oscillatorCount >= 2, 'unmuting builds the drone graph');
    } finally {
        music.destroy();
        delete globalThis.AudioContext;
    }
});

test('[MUS] mute leaves SFX audible while [SND] silences both', () => {
    const { audio, music, ctx } = setup();
    try {
        audio.unlock();
        music.setMuted(true);
        const before = ctx.oscillatorCount;
        audio.play('delivery');
        assert.ok(ctx.oscillatorCount > before, '[MUS] mute leaves SFX audible');

        audio.setMuted(true);
        const afterMasterMute = ctx.oscillatorCount;
        audio.play('delivery');
        assert.equal(ctx.oscillatorCount, afterMasterMute, '[SND] blocks new SFX');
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

test('a live mood change retimes the arpeggio so calm->urgent and urgent->calm both move', () => {
    const realSetInterval = globalThis.setInterval;
    const realClearInterval = globalThis.clearInterval;
    const scheduled = [];
    globalThis.setInterval = (fn, ms) => {
        const id = scheduled.length + 1;
        scheduled.push({ id, ms });
        return id;
    };
    globalThis.clearInterval = () => {};
    const { audio, music } = setup();
    try {
        audio.unlock();
        assert.equal(scheduled.at(-1).ms, 2600, 'calm starts at 2600ms');
        music.setMood('urgent');
        assert.equal(scheduled.at(-1).ms, 1700, 'calm->urgent retimes the running timer');
        music.setMood('calm');
        assert.equal(scheduled.at(-1).ms, 2600, 'urgent->calm retimes it back');
    } finally {
        globalThis.setInterval = realSetInterval;
        globalThis.clearInterval = realClearInterval;
        music.destroy();
        delete globalThis.AudioContext;
    }
});

test('a suspended context never starts voices or the arpeggio timer', () => {
    const realSetInterval = globalThis.setInterval;
    const realClearInterval = globalThis.clearInterval;
    let timers = 0;
    globalThis.setInterval = () => {
        timers += 1;
        return timers;
    };
    globalThis.clearInterval = () => {};
    const ctx = fakeContext();
    ctx.state = 'suspended';
    const Fake = class {
        constructor() {
            return ctx;
        }
    };
    globalThis.AudioContext = Fake;
    const audio = createAudio({ storage: memoryStorage() });
    const music = createAmbientMusic(audio, memoryStorage());
    try {
        audio.unlock();
        assert.equal(ctx.oscillatorCount, 0, 'no drone while suspended');
        assert.equal(timers, 0, 'no arpeggio timer while suspended');
        ctx.state = 'running';
        audio.unlock();
        assert.ok(ctx.oscillatorCount >= 2, 'the next state change builds the graph');
        assert.ok(timers >= 1, 'and starts the arpeggio timer');
    } finally {
        globalThis.setInterval = realSetInterval;
        globalThis.clearInterval = realClearInterval;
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
        assert.ok(
            ctx.oscillators.every((osc) => !osc.started || osc.stopped),
            'hidden tab stops every music voice'
        );
        const createdWhileHidden = ctx.oscillatorCount;
        // Even if a stale timer callback were invoked, no node may be created.
        for (const fn of timers.values()) fn();
        assert.equal(ctx.oscillatorCount, createdWhileHidden, 'no synthesis while hidden');

        const gainsBeforeShow = ctx.gains.length;
        fakeDocument.visibilityState = 'visible';
        listeners.get('visibilitychange')();
        assert.equal(timers.size, 1, 'returning to the tab restarts the arpeggio');
        assert.ok(ctx.oscillatorCount > createdWhileHidden, 'drone is rebuilt on show');
        const rebuiltMasters = ctx.gains
            .slice(gainsBeforeShow)
            .filter((gain) => gain.connectedToDestination);
        assert.ok(rebuiltMasters.length > 0, 'the rebuilt graph has a destination-tied master');
        for (const gain of rebuiltMasters) {
            assert.ok(gain.gain.value <= 0.06, 'the rebuilt graph still respects the cap');
        }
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
