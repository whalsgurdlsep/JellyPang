/**
 * Client of the C++ game server (JellyGame-OpenGL/hosts/server).
 *
 * That server, or the app or browser of one player, judges every match. This file only sends the player's input
 * and turns what the server sends into the shapes that jelly-mp-bridge.js already draws:
 *  - lobby messages (welcome, ready_update, vote_update, phase_update) -> the bridge's own message types
 *  - world_snapshot, 20 per second -> frame(nowMs), the world at one moment, blended between two snapshots
 *  - game_event, match_result -> notices, effects and standings
 *
 * If the server chooses this browser as the judge, a worker (jelly-judge-worker.mjs) runs the match. Its output
 * goes to the server for the others and is drawn here just like the messages of a server.
 *
 * It touches neither the page nor the WebSocket, so it also runs in Node.
 */
(function (root) {
  'use strict';

  const HOST_PROTOCOL = 1;
  const MAP_VERSION = 'stage9';
  // JellyApiVersion() of public/mp/wasm/JellyGameWasm.wasm.
  const WASM_API_VERSION = 1;

  // Snapshots are 50 ms apart. Showing the world this much late leaves two of them to blend between.
  const PLAYBACK_DELAY_MS = 60;
  // A larger difference is not network jitter: the match has just started or the tab was asleep.
  const PLAYBACK_RESYNC_MS = 250;
  const MAX_QUEUED_SNAPSHOTS = 40;

  // About one message per displayed frame at 60 Hz. The server forgets a direction after 300 ms.
  const INPUT_INTERVAL_MS = 15;
  const IDLE_INPUT_INTERVAL_MS = 1000;

  const TARGET_COLORS = ['Red', 'Green', 'Blue', 'Cyan', 'Magenta', 'Yellow'];
  const MOTIONS = ['idle', 'move', 'jump'];
  const SURVIVAL_JELLY_PALETTE = [
    [248, 113, 113],
    [96, 165, 250],
    [52, 211, 153],
    [251, 191, 36],
    [192, 132, 252],
    [45, 212, 191],
  ];
  const SURVIVAL_JELLY_HEIGHT = 0.1;

  const CANCEL_REASONS = {
    player_left: '준비하는 동안 나간 플레이어가 있어 경기를 취소했습니다.',
    loading_timeout: '준비를 끝내지 못한 플레이어가 있어 경기를 취소했습니다.',
    world_failed: '월드를 준비하지 못한 플레이어가 있어 경기를 취소했습니다.',
    no_eligible_host: '이 방에서 경기를 진행할 수 있는 플레이어가 없어 시작할 수 없습니다.',
    host_left: '경기를 진행하던 플레이어가 나가 경기를 취소했습니다.',
    host_stalled: '경기를 진행하던 플레이어의 응답이 없어 경기를 취소했습니다.',
  };

  function mix(a, b, t) {
    return a + (b - a) * t;
  }

  function mixArray(a, b, t) {
    const out = new Array(a.length);
    for (let i = 0; i < a.length; i++) out[i] = mix(a[i], b[i], t);
    return out;
  }

  function mixRotation(a, b, t) {
    const sign = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
    const q = a.map((v, i) => mix(v, b[i] * sign, t));
    const length = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    return q.map((v) => v / length);
  }

  // Characters only turn around the vertical axis. Their front is -Z, as in the web's own simulation.
  function yawOf(rotation) {
    return 2 * Math.atan2(rotation[1], rotation[3]);
  }

  // Never slide across a respawn or a return to the arena: nobody runs or falls that fast.
  function warped(a, b, seconds, moveSpeed) {
    const horizontal = Math.hypot(b[0] - a[0], b[2] - a[2]);
    return horizontal > (moveSpeed + 20) * 1.5 * seconds || Math.abs(b[1] - a[1]) > 75 * seconds;
  }

  // Survival gets faster every second wave.
  function speedTier(cycle) {
    return Math.min(4, Math.floor(cycle / 2));
  }

  function byId(list) {
    return new Map(list.map((item) => [item.id, item]));
  }

  function blendPlayer(a, b, t, seconds) {
    if (!b || a.alive !== b.alive || a.deaths !== b.deaths || warped(a.position, b.position, seconds, a.moveSpeed)) {
      return a;
    }
    return {
      ...a,
      position: mixArray(a.position, b.position, t),
      rotation: mixRotation(a.rotation, b.rotation, t),
      renderedColor: mixArray(a.renderedColor, b.renderedColor, t).map(Math.round),
      modelScale: mix(a.modelScale, b.modelScale, t),
      cameraSize: mix(a.cameraSize, b.cameraSize, t),
      scaleDepth: mix(a.scaleDepth, b.scaleDepth, t),
      remaining: mix(a.remaining, b.remaining, t),
    };
  }

  function blendJelly(a, b, t, seconds) {
    if (!b || warped(a.position, b.position, seconds, 0)) return a;
    return {
      ...a,
      position: mixArray(a.position, b.position, t),
      rotation: mixRotation(a.rotation, b.rotation, t),
      walkTime: b.walkTime >= a.walkTime ? mix(a.walkTime, b.walkTime, t) : a.walkTime,
    };
  }

  function blendMatrices(a, b, t) {
    const out = {};
    for (const id of Object.keys(a)) out[id] = b[id] ? mixArray(a[id], b[id], t) : a[id];
    return out;
  }

  function blendTimes(a, b, t) {
    const out = {};
    for (const id of Object.keys(a)) out[id] = b[id] >= a[id] ? mix(a[id], b[id], t) : a[id];
    return out;
  }

  // The same order as RanksAhead in ModeRules.cpp.
  function rank(mode, players) {
    const level = (a, b) => b.level - a.level || b.score - a.score;
    const compare = {
      color_paint: (a, b) => b.paintCount - a.paintCount || a.name.localeCompare(b.name),
      survival: (a, b) => Number(b.alive) - Number(a.alive) || level(a, b),
      eat_battle: (a, b) => b.kills - a.kills || level(a, b),
      classic: (a, b) => (a.clearRank || Infinity) - (b.clearRank || Infinity) || level(a, b),
    }[mode];
    // Two players who have not cleared give NaN, which is falsy and leads on to the level.
    return players.slice().sort((a, b) => compare(a, b) || 0);
  }

  class JellyServerClient {
    /**
     * send(message)       passes an object to the server
     * serverNow()         the server's wall clock in milliseconds
     * findMode(modeId)    name, icon and colour of a mode, or null
     * onMessage(message)  receives messages in the bridge's own format
     * onSound(kind)       receives the engine event names that UiFlow.handleEvent knows
     * createJudge()       starts jelly-judge-worker.mjs
     */
    constructor({ send, serverNow, findMode, onMessage, onSound, createJudge }) {
      this.send = send;
      this.serverNow = serverNow;
      this.findMode = findMode;
      this.onMessage = onMessage;
      this.onSound = onSound;
      this.createJudge = createJudge;
      this.match = null;
      this.reset();
    }

    /** What a room of the C++ server needs in the join message. The relay server ignores it. */
    static joinFields() {
      return {
        hostProtocol: HOST_PROTOCOL,
        mapVersion: MAP_VERSION,
        platform: 'web',
        canHost: false,
        canHostWasm: typeof Worker === 'function' && typeof WebAssembly === 'object',
        wasmApiVersion: WASM_API_VERSION,
        supportsServerHost: true,
      };
    }

    /** The relay server answers a join with relay_welcome, the C++ server with this. */
    static isWelcome(message) {
      return message.type === 'welcome' && typeof message.playerId === 'string';
    }

    reset() {
      this.active = false;
      this.playerId = null;
      this.phase = 'waiting';
      this.members = [];
      this.standings = [];
      this.endMatch();
    }

    endMatch() {
      this.stopJudge();
      this.match = null;
    }

    /** Returns true when the message belongs to this protocol and needs no other handler. */
    handle(message) {
      if (JellyServerClient.isWelcome(message)) {
        this.reset();
        this.active = true;
        this.playerId = message.playerId;
      }
      if (!this.active) return false;
      switch (message.type) {
        case 'welcome':
        case 'ready_update':
        case 'vote_update':
        case 'phase_update':
          this.receiveLobby(message);
          return true;
        case 'emote':
          this.onMessage({ type: 'player_emote', playerId: message.playerId, emoteId: message.emoteId });
          return true;
        case 'player_connection':
          this.receiveConnection(message);
          return true;
        case 'host_assigned':
          this.startMatch(message);
          return true;
        case 'chat':
          return true;
        default:
          return this.receiveMatch(message);
      }
    }

    nameOf(playerId) {
      const member = this.members.find((m) => m.id === playerId);
      return member ? member.name : '플레이어';
    }

    receiveLobby(message) {
      this.phase = message.phase;
      this.members = message.players.map((p) => ({ id: p.id, name: p.name, away: !!p.away }));
      if (message.phase === 'waiting') {
        this.endMatch();
        this.standings = [];
      }
      const out = {
        type: message.type,
        room: message.room,
        phase: message.phase,
        phaseEndsAtMs: message.phaseEndsAtMs,
        minPlayers: 2,
        readyCount: message.readyCount,
        requiredMajority: message.requiredMajority,
        readyPlayerIds: message.readyPlayerIds,
        players: this.rows(),
      };
      if (message.type === 'welcome') {
        out.playerId = message.playerId;
        out.serverLabel = message.label;
        out.rejoined = !!message.rejoined;
      }
      if (message.votes) {
        out.playerVotes = message.votes;
        out.votes = {};
        for (const modeId of Object.values(message.votes)) out.votes[modeId] = (out.votes[modeId] || 0) + 1;
      } else if (message.phase === 'waiting') {
        out.votes = {};
      }
      if (message.phase === 'waiting' || message.phase === 'voting') {
        out.selectedModeId = null;
        out.selectedMode = null;
      } else if (message.selectedModeId) {
        out.selectedModeId = message.selectedModeId;
        out.selectedMode = this.findMode(message.selectedModeId);
      }
      if (Array.isArray(message.rouletteTickets)) {
        out.winningTicketIndex = message.winningTicketIndex;
        out.rouletteTickets = message.rouletteTickets.map((ticket) => {
          const mode = this.findMode(ticket.modeId) || {};
          return {
            ...ticket,
            playerName: ticket.playerId === 'system' ? '기본 추첨' : ticket.playerName,
            modeName: mode.shortName,
            icon: mode.icon,
            accentColor: mode.accentColor,
          };
        });
      }
      this.onMessage(out);
    }

    receiveConnection(message) {
      const member = this.members.find((m) => m.id === message.playerId);
      if (!member) return;
      member.away = !message.connected;
      if (member.id === this.playerId) return;
      this.notify(message.connected
        ? `🔄 ${member.name} 님이 경기에 재접속했습니다!`
        : `🔌 ${member.name} 님의 연결이 끊겼습니다. (그 자리에 대기 · 재접속 가능)`);
    }

    notify(content) {
      this.onMessage({ type: 'system', content });
    }

    notifyCancelled(reason) {
      this.notify(`⚠️ ${CANCEL_REASONS[reason] || '경기가 취소되었습니다.'}`);
    }

    startMatch(message) {
      const config = message.config;
      this.endMatch();
      this.standings = [];
      this.match = {
        id: message.matchId,
        generation: message.hostGeneration,
        mode: config.mode,
        limitMs: config.limitSeconds * 1000,
        routeVersion: 0,
        startAtMs: null,
        loadedSent: false,
        // Continues from the snapshot after a return, because the server refuses numbers it has seen.
        sequence: 0,
        jumpId: 0,
        jumpPending: false,
        lastInputAtMs: -Infinity,
        lastInputIdle: false,
        snapshots: [],
        chunks: null,
        clockOffsetMs: null,
        lastKiller: null,
        speedTier: 0,
        judge: null,
      };
      if (message.hostKind === 'web_wasm' && message.hostId === this.playerId) this.startJudge(message);
      this.onMessage({
        type: 'match_assigned',
        selectedModeId: config.mode,
        selectedMode: this.findMode(config.mode),
        targetColor: TARGET_COLORS[config.targetType],
        targetScaleLevel: config.targetLevel,
      });
    }

    receiveMatch(message) {
      const match = this.match;
      if (!match && message.type === 'match_aborted' && message.reason === 'no_eligible_host') {
        // The only match that ends before anyone is assigned to it.
        this.notifyCancelled(message.reason);
        return true;
      }
      if (!match || message.matchId !== match.id || message.hostGeneration !== match.generation) {
        // Something of a match that is already over, or a message that only native hosts use.
        return message.type !== 'pong' && message.type !== 'error';
      }
      switch (message.type) {
        case 'route_commit':
          if (message.playerId === this.playerId) match.routeVersion = message.routeVersion;
          else if (match.judge) match.judge.unrouted.delete(message.playerId);
          break;
        case 'match_start':
          match.startAtMs = message.startAtMs;
          if (match.judge) {
            match.judge.worker.postMessage({
              type: 'start', delayMs: Math.max(0, message.startAtMs - message.serverTimeMs),
            });
          }
          this.onMessage({
            type: 'match_start',
            serverTimeMs: message.serverTimeMs,
            matchStartedAtMs: message.startAtMs,
            matchEndsAtMs: message.startAtMs + match.limitMs,
          });
          break;
        case 'snapshot_chunk':
          this.receiveChunk(message);
          break;
        case 'world_snapshot':
          this.receiveSnapshot(message);
          break;
        case 'game_event':
          this.receiveEvent(message);
          break;
        case 'match_result':
          this.receiveResult(message);
          break;
        case 'player_input':
          this.judgeInput(message);
          break;
        case 'match_aborted':
          this.endMatch();
          this.notifyCancelled(message.reason);
          break;
        case 'player_left':
          if (message.playerId !== this.playerId) this.notify(`👋 ${this.nameOf(message.playerId)} 님이 퇴장했습니다.`);
          this.members = this.members.filter((m) => m.id !== message.playerId);
          if (match.judge) match.judge.worker.postMessage({ type: 'player_left', playerId: message.playerId });
          this.onMessage({ type: 'player_left', playerId: message.playerId });
          break;
      }
      return true;
    }

    // ------------------------------------------------------------------------
    // Judging for everyone in the room
    // ------------------------------------------------------------------------
    startJudge({ config, players }) {
      const match = this.match;
      const worker = this.createJudge();
      match.judge = {
        worker,
        loaded: false,
        rulesVersion: config.rulesVersion,
        // The server first has to say how it reaches each of the others.
        unrouted: new Set(players.map((p) => p.id).filter((id) => id !== this.playerId)),
      };
      const failed = (reason) => {
        if (this.match !== match || !match.judge) return;
        console.error('[JellyServerClient] The judge failed:', reason);
        this.stopJudge();
        this.sendForMatch('world_failed');
      };
      worker.onerror = (event) => failed(event.message);
      worker.onmessage = ({ data }) => {
        if (this.match !== match || !match.judge) return;
        if (data.type === 'loaded') match.judge.loaded = true;
        else if (data.type === 'frame') this.receiveJudgement(data);
        else if (data.type === 'failure') failed(data.message);
      };
      worker.postMessage({ type: 'prepare', config, players });
    }

    stopJudge() {
      if (!this.match || !this.match.judge) return;
      this.match.judge.worker.terminate();
      this.match.judge = null;
    }

    /** Draws what the worker decided and passes it on. The server announces the result to everyone, also to us. */
    receiveJudgement({ events, snapshot }) {
      const pass = (message) => this.send({ ...message, hostGeneration: this.match.generation });
      for (const event of events) {
        this.receiveEvent(event);
        pass(event);
      }
      // Every state is complete. The largest in whole matches of 8 was 40 KB, the server accepts 64. A guest who misses
      // one gets the next within 50 ms, so a snapshot_request needs no answer.
      if (snapshot) {
        this.receiveSnapshot(snapshot);
        pass(snapshot);
        if (snapshot.result) pass(snapshot.result);
      }
    }

    judgeInput(input) {
      const { judge } = this.match;
      if (judge) {
        judge.worker.postMessage({ type: 'input', input, receivedAtMs: performance.timeOrigin + performance.now() });
      }
    }

    /** Call when the page is hidden. A judge may be suspended then, so the server ends its match at once. */
    pageHidden() {
      if (this.match && this.match.judge) this.sendForMatch('app_background');
    }

    // ------------------------------------------------------------------------
    // World state
    // ------------------------------------------------------------------------
    receiveChunk(message) {
      const match = this.match;
      if (!match.chunks || match.chunks.tick !== message.tick || match.chunks.parts.length !== message.count) {
        match.chunks = { tick: message.tick, received: 0, parts: new Array(message.count).fill(null) };
      }
      const chunks = match.chunks;
      if (chunks.parts[message.index] === null) chunks.received++;
      chunks.parts[message.index] = message.data;
      if (chunks.received === message.count) {
        match.chunks = null;
        this.receiveSnapshot(JSON.parse(chunks.parts.join('')));
      }
    }

    receiveSnapshot(message, nowMs = performance.now()) {
      const match = this.match;
      const snapshot = {
        tick: message.tick,
        // The server leaves out numbers and lists that have their default value.
        at: message.elapsedMs || 0,
        cycle: message.cycle || 0,
        tiles: message.tiles || [],
        players: message.players.map((p) => ({
          clearRank: 0, kills: 0, deaths: 0, paintCount: 0, alive: true, respawnAtMs: 0, shieldUntilMs: 0, ...p,
        })),
        jellies: message.jellies,
        bodies: message.bodies,
        rotors: message.rotors,
        pudding: message.pudding,
        hidden: new Set(message.hidden),
      };
      const last = match.snapshots[match.snapshots.length - 1];
      if (last && snapshot.tick <= last.tick) return;
      if (!last) match.speedTier = speedTier(snapshot.cycle);
      snapshot.playersById = byId(snapshot.players);
      snapshot.jelliesById = byId(snapshot.jellies);
      match.snapshots.push(snapshot);
      if (match.snapshots.length > MAX_QUEUED_SNAPSHOTS) match.snapshots.shift();

      const me = snapshot.playersById.get(this.playerId);
      if (me) {
        match.sequence = Math.max(match.sequence, me.lastSequence);
        match.jumpId = Math.max(match.jumpId, me.lastJumpId);
      }

      const wanted = snapshot.at - PLAYBACK_DELAY_MS;
      const error = match.clockOffsetMs === null ? Infinity : wanted - (nowMs + match.clockOffsetMs);
      if (Math.abs(error) > PLAYBACK_RESYNC_MS) match.clockOffsetMs = wanted - nowMs;
      else match.clockOffsetMs += error * 0.1;
    }

    latest() {
      return this.match ? this.match.snapshots[this.match.snapshots.length - 1] || null : null;
    }

    /** The world to draw now, or null before the first snapshot and after the player has left. */
    frame(nowMs) {
      const match = this.match;
      if (!match || match.snapshots.length === 0) return null;
      const at = nowMs + match.clockOffsetMs;
      const queue = match.snapshots;
      while (queue.length > 1 && queue[1].at <= at) queue.shift();
      const from = queue[0];
      const to = queue[1];
      if (!from.playersById.has(this.playerId)) return null;

      let world = from;
      if (to && at > from.at) {
        const seconds = (to.at - from.at) / 1000;
        const t = (at - from.at) / (to.at - from.at);
        world = {
          ...from,
          at,
          players: from.players.map((p) => blendPlayer(p, to.playersById.get(p.id), t, seconds)),
          jellies: from.jellies.map((j) => blendJelly(j, to.jelliesById.get(j.id), t, seconds)),
          bodies: blendMatrices(from.bodies, to.bodies, t),
          rotors: blendMatrices(from.rotors, to.rotors, t),
          pudding: blendTimes(from.pudding, to.pudding, t),
        };
      }
      return {
        mode: match.mode,
        elapsedMs: world.at,
        me: world.players.find((p) => p.id === this.playerId),
        players: world.players,
        jellies: world.jellies,
        bodies: world.bodies,
        rotors: world.rotors,
        pudding: world.pudding,
        hidden: world.hidden,
        tiles: world.tiles,
        cycle: world.cycle,
      };
    }

    /** Match time to the server's wall clock. The bridge compares all of its deadlines with that. */
    wallTime(matchMs) {
      return (this.match.startAtMs || this.serverNow()) + matchMs;
    }

    /** One row per player for the roster, name tags and avatars, best first during a match. */
    rows(frame) {
      const snapshot = frame || this.latest();
      const away = new Map(this.members.map((m) => [m.id, m.away]));
      if (!snapshot) {
        return this.members.map((m) => ({
          id: m.id, name: m.name, disconnected: m.away,
          x: 0, y: 0, z: 0, yaw: 0, scale: 2, scaleLevel: 1, r: 255, g: 255, b: 255, anim: 'idle', score: 0, alive: true,
        }));
      }
      const mode = this.match.mode;
      let players = rank(mode, snapshot.players);
      if (this.standings.length > 0) {
        const places = new Map(this.standings.map((s) => [s.playerId, s.rank]));
        players = players.slice().sort((a, b) => (places.get(a.id) || 99) - (places.get(b.id) || 99));
      }
      return players.map((p) => {
        const [r, g, b] = p.renderedColor;
        const row = {
          id: p.id,
          name: p.name,
          x: p.position[0],
          y: p.position[1],
          z: p.position[2],
          yaw: yawOf(p.rotation),
          scale: p.modelScale,
          scaleLevel: p.level,
          r, g, b,
          anim: MOTIONS[p.motion],
          score: p.score,
          cleared: p.clearRank > 0,
          clearRank: p.clearRank,
          kills: p.kills,
          paintCount: p.paintCount,
          survivalProgress: p.absorbedSinceGrowth,
          // Being eaten is temporary. Only survival eliminates players.
          alive: mode === 'eat_battle' || p.alive,
          // The snapshot with the respawn can come a little after its time, so hold the bear back until then.
          eatenUntilMs: mode === 'eat_battle' && !p.alive
            ? Math.max(this.wallTime(p.respawnAtMs), this.serverNow() + 100) : 0,
          shieldUntilMs: p.shieldUntilMs ? this.wallTime(p.shieldUntilMs) : 0,
          disconnected: !!away.get(p.id),
        };
        if (mode === 'color_paint') Object.assign(row, { assignedR: r, assignedG: g, assignedB: b });
        return row;
      });
    }

    /** Tiles and pickups in the format of RemoteBearRenderer.renderSurvivalArena. */
    survival(frame) {
      return {
        tileSize: 10,
        floorY: 0,
        aliveCount: frame.players.filter((p) => p.alive).length,
        speedTier: speedTier(frame.cycle),
        tiles: frame.tiles.map((t) => ({ id: t.id, x: t.position[0], z: t.position[2], state: t.phase })),
        jellies: frame.jellies.map((j) => {
          const [r, g, b] = SURVIVAL_JELLY_PALETTE[j.visualTemplate % SURVIVAL_JELLY_PALETTE.length];
          const falling = !!j.fallenAtMs;
          return {
            id: j.id,
            x: j.position[0],
            // The arena renderer lets it fall by itself from here.
            y: falling ? SURVIVAL_JELLY_HEIGHT : j.position[1],
            z: j.position[2],
            r, g, b,
            falling,
            fallenAtMs: falling ? this.wallTime(j.fallenAtMs) : 0,
          };
        }),
      };
    }

    /** Bears to paint in the format of the bridge's colorPaint state. */
    colorPaint(frame) {
      return {
        totalJellies: frame.jellies.length,
        scores: rank('color_paint', frame.players).map((p) => ({ playerName: p.name, count: p.paintCount })),
        jellies: frame.jellies.map((j) => {
          // Unpainted bears stay white. Their own tint is not a player's colour.
          const [r, g, b] = j.ownerId && j.tint ? j.tint : [255, 255, 255];
          return {
            id: j.id,
            x: j.position[0],
            y: j.position[1],
            z: j.position[2],
            // The bridge turns walking bears by half a turn when it draws them.
            yaw: yawOf(j.rotation) - Math.PI,
            r, g, b,
            walking: j.walking,
          };
        }),
      };
    }

    // ------------------------------------------------------------------------
    // Events and results
    // ------------------------------------------------------------------------
    ringAt(type, position, extra) {
      this.onMessage({ type, x: position[0], y: position[1], z: position[2], ...extra });
    }

    receiveEvent(event) {
      const match = this.match;
      const snapshot = this.latest();
      const mine = event.playerId === this.playerId;
      const player = snapshot ? snapshot.playersById.get(event.playerId) : null;
      const name = this.nameOf(event.playerId);
      if (mine) this.onSound(event.kind);
      switch (event.kind) {
        case 'JellyAbsorbed':
          if (player && !mine) this.ringAt('jelly_eaten', player.position);
          break;
        case 'SurvivalPickup':
          if (player) this.ringAt('survival_jelly_eaten', player.position);
          if (mine) this.onSound('JellyAbsorbed');
          break;
        case 'JellyPainted': {
          const jelly = snapshot ? snapshot.jellies[event.value] : null;
          if (jelly && player) {
            const [r, g, b] = player.renderedColor;
            this.ringAt('jelly_painted', jelly.position, { r, g, b });
          }
          break;
        }
        case 'PlayerBump':
          if (player) this.ringAt('player_bump', player.position);
          break;
        case 'PlayerCleared':
          this.notify(`🏆 ${name} 님이 ${event.value}등으로 클리어했습니다!`);
          break;
        // The server reports a kill and right after it who was eaten.
        case 'Kill':
          match.lastKiller = { name, kills: event.value };
          break;
        case 'Eaten': {
          const killer = match.lastKiller || { name: '상대방', kills: 1 };
          if (mine) this.onMessage({ type: 'player_eaten_by', killerName: killer.name });
          this.notify(`⚔️ ${killer.name} 님이 ${name} 님을 잡아먹었습니다! (총 ${killer.kills}킬)`);
          break;
        }
        case 'Respawn':
          if (mine) this.notify('🛡️ 부활 완료! 3.5초 보호막이 적용되었습니다.');
          break;
        case 'Eliminated':
          this.notify(`💀 ${name} 님이 Lv.1에서 낙하하여 탈락했습니다!`);
          break;
        case 'SafeReturn':
          if (mine) this.onMessage({ type: 'survival_flash' });
          this.notify(`🪂 ${name} 님이 낙하하여 레벨이 하나 내려간 채 부활했습니다!`);
          break;
        case 'PlatformsRestored': {
          const tier = speedTier(event.value);
          if (tier > match.speedTier) this.notify(`⚡ 비스킷 소멸 속도가 ${tier + 1}단계로 빨라졌습니다!`);
          match.speedTier = tier;
          break;
        }
      }
    }

    receiveResult(message) {
      this.stopJudge();
      this.standings = message.standings;
      this.onMessage({
        type: 'match_result',
        winnerName: message.winnerId ? this.nameOf(message.winnerId) : null,
        standings: message.standings.map((s) => {
          const player = this.latest() ? this.latest().playersById.get(s.playerId) : null;
          return {
            rank: s.rank,
            score: s.score,
            name: player ? player.name : this.nameOf(s.playerId),
            mine: s.playerId === this.playerId,
            metric: player ? this.metricOf(player) : '',
          };
        }),
      });
    }

    metricOf(player) {
      switch (this.match.mode) {
        case 'eat_battle': return `⚔️ ${player.kills}킬`;
        case 'color_paint': return `🎨 ${player.paintCount}마리`;
        case 'survival': return player.alive ? '🍪 생존' : '💀 탈락';
        default: return player.clearRank ? `🏆 ${player.clearRank}등 클리어` : `Lv.${player.level}`;
      }
    }

    // ------------------------------------------------------------------------
    // Messages to the server
    // ------------------------------------------------------------------------
    /** Passes on what the lobby sends. Reports of a locally judged match have no meaning here. */
    act(message) {
      if (message.type === 'ready_vote') this.send({ type: 'ready_vote', ready: message.ready });
      else if (message.type === 'vote_mode') this.send({ type: 'vote_mode', modeId: message.modeId });
    }

    leave() {
      if (this.active) this.send({ type: 'leave' });
    }

    needsLoadedReport() {
      return !!this.match && !this.match.loadedSent;
    }

    sendForMatch(type, fields) {
      this.send({ type, matchId: this.match.id, hostGeneration: this.match.generation, ...fields });
    }

    /** Call when the page can show the match. A judge reports later, once the world exists too. */
    reportLoaded() {
      const { judge } = this.match;
      if (judge && (!judge.loaded || judge.unrouted.size > 0)) return;
      this.match.loadedSent = true;
      this.sendForMatch('world_ready', judge && {
        mapVersion: MAP_VERSION, rulesVersion: judge.rulesVersion, assetsReady: true, routesReady: true,
      });
    }

    /** Call once per frame. jump is true only in the frame in which the button went down. */
    sampleInput(moveX, moveY, jump, nowMs) {
      const match = this.match;
      if (!match || !(match.routeVersion || match.judge) || this.phase !== 'playing' || !this.latest()) return;
      if (jump) match.jumpPending = true;
      const idle = moveX === 0 && moveY === 0 && !match.jumpPending;
      const interval = idle && match.lastInputIdle ? IDLE_INPUT_INTERVAL_MS : INPUT_INTERVAL_MS;
      if (nowMs - match.lastInputAtMs < interval) return;
      match.lastInputAtMs = nowMs;
      match.lastInputIdle = idle;
      match.sequence++;
      const jumpPressed = match.jumpPending;
      match.jumpPending = false;
      if (jumpPressed) match.jumpId++;
      const input = {
        version: 1,
        type: 'player_input',
        matchId: match.id,
        hostGeneration: match.generation,
        routeVersion: match.routeVersion,
        sequence: match.sequence,
        jumpId: match.jumpId,
        jumpPressed,
        moveX: Math.max(-1, Math.min(1, moveX)),
        moveY: Math.max(-1, Math.min(1, moveY)),
      };
      if (match.judge) this.judgeInput({ ...input, senderId: this.playerId });
      else this.send(input);
    }
  }

  root.JellyServerClient = JellyServerClient;
})(typeof window !== 'undefined' ? window : globalThis);
