/**
 * Judges one match with the C++ core, for a player the C++ server has chosen (hostKind "web_wasm").
 * JellyServerClient owns this worker and ends it with the match.
 *
 * In:  prepare { config, players }, start { delayMs }, input { input, receivedAtMs }, player_left { playerId }
 * Out: loaded, frame { events, snapshot }, failure { message }. snapshot is null between two states.
 *
 * It follows JellyGame-OpenGL/tests/wasm/HostWorker.mjs. A worker keeps its pace while the page draws.
 */
import { loadJellyCore } from './wasm/JellyCore.mjs';

const STATE_INTERVAL_MS = 50;
// The server's own match gives up at the same delay, see MatchSimulation.cpp.
const MAX_DELAY_MS = 500;
const MAX_TICKS_PER_TURN = 5;

let game = null;
let tickMs = 0;
let tick = 0;
let nextTickAtMs = 0;
let nextStateMs = 0;

function fail(error) {
  game = null;
  postMessage({ type: 'failure', message: String(error) });
}

async function load(path) {
  const reply = await fetch(new URL('./wasm/' + path, import.meta.url));
  if (!reply.ok) throw new Error(`${path}: HTTP ${reply.status}`);
  return reply;
}

async function prepare({ config, players }) {
  const core = await loadJellyCore();
  if (!core.supportsHostControls || !core.supportsSplitRead) throw new Error('This WASM module cannot judge a match');
  const paths = (await (await load('content-manifest.txt')).text()).trim().split(/\r?\n/);
  const files = await Promise.all(paths.map(async (path) => {
    // Vite cannot serve a name with a #, so scripts/copy-judge-files.mjs replaces it.
    return (await load('content/' + path.replaceAll('#', '_'))).arrayBuffer();
  }));
  const prepared = core.createHost();
  paths.forEach((path, i) => prepared.putAsset(path, files[i]));
  prepared.initialize({ config, participants: players });
  tickMs = config.fixedSeconds * 1000;
  game = prepared;
  postMessage({ type: 'loaded' });
}

function publish() {
  const elapsedMs = Math.round(tick * tickMs);
  const ended = game.isEnded();
  const snapshot = ended || elapsedMs >= nextStateMs ? game.readSnapshot() : null;
  const events = game.readEvents();
  if (snapshot) nextStateMs = elapsedMs + STATE_INTERVAL_MS - (elapsedMs % STATE_INTERVAL_MS);
  if (snapshot || events.length > 0) postMessage({ type: 'frame', events, snapshot });
  if (ended) game = null;
}

function run() {
  if (!game) return;
  try {
    for (let i = 0; i < MAX_TICKS_PER_TURN && game && performance.now() >= nextTickAtMs; i++) {
      game.step(1);
      tick++;
      nextTickAtMs += tickMs;
      publish();
    }
    if (!game) return;
    if (performance.now() - nextTickAtMs > MAX_DELAY_MS) throw new Error('The match cannot keep up');
    setTimeout(run, Math.max(0, nextTickAtMs - performance.now()));
  } catch (error) {
    fail(error);
  }
}

function start() {
  try {
    game.start();
    nextTickAtMs = performance.now() + tickMs;
    publish();
    run();
  } catch (error) {
    fail(error);
  }
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'prepare') await prepare(data);
    else if (data.type === 'start') setTimeout(start, data.delayMs);
    // Nothing counts before the start.
    else if (!game || !nextTickAtMs) return;
    else if (data.type === 'input') {
      // The page and this worker count from different moments.
      const receivedAtMs = Math.min(performance.now(), data.receivedAtMs - performance.timeOrigin);
      game.submit(data.input.senderId, data.input, receivedAtMs);
    } else if (data.type === 'player_left' && game.removePlayer(data.playerId) && game.isEnded()) {
      // Survival can end with a departure, between two ticks.
      publish();
    }
  } catch (error) {
    fail(error);
  }
};
