// One guest per WebSocket. Lobby state outlives a match, input and route state do not.
(() => {
  'use strict';
  const modes = new Set(['classic', 'eat_battle', 'survival', 'color_paint']);
  const uint = n => Number.isSafeInteger(n) && n >= 0;
  const vector = (v, n = 3) => Array.isArray(v) && v.length === n && v.every(Number.isFinite);
  const record = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const matches = (m, msg) => m && m.key.matchId === msg.matchId && m.key.hostGeneration === msg.hostGeneration;
  const encoder = new TextEncoder();

  function validFrame(m, msg, playerId) {
    if (msg.version !== 1 || msg.mode !== m.config.mode || !uint(msg.tick) ||
        !Array.isArray(msg.players) || !msg.players.some(p => p?.id === playerId) ||
        new Set(msg.players.map(p => p?.id)).size !== msg.players.length) return false;
    return msg.players.every(p => m.players.has(p?.id) && vector(p.position) && vector(p.rotation, 4) &&
        vector(p.systemColor) && vector(p.renderedColor) && vector(p.judgedColor) &&
        Number.isFinite(p.modelScale) && Number.isFinite(p.cameraSize)) &&
      Array.isArray(msg.jellies) && msg.jellies.every(j => vector(j?.position) && vector(j.rotation, 4) &&
        (j.tint == null || vector(j.tint))) && Array.isArray(msg.hidden) &&
      record(msg.bodies) && record(msg.rotors) && record(msg.pudding) &&
      (msg.mode !== 'survival' || (Array.isArray(msg.tiles) && msg.tiles.every(t => vector(t?.position))));
  }

  class CppRoom {
    constructor(ui) {
      this.ui = ui;
      this.phase = 'waiting';
      this.playerId = null;
      this.generation = 0;
      this.match = null;
      this.closed = false;
    }

    join(room, nickname) {
      this.room = room;
      this.ui.send({
        type: 'join', room, nickname, clientType: 'game', platform: 'web', hostProtocol: 1,
        mapVersion: 'stage9', canHost: false, canHostWasm: false,
      });
    }

    stopMatch() {
      const m = this.match;
      if (!m) return;
      clearInterval(m.checkAssets);
      clearTimeout(m.startTimer);
      clearTimeout(m.timeout);
      this.match = null;
    }

    close() {
      this.closed = true;
      this.pendingResult = null;
      this.stopMatch();
    }

    send(type, fields = {}) {
      if (this.match && !this.closed) this.ui.send({...fields, type, ...this.match.key});
    }

    fail(reason) {
      if (!this.match) return;
      this.send('world_failed');
      this.stopMatch();
      this.ui.notice(reason);
    }

    control(payload) {
      if (!this.playerId || this.closed) return;
      if (this.phase === 'waiting' && payload.type === 'ready_vote') {
        this.ui.send({type: 'ready_vote', ready: payload.ready === true});
      }
      if (this.phase === 'voting' && payload.type === 'vote_mode' && modes.has(payload.modeId)) {
        this.ui.send({type: 'vote_mode', modeId: payload.modeId});
      }
    }

    assign(msg) {
      const {matchId, hostGeneration, players, config, hostId, hostKind} = msg;
      if ((msg.roomId ?? msg.room) !== this.room || !uint(hostGeneration) ||
          hostGeneration <= this.generation || typeof matchId !== 'string' || !matchId) return;
      this.stopMatch();
      this.pendingResult = null;
      this.generation = hostGeneration;
      const m = this.match = {
        key: {matchId, hostGeneration}, players: new Set(), config, route: 0,
        ready: false, started: false, tick: -1, eventId: 0, earlyEvents: [],
        sequence: 0, jumpId: 0, jumpUntil: 0, nextInput: 0,
      };
      if (Array.isArray(players)) {
        for (const p of players) if (typeof p?.id === 'string' && p.id && typeof p.name === 'string') m.players.add(p.id);
      }
      // Server 7408119 assigns the reserved ID without a hostKind. Never elect a browser here.
      const serverHost = hostId === 'server' && !m.players.has(hostId) &&
        (hostKind === undefined || hostKind === 'internal' || hostKind === 'dedicated');
      const appHost = hostKind === 'app' && hostId !== this.playerId && m.players.has(hostId);
      if (!m.players.has(this.playerId) || m.players.size !== players.length ||
          m.players.size < 2 || m.players.size > 4 || !(serverHost || appHost) ||
          config?.version !== 1 || config.matchId !== matchId || config.mapVersion !== 'stage9' ||
          !modes.has(config.mode) || config.rulesVersion !== config.mode + '-1' ||
          !Number.isFinite(config.fixedSeconds) || config.fixedSeconds <= 0 ||
          !Number.isFinite(config.limitSeconds) || config.limitSeconds <= 0 ||
          msg.worldDeltaVersion || msg.worldCompressionVersion) {
        return this.fail('지원하지 않는 경기 배정입니다.');
      }
      m.names = new Map(players.map(p => [p.id, p.name]));
      this.ui.assigned(msg);
      m.checkAssets = setInterval(() => this.tryReady(), 100);
    }

    tryReady() {
      const m = this.match;
      if (!m || m.ready || !m.route || !this.ui.renderReady()) return;
      clearInterval(m.checkAssets);
      m.ready = true;
      this.send('world_ready', {
        mapVersion: 'stage9', rulesVersion: m.config.rulesVersion, assetsReady: true, routesReady: true,
      });
    }

    start(m, msg) {
      if (!m.ready || m.scheduled || !Number.isFinite(msg.startAtMs) || !Number.isFinite(msg.serverTimeMs)) return;
      m.scheduled = true;
      this.ui.start(msg);
      const delay = Math.max(0, msg.startAtMs - this.ui.serverNow());
      if (delay > 60000) return this.fail('시작 시각을 확인할 수 없습니다.');
      const begin = () => {
        if (m !== this.match || m.ended) return;
        m.started = true;
        this.watch(m);
        if (m.earlyFrame) this.ui.snapshot(m.earlyFrame);
        m.earlyFrame = null;
        for (const event of m.earlyEvents) this.ui.event(event);
        m.earlyEvents.length = 0;
      };
      if (delay > 0) m.startTimer = setTimeout(begin, delay);
      else begin();
    }

    input(axes, jump, stop = false) {
      const m = this.match;
      if (!m?.started || m.ended || m.final || this.phase !== 'playing') return;
      const now = performance.now();
      if (stop) m.jumpUntil = 0;
      else if (jump) m.jumpUntil = now + 300;
      if (m.tick < 0 || (!stop && !m.jumpUntil && now < m.nextInput)) return;
      const jumpPressed = now < m.jumpUntil;
      if (jumpPressed) ++m.jumpId;
      m.jumpUntil = 0;
      // Preserve a 20 ms cadence across render frames without bursts after a stall.
      m.nextInput = now + 20 - (now >= m.nextInput ? (now - m.nextInput) % 20 : 0);
      this.send('player_input', {
        version: 1, routeVersion: m.route, sequence: ++m.sequence,
        moveX: axes.x, moveY: axes.y, jumpPressed, jumpId: m.jumpId,
      });
    }

    background() {
      this.input({x: 0, y: 0}, false, true);
    }

    watch(m) {
      clearTimeout(m.timeout);
      m.timeout = setTimeout(() => {
        if (this.match === m && !m.ended) this.fail('경기 상태 수신 시간이 초과됐습니다.');
      }, 12000);
    }

    acceptState(m, msg) {
      if (m.final || msg.tick < m.tick || (msg.tick === m.tick && !msg.result) ||
          !validFrame(m, msg, this.playerId)) return;
      m.tick = msg.tick;
      if (m.partial && m.partial.tick <= msg.tick) m.partial = null;
      m.final = !!msg.result;
      if (m.started) {
        this.watch(m);
        this.ui.snapshot(msg);
      } else {
        m.earlyFrame = msg;
      }
    }

    chunk(m, msg) {
      const {count, index, tick, data} = msg;
      if (!uint(tick) || tick < m.tick || !uint(count) || count < 1 || count > 96 ||
          !uint(index) || index >= count || !data || typeof data !== 'string' ||
          encoder.encode(data).length > 28000) return;
      if (!m.partial || tick > m.partial.tick) {
        m.partial = {tick, parts: new Array(count), received: 0};
      }
      const pending = m.partial;
      if (pending.tick !== tick || pending.invalid) return;
      if (pending.parts.length !== count || (pending.parts[index] && pending.parts[index] !== data)) {
        pending.invalid = true;
        return;
      }
      if (pending.parts[index]) return;
      pending.parts[index] = data;
      if (++pending.received !== count) return;
      m.partial = null;
      let state;
      try { state = JSON.parse(pending.parts.join('')); } catch { return; }
      if (state?.type === 'world_snapshot' && state.tick === tick && state.matchId === m.key.matchId) {
        this.acceptState(m, {...state, ...m.key, routeVersion: m.route});
      }
    }

    validResult(m, msg) {
      if (msg.version !== 1 || !uint(msg.tick) || msg.tick < m.tick || !Array.isArray(msg.standings)) return false;
      const ids = new Set(msg.standings.map(p => p?.playerId));
      return ids.has(this.playerId) && ids.size === msg.standings.length &&
        msg.standings.every(p => m.players.has(p?.playerId) && uint(p.rank) && p.rank > 0 && Number.isFinite(p.score));
    }

    receive(msg) {
      if (this.closed || !record(msg)) return;
      if (msg.type === 'relay_welcome') return this.ui.rejected('wrong_server');
      if (msg.type === 'error') return this.ui.rejected(msg.code);
      if ((msg.roomId ?? msg.room ?? this.room) !== this.room) return;
      if (msg.type === 'welcome') {
        if (this.playerId || msg.room !== this.room || !msg.playerId) return;
        this.playerId = msg.playerId;
        this.ui.welcome(msg);
      }
      if (!this.playerId) return;
      // A late result belongs to the previous round. Keep the current lobby intact.
      if (msg.type === 'match_result' && matches(this.pendingResult, msg) && this.validResult(this.pendingResult, msg)) {
        const names = this.pendingResult.names;
        this.pendingResult = null;
        this.ui.notice('지난 경기 ' + msg.standings.map(p =>
          p.rank + '위 ' + names.get(p.playerId) + ' ' + p.score + '점').join(' · '));
        return;
      }
      if (['welcome', 'phase_update', 'ready_update', 'vote_update'].includes(msg.type)) {
        if (msg.matchId && !matches(this.match, msg)) return;
        this.phase = msg.phase || this.phase;
        if (this.phase === 'waiting') {
          if (this.match?.started && !this.match.ended) {
            const {key, players, names, tick} = this.match;
            this.pendingResult = {key, players, names, tick};
            this.ui.notice('경기 결과를 수신하지 못했습니다.');
          }
          this.stopMatch();
        }
        this.ui.room(msg);
        return;
      }
      if (msg.type === 'host_assigned') return this.assign(msg);
      const m = this.match;
      if (msg.type === 'match_aborted' && !m && uint(msg.hostGeneration) && msg.hostGeneration > this.generation) {
        this.generation = msg.hostGeneration;
        return this.ui.notice('경기를 시작할 호스트가 없습니다.');
      }
      if (!matches(m, msg) || m.ended) return;
      if (msg.type === 'match_aborted') {
        this.stopMatch();
        this.ui.notice('경기가 취소됐습니다.');
      } else if (msg.type === 'route_commit') {
        if (msg.route !== 'Relay' || msg.playerId !== this.playerId ||
            !uint(msg.routeVersion) || msg.routeVersion <= m.route) return;
        m.route = msg.routeVersion;
        m.partial = m.earlyFrame = null;
        m.earlyEvents.length = 0;
        this.tryReady();
      } else if (msg.type === 'match_start') {
        this.start(m, msg);
      } else if (m.scheduled && msg.type === 'match_result') {
        if (!this.validResult(m, msg)) return;
        m.ended = true;
        clearTimeout(m.startTimer);
        clearTimeout(m.timeout);
        this.ui.result(msg);
      } else if (m.scheduled && msg.routeVersion === m.route) {
        if (msg.type === 'world_snapshot') this.acceptState(m, msg);
        if (msg.type === 'snapshot_chunk') this.chunk(m, msg);
        if (msg.type === 'game_event' && uint(msg.eventId) && msg.eventId > m.eventId) {
          m.eventId = msg.eventId;
          if (m.started) this.ui.event(msg);
          else m.earlyEvents.push(msg);
        }
      }
    }
  }
  globalThis.JellyCppRoom = CppRoom;
})();
