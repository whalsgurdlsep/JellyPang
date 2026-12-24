import createJellyModule from './JellyGameWasm.mjs';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const inputLifetimeMs = 300;

export async function loadJellyCore(options = {}) {
    const module = await createJellyModule(options);
    if (module._JellyApiVersion() !== 1) throw new Error('Unsupported JellyGame WASM ABI');
    const supportsHostControls = typeof module._JellyExpireMovement === 'function' &&
        typeof module._JellyRemovePlayer === 'function';
    const supportsSplitRead = typeof module._JellyReadSnapshot === 'function' &&
        typeof module._JellyReadEvents === 'function' && typeof module._JellyIsEnded === 'function';
    return {
        supportsHostControls,
        supportsSplitRead,
        create() { return new Game(module); },
        createHost(nowMs = () => performance.now()) {
            if (!supportsHostControls) throw new Error('WASM host controls unavailable');
            if (typeof nowMs !== 'function') throw new TypeError('Expected a monotonic clock');
            return new Game(module, nowMs);
        },
        memory() {
            return { allocatedBytes: module._JellyAllocatedBytes(), linearBytes: module.HEAPU8.byteLength };
        }
    };
}

class Game {
    #module;
    #handle;
    #nowMs;
    #movementUntil = new Map();

    constructor(module, nowMs) {
        this.#module = module;
        this.#nowMs = nowMs;
        this.#handle = module._JellyCreate();
        this.#check(this.#handle);
    }

    #output() {
        const m = this.#module;
        const ptr = m._JellyOutput(this.#handle);
        const bytes = m._JellyOutputSize(this.#handle);
        return decoder.decode(m.HEAPU8.subarray(ptr, ptr + bytes));
    }

    #check(status) {
        if (status < 0) {
            const error = new Error(this.#output() || 'Invalid or disposed game handle');
            error.code = status;
            throw error;
        }
        return status;
    }

    #upload(text, bytes = null) {
        const m = this.#module;
        const header = encoder.encode(text);
        const size = header.length + (bytes?.byteLength ?? 0);
        if (size > 64 * 1024 * 1024) throw new RangeError('JellyGame upload exceeds 64 MiB');
        // Reserve may grow linear memory and detach all previous heap views.
        const ptr = this.#check(m._JellyReserve(this.#handle, size));
        m.HEAPU8.set(header, ptr);
        if (bytes) m.HEAPU8.set(bytes, ptr + header.length);
        return header.length;
    }

    putAsset(path, bytes) {
        if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
        if (typeof path !== 'string' || !(bytes instanceof Uint8Array)) {
            throw new TypeError('Expected a path and a Uint8Array or ArrayBuffer');
        }
        const length = this.#upload(path, bytes);
        this.#check(this.#module._JellyPutAsset(this.#handle, length));
    }

    initialize({ config, participants }) {
        this.#upload(JSON.stringify({ config, participants }));
        this.#check(this.#module._JellyInitialize(this.#handle));
    }

    start() {
        this.#check(this.#module._JellyStart(this.#handle));
    }

    startSingle(seed) {
        if (this.#nowMs || typeof this.#module._JellyStartSingle !== 'function') {
            throw new Error('Single-player requires a compatible local game');
        }
        if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError('Invalid seed');
        this.#check(this.#module._JellyStartSingle(this.#handle, seed));
        return JSON.parse(this.#output()).fixedSeconds;
    }

    stepSingle({ x = 0, y = 0, jump = false, help = false } = {}, ticks = 1) {
        if (!Number.isInteger(ticks) || ticks < 1 || ticks > 50 ||
            !Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 1 || Math.abs(y) > 1 ||
            typeof jump !== 'boolean' || typeof help !== 'boolean') {
            throw new RangeError('Invalid single-player input');
        }
        return this.#check(this.#module._JellyStepSingle(this.#handle, ticks, x, y, +jump, +help));
    }

    submit(senderId, input, receivedAtMs) {
        // Live hosts measure time since receipt. Replays advance solely by scripted ticks.
        let deadline;
        if (this.#nowMs) {
            const now = this.#nowMs();
            const received = receivedAtMs === undefined ? now : receivedAtMs;
            if (!Number.isFinite(now) || !Number.isFinite(received) || received > now) {
                throw new RangeError('Invalid input receipt time');
            }
            deadline = received + inputLifetimeMs;
            if (now >= deadline) return false;
        }
        this.#upload(JSON.stringify({ ...input, senderId }));
        const accepted = this.#check(this.#module._JellySubmit(this.#handle)) === 1;
        if (accepted && this.#nowMs) this.#movementUntil.set(senderId, deadline);
        return accepted;
    }

    expireMovement(playerId) {
        this.#upload(JSON.stringify({ playerId }));
        this.#check(this.#module._JellyExpireMovement(this.#handle));
        this.#movementUntil.delete(playerId);
    }

    removePlayer(playerId) {
        this.#upload(JSON.stringify({ playerId }));
        const removed = this.#check(this.#module._JellyRemovePlayer(this.#handle)) === 1;
        this.#movementUntil.delete(playerId);
        return removed;
    }

    step(ticks = 1) {
        if (!Number.isInteger(ticks) || ticks < 1 || ticks > 50) throw new RangeError('Expected 1 to 50 ticks');
        if (this.#nowMs) {
            const now = this.#nowMs();
            for (const [id, deadline] of this.#movementUntil) {
                if (now >= deadline) this.expireMovement(id);
            }
        }
        return this.#check(this.#module._JellyStep(this.#handle, ticks));
    }

    readFrame() {
        this.#check(this.#module._JellyReadFrame(this.#handle));
        return JSON.parse(this.#output());
    }

    readSnapshot() {
        this.#check(this.#module._JellyReadSnapshot(this.#handle));
        return JSON.parse(this.#output());
    }

    // Shares the same event queue as readFrame(). Snapshot reads never drain it.
    readEvents() {
        this.#check(this.#module._JellyReadEvents(this.#handle));
        return JSON.parse(this.#output());
    }

    isEnded() {
        return this.#check(this.#module._JellyIsEnded(this.#handle)) === 1;
    }

    reset() {
        this.#check(this.#module._JellyReset(this.#handle));
        this.#movementUntil.clear();
    }

    dispose() {
        if (this.#handle) {
            this.#check(this.#module._JellyDestroy(this.#handle));
            this.#movementUntil.clear();
            this.#handle = 0;
        }
    }
}
