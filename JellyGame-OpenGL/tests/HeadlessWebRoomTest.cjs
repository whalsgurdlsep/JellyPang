// Local integration test. The relay owns the player IDs, child processes and results.
// With JELLYGAME_TEST_FIREFOX set, run the same clients in four isolated web pages.
'use strict';
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { TextDecoder } = require('node:util');
let WebSocket;
try {
    WebSocket = require('ws');
} catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    console.error('HeadlessWebRoom requires the ws package');
    process.exit(77);
}

const [binary, content, fixtures] = process.argv.slice(2);
const sample = JSON.parse(fs.readFileSync(path.join(fixtures, 'headless-replay.json'), 'utf8'));
const firefox = process.env.JELLYGAME_TEST_FIREFOX;
const seats = ['a/p1', 'a/p2', 'b/p1', 'b/p2'];
const sockets = new Map();
const clients = [];
const children = new Set();
const results = new Map();
const routes = new Map();
const decoder = new TextDecoder('utf-8', { fatal: true });

function connect(Client, url) {
    const socket = new Client(url);
    let id, identity, ticks, events, last;
    const send = data => socket.send(JSON.stringify({ ...identity, ...data }));
    socket.onmessage = event => {
        const msg = JSON.parse(event.data);
        if (msg.type === 'welcome') {
            id = msg.playerId;
            send({ type: 'connected' });
        } else if (msg.type === 'host_assigned') {
            identity = { version: 1, matchId: msg.matchId, hostGeneration: msg.hostGeneration };
            ticks = [];
            events = [];
            last = null;
            send({ type: 'world_ready' });
        } else if (msg.matchId !== identity.matchId || msg.hostGeneration !== identity.hostGeneration) {
            send({ type: 'unexpected_match' });
        } else if (msg.type === 'world_snapshot') {
            last = msg;
            ticks.push(msg.tick);
            if (msg.tick === 0) {
                // A client must not be able to choose its forwarded sender ID.
                send({ type: 'player_input', senderId: 'untrusted', sequence: id === 'p1' ? 1 : 11,
                    moveX: id === 'p1' ? 1 : -1, moveY: 0, jumpId: 1, jumpPressed: true });
            }
        } else if (msg.type === 'game_event') {
            events.push(msg.eventId);
        } else if (msg.type === 'match_result' || msg.type === 'match_interrupted') {
            send({ type: 'report', ticks, events, result: msg, lastTick: last.tick,
                inputs: last.players.map(p => [p.id, p.lastSequence, p.lastJumpId]) });
        }
    };
    return socket;
}

function frame(data) {
    const body = Buffer.from(JSON.stringify(data));
    assert(body.length > 0 && body.length <= 65536);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(body.length);
    return Buffer.concat([size, body]);
}

function commit(identity, result) {
    const key = identity.matchId + '/' + identity.hostGeneration;
    if (results.has(key)) return false;
    results.set(key, result);
    return true;
}

function barrier() {
    let open;
    const promise = new Promise(resolve => { open = resolve; });
    return { promise, open };
}

function play(room, generation, mode, schedule, progress) {
    const identity = { version: 1, matchId: room + '-' + generation, hostGeneration: generation };
    const config = { ...sample.config, mode, rulesVersion: mode + '-1', matchId: identity.matchId };
    const child = spawn(binary, ['--live', content], { stdio: 'pipe' });
    children.add(child);
    const ticks = [], events = [], ready = new Set(), reports = new Set();
    const done = barrier();
    let pending = Buffer.alloc(0), stderr = '', result, last, terminal, stopped = false;
    const broadcast = msg => {
        for (const { id } of sample.participants) sockets.get(room + '/' + id).send(JSON.stringify(msg));
    };
    routes.set(room, (id, msg) => {
        assert.equal(msg.matchId, identity.matchId);
        assert.equal(msg.hostGeneration, generation);
        if (msg.type === 'world_ready') {
            ready.add(id);
            if (ready.size === 2) {
                schedule(() => {
                    const serverTimeMs = Date.now();
                    const start = { ...identity, type: 'match_start', serverTimeMs, startAtMs: serverTimeMs + 150 };
                    child.stdin.write(frame(start));
                    broadcast(start);
                });
            }
        } else if (msg.type === 'player_input') {
            if (!stopped) child.stdin.write(frame({ ...msg, ...identity, senderId: id }));
        } else {
            assert.equal(msg.type, 'report');
            assert(!reports.has(id));
            assert.deepEqual(msg.result, terminal);
            assert.deepEqual(msg.ticks, ticks);
            assert.deepEqual(msg.events, events);
            assert.equal(msg.lastTick, ticks[ticks.length - 1]);
            if (!stopped) assert.deepEqual(msg.inputs, [['p1', 1, 1], ['p2', 11, 1]]);
            reports.add(id);
            if (reports.size === 2) done.open(msg.lastTick);
        }
    });

    function handle(msg) {
        for (const key of Object.keys(identity)) assert.equal(msg[key], identity[key]);
        assert(!result);
        if (msg.type === 'host_ready') {
            broadcast({ ...identity, type: 'host_assigned', config });
        } else if (msg.type === 'match_result') {
            assert.deepEqual({ ...last.result, ...identity }, msg);
            result = msg;
        } else {
            if (msg.type === 'world_snapshot') {
                assert(ticks.length === 0 ? msg.tick === 0 : msg.tick > last.tick);
                last = msg;
                ticks.push(msg.tick);
            } else {
                assert.equal(msg.type, 'game_event');
                assert(!events.includes(msg.eventId));
                events.push(msg.eventId);
            }
            broadcast(msg);
            if (msg.type === 'world_snapshot' && progress) progress(msg.tick);
        }
    }

    child.stdout.on('data', chunk => {
        pending = Buffer.concat([pending, chunk]);
        while (pending.length >= 4) {
            const length = pending.readUInt32BE();
            assert(length > 0 && length <= 1048576);
            if (pending.length < length + 4) break;
            handle(JSON.parse(decoder.decode(pending.subarray(4, 4 + length))));
            pending = pending.subarray(4 + length);
        }
    });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('close', (code, signal) => {
        children.delete(child);
        if (stopped) {
            assert(signal || code !== 0);
            assert(!result);
            terminal = { ...identity, type: 'match_interrupted' };
        } else {
            assert.equal(code, 0, stderr);
            assert.equal(pending.length, 0);
            assert.match(stderr, /peakQueue=/);
            assert.equal(result.tick, 50);
            assert.equal(result.standings.length, 2);
            assert(commit(identity, result));
            assert(!commit(identity, result));
            terminal = result;
        }
        console.log(identity.matchId, mode, terminal.type, 'tick', last.tick, 'events', events.length);
        broadcast(terminal);
    });
    child.stdin.write(frame({ ...identity, type: 'match_init', config, participants: sample.participants }));
    return { done: done.promise, stop() { stopped = true; assert(child.kill('SIGKILL')); } };
}

async function run(server, relay) {
    const connected = barrier();
    const active = new Set();
    relay.on('connection', (ws, request) => {
        const seat = request.url.slice(1);
        assert(seats.includes(seat) && !sockets.has(seat));
        const [room, id] = seat.split('/');
        sockets.set(seat, ws);
        ws.on('message', body => {
            const msg = JSON.parse(body);
            if (msg.type === 'connected') {
                active.add(seat);
                if (active.size === seats.length) connected.open();
            } else {
                routes.get(room)(id, msg);
            }
        });
        ws.send(JSON.stringify({ type: 'welcome', playerId: id }));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = '127.0.0.1:' + server.address().port;
    if (firefox) {
        const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'jelly-web-test-'));
        const browser = spawn(firefox, ['-headless', '-no-remote', '-profile', profile, 'http://' + address], {
            stdio: ['ignore', 'ignore', 'inherit'],
            env: { ...process.env, XDG_RUNTIME_DIR: profile, GSETTINGS_BACKEND: 'memory' }
        });
        children.add(browser);
        browser.once('close', () => {
            children.delete(browser);
            fs.rmSync(profile, { recursive: true, force: true });
        });
    } else {
        for (const seat of seats) clients.push(connect(WebSocket, 'ws://' + address + '/' + seat));
    }
    await connected.promise;
    const immediate = start => start();
    await play('a', 1, 'classic', immediate).done;
    await play('a', 2, 'eat_battle', immediate).done;
    const waiting = [];
    const together = start => {
        waiting.push(start);
        if (waiting.length === 2) waiting.forEach(fn => fn());
    };
    let aTick = 0, bTick = 0, atStop;
    function interrupt() {
        if (atStop === undefined && aTick >= 5 && bTick >= 5) {
            atStop = aTick;
            victim.stop();
        }
    }
    const survivor = play('a', 3, 'color_paint', together, tick => { aTick = tick; interrupt(); });
    const victim = play('b', 1, 'survival', together, tick => { bTick = tick; interrupt(); });
    const [end] = await Promise.all([survivor.done, victim.done]);
    assert(end > atStop && !results.has('b-1/1'));
    await play('b', 2, 'survival', immediate).done;
    assert.equal(results.size, 4);
    assert.equal(sockets.size, 4);
    console.log(firefox ? 'Firefox' : 'Node', 'four clients, four results, one interruption, survivor', atStop, '->', end);
}

const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    const seat = req.url.slice(1);
    if (req.url === '/') {
        res.end(seats.map(s => '<iframe src="/' + s + '"></iframe>').join(''));
    } else if (seats.includes(seat)) {
        res.end('<script>(' + connect.toString() + ')(WebSocket,"ws://"+location.host+location.pathname)</script>');
    } else {
        res.writeHead(404).end();
    }
});
const relay = new WebSocket.Server({ server, maxPayload: 65536 });
const timeout = setTimeout(() => { throw new Error('Room test timeout'); }, 45000);
function cleanup() {
    clearTimeout(timeout);
    for (const child of children) child.kill();
    for (const socket of clients) socket.terminate();
    for (const socket of sockets.values()) socket.terminate();
    relay.close();
    server.close();
}
process.once('exit', () => {
    for (const child of children) child.kill();
});
run(server, relay).finally(cleanup).catch(error => { console.error(error); process.exitCode = 1; });
