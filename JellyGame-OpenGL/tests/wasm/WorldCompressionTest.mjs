// Packet boundaries and codec interoperability without game assets.
import assert from 'node:assert/strict';
import { deflateSync, inflateSync } from 'node:zlib';
import { compressWorldState, decompressWorldState, supportsWorldCompression } from './WorldCompression.mjs';

assert.ok(supportsWorldCompression());
const sample = {
    type: 'world_delta', version: 1, matchId: 'room-한글', hostGeneration: 4, tick: 53, baseTick: 50,
    set: { hidden: Array.from({ length: 100 }, (_, i) => 'jelly-테스트-' + i) }, patch: {}
};
const text = JSON.stringify(sample);
const packet = JSON.parse(await compressWorldState(text));
assert.equal(packet.type, 'world_compressed');
assert.equal(packet.rawBytes, Buffer.byteLength(text));
assert.equal(inflateSync(Buffer.from(packet.data, 'base64')).toString(), text);
assert.deepEqual(await decompressWorldState({ ...packet, routeVersion: 9 }), { ...sample, routeVersion: 9 });
assert.deepEqual(await decompressWorldState({ ...packet, data: deflateSync(text).toString('base64') }), sample);

for (const change of [
    { type: 'player_input' }, { type: 'game_event' }, { type: 'match_result' }, { result: {} },
    { type: 'world_snapshot', tick: 0 }, { type: 'world_snapshot', tick: 23 },
    { set: {} }, { version: 2 }, { routeVersion: 1 }, { set: { hidden: ['한'.repeat(23000)] } }
]) {
    const original = JSON.stringify({ ...sample, ...change });
    assert.equal(await compressWorldState(original), original);
}

for (const change of [
    { version: 2 }, { matchId: 'other' }, { hostGeneration: 9 }, { tick: 55 }, { baseTick: 51 },
    { stateType: 'game_event' }, { data: '!!!!' }, { data: packet.data.slice(4) },
    { rawBytes: packet.rawBytes - 1 }, { rawBytes: packet.rawBytes + 1 }, { rawBytes: 65409 },
    { data: deflateSync('x'.repeat(100000)).toString('base64') }
]) {
    await assert.rejects(decompressWorldState({ ...packet, ...change }));
}

for (const change of [{ type: 'match_result' }, { routeVersion: 3 }, { result: {} }]) {
    const body = JSON.stringify({ ...sample, ...change });
    const forged = { ...packet, data: deflateSync(body).toString('base64'), rawBytes: Buffer.byteLength(body) };
    await assert.rejects(decompressWorldState(forged));
}

const stream = globalThis.CompressionStream;
try {
    globalThis.CompressionStream = undefined;
    assert.equal(supportsWorldCompression(), false);
    assert.equal(await compressWorldState(text), text);
} finally {
    globalThis.CompressionStream = stream;
}
