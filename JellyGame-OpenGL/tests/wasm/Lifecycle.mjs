// Run the same memory-only game API in a browser and in Node.
function check(condition, message) {
    if (!condition) throw new Error(message);
}

function expectError(operation, code, detail = '') {
    try {
        operation();
    } catch (error) {
        check(error.code === code && error.message.includes(detail), 'Unexpected error: ' + error.message);
        return;
    }
    throw new Error('Expected error ' + code);
}

function upload(game, files, skip) {
    for (const [path, bytes] of files) {
        if (path !== skip) game.putAsset(path, bytes);
    }
}

const now = () => performance.now();

function replay(core, files, sample, batch, reference) {
    const game = core.create();
    try {
        const start = now();
        upload(game, files);
        const uploaded = now();
        game.initialize(sample);
        game.start();
        const initialized = now();
        const metrics = {
            mode: sample.config.mode, uploadMs: uploaded - start, initMs: initialized - uploaded,
            stepMs: 0, readMs: 0, frames: 0, events: 0, liveBytes: core.memory().allocatedBytes
        };
        const expectedTicks = Math.round(sample.config.limitSeconds / sample.config.fixedSeconds);
        let next = 0, tick = 0;
        for (;;) {
            const readStart = now();
            const frame = game.readFrame();
            metrics.readMs += now() - readStart;
            const { snapshot, events } = frame;
            check(snapshot.tick === tick && snapshot.matchId === sample.config.matchId, 'Unexpected tick or match');
            check(snapshot.players.length === sample.participants.length, 'Participant count changed');
            for (const event of events) {
                check(event.eventId === ++metrics.events && event.matchId === snapshot.matchId, 'Event discontinuity');
            }
            // Keep the comparison outside the measured frame read.
            if (reference) {
                const text = JSON.stringify(frame);
                if (reference.length === metrics.frames) reference.push(text);
                else check(reference[metrics.frames] === text, 'Recreated world differs at tick ' + tick);
            }
            ++metrics.frames;
            if (snapshot.result) {
                check(tick === expectedTicks && snapshot.result.reason === 'timeout', 'Wrong end boundary');
                check(snapshot.result.standings.length === snapshot.players.length, 'Missing result');
                check(game.readFrame().events.length === 0, 'Consumed an event twice');
                expectError(() => game.step(), -2);
                return { ...metrics, ticks: tick, result: snapshot.result };
            }
            check(tick < expectedTicks, 'Match did not finish');
            if (sample.steps[next]?.tick === tick + 1) {
                const step = sample.steps[next++];
                const accepted = step.inputIndices.map(index => {
                    const input = sample.inputs[index];
                    return game.submit(input.senderId ?? sample.participants[0].id, input);
                });
                if (step.accepted) check(String(accepted) === String(step.accepted), 'Input acceptance mismatch');
            }
            const count = Math.min(batch, (sample.steps[next]?.tick ?? Infinity) - 1 - tick);
            const stepStart = now();
            const advanced = game.step(count);
            metrics.stepMs += now() - stepStart;
            check(advanced > 0 && advanced <= count, 'Invalid step count');
            tick += advanced;
        }
    } finally {
        game.dispose();
    }
}

function testRecovery(core, files, sample) {
    const scene = JSON.parse(new TextDecoder().decode(files.get('play.json')));
    const path = scene.playerMesh.meshFile;
    check(files.has(path), 'Missing player mesh in manifest');
    const game = core.create();
    try {
        expectError(() => game.start(), -2);
        expectError(() => game.putAsset('../play.json', files.get('play.json')), -3);
        expectError(() => game.initialize(sample), -4, 'play.json');
        upload(game, files, path);
        expectError(() => game.initialize(sample), -4, path);
        game.putAsset(path, new Uint8Array([1, 2, 3]));
        expectError(() => game.initialize(sample), -4, path);
        game.putAsset(path, files.get(path));
        // The machine's template at index 6 needs a mesh absent from the initial world.
        const delayed = scene.map.templates[6].colliders[0].meshFile;
        check(files.has(delayed), 'Missing machine spawn mesh in manifest');
        game.putAsset(delayed, new Uint8Array([0]));
        expectError(() => game.initialize(sample), -4, delayed);
        game.putAsset(delayed, files.get(delayed));
        expectError(() => game.initialize({ ...sample, config: { ...sample.config, mapVersion: 'old' } }), -3);
        expectError(() => game.initialize({ ...sample, config: { ...sample.config, limitSeconds: true } }), -3);
        expectError(() => game.initialize({ ...sample, participants: [sample.participants[0], sample.participants[0]] }), -3);
        game.initialize(sample);
        expectError(() => game.readSnapshot(), -2);
        expectError(() => game.readEvents(), -2);
        expectError(() => game.isEnded(), -2);
        expectError(() => game.initialize(sample), -2);
        expectError(() => game.submit('p1', sample.inputs[0]), -2);
        game.reset();
        expectError(() => game.readFrame(), -2);
        expectError(() => game.readSnapshot(), -2);
        expectError(() => game.readEvents(), -2);
        expectError(() => game.isEnded(), -2);
        game.initialize(sample);
        game.start();
        check(!game.isEnded() && game.readSnapshot().tick === 0, 'Unexpected initial state');
        check(game.readFrame().events.length > 0 && game.readEvents().length === 0, 'Frame did not drain events');
        expectError(() => game.start(), -2);
        expectError(() => game.putAsset(path, files.get(path)), -2);
        expectError(() => game.submit('p1', { ...sample.inputs[0], moveX: 2 }), -3);
        expectError(() => game.submit('p1', { ...sample.inputs[0], version: 2 }), -3);
        check(game.submit('p1', sample.inputs[0]) && !game.submit('p1', sample.inputs[0]), 'Duplicate input');
        check(game.step(2) === 2, 'Incorrect batch');
        check(game.readFrame().snapshot.players[0].lastJumpId === 1, 'Jump missing');
        game.reset();
        game.initialize(sample);
        game.start();
        const state = game.readSnapshot();
        check(game.readEvents().length > 0 && game.readFrame().events.length === 0, 'Event queue not shared');
        check(state.tick === 0 && state.players.every(p => !p.lastJumpId && !p.lastSequence), 'Reset retained input');
    } finally {
        game.dispose();
    }
    game.dispose();
    expectError(() => game.step(), -1);
    expectError(() => game.readSnapshot(), -1);
    expectError(() => game.readEvents(), -1);
    expectError(() => game.isEnded(), -1);
}

function testHost(core, files, sample) {
    check(core.supportsHostControls, 'Missing WASM host controls');
    let timeMs = 0;
    const game = core.createHost(() => timeMs);
    const [jump, second] = sample.inputs;
    const move = { ...jump, jumpPressed: false, jumpId: 0 };
    const config = { ...sample.config, limitSeconds: 8 };
    const players = () => game.readFrame().snapshot.players;
    try {
        upload(game, files);
        // Compare real motion after deceleration with a normal neutral input at the same tick.
        let reference;
        for (const manual of [true, false]) {
            game.initialize({ config, participants: sample.participants });
            expectError(() => game.expireMovement('p1'), -2);
            expectError(() => game.removePlayer('p2'), -2);
            game.start();
            expectError(() => game.expireMovement(1), -3);
            expectError(() => game.removePlayer(''), -3);
            game.step(50);
            game.step(50);
            const received = timeMs;
            timeMs += 40;
            check(game.submit('p1', move, received) && game.submit('p2', second), 'Initial moves');
            timeMs = received + 299;
            check(!game.submit('p1', move), 'Duplicate renewed movement');
            check(game.submit('p2', { ...second, sequence: 2 }), 'Second player refresh');
            game.step(14);
            check(players().every(p => p.motion === 1), 'Premature expiry');
            timeMs = received + 300;
            const stop = { ...move, sequence: 2, moveX: 0 };
            check(!game.submit('p1', stop, received), 'Accepted 300 ms old queued input');
            if (manual) check(game.submit('p1', stop), 'Reference stop');
            game.step(30);
            const [first, other] = players();
            check(first.motion === 0 && other.motion === 1 && other.lastSequence === 2, 'Player expiry leaked');
            if (manual) {
                reference = first.position;
                game.reset();
            } else {
                check(JSON.stringify(first.position) === JSON.stringify(reference), 'Expired at wrong tick');
                check(first.lastSequence === 1 && !game.submit('p1', move), 'Expiry reset sequence');
            }
        }
        check(game.submit('p1', { ...jump, sequence: 2 }), 'New input after expiry');
        game.expireMovement('p1');
        game.step();
        const [jumping] = players();
        check(jumping.lastSequence === 2 && jumping.lastJumpId === 1 && jumping.motion === 2,
            'Expiration cleared a pending jump');
        check(game.removePlayer('p2') && !game.removePlayer('p2'), 'Duplicate departure');
        check(!game.removePlayer('unknown') && !game.submit('p2', { ...second, sequence: 3 }), 'Departed input');
        game.expireMovement('p2');
        game.step();
        const remaining = players();
        check(remaining.length === 1 && remaining[0].id === 'p1', 'Remaining player lost');
        check(game.removePlayer('p1') && game.readFrame().snapshot.result.reason === 'aborted', 'Last departure');
        expectError(() => game.removePlayer('p1'), -2);
        expectError(() => game.expireMovement('p1'), -2);
        game.reset();
        timeMs += 500;
        game.initialize({ config: { ...config, mode: 'survival', rulesVersion: 'survival-1' },
            participants: sample.participants });
        game.start();
        check(players().length === 2 && game.submit('p2', second), 'Rematch retained previous roster or input');
        game.step();
        game.readEvents();
        check(!game.isEnded() && game.removePlayer('p2') && game.isEnded(), 'Survival departure');
        const end = game.readSnapshot();
        // A departure can end a match with no game_event. The result lives in the snapshot.
        check(game.readEvents().length === 0, 'Unexpected event after departure');
        check(end.tick === 1 && end.result.reason === 'last_survivor' && end.result.winnerId === 'p1',
            'Departure must finish survival without another step');
        expectError(() => game.step(), -2);
        return { inputLifetimeMs: 300, rematchResult: end.result.reason };
    } finally {
        game.dispose();
        expectError(() => game.expireMovement('p1'), -1);
        expectError(() => game.removePlayer('p1'), -1);
    }
}

// Run both readers on identical worlds. Compare JSON outside the timed sections.
function compareHostReads(core, files, sample, seconds) {
    check(core.supportsSplitRead, 'Missing split read API');
    const config = { ...sample.config, limitSeconds: seconds };
    const participants = ['p1', 'p2', 'p3', 'p4'].map(id => ({ id, name: id }));
    const ticks = Math.round(seconds / config.fixedSeconds);
    const stats = { mode: config.mode, ticks, frames: 0, snapshots: 0, events: 0, frameMs: 0, splitMs: 0 };
    let tick = 0, nextPublish = 0;
    const games = [];
    try {
        for (let i = 0; i < 2; ++i) {
            const game = core.createHost(() => tick * config.fixedSeconds * 1000);
            games.push(game);
            upload(game, files);
            game.initialize({ config, participants });
            game.start();
        }
        const [legacy, split] = games;
        for (; tick <= ticks; ++tick) {
            if (tick) {
                for (const { id } of participants) {
                    const input = { ...sample.inputs[0], sequence: tick, moveX: id === 'p1' ? 1 : -1,
                        jumpPressed: tick === 1 };
                    check(legacy.submit(id, input) && split.submit(id, input), 'Host input rejected');
                }
                check(legacy.step() === 1 && split.step() === 1, 'Host step failed');
            }
            const start = now();
            const frame = legacy.readFrame();
            const middle = now();
            const elapsed = Math.round(tick * config.fixedSeconds * 1000);
            const ended = split.isEnded();
            const snapshot = elapsed >= nextPublish || ended ? split.readSnapshot() : null;
            const events = split.readEvents();
            stats.splitMs += now() - middle;
            stats.frameMs += middle - start;
            ++stats.frames;
            stats.events += events.length;
            check(frame.snapshot.tick === tick && ended === Boolean(frame.snapshot.result), 'Host end mismatch');
            check(JSON.stringify(events) === JSON.stringify(frame.events), 'Events differ at tick ' + tick);
            // At 50 Hz the first tick on or after each 50 ms deadline is 0, 3, 5, 8, ...
            const due = tick % 5 === 0 || tick % 5 === 3 || ended;
            check(Boolean(snapshot) === due, 'Unexpected publish tick ' + tick);
            if (snapshot) {
                check(JSON.stringify(snapshot) === JSON.stringify(frame.snapshot), 'Snapshot differs at tick ' + tick);
                nextPublish += 50;
                ++stats.snapshots;
            }
            if (ended) {
                check(tick === ticks && stats.snapshots === 20 * seconds + 1, 'Wrong host end boundary');
                return stats;
            }
        }
        throw new Error('Host did not finish');
    } finally {
        for (const game of games) game.dispose();
    }
}

function testGrowth(core, files, sample) {
    const games = [];
    const before = core.memory().linearBytes;
    try {
        // Keep the first handle alive as the other worlds grow the shared WASM heap.
        for (let i = 0; i < 5 && (i < 2 || core.memory().linearBytes === before); ++i) {
            const game = core.create();
            games.push(game);
            upload(game, files);
            game.initialize(sample);
            game.start();
        }
        const after = core.memory().linearBytes;
        check(after > before, 'Heap growth path was not exercised');
        games[0].submit('p1', sample.inputs[0]);
        games[0].step();
        check(games[0].readFrame().snapshot.players[0].lastSequence === 1, 'Stale heap view');
        for (const other of games.slice(1)) check(other.readFrame().snapshot.tick === 0, 'World state leaked');
        return { before, after, worlds: games.length, liveBytes: core.memory().allocatedBytes };
    } finally {
        for (const game of games) game.dispose();
    }
}

export async function verify(loadCore, read, progress = () => {}, longHostReplay = false) {
    const text = async path => new TextDecoder().decode(await read(path));
    const start = now();
    const core = await loadCore();
    const loaded = now();
    const paths = (await text('content-manifest.txt')).trim().split(/\r?\n/);
    const files = new Map(await Promise.all(paths.map(async path => [path, await read('content/' + path)])));
    const single = JSON.parse(await text('protocol.json'));
    const pair = JSON.parse(await text('headless-replay.json'));
    const report = { moduleMs: loaded - start, assetsMs: now() - loaded, files: files.size, runs: [] };
    await progress('recovery');
    testRecovery(core, files, pair);
    report.afterRecovery = core.memory();
    await progress('host');
    report.host = testHost(core, files, pair);

    const reference = [];
    for (let repeat = 0; repeat < 2; ++repeat) {
        await progress('single', repeat + 1);
        const run = replay(core, files, single, 25, reference);
        check(run.frames === reference.length, 'Recreated frame count changed');
        report.runs.push({ ...run, afterDisposeBytes: core.memory().allocatedBytes });
    }
    const modes = ['classic', 'eat_battle', 'survival', 'color_paint'];
    for (const mode of modes) {
        await progress(mode);
        const config = { ...pair.config, mode, rulesVersion: mode + '-1' };
        const run = replay(core, files, { ...pair, config }, 1);
        report.runs.push({ ...run, afterDisposeBytes: core.memory().allocatedBytes });
    }
    await progress('growth');
    report.growth = testGrowth(core, files, pair);
    await progress('splitRead');
    report.splitRead = modes.map(mode => {
        const config = { ...pair.config, mode, rulesVersion: mode + '-1' };
        const seconds = longHostReplay && mode === 'classic' ? 150 : 1;
        return compareHostReads(core, files, { ...pair, config }, seconds);
    });
    report.final = core.memory();
    return report;
}
