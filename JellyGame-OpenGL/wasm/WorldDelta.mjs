// Optional transport for web-only hosts. The core and renderer still use world_snapshot.
const tables = new Set(['players', 'jellies', 'tiles']);
const fields = new Set(['elapsedMs', 'bodies', 'rotors', 'pudding', 'hidden', 'cycle', 'nextWaveMs']);
const headers = new Set(['type', 'version', 'matchId', 'hostGeneration', 'routeVersion', 'tick', 'mode']);
// Keep room for the relay's routeVersion. Oversized full states use the existing chunk path.
const maxDeltaBytes = 65536 - 128;
const utf8 = new TextEncoder();
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validTick = value => Number.isSafeInteger(value) && value >= 0;

function sameStream(a, b) {
    return a.matchId === b.matchId && a.hostGeneration === b.hostGeneration &&
        a.routeVersion === b.routeVersion;
}

// Vectors and matrices come from separately parsed snapshots. Compare their values exactly.
function equal(a, b) {
    if (a === b) return true;
    if (Array.isArray(b)) {
        return Array.isArray(a) && a.length === b.length && b.every((v, i) => equal(a[i], v));
    }
    if (!record(b) || !record(a)) return false;
    const keys = Object.keys(b);
    return keys.length === Object.keys(a).length && keys.every(k => equal(a[k], b[k]));
}

// Index patches are only valid while both the ordered IDs and record shapes are stable.
function changes(before, after) {
    if (!before || before.length !== after.length) return null;
    const edits = [];
    for (let i = 0; i < after.length; ++i) {
        const a = before[i], b = after[i];
        if (a.id !== b.id || Object.keys(a).length !== Object.keys(b).length) return null;
        let changed;
        for (const key of Object.keys(b)) {
            if (!Object.hasOwn(a, key)) return null;
            if (!equal(a[key], b[key])) {
                changed ??= {};
                changed[key] = b[key];
            }
        }
        if (changed) edits.push([i, changed]);
    }
    return edits;
}

// Pass null as base for a new stream or snapshot_request. Keep the last sent full object as base.
export function encodeWorldState(base, state) {
    const full = JSON.stringify(state);
    if (!base || base.result || state.result || !sameStream(base, state) ||
        state.mode !== base.mode || state.version !== 1 || base.version !== 1 ||
        state.tick <= base.tick || Math.floor(base.tick / 50) !== Math.floor(state.tick / 50) ||
        Object.keys(base).some(k => !Object.hasOwn(state, k))) return full;

    const { matchId, hostGeneration, tick } = state;
    const set = {}, patch = {};
    for (const key of Object.keys(state)) {
        if (headers.has(key)) continue;
        if (tables.has(key)) {
            const edits = changes(base[key], state[key]);
            if (!edits) return full;
            if (edits.length) patch[key] = edits;
        } else if (fields.has(key)) {
            if (!equal(base[key], state[key])) set[key] = state[key];
        } else {
            return full;
        }
    }
    const delta = JSON.stringify({ type: 'world_delta', version: 1, matchId, hostGeneration,
        baseTick: base.tick, tick, set, patch });
    const bytes = utf8.encode(delta).length;
    return bytes <= maxDeltaBytes && bytes < utf8.encode(full).length ? delta : full;
}

function applyDelta(base, message) {
    const { baseTick, tick, set, patch } = message;
    if (!base || base.tick !== baseTick || !record(set) || !record(patch) ||
        Math.floor(baseTick / 50) !== Math.floor(tick / 50) || Object.hasOwn(message, 'result')) return null;
    const next = { ...base, tick };
    for (const key of Object.keys(set)) {
        if (!fields.has(key)) return null;
        const value = set[key];
        if (key === 'hidden' ? !Array.isArray(value) :
            ['bodies', 'rotors', 'pudding'].includes(key) ? !record(value) : !validTick(value)) return null;
        next[key] = value;
    }
    for (const key of Object.keys(patch)) {
        const edits = patch[key];
        if (!tables.has(key) || !Array.isArray(base[key]) || !Array.isArray(edits)) return null;
        const rows = base[key].slice();
        let previous = -1;
        for (const edit of edits) {
            if (!Array.isArray(edit) || edit.length !== 2) return null;
            const [index, values] = edit;
            if (!Number.isInteger(index) || index <= previous || index >= rows.length || !record(values)) return null;
            const row = rows[index];
            for (const key of Object.keys(values)) {
                if (key === 'id' || !Object.hasOwn(row, key)) return null;
                const a = row[key], b = values[key];
                if (Array.isArray(a)) {
                    if (!Array.isArray(b) || a.length !== b.length || !b.every(Number.isFinite)) return null;
                } else if (typeof a !== typeof b || b === null) return null;
            }
            rows[index] = { ...row, ...values };
            previous = index;
        }
        next[key] = rows;
    }
    return next;
}

// Create one receiver per committed route. Never mutate a snapshot retained for interpolation.
export class WorldReceiver {
    #base;
    #waiting = false;
    #stream;
    #request;

    constructor({ matchId, hostGeneration, routeVersion }, requestSnapshot) {
        this.#stream = { matchId, hostGeneration, routeVersion };
        this.#request = requestSnapshot;
    }

    requestSnapshot() {
        if (this.#waiting || this.#base?.result) return;
        this.#waiting = true;
        this.#request({ type: 'snapshot_request', ...this.#stream });
    }

    receive(message) {
        if (!record(message) || !sameStream(this.#stream, message) || !validTick(message.tick) || message.version !== 1 ||
            this.#base?.result) return null;
        const tick = this.#base?.tick ?? -1;
        if (message.tick < tick || (message.tick === tick &&
            !(message.type === 'world_snapshot' && message.result))) return null;
        if (message.type === 'world_snapshot') {
            this.#waiting = false;
            this.#base = message;
        } else if (message.type === 'world_delta' && !this.#waiting) {
            const next = applyDelta(this.#base, message);
            if (!next) {
                this.requestSnapshot();
                return null;
            }
            this.#base = next;
        } else {
            return null;
        }
        return this.#base;
    }
}
