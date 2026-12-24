import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/mp/jelly-cpp-room.js';

const key = {matchId: 'server-1-17', hostGeneration: 17};
const players = [{id: 'p1', name: 'Red'}, {id: 'p2', name: 'Blue'}];
const config = {version: 1, matchId: key.matchId, mode: 'classic', mapVersion: 'stage9',
  rulesVersion: 'classic-1', limitSeconds: 60, fixedSeconds: 0.02};
const assignment = {type: 'host_assigned', ...key, roomId: 'server-1', hostId: 'server', players, config};
const web = {...assignment, hostId: 'p2', hostKind: 'web_wasm'};
const route = {type: 'route_commit', ...key, playerId: 'p1', route: 'Relay', routeVersion: 1};
const start = {type: 'match_start', ...key, startAtMs: 0, serverTimeMs: 0};
const playing = {type: 'phase_update', phase: 'playing'};
const color = [255,255,255];
const frame = {type: 'world_snapshot', ...key, version: 1, tick: 0, mode: 'classic',
  players: players.map(p => ({...p, cameraSize: 9, modelScale: 2, position: [0,0,0], rotation: [0,0,0,1],
    renderedColor: color, systemColor: color, judgedColor: color})),
  jellies: [], hidden: [], bodies: {}, rotors: {}, pudding: {}};

function client(t, id = 'p1') {
  const sent = [], snapshots = [], results = [], events = [], notices = [], rejected = [];
  const room = new JellyCppRoom({
    send: msg => sent.push(msg), serverNow: () => 0, renderReady: () => true,
    notice: text => notices.push(text), snapshot: msg => snapshots.push(msg),
    result: msg => results.push(msg), event: msg => events.push(msg),
    welcome() {}, room() {}, assigned() {}, start() {},
    rejected: code => rejected.push(code),
  });
  t.after(() => room.close());
  room.join('server-1', 'Jelly');
  room.receive({type: 'welcome', room: 'server-1', phase: 'waiting', playerId: id});
  return {room, sent, snapshots, results, events, notices, rejected};
}

test('guest sends v1 messages directly and waits for its own route', t => {
  const {room, sent, rejected} = client(t);
  room.control({type: 'state'});
  room.control({type: 'ready_vote', ready: true});
  room.receive({type: 'phase_update', phase: 'voting'});
  room.control({type: 'vote_mode', modeId: 'classic'});
  room.receive(assignment);
  room.receive({...route, playerId: 'p2'});
  room.receive({...route, route: 'Direct'});
  room.receive(start);
  assert.deepEqual(sent.map(m => m.type), ['join','ready_vote','vote_mode']);
  assert.equal(sent[0].hostProtocol, 1);
  assert.equal(sent[0].canHostWasm, false);
  room.receive(route);
  room.receive(route);
  room.receive(start);
  room.receive(playing);
  room.input({x: 0, y: 1}, true);
  assert.equal(sent.length, 4);
  assert.equal(sent.at(-1).type, 'world_ready');
  room.receive({...frame, routeVersion: 1});
  room.input({x: 0, y: 1}, false);
  assert.deepEqual(sent.at(-1), {type: 'player_input', ...key, version: 1, routeVersion: 1,
    sequence: 1, moveX: 0, moveY: 1, jumpPressed: true, jumpId: 1});
  assert.equal(rejected.length, 0);
});

test('discard stale packets and malformed frames, accept a same-tick final once', t => {
  const {room, snapshots, results, events, rejected} = client(t);
  room.receive({...assignment, hostKind: 'app', hostId: 'p2'});
  room.receive({...route, routeVersion: 2});
  room.receive(route);
  room.receive(start);
  room.receive(playing);
  const packet = {...frame, routeVersion: 2, tick: 70};
  for (const change of [{routeVersion: 1}, {hostGeneration: 16}, {matchId: 'old'}, {hidden: null},
      {players: []}, {mode: 'survival'}, {room: 'another'}]) room.receive({...packet, ...change});
  assert.equal(snapshots.length, 0);
  room.receive(packet);
  room.receive(packet);
  room.receive({...packet, tick: 69});
  for (const eventId of [2,2,1]) room.receive({...key, type: 'game_event', eventId, routeVersion: 2});
  const result = {type: 'match_result', ...key, version: 1, tick: 70, standings: [{playerId: 'p1', rank: 1, score: 50}, {playerId: 'p2', rank: 2, score: 0}]};
  room.receive({...packet, result});
  room.receive(result);
  room.receive(result);
  assert.equal(snapshots.length, 2);
  assert.equal(snapshots[1].result, result);
  assert.equal(events.length, 1);
  assert.equal(results.length, 1);
  room.receive({type: 'phase_update', phase: 'waiting'});
  room.receive(assignment);
  assert.equal(room.match, null);
  const matchId = 'server-1-18';
  room.receive({...assignment, matchId, hostGeneration: 18, config: {...config, matchId}});
  room.receive({...key, type: 'match_aborted'});
  assert.equal(room.match.key.matchId, matchId);
  assert.equal(rejected.length, 0);
});

function startGuest(t) {
  const c = client(t);
  for (const msg of [assignment, route, start, playing]) c.room.receive(msg);
  return c;
}

test('inconsistent assignments and unsupported features never start a local host', t => {
  for (const msg of [web, {...assignment, hostId: 'p1', hostKind: 'app'},
      {...assignment, hostId: 'stranger', hostKind: 'app'},
      {...assignment, config: {...config, rulesVersion: 'other'}},
      {...assignment, worldDeltaVersion: 1}, {...assignment, worldCompressionVersion: 1}]) {
    const {room, sent, notices} = client(t);
    room.receive(msg);
    assert.equal(sent.at(-1).type, 'world_failed');
    assert.equal(notices.length, 1);
    assert.equal(room.match, null);
  }
});

test('assemble out-of-order UTF-8 fragments and drop conflicts, stale routes and invalid JSON', t => {
  const {room, snapshots} = startGuest(t);
  const parts = tick => {
    const raw = JSON.stringify({...frame, tick, hidden: ['곰돌이']});
    const cut = raw.indexOf('돌');
    return [raw.slice(0,cut),raw.slice(cut)].map((data,index) =>
      ({type: 'snapshot_chunk', ...key, count: 2, tick, index, data, routeVersion: 1}));
  };
  const [a,b] = parts(1);
  for (const msg of [b,b,a]) room.receive(msg);
  assert.deepEqual(snapshots[0].hidden, ['곰돌이']);
  const [c,d] = parts(2);
  for (const msg of [c,{...c,data:'conflict'},d]) room.receive(msg);
  const [e,f] = parts(3);
  room.receive(e);
  room.receive({...route, routeVersion: 2});
  room.receive({...f,routeVersion:2});
  room.receive(e);
  room.receive({...e,routeVersion:2, data:'broken'});
  assert.equal(snapshots.length,1);
  for (const msg of parts(4)) room.receive({...msg,routeVersion:2});
  assert.deepEqual(snapshots.map(s => s.tick),[1,4]);
});

test('hold early state and events until the scheduled start, stop after losing focus', async t => {
  const {room, snapshots, events, sent} = client(t);
  for (const msg of [assignment, route, {...start,startAtMs:15}, playing,
      {...frame,routeVersion:1}, {...key,type:'game_event',routeVersion:1,eventId:1}]) room.receive(msg);
  room.input({x:1,y:0},true);
  assert.equal(snapshots.length,0);
  assert.equal(events.length,0);
  assert.equal(sent.at(-1).type,'world_ready');
  await new Promise(resolve => setTimeout(resolve,30));
  assert.equal(snapshots[0].tick,0);
  assert.equal(events.length,1);
  room.input({x:1,y:0},true);
  room.background();
  const last=sent.at(-1);
  assert.deepEqual([last.moveX,last.moveY,last.sequence,last.jumpId,last.jumpPressed],[0,0,2,1,false]);
  room.receive({...route,routeVersion:2});
  room.input({x:0,y:1},true);
  assert.deepEqual([sent.at(-1).routeVersion,sent.at(-1).sequence,sent.at(-1).jumpId],[2,3,2]);
});

test('waiting clears all transient data and the next round starts with sequence 1', t => {
  const {room, sent, notices} = startGuest(t);
  room.receive({...frame,routeVersion:1});
  room.input({x:0,y:1},true);
  room.receive({...key,type:'match_aborted'});
  room.receive({type:'phase_update',phase:'waiting'});
  assert.equal(notices.length,1);
  const next={matchId:'server-1-18',hostGeneration:18};
  room.receive({...assignment,...next,config:{...config,matchId:next.matchId}});
  room.receive({...route,...next});
  room.receive({...start,...next});
  room.receive(playing);
  room.receive({...frame,...next,routeVersion:1});
  room.input({x:0,y:1},false);
  assert.deepEqual([sent.at(-1).sequence,sent.at(-1).jumpId],[1,0]);
  room.close();
  room.receive({...key,type:'match_aborted'});
  assert.equal(notices.length,1);
  assert.equal(room.match,null);
});

test('reject the wrong server and never acknowledge readiness before the scene is loaded', t => {
  const {room, rejected, sent} = client(t);
  room.receive({type:'relay_welcome'});
  assert.deepEqual(rejected,['wrong_server']);
  room.ui.renderReady = () => false;
  room.receive(assignment);
  room.receive(route);
  assert.equal(sent.length,1);
  room.ui.renderReady = () => true;
  room.tryReady();
  room.tryReady();
  assert.deepEqual(sent.map(m=>m.type),['join','world_ready']);
});

test('late result is reported once without reopening a finished game', t => {
  const {room, notices, results} = startGuest(t);
  room.receive({...frame,routeVersion:1});
  room.receive({type:'phase_update',phase:'waiting'});
  const result = {type:'match_result', ...key, version:1, tick:12,
    standings:[{playerId:'p1',rank:1,score:100},{playerId:'p2',rank:2,score:0}]};
  room.receive(result);
  room.receive(result);
  assert.equal(notices.length,2);
  assert.match(notices[1],/Red 100/);
  assert.equal(results.length,0);
  assert.equal(room.match,null);
  assert.equal(room.phase,'waiting');
});

test('abort or close cancels buffered state before the countdown expires', async t => {
  const participants = [client(t),client(t)];
  for (const {room} of participants) {
    for (const msg of [assignment,route,{...start,startAtMs:15},{...frame,routeVersion:1}]) room.receive(msg);
  }
  participants[0].room.receive({type:'match_aborted',...key});
  participants[1].room.close();
  await new Promise(resolve => setTimeout(resolve,30));
  for (const {snapshots,room} of participants) {
    assert.equal(snapshots.length,0);
    assert.equal(room.match,null);
  }
});
