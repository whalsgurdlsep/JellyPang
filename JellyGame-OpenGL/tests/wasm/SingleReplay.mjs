import { loadJellyCore } from './JellyCore.mjs';
import assert from 'node:assert/strict';
import { readFileSync, openSync, closeSync, writeSync } from 'node:fs';

const read = path => readFileSync(new URL(path.split('/').map(encodeURIComponent).join('/'), import.meta.url));
const sample = JSON.parse(read('protocol.json'));
const script = JSON.parse(read('single.json'));
const scene = JSON.parse(read('content/play.json'));
const watched = new Set(script.tracked.map(i => scene.jellies[i]?.id ?? 'spawn-' + i));
const core = await loadJellyCore();
const game = core.create();
const trace = process.argv[2] ? openSync(process.argv[2], 'w') : undefined;

function record(tick) {
    const { snapshot, events } = game.readFrame();
    assert.equal(snapshot.tick, tick);
    if (trace !== undefined) {
        snapshot.jellies = snapshot.jellies.filter(j => watched.has(j.id));
        writeSync(trace, JSON.stringify({ ...snapshot, events }) + '\n');
    }
    return { snapshot, events };
}

try {
    assert.throws(() => game.startSingle(47), /play.json/);
    for (const path of read('content-manifest.txt').toString().trim().split(/\r?\n/)) {
        game.putAsset(path, read('content/' + path));
    }
    game.initialize(sample);
    game.start();
    assert.throws(() => game.startSingle(47));
    record(0);
    const step = sample.steps[0];
    step.inputIndices.forEach((index, i) =>
        assert.equal(game.submit(sample.participants[0].id, sample.inputs[index]), step.accepted[i]));
    for (let tick = 1; tick <= 7500; ++tick) {
        assert.equal(game.step(), 1);
        record(tick);
    }
    assert(game.isEnded());
    game.reset();
    assert.throws(() => game.startSingle(-1));
    assert.equal(game.startSingle(script.seed), scene.fixedSeconds);
    assert.throws(() => game.step());
    assert.throws(() => game.stepSingle({ x: NaN }));
    assert.throws(() => game.initialize(sample));
    const initial = record(0);
    const seen = [], absorptions = [];
    for (let tick = 1; tick <= script.failureEnd; ++tick) {
        assert.equal(game.stepSingle({
            x: +(tick >= script.moveStart && tick <= script.moveEnd), jump: tick === script.jumpTick
        }), 1);
        const { events, snapshot } = record(tick);
        for (const event of events) {
            if (event.kind === 'JellyAbsorbed') absorptions.push([event.tick, event.value]);
            if (['Jump', 'FailureAnimationStarted', 'OnFailAnimationFinished', 'FailureResult'].includes(event.kind)) {
                seen.push([event.kind, event.tick]);
            }
        }
        if (tick === script.failureStart) assert.equal(snapshot.players[0].outcome, 1);
        if (tick === script.failureEnd) assert.equal(snapshot.players[0].outcome, 3);
    }
    assert.deepEqual(absorptions, script.absorptions);
    assert.equal(game.readSnapshot().players[0].score, script.score);
    assert.deepEqual(seen, [['Jump', script.jumpTick], ['FailureAnimationStarted', script.failureStart],
        ['OnFailAnimationFinished', script.failureEnd], ['FailureResult', script.failureEnd]]);
    assert(game.isEnded());
    assert.throws(() => game.stepSingle());
    assert.deepEqual(game.readEvents(), []);
    game.reset();
    game.startSingle(script.seed);
    const restarted = game.readFrame();
    if (trace !== undefined) restarted.snapshot.jellies = restarted.snapshot.jellies.filter(j => watched.has(j.id));
    assert.deepEqual(restarted, initial);
    assert.equal(game.stepSingle({ help: true }, 50), 50);
    assert.equal(game.readSnapshot().players[0].remaining, initial.snapshot.players[0].remaining);
    console.log(JSON.stringify({ seen, memory: core.memory() }));
} finally {
    game.dispose();
    if (trace !== undefined) closeSync(trace);
}
