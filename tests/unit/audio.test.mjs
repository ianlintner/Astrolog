import assert from 'node:assert/strict';
import test from 'node:test';
import {
    MUTE_KEY,
    SFX_RECIPES,
    createAudio,
    readMuted,
    writeMuted,
} from '../../src/modules/Audio.js';

function memoryStorage() {
    const map = new Map();
    return {
        getItem: (key) => map.get(key) ?? null,
        setItem: (key, value) => map.set(key, value),
    };
}

test('mute persistence round-trip', () => {
    const storage = memoryStorage();
    assert.equal(readMuted(storage), false);
    writeMuted(storage, true);
    assert.equal(readMuted(storage), true);
    writeMuted(storage, false);
    assert.equal(readMuted(storage), false);
    assert.equal(storage.getItem(MUTE_KEY), '0');
});

test('default mute when unset, missing storage and throwing storage', () => {
    assert.equal(readMuted(memoryStorage()), false);
    assert.equal(readMuted(null), false);
    const throwing = {
        getItem() {
            throw new Error('blocked');
        },
        setItem() {
            throw new Error('blocked');
        },
    };
    assert.equal(readMuted(throwing), false);
    assert.doesNotThrow(() => writeMuted(throwing, true));
    assert.doesNotThrow(() => writeMuted(null, false));
});

test('createAudio reflects persisted mute and tolerates blocked storage', () => {
    const storage = memoryStorage();
    writeMuted(storage, true);
    const audio = createAudio({ storage });
    assert.equal(audio.isMuted(), true);
    assert.doesNotThrow(() => audio.play('delivery'));
    audio.setMuted(false);
    assert.equal(audio.isMuted(), false);
    assert.equal(readMuted(storage), false);
    const blocked = createAudio({ storage: null });
    assert.doesNotThrow(() => blocked.setMuted(true));
    assert.equal(blocked.isMuted(), true);
});

test('recipe table covers all nine SFX events', () => {
    const expected = [
        'delivery',
        'purchase',
        'route',
        'error',
        'win',
        'lose',
        'warning',
        'dispatch',
        'rival',
    ];
    assert.deepEqual(Object.keys(SFX_RECIPES).sort(), expected.sort());
    for (const name of expected) {
        const recipe = SFX_RECIPES[name];
        assert.ok(recipe.type, `${name} needs an oscillator type`);
        assert.ok(recipe.from > 0, `${name} needs a start frequency`);
        assert.ok(recipe.to > 0, `${name} needs an end frequency`);
        assert.ok(recipe.duration > 0, `${name} needs a duration`);
    }
});

test('importing Audio.js constructs no AudioContext', async () => {
    // The module is already loaded by the static import above: stub the
    // constructors now and exercise a fresh import and a fresh controller.
    let constructed = 0;
    const Fake = class {
        constructor() {
            constructed += 1;
            this.state = 'running';
            this.currentTime = 0;
            this.destination = {};
        }
        createGain() {
            return {
                gain: {
                    value: 0,
                    setValueAtTime() {},
                    exponentialRampToValueAtTime() {},
                },
                connect() {},
            };
        }
        createOscillator() {
            return {
                type: 'sine',
                frequency: {
                    setValueAtTime() {},
                    exponentialRampToValueAtTime() {},
                },
                connect() {},
                start() {},
                stop() {},
            };
        }
        resume() {
            return Promise.resolve();
        }
    };
    globalThis.AudioContext = Fake;
    globalThis.webkitAudioContext = Fake;
    try {
        await import('../../src/modules/Audio.js?fresh');
        assert.equal(constructed, 0, 'module import must not construct AudioContext');
        const audio = createAudio({ storage: memoryStorage() });
        assert.equal(constructed, 0, 'createAudio must stay lazy');
        audio.play('delivery');
        assert.equal(constructed, 0, 'play before unlock must stay silent');
        audio.unlock();
        assert.equal(constructed, 1, 'unlock constructs exactly one context');
        audio.unlock();
        assert.equal(constructed, 1, 'repeated unlock reuses the context');
    } finally {
        delete globalThis.AudioContext;
        delete globalThis.webkitAudioContext;
    }
});

test('warning recipe stays silent when locked or muted and plays both voices otherwise', () => {
    let starts = 0;
    let contexts = 0;
    const Fake = class {
        constructor() {
            contexts += 1;
            this.state = 'running';
            this.currentTime = 0;
            this.destination = {};
        }
        createGain() {
            return {
                gain: {
                    value: 0,
                    setValueAtTime() {},
                    exponentialRampToValueAtTime() {},
                },
                connect() {},
            };
        }
        createOscillator() {
            return {
                type: 'triangle',
                frequency: {
                    setValueAtTime() {},
                    exponentialRampToValueAtTime() {},
                },
                connect() {},
                start() {
                    starts += 1;
                },
                stop() {},
            };
        }
        resume() {
            return Promise.resolve();
        }
    };
    globalThis.AudioContext = Fake;
    try {
        const audio = createAudio({ storage: memoryStorage() });
        audio.play('warning');
        assert.equal(contexts, 0, 'locked audio must not emit');
        audio.unlock();
        audio.play('warning');
        assert.equal(starts, 2, 'the double pulse uses two oscillators');
        audio.setMuted(true);
        audio.play('warning');
        assert.equal(starts, 2, 'muted audio must not emit');
    } finally {
        delete globalThis.AudioContext;
    }
});

// AS-LIVING:4 - lazy context access and state subscriptions.
test('getContext stays null until unlock and onStateChange notifies then unsubscribes', () => {
    let constructed = 0;
    const Fake = class {
        constructor() {
            constructed += 1;
            this.state = 'running';
            this.currentTime = 0;
            this.destination = {};
        }
        createGain() {
            return {
                gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
                connect() {},
                disconnect() {},
            };
        }
        createOscillator() {
            return {
                type: 'sine',
                frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
                connect() {},
                start() {},
                stop() {},
            };
        }
        resume() {
            return Promise.resolve();
        }
    };
    globalThis.AudioContext = Fake;
    try {
        const audio = createAudio({ storage: memoryStorage() });
        const events = [];
        const off = audio.onStateChange(() => events.push('state'));
        assert.equal(audio.getContext(), null);
        audio.unlock();
        assert.equal(constructed, 1);
        assert.ok(audio.getContext());
        assert.equal(events.length, 1);
        audio.unlock();
        assert.equal(events.length, 2, 'repeated unlock still reports state');
        off();
        audio.setMuted(true);
        assert.equal(events.length, 2, 'unsubscribed callback is silent');
        const bad = audio.onStateChange(null);
        assert.equal(typeof bad, 'function');
        bad();
    } finally {
        delete globalThis.AudioContext;
    }
});

test('setMuted and toggleMute notify subscribers even when the value is unchanged', () => {
    const Fake = class {
        constructor() {
            this.state = 'running';
            this.currentTime = 0;
            this.destination = {};
        }
        createGain() {
            return {
                gain: { value: 0 },
                connect() {},
                disconnect() {},
            };
        }
        resume() {
            return Promise.resolve();
        }
    };
    globalThis.AudioContext = Fake;
    try {
        const audio = createAudio({ storage: memoryStorage() });
        const events = [];
        audio.onStateChange(() => events.push('state'));
        // Contract: setMuted()/toggleMute() notify on every call, not only on
        // a value flip, so a re-asserted persisted state still propagates.
        audio.setMuted(false);
        audio.setMuted(false);
        assert.equal(events.length, 2, 'same-value setMuted still notifies');
        audio.toggleMute();
        assert.equal(audio.isMuted(), true);
        assert.equal(events.length, 3, 'toggleMute notifies');
        audio.toggleMute();
        assert.equal(audio.isMuted(), false);
        assert.equal(events.length, 4, 'toggleMute notifies again');
    } finally {
        delete globalThis.AudioContext;
    }
});

test('dispatch and rival recipes are audible only after unlock and when unmuted', () => {
    let starts = 0;
    let contexts = 0;
    const Fake = class {
        constructor() {
            contexts += 1;
            this.state = 'running';
            this.currentTime = 0;
            this.destination = {};
        }
        createGain() {
            return {
                gain: {
                    value: 0,
                    setValueAtTime() {},
                    exponentialRampToValueAtTime() {},
                    linearRampToValueAtTime() {},
                    cancelScheduledValues() {},
                },
                connect() {},
                disconnect() {},
            };
        }
        createOscillator() {
            return {
                type: 'sine',
                frequency: {
                    value: 0,
                    setValueAtTime() {},
                    exponentialRampToValueAtTime() {},
                },
                connect() {},
                start() {
                    starts += 1;
                },
                stop() {},
            };
        }
        resume() {
            return Promise.resolve();
        }
    };
    globalThis.AudioContext = Fake;
    try {
        const audio = createAudio({ storage: memoryStorage() });
        for (const name of ['dispatch', 'rival']) {
            audio.play(name);
            assert.equal(contexts, 0, `${name} before unlock must stay silent`);
        }
        audio.unlock();
        audio.play('dispatch');
        audio.play('rival');
        assert.equal(starts, 4, 'each new recipe has two voices');
        audio.setMuted(true);
        audio.play('dispatch');
        audio.play('rival');
        assert.equal(starts, 4, 'master mute silences both new cues');
    } finally {
        delete globalThis.AudioContext;
    }
});
