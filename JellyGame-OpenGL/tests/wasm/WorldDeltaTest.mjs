// Run beside the WASM runtime and stage9 content. --long extends classic to 150 s.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadJellyCore } from './JellyCore.mjs';
import { encodeWorldState, WorldReceiver } from './WorldDelta.mjs';

import { compressWorldState, decompressWorldState } from './WorldCompression.mjs';

const stream = { matchId: 's22-18953', hostGeneration: 1 };
const route = { ...stream, routeVersion: 1 };
const first = { ...stream, type: 'world_snapshot', version: 1, tick: 0, mode: 'classic',
    players: [{ id: 'p1', name: '가'.repeat(24), score: 0 }],
    jellies: [{ id: 'j1', position: [1, 2, 3] }, { id: 'j2', position: [4, 5, 6] }] };
const packet = (base, state) => ({ ...JSON.parse(encodeWorldState(base, state)), routeVersion: 1 });

function checkRecovery() {
    const second = { ...first, tick: 3, players: [{ ...first.players[0], score: 2 }] };
    const third = { ...second, tick: 5 };
    const full = packet(null, first);
    const delta = packet(first, second);
    assert.equal(delta.type, 'world_delta');
    const requests = [];
    const receiver = new WorldReceiver(route, m => requests.push(m));
    const original = receiver.receive(full);
    for (const wrong of [{ matchId: 'old' }, { hostGeneration: 0 }, { routeVersion: 2 }, { version: 2 }]) {
        assert.equal(receiver.receive({ ...delta, ...wrong }), null);
    }
    assert.deepEqual(receiver.receive(delta), { ...second, routeVersion: 1 });
    assert.equal(original.players[0].score, 0);
    assert.equal(receiver.receive(delta), null);
    assert.equal(receiver.receive(full), null);
    assert.equal(requests.length, 0);

    // Lose tick 5. No later change may be applied until a full state arrives.
    const gap = packet(third, { ...third, tick: 8 });
    assert.equal(receiver.receive(gap), null);
    assert.equal(receiver.receive(gap), null);
    assert.equal(receiver.receive(packet(second, third)), null);
    assert.deepEqual(requests, [{ type: 'snapshot_request', ...route }]);
    const fresh = { ...third, tick: 10 };
    assert.deepEqual(receiver.receive(packet(null, fresh)), { ...fresh, routeVersion: 1 });
    const end = { ...fresh, result: { reason: 'last_survivor' } };
    assert.deepEqual(receiver.receive(packet(fresh, end)), { ...end, routeVersion: 1 });
    assert.equal(receiver.receive(packet(fresh, end)), null);

    for (const bad of [
        { patch: { players: [[1, { score: 99 }]] } },
        { patch: { players: [[0, { id: 'p2' }]] } },
        { patch: { players: [[0, { score: 2 }], [0, { score: 1 }]] } },
        { patch: { players: [[0, { unknown: true }]] } },
        { patch: { jellies: [[0, { position: [1] }]] } }, { set: { bodies: null } },
        { patch: { missing: [] } }, { result: {} }, { tick: 50 }, { set: { tick: 9 } }, { baseTick: 1 }
    ]) {
        let requested = 0;
        const guest = new WorldReceiver(route, () => ++requested);
        guest.receive(full);
        assert.equal(guest.receive({ ...delta, ...bad }), null);
        assert.equal(requested, 1);
    }
    const newGuest = new WorldReceiver(route, m => requests.push(m));
    assert.equal(newGuest.receive(delta), null);
    assert.equal(requests.length, 2);
    const resized = { ...second, jellies: [first.jellies[0]] };
    for (const state of [resized, { ...second, tick: 50 }, { ...second, matchId: 'other' },
        { ...second, hostGeneration: 2 }, { ...second, jellies: [...first.jellies].reverse() },
        { ...second, players: [{ id: 'p1', name: 'changed' }] },
        { ...second, result: { reason: 'timeout' } }]) {
        assert.equal(packet(first, state).type, 'world_snapshot');
    }
}

const read = path => readFileSync(new URL(path.split('/').map(encodeURIComponent).join('/'), import.meta.url));
const sample = JSON.parse(read('headless-replay.json'));
const participants = ['p1', 'p2', 'p3', 'p4'].map(id => ({ id, name: id }));
const paths = read('content-manifest.txt').toString().trim().split(/\r?\n/);

async function measure(core, mode, seconds) {
    const config = { ...sample.config, matchId: stream.matchId, mode, rulesVersion: mode + '-1', limitSeconds: seconds };
    const receiver = new WorldReceiver(route, () => assert.fail('Unexpected gap'));
    let tick = 0, previous = null;
    const game = core.createHost(() => tick * config.fixedSeconds * 1000);
    const stats = { mode, seconds, full: 0, deltas: 0, events: 0, fullBytes: 0, wireBytes: 0, maxBytes: 0 };
    const transport = { compressed: 0, bytes: 0, encodeMs: 0, decodeMs: 0 };
    try {
        for (const path of paths) game.putAsset(path, read('content/' + path));
        game.initialize({ config, participants });
        game.start();
        for (; tick <= seconds * 50; ++tick) {
            if (tick) {
                for (const { id } of participants) {
                    assert.ok(game.submit(id, { ...sample.inputs[0], matchId: config.matchId, sequence: tick,
                        moveX: id === 'p1' ? 1 : -1, jumpPressed: tick === 1 }));
                }
                assert.equal(game.step(), 1);
            }
            for (const event of game.readEvents()) assert.equal(event.eventId, ++stats.events);
            if (tick % 5 !== 0 && tick % 5 !== 3 && !game.isEnded()) continue;
            const state = { ...game.readSnapshot(), ...stream };
            const text = encodeWorldState(previous, state);
            const message = JSON.parse(text);
            const bytes = Buffer.byteLength(text);
            const fullText = JSON.stringify(state);
            const fullBytes = Buffer.byteLength(fullText);
            if (message.type === 'world_delta') {
                assert.equal(message.baseTick, previous.tick);
                assert.ok(tick % 50 && !state.result && bytes < fullBytes);
                ++stats.deltas;
            } else {
                assert.equal(message.type, 'world_snapshot');
                ++stats.full;
            }
            const start = performance.now();
            const wire = previous && !state.result ? await compressWorldState(text) : text;
            transport.encodeMs += performance.now() - start;
            const received = { ...JSON.parse(wire), routeVersion: 1 };
            const packedBytes = Buffer.byteLength(wire);
            transport.bytes += packedBytes;
            let decoded = received;
            if (received.type === 'world_compressed') {
                assert.ok(packedBytes < bytes);
                ++transport.compressed;
                const beforeDecode = performance.now();
                decoded = await decompressWorldState(received);
                transport.decodeMs += performance.now() - beforeDecode;
            } else {
                assert.equal(wire, text);
            }
            assert.deepEqual(decoded, { ...message, routeVersion: 1 });
            const restored = receiver.receive(decoded);
            // Compare the two wire formats. JSON.stringify normalizes -0 in both.
            const reference = { ...JSON.parse(fullText), routeVersion: 1 };
            assert.deepEqual(restored, reference, 'Mismatch at tick ' + tick);
            stats.fullBytes += fullBytes;
            stats.wireBytes += bytes;
            stats.maxBytes = Math.max(stats.maxBytes, bytes);
            previous = state;
            if (state.result) break;
        }
        assert.equal(previous.result.reason, 'timeout');
        assert.equal(tick, seconds * 50);
        assert.equal(stats.full + stats.deltas, seconds * 20 + 1);
        assert.ok(stats.deltas && stats.wireBytes < stats.fullBytes);
        if (mode === 'classic') assert.ok(transport.compressed > 0);
        // Some short matches contain only small deltas and uncompressed keyframes.
        assert.ok(transport.compressed ? transport.bytes < stats.wireBytes : transport.bytes === stats.wireBytes);
        transport.savedPercent = +((1 - transport.bytes / stats.wireBytes) * 100).toFixed(2);
        return { ...stats, transport, savedPercent: +((1 - stats.wireBytes / stats.fullBytes) * 100).toFixed(2) };
    } finally {
        game.dispose();
    }
}

checkRecovery();
const core = await loadJellyCore();
const modes = ['classic', 'eat_battle', 'survival', 'color_paint'];
const long = process.argv.includes('--long');
const reports = [];
for (const mode of modes) reports.push(await measure(core, mode, long && mode === 'classic' ? 150 : 1));
console.log(JSON.stringify(reports, null, 2));
