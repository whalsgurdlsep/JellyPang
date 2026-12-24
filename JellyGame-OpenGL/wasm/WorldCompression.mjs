// Optional web-only transport after worldDeltaVersion 1. One zlib stream per state.
const utf8 = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const minBytes = 1024;
const maxBytes = 65536 - 128; // Allow the relay to append routeVersion.

export function supportsWorldCompression() {
    try {
        new CompressionStream('deflate');
        new DecompressionStream('deflate');
        return true;
    } catch {
        return false;
    }
}

function base64(bytes) {
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 8192) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    }
    return btoa(binary);
}

// Keep the relay's routing fields visible. Initial, recovery and final snapshots stay readable.
export async function compressWorldState(text) {
    const bytes = utf8.encode(text);
    if (bytes.length < minBytes || bytes.length > maxBytes) return text;
    const state = JSON.parse(text);
    const { type, version, matchId, hostGeneration, tick, baseTick } = state;
    if (version !== 1 || !tick || state.result || Object.hasOwn(state, 'routeVersion') ||
        (type !== 'world_delta' && !(type === 'world_snapshot' && tick % 50 === 0))) return text;
    try {
        const compressed = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
        const data = new Uint8Array(await new Response(compressed).arrayBuffer());
        if (4 * Math.ceil(data.length / 3) >= bytes.length) return text;
        const packet = JSON.stringify({ type: 'world_compressed', version, matchId, hostGeneration,
            tick, baseTick, stateType: type, rawBytes: bytes.length, data: base64(data) });
        return utf8.encode(packet).length < bytes.length ? packet : text;
    } catch {
        // A sender-side stream failure can always fall back to the original 9-6 text.
        return text;
    }
}

export function validCompressedHeader(packet) {
    const { type, version, tick, baseTick, stateType, rawBytes, data } = packet;
    if (type !== 'world_compressed' || version !== 1 || !Number.isSafeInteger(tick) || tick <= 0 ||
        !Number.isSafeInteger(rawBytes) || rawBytes < minBytes || rawBytes > maxBytes ||
        typeof data !== 'string' || !data.length || data.length % 4 || data.length >= rawBytes) return false;
    if (stateType === 'world_snapshot') return tick % 50 === 0 && baseTick === undefined;
    return stateType === 'world_delta' && Number.isSafeInteger(baseTick) && baseTick >= 0 &&
        baseTick < tick && Math.floor(baseTick / 50) === Math.floor(tick / 50);
}

// Call only after checking the assigned match, host generation and route. Never dispatch
// decoded data as a control message. A corrupt body invalidates this receiver's delta chain.
export async function decompressWorldState(packet) {
    if (!validCompressedHeader(packet)) throw new Error('Invalid compressed state header');
    const binary = atob(packet.data);
    const input = Uint8Array.from(binary, c => c.charCodeAt(0));
    const reader = new Blob([input]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    const output = new Uint8Array(packet.rawBytes);
    let offset = 0;
    for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (offset + value.length > output.length) {
            await reader.cancel();
            throw new Error('Expanded state too large');
        }
        output.set(value, offset);
        offset += value.length;
    }
    if (offset !== output.length) throw new Error('Wrong state length');
    const state = JSON.parse(decoder.decode(output));
    if (state.type !== packet.stateType || state.version !== packet.version ||
        state.matchId !== packet.matchId || state.hostGeneration !== packet.hostGeneration ||
        state.tick !== packet.tick || state.baseTick !== packet.baseTick ||
        Object.hasOwn(state, 'routeVersion') || Object.hasOwn(state, 'result')) {
        throw new Error('Compressed state metadata mismatch');
    }
    if (packet.routeVersion !== undefined) state.routeVersion = packet.routeVersion;
    return state;
}
