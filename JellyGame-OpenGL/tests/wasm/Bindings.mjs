// Exercise the C ABI without the JS wrapper or a staged game map.
import assert from 'node:assert/strict';
import createModule from './JellyGameWasm.mjs';

const m = await createModule();
assert.equal(m._JellyApiVersion(), 1);
const first = m._JellyCreate();
assert.ok(first > 0);
assert.equal(m._JellyReserve(first, -1), -3);
assert.equal(m._JellyReserve(first, 0), -3);
assert.equal(m._JellyReserve(first, 64 * 1024 * 1024 + 1), -3);

const input = new TextEncoder().encode('경로#1');
const ptr = m._JellyReserve(first, input.length + 1);
assert.ok(ptr > 0);
m.HEAPU8.set(input, ptr);
m.HEAPU8[ptr + input.length] = 0;
assert.equal(m._JellyPutAsset(first, 0), -3);
assert.equal(m._JellyPutAsset(first, input.length + 1), -3);
assert.equal(m._JellyPutAsset(first, input.length), 0);
assert.equal(m._JellyInitialize(first), -3);
const output = m._JellyOutput(first);
const size = m._JellyOutputSize(first);
assert.ok(size > 0 && output > 0 && output + size <= m.HEAPU8.length);
assert.match(new TextDecoder().decode(m.HEAPU8.subarray(output, output + size)), /parse_error/);
assert.equal(m._JellyReset(first), 0);
assert.equal(m._JellyOutputSize(first), 0);

assert.equal(m._JellyDestroy(first), 0);
const second = m._JellyCreate();
assert.ok(second > 0 && second !== first);
assert.equal(m._JellyStart(first), -1);
assert.equal(m._JellyExpireMovement(first), -1);
assert.equal(m._JellyRemovePlayer(first), -1);
assert.equal(m._JellyOutput(first), 0);
assert.equal(m._JellyOutputSize(first), 0);
assert.equal(m._JellyDestroy(first), -1);
assert.equal(m._JellyStart(second), -2);
assert.equal(m._JellyExpireMovement(second), -2);
assert.equal(m._JellyRemovePlayer(second), -2);
for (const read of [m._JellyReadFrame, m._JellyReadSnapshot, m._JellyReadEvents, m._JellyIsEnded]) {
    assert.equal(read(first), -1);
    assert.equal(read(second), -2);
}
assert.equal(m._JellyDestroy(second), 0);
