// Usage: npm run test:cpp:live -- http://127.0.0.1:5001 [2|4]
// Creates a fresh room on a local C++ test server. Use --match-seconds 3 on that server.
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import '../public/mp/jelly-cpp-room.js';

const count = Number(process.argv[3] ?? '2');
assert.ok([2, 4].includes(count), 'Choose 2 or 4 guests');
const base = new URL(process.argv[2] ?? 'http://127.0.0.1:5001');
assert.ok(base.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(base.hostname),
  'Pass the local test server URL, e.g. http://127.0.0.1:5000');
const reply = await fetch(new URL('/api/rooms', base), {method: 'POST', body: '{}', signal: AbortSignal.timeout(5000)});
assert.equal(reply.status, 200);
const {room: {id}} = await reply.json();
const url = new URL('/ws/jelly', base);
url.protocol = 'ws:';
let failure;

function connect(nickname) {
  const socket = new WebSocket(url);
  const client = {socket, results: [], ready: false};
  const fail = reason => { failure ??= new Error(nickname + ' ' + reason); };
  const room = client.room = new JellyCppRoom({
    send(msg) {
      assert.ok(['join', 'ready_vote', 'vote_mode', 'world_ready', 'player_input'].includes(msg.type));
      socket.send(JSON.stringify(msg));
    },
    renderReady: () => true, serverNow: Date.now,
    welcome() { client.ready = true; },
    rejected: fail, notice: fail, event() {}, start() {},
    room(msg) {
      if (msg.type === 'phase_update' && msg.phase === 'voting') {
        room.control({type: 'vote_mode', modeId: client.mode});
      }
    },
    assigned(msg) {
      assert.equal(msg.config.mode, client.mode);
      assert.equal(msg.hostId, 'server');
    },
    snapshot(msg) {
      const me = msg.players.find(p => p.id === room.playerId);
      if (me.lastJumpId > 0 && me.lastSequence > 0) client.inputSeen = true;
      if (room.phase === 'playing' && !msg.result) {
        room.input({x: 0, y: 0}, room.match.sequence === 0);
      }
    },
    result(msg) { client.results.push(msg); },
  });
  socket.onopen = () => room.join(id, nickname);
  socket.onerror = () => fail('WebSocket error');
  socket.onclose = () => { if (!room.closed) fail('Unexpected disconnect'); };
  socket.onmessage = ({data}) => {
    try { room.receive(JSON.parse(data)); }
    catch (error) { failure ??= error; }
  };
  return client;
}

const clients = ['Red', 'Blue', 'Pink', 'Green'].slice(0, count).map(connect);
async function until(label, predicate) {
  const deadline = Date.now() + 45000;
  while (!clients.every(predicate)) {
    if (failure) throw failure;
    assert.ok(Date.now() < deadline, 'Timeout waiting for ' + label);
    await wait(30);
  }
}

try {
  await until('welcome', c => c.ready);
  const ids = new Set();
  for (const mode of ['classic','survival','color_paint','eat_battle']) {
    for (const c of clients) {
      c.inputSeen = false;
      c.mode = mode;
      c.room.control({type: 'ready_vote', ready: true});
    }
    await until(mode, c => c.results.length > ids.size);
    const result = clients[0].results.at(-1);
    assert.equal(result.standings.length, count);
    for (const c of clients) assert.deepEqual(c.results.at(-1), result);
    assert.ok(!ids.has(result.matchId));
    assert.ok(clients.every(c => c.inputSeen), mode + ' missing input acknowledgment');
    ids.add(result.matchId);
    await until('waiting', c => c.room.phase === 'waiting' && !c.room.match);
    console.log(mode, result.matchId, 'tick', result.tick, count, 'inputs, same result, back in lobby');
  }
} finally {
  for (const c of clients) { c.room.close(); c.socket.close(); }
}
