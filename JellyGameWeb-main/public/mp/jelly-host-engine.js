// JellyPang Host-Authoritative Game & Match Engine (Runs on Room Host over Pure Echo/Relay Server)
// Migrated 1:1 from server-side match/mode rules so WebsocketServer stays 100% game-agnostic.
(() => {
  'use strict';

  const SYNC_INTERVAL_MS = 50; // 20Hz authoritative host snapshot & simulation tick
  const MIN_PLAYERS_TO_START = 2;
  const WAIT_COUNTDOWN_MS = 5000;
  const WAIT_FAST_FINISH_MS = 1000;
  const VOTING_DURATION_MS = 10000;
  const VOTING_FAST_FINISH_MS = 1500;
  const ROULETTE_DURATION_MS = 4500;
  const LOADING_MAX_WAIT_MS = 8000;
  const COUNTDOWN_DURATION_MS = 3400;
  const MATCH_DURATION_MS = 150000;
  const SURVIVAL_DURATION_MS = 240000;
  const COLOR_PAINT_DURATION_MS = 90000;
  const ENDED_RESET_DURATION_MS = 5000;

  const EAT_RESPAWN_DURATION_MS = 3000;
  const RESPAWN_SHIELD_DURATION_MS = 3500;

  const TARGET_COLORS = ['Red', 'Green', 'Blue', 'Cyan', 'Magenta', 'Yellow'];

  const SURVIVAL_GRID_COLS = 5;
  const SURVIVAL_GRID_ROWS = 5;
  const SURVIVAL_TILE_SIZE = 10.0;
  const SURVIVAL_TILE_GAP = 0.35;
  const SURVIVAL_FLOOR_Y = 0.0;
  const SURVIVAL_GONE_MS = 3000;
  const SURVIVAL_SCALES = [2.0, 3.1, 4.2, 5.3, 6.4];
  const SURVIVAL_JELLIES_PER_LEVEL = 2;
  const SURVIVAL_JELLY_PALETTE = [
    [248, 113, 113],
    [96, 165, 250],
    [52, 211, 153],
    [251, 191, 36],
    [192, 132, 252],
    [45, 212, 191],
  ];

  const PAINT_PLAYER_PALETTE = [
    [239, 68, 68],   // Red
    [59, 130, 246],  // Blue
    [16, 185, 129],  // Emerald
    [250, 204, 21],  // Yellow
    [168, 85, 247],  // Purple
    [6, 182, 212],   // Cyan
    [249, 115, 22],  // Orange
    [236, 72, 153],  // Pink
    [132, 204, 22],  // Lime
    [99, 102, 241],  // Indigo
    [251, 113, 133], // Coral
    [20, 184, 166],  // Teal
  ];

  const GAME_MODES = [
    {
      id: 'classic',
      index: 1,
      name: '모드 1 · 클래식 젤리팡',
      shortName: '클래식',
      description: '젤리를 먹어 목표 색과 크기를 맞추고 저울 위에서 가장 먼저 클리어하세요!',
      icon: '🧸',
      accentColor: '#ff9a3c',
    },
    {
      id: 'eat_battle',
      index: 2,
      name: '모드 2 · 젤리곰 잡아먹기',
      shortName: '잡아먹기 배틀',
      description: '젤리들을 먹어 몸집을 키우고 나보다 작은 다른 플레이어를 잡아먹으세요!',
      icon: '⚔️',
      accentColor: '#f43f5e',
    },
    {
      id: 'survival',
      index: 3,
      name: '모드 3 · 비스킷 서바이벌',
      shortName: '비스킷 서바이벌',
      description: '사라지는 비스킷 발판 위에서 살아남으세요! Lv.1 낙하 시 즉시 탈락, 최후의 1인이 우승합니다.',
      icon: '🍪',
      accentColor: '#f59e0b',
    },
    {
      id: 'color_paint',
      index: 4,
      name: '모드 4 · 젤리 색채우기',
      shortName: '젤리 색채우기',
      description: '맵의 흰색 곰돌이 젤리에 닿아 내 고유 색으로 칠하세요! 시간 종료 시 가장 많이 칠한 플레이어가 우승합니다.',
      icon: '🎨',
      accentColor: '#a855f7',
    },
  ];

  function clamp(v, min, max) {
    return v < min ? min : (v > max ? max : v);
  }

  function round2(v) {
    return Math.round(v * 100) / 100;
  }

  // Continuous 2D closest approach between two moving points over t in [0, 1] (prevents high-speed tunneling)
  function closestMovingApproach2D(ax0, az0, ax1, az1, bx0, bz0, bx1, bz1) {
    const rx = ax0 - bx0;
    const rz = az0 - bz0;
    const vx = (ax1 - ax0) - (bx1 - bx0);
    const vz = (az1 - az0) - (bz1 - bz0);
    const vv = vx * vx + vz * vz;
    let t = 1;
    if (vv > 1e-8) {
      t = clamp(-(rx * vx + rz * vz) / vv, 0, 1);
    }
    const dx = rx + vx * t;
    const dz = rz + vz * t;
    return { distSq: dx * dx + dz * dz, dx, dz, t };
  }

  function findMode(modeId) {
    return GAME_MODES.find((m) => m.id === modeId) || null;
  }

  function requiredMajority(gamePlayerCount) {
    return gamePlayerCount < 2 ? 2 : Math.floor(gamePlayerCount / 2) + 1;
  }

  function randomTargetColor() {
    return TARGET_COLORS[Math.floor(Math.random() * TARGET_COLORS.length)];
  }

  function randomTargetScaleLevel() {
    return Math.random() < 0.5 ? 4 : 5;
  }

  function shuffleInPlace(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function computeSurvivalPattern(cycle) {
    if (cycle < 2) return { speedTier: 0, safeMs: 5000, blinkMs: 1600, dropCount: 6 };
    if (cycle < 4) return { speedTier: 1, safeMs: 3800, blinkMs: 1350, dropCount: 8 };
    if (cycle < 6) return { speedTier: 2, safeMs: 2800, blinkMs: 1100, dropCount: 10 };
    if (cycle < 8) return { speedTier: 3, safeMs: 2000, blinkMs: 900, dropCount: 12 };
    return { speedTier: 4, safeMs: 1400, blinkMs: 750, dropCount: 14 };
  }

  // ============================================================================
  // Shared NavMesh & Map Spawn Cache (loaded once from /content/play.json)
  // ============================================================================
  const NAV_CELL_SIZE = 8.0;
  const navCache = {
    loaded: false,
    loadingPromise: null,
    navTris: [],
    navGrid: new Map(), // "cx,cz" -> NavTri[]
    spawns: [], // Array<{ x, y, z }>
  };

  function trySampleNavMesh(x, z, refY, maxStepY) {
    if (!navCache.loaded || navCache.navTris.length === 0) return null;
    const cx = Math.floor(x / NAV_CELL_SIZE);
    const cz = Math.floor(z / NAV_CELL_SIZE);
    const bucket = navCache.navGrid.get(`${cx},${cz}`);
    if (!bucket || bucket.length === 0) return null;

    let bestY = null;
    let bestDy = Infinity;

    for (let i = 0; i < bucket.length; i++) {
      const t = bucket[i];
      const v0x = t.cx - t.ax;
      const v0z = t.cz - t.az;
      const v1x = t.bx - t.ax;
      const v1z = t.bz - t.az;
      const v2x = x - t.ax;
      const v2z = z - t.az;

      const dot00 = v0x * v0x + v0z * v0z;
      const dot01 = v0x * v1x + v0z * v1z;
      const dot02 = v0x * v2x + v0z * v2z;
      const dot11 = v1x * v1x + v1z * v1z;
      const dot12 = v1x * v2x + v1z * v2z;

      const denom = dot00 * dot11 - dot01 * dot01;
      if (Math.abs(denom) < 1e-6) continue;

      const inv = 1.0 / denom;
      const u = (dot11 * dot02 - dot01 * dot12) * inv;
      const v = (dot00 * dot12 - dot01 * dot02) * inv;
      if (u >= -0.01 && v >= -0.01 && (u + v) <= 1.01) {
        const y = (1 - u - v) * t.ay + v * t.by + u * t.cy;
        const dy = Math.abs(y - refY);
        if (dy <= maxStepY && dy < bestDy) {
          bestDy = dy;
          bestY = y;
        }
      }
    }

    return bestY;
  }

  function ensurePlayMapLoaded() {
    if (navCache.loaded) return Promise.resolve();
    if (navCache.loadingPromise) return navCache.loadingPromise;

    navCache.loadingPromise = (async () => {
      try {
        const res = await fetch('/content/play.json');
        if (!res.ok) throw new Error('play.json fetch failed');
        const play = await res.json();

        const nav = play?.map?.navigation;
        const verts = [];
        if (nav && Array.isArray(nav.vertices) && Array.isArray(nav.indices)) {
          for (const v of nav.vertices) {
            if (Array.isArray(v) && v.length >= 3) {
              verts.push([v[0], v[1], -v[2]]); // Unity -> WebGL Z flip
            } else if (v && typeof v.x === 'number') {
              verts.push([v.x, v.y, -v.z]);
            }
          }

          const idx = nav.indices;
          for (let i = 0; i + 2 < idx.length; i += 3) {
            const a = verts[idx[i]];
            const b = verts[idx[i + 1]];
            const c = verts[idx[i + 2]];
            if (!a || !b || !c) continue;
            const tri = {
              ax: a[0], ay: a[1], az: a[2],
              bx: b[0], by: b[1], bz: b[2],
              cx: c[0], cy: c[1], cz: c[2],
              centerX: (a[0] + b[0] + c[0]) / 3,
              centerY: (a[1] + b[1] + c[1]) / 3,
              centerZ: (a[2] + b[2] + c[2]) / 3,
            };
            navCache.navTris.push(tri);

            const minCx = Math.floor(Math.min(tri.ax, tri.bx, tri.cx) / NAV_CELL_SIZE);
            const maxCx = Math.floor(Math.max(tri.ax, tri.bx, tri.cx) / NAV_CELL_SIZE);
            const minCz = Math.floor(Math.min(tri.az, tri.bz, tri.cz) / NAV_CELL_SIZE);
            const maxCz = Math.floor(Math.max(tri.az, tri.bz, tri.cz) / NAV_CELL_SIZE);
            for (let gx = minCx; gx <= maxCx; gx++) {
              for (let gz = minCz; gz <= maxCz; gz++) {
                const key = `${gx},${gz}`;
                let bucket = navCache.navGrid.get(key);
                if (!bucket) {
                  bucket = [];
                  navCache.navGrid.set(key, bucket);
                }
                bucket.push(tri);
              }
            }
          }
        }

        navCache.loaded = true;

        const spawns = [];
        const jellies = Array.isArray(play?.jellies) ? play.jellies : [];
        for (const j of jellies) {
          const p = j?.position;
          if (!p) continue;
          const x = Array.isArray(p) ? p[0] : p.x;
          const rawY = Array.isArray(p) ? p[1] : p.y;
          const z = Array.isArray(p) ? -p[2] : -p.z;
          const isLowerGround = rawY >= -31.5 && rawY <= -27.0;
          const isUpperPlaza = rawY >= -9.5 && rawY <= -5.0;
          if (!isLowerGround && !isUpperPlaza) continue;
          const navY = trySampleNavMesh(x, z, rawY - 1.35, 3.5);
          if (navY !== null) {
            spawns.push({ x, y: navY, z });
          }
        }

        if (spawns.length < 44 && navCache.navTris.length > 0) {
          const step = Math.max(1, Math.floor(navCache.navTris.length / 260));
          for (let i = 0; i < navCache.navTris.length && spawns.length < 44; i += step) {
            const t = navCache.navTris[i];
            const isLower = t.centerY >= -31.5 && t.centerY <= -27.0;
            const isUpper = t.centerY >= -9.5 && t.centerY <= -5.5;
            if (!isLower && !isUpper) continue;

            let tooClose = false;
            for (const s of spawns) {
              const dx = s.x - t.centerX;
              const dz = s.z - t.centerZ;
              if (dx * dx + dz * dz < 81.0) {
                tooClose = true;
                break;
              }
            }
            if (!tooClose) {
              spawns.push({ x: t.centerX, y: t.centerY, z: t.centerZ });
            }
          }
        }

        if (spawns.length === 0) {
          for (let gx = -3; gx <= 3; gx++) {
            for (let gz = -3; gz <= 3; gz++) {
              spawns.push({ x: -104.8 + gx * 8, y: -18.4, z: -52.7 + gz * 8 });
            }
          }
        }

        navCache.spawns = spawns;
      } catch (_) {
        navCache.loaded = true;
        if (navCache.spawns.length === 0) {
          for (let gx = -3; gx <= 3; gx++) {
            for (let gz = -3; gz <= 3; gz++) {
              navCache.spawns.push({ x: -104.8 + gx * 8, y: -18.4, z: -52.7 + gz * 8 });
            }
          }
        }
      }
    })();

    return navCache.loadingPromise;
  }

  function pickNearbyNavTarget(curX, curY, curZ, homeX, homeZ) {
    for (let attempt = 0; attempt < 16; attempt++) {
      const distHome = Math.hypot(curX - homeX, curZ - homeZ);
      let tx, tz;
      if (distHome > 22.0) {
        const ang = Math.random() * Math.PI * 2;
        const r = 3.0 + Math.random() * 8.0;
        tx = homeX + Math.cos(ang) * r;
        tz = homeZ + Math.sin(ang) * r;
      } else {
        const ang = Math.random() * Math.PI * 2;
        const r = 4.5 + Math.random() * 11.0;
        tx = curX + Math.cos(ang) * r;
        tz = curZ + Math.sin(ang) * r;
      }
      const ty = trySampleNavMesh(tx, tz, curY, 4.0);
      if (ty !== null) return { x: tx, z: tz };
    }
    return { x: homeX, z: homeZ };
  }

  // ============================================================================
  // Host Engine Class
  // ============================================================================
  class JellyHostEngine {
    constructor(options) {
      this.nowFn = options.now || (() => Date.now());
      this.sendRelay = options.sendRelay;
      this.onLocalMessage = options.onLocalMessage;
      this.sendRoomMeta = options.sendRoomMeta;
      this.sendQaLog = options.sendQaLog || null;
      this.exportWorldJellies = options.exportWorldJellies || null;
      this.consumeWorldJelly = options.consumeWorldJelly || null;

      this.active = false;
      this.tickTimer = null;
      this.tickWorker = null;
      this.tickWorkerUrl = null;
      this.lastTickMs = 0;
      this.lastWallTickMs = 0;
      this.monoClockMs = 0;
      this.myId = null;
      this.roomId = '';
      this.roomLabel = '';
      this.lastMetaJson = '';

      this.players = new Map(); // id -> playerRecord
      this.room = this._createFreshRoomState();

      void ensurePlayMapLoaded();
    }

    static get MODES() {
      return GAME_MODES;
    }

    _logQa(eventName, data) {
      if (!this.sendQaLog) return;
      try {
        this.sendQaLog(eventName, data);
      } catch (_) { /* ignore */ }
    }

    _now() {
      return Math.round(this.nowFn());
    }

    _monoNow() {
      const raw = (typeof performance !== 'undefined' && typeof performance.now === 'function')
        ? performance.now()
        : Date.now();
      return raw + this.monoClockMs;
    }

    _createFreshRoomState() {
      return {
        phase: 'waiting', // waiting | voting | roulette | loading | countdown | playing | ended
        phaseEndsAtMs: null,
        matchStartedAtMs: null,
        matchEndsAtMs: null,
        selectedModeId: null,
        readyPlayers: new Set(),
        loadedPlayers: new Set(),
        loadingToken: 0,
        votes: new Map(), // playerId -> modeId
        rouletteTickets: [],
        winningTicketIndex: null,
        targetColor: randomTargetColor(),
        targetScaleLevel: randomTargetScaleLevel(),
        worldMatchId: null,
        worldSeed: null,
        clearedCount: 0,
        winnerId: null,
        winnerName: null,
        survival: null,
        colorPaint: null,
        bumpCooldowns: new Map(),
        disconnectedByToken: new Map(),
        survivalPendingEndAtMs: null,
      };
    }

    _createPlayerRecord(id, name, sessionToken = null) {
      return {
        id,
        name: name || `젤리-${String(id).slice(0, 4)}`,
        sessionToken: sessionToken || null,
        x: 0,
        y: 0,
        z: 0,
        prevX: 0,
        prevZ: 0,
        hasPrevPos: false,
        yaw: 0,
        scale: 2.0,
        scaleLevel: 1,
        r: 255,
        g: 255,
        b: 255,
        anim: 'idle',
        score: 0,
        cleared: false,
        clearRank: 0,
        kills: 0,
        deaths: 0,
        eatenUntilMs: 0,
        shieldUntilMs: 0,
        votedModeId: null,
        isReady: false,
        isLoaded: false,
        alive: true,
        disconnected: false,
        disconnectedAtMs: 0,
        disconnectedAtPos: null,
        justRejoined: false,
        survivalJelliesEaten: 0,
        lastFallHandledAtMs: 0,
        lastStateAtMs: 0,
        isBackground: false,
        survivalAirSinceMs: 0,
        survivalHostFallActive: false,
        survivalHostVy: 0,
        hostBumpVx: 0,
        hostBumpVz: 0,
        hostBumpVy: 0,
        hostBumpDecay: 7.2,
        hostBumpBaseY: 0,
        hostBumpFloorOffset: 0,
        hostBumpInAir: false,
        paintCount: 0,
        assignedR: null,
        assignedG: null,
        assignedB: null,
      };
    }

    // --------------------------------------------------------------------------
    // Lifecycle: Start Fresh / Take Over (Host Migration) / Stop
    // --------------------------------------------------------------------------
    startFresh({ roomId, roomLabel, myId, peers }) {
      this.stop();
      this.active = true;
      this.myId = myId;
      this.roomId = roomId;
      this.roomLabel = roomLabel || `#${roomId} 무대`;
      this.lastMetaJson = '';
      this.players.clear();
      this.room = this._createFreshRoomState();

      for (const peer of peers || []) {
        if (peer.clientType === 'game') {
          this.players.set(peer.id, this._createPlayerRecord(peer.id, peer.nickname, peer.sessionToken));
        }
      }

      this._syncRoomMeta(true);
      this._emitToOne(myId, this._buildWelcomePayload(myId));
      this._startTickLoop();
    }

    takeOver({ roomId, roomLabel, myId, peers, cachedState, departedHostId }) {
      this.stop();
      this.active = true;
      this.myId = myId;
      this.roomId = roomId;
      this.roomLabel = roomLabel || `#${roomId} 무대`;
      this.lastMetaJson = '';
      this.players.clear();

      const nowMs = this._now();
      const cs = cachedState || {};
      this.room = this._createFreshRoomState();
      this.room.phase = cs.phase || 'waiting';
      this.room.phaseEndsAtMs = typeof cs.phaseEndsAtMs === 'number' ? cs.phaseEndsAtMs : null;
      this.room.matchStartedAtMs = typeof cs.matchStartedAtMs === 'number' ? cs.matchStartedAtMs : null;
      this.room.matchEndsAtMs = typeof cs.matchEndsAtMs === 'number' ? cs.matchEndsAtMs : null;
      this.room.selectedModeId = cs.selectedModeId || null;
      this.room.targetColor = cs.targetColor || this.room.targetColor;
      this.room.targetScaleLevel = cs.targetScaleLevel || this.room.targetScaleLevel;
      this.room.worldMatchId = typeof cs.worldMatchId === 'number' ? cs.worldMatchId : null;
      this.room.worldSeed = typeof cs.worldSeed === 'number' ? cs.worldSeed : null;
      this.room.loadingToken = typeof cs.loadingToken === 'number' ? cs.loadingToken : 0;
      this.room.rouletteTickets = Array.isArray(cs.rouletteTickets) ? cs.rouletteTickets.slice() : [];
      this.room.winningTicketIndex = typeof cs.winningTicketIndex === 'number' ? cs.winningTicketIndex : null;
      this.room.winnerName = cs.winnerName || null;

      const cachedById = new Map();
      for (const cp of Array.isArray(cs.players) ? cs.players : []) {
        cachedById.set(cp.id, cp);
      }

      const activeGamePeers = (peers || []).filter((p) => p.clientType === 'game');
      for (const peer of activeGamePeers) {
        const cp = cachedById.get(peer.id);
        const rec = this._createPlayerRecord(peer.id, peer.nickname, peer.sessionToken || cp?.sessionToken || null);
        if (cp) {
          rec.x = cp.x || 0;
          rec.y = cp.y || 0;
          rec.z = cp.z || 0;
          rec.yaw = cp.yaw || 0;
          rec.scale = cp.scale || 2.0;
          rec.scaleLevel = cp.scaleLevel || 1;
          rec.r = typeof cp.r === 'number' ? cp.r : 255;
          rec.g = typeof cp.g === 'number' ? cp.g : 255;
          rec.b = typeof cp.b === 'number' ? cp.b : 255;
          rec.anim = cp.anim || 'idle';
          rec.score = cp.score || 0;
          rec.cleared = !!cp.cleared;
          rec.clearRank = cp.clearRank || 0;
          rec.kills = cp.kills || 0;
          rec.deaths = cp.deaths || 0;
          rec.eatenUntilMs = cp.eatenUntilMs || 0;
          rec.shieldUntilMs = cp.shieldUntilMs || 0;
          rec.votedModeId = cp.votedModeId || null;
          rec.isReady = !!cp.isReady;
          rec.isLoaded = !!cp.isLoaded;
          rec.alive = cp.alive !== false;
          rec.disconnected = !!cp.disconnected;
          rec.survivalJelliesEaten = cp.survivalProgress || 0;
          rec.paintCount = cp.paintCount || 0;
          rec.assignedR = typeof cp.assignedR === 'number' ? cp.assignedR : null;
          rec.assignedG = typeof cp.assignedG === 'number' ? cp.assignedG : null;
          rec.assignedB = typeof cp.assignedB === 'number' ? cp.assignedB : null;
          if (rec.clearRank > this.room.clearedCount) this.room.clearedCount = rec.clearRank;
        }
        if (rec.isReady) this.room.readyPlayers.add(rec.id);
        if (rec.isLoaded) this.room.loadedPlayers.add(rec.id);
        if (rec.votedModeId) this.room.votes.set(rec.id, rec.votedModeId);
        this.players.set(rec.id, rec);
      }

      if (this.room.phase === 'loading' && this.room.selectedModeId === 'color_paint') {
        void ensurePlayMapLoaded();
      }

      // Reconstruct Mode 3 survival state from cached snapshot
      if (this.room.phase === 'playing' && this.room.selectedModeId === 'survival' && cs.survival) {
        const sv = cs.survival;
        const cycle = sv.cycle || 0;
        const pat = computeSurvivalPattern(cycle);
        const tiles = (Array.isArray(sv.tiles) ? sv.tiles : []).map((t) => ({
          id: t.id,
          col: t.col,
          row: t.row,
          x: t.x,
          z: t.z,
          state: t.state || 'normal',
          stateChangedAtMs: t.stateChangedAtMs || nowMs,
          stateEndsAtMs: t.stateEndsAtMs || 0,
        }));
        const jellies = (Array.isArray(sv.jellies) ? sv.jellies : []).map((j) => ({
          id: j.id,
          tileId: j.tileId,
          x: j.x,
          y: j.y,
          z: j.z,
          r: j.r,
          g: j.g,
          b: j.b,
          falling: !!j.falling,
          fallenAtMs: j.fallenAtMs || 0,
        }));
        const waveInProgress = tiles.some((t) => t.state !== 'normal');
        this.room.survival = {
          cycle,
          speedTier: pat.speedTier,
          safeIntervalMs: pat.safeMs,
          blinkDurationMs: pat.blinkMs,
          nextWaveAtMs: waveInProgress ? nowMs + pat.safeMs : nowMs + 2000,
          waveInProgress,
          tiles,
          jellies,
        };
      }

      // Reconstruct Mode 4 color_paint state from cached snapshot
      if (this.room.phase === 'playing' && this.room.selectedModeId === 'color_paint' && cs.colorPaint) {
        const cp = cs.colorPaint;
        const jellies = (Array.isArray(cp.jellies) ? cp.jellies : []).map((j, idx) => {
          const hasAi = (idx % 2 === 0) || (idx % 5 === 1);
          return {
            id: j.id,
            ownerId: j.ownerId || null,
            x: j.x,
            y: j.y,
            z: j.z,
            homeX: j.x,
            homeZ: j.z,
            targetX: j.x,
            targetZ: j.z,
            yaw: j.yaw || 0,
            speed: 3.4 + Math.random() * 2.2,
            hasAi,
            walking: !!j.walking,
            waitUntilMs: nowMs + 200 + Math.floor(Math.random() * 1200),
            r: j.r,
            g: j.g,
            b: j.b,
          };
        });
        this.room.colorPaint = { jellies };
      }

      // Preserve already-disconnected players from snapshot during an active match
      if (this.room.phase === 'playing') {
        for (const cp of Array.isArray(cs.players) ? cs.players : []) {
          if (cp.disconnected && !this.players.has(cp.id)) {
            const ghost = this._createPlayerRecord(cp.id, cp.name, cp.sessionToken || null);
            Object.assign(ghost, {
              x: cp.x || 0, y: cp.y || 0, z: cp.z || 0, yaw: cp.yaw || 0,
              scale: cp.scale || 2.0, scaleLevel: cp.scaleLevel || 1,
              r: typeof cp.r === 'number' ? cp.r : 255,
              g: typeof cp.g === 'number' ? cp.g : 255,
              b: typeof cp.b === 'number' ? cp.b : 255,
              anim: 'idle', score: cp.score || 0, cleared: !!cp.cleared, clearRank: cp.clearRank || 0,
              kills: cp.kills || 0, deaths: cp.deaths || 0,
              alive: cp.alive !== false, disconnected: true, disconnectedAtMs: nowMs,
              isBackground: true, survivalJelliesEaten: cp.survivalProgress || 0,
              paintCount: cp.paintCount || 0,
              assignedR: typeof cp.assignedR === 'number' ? cp.assignedR : null,
              assignedG: typeof cp.assignedG === 'number' ? cp.assignedG : null,
              assignedB: typeof cp.assignedB === 'number' ? cp.assignedB : null,
            });
            this.players.set(ghost.id, ghost);
          }
        }
      }

      // Evaluate departure rollback caused by the previous host leaving
      if (departedHostId) {
        const prevHostCache = cachedById.get(departedHostId);
        if (this.room.phase === 'playing' && prevHostCache && prevHostCache.sessionToken) {
          const ghost = this._createPlayerRecord(prevHostCache.id, prevHostCache.name, prevHostCache.sessionToken);
          Object.assign(ghost, {
            x: prevHostCache.x || 0, y: prevHostCache.y || 0, z: prevHostCache.z || 0, yaw: prevHostCache.yaw || 0,
            scale: prevHostCache.scale || 2.0, scaleLevel: prevHostCache.scaleLevel || 1,
            r: typeof prevHostCache.r === 'number' ? prevHostCache.r : 255,
            g: typeof prevHostCache.g === 'number' ? prevHostCache.g : 255,
            b: typeof prevHostCache.b === 'number' ? prevHostCache.b : 255,
            anim: 'idle', score: prevHostCache.score || 0, cleared: !!prevHostCache.cleared, clearRank: prevHostCache.clearRank || 0,
            kills: prevHostCache.kills || 0, deaths: prevHostCache.deaths || 0,
            alive: prevHostCache.alive !== false, disconnected: true, disconnectedAtMs: nowMs,
            isBackground: true, survivalJelliesEaten: prevHostCache.survivalProgress || 0,
            paintCount: prevHostCache.paintCount || 0,
            assignedR: typeof prevHostCache.assignedR === 'number' ? prevHostCache.assignedR : null,
            assignedG: typeof prevHostCache.assignedG === 'number' ? prevHostCache.assignedG : null,
            assignedB: typeof prevHostCache.assignedB === 'number' ? prevHostCache.assignedB : null,
          });
          this.players.set(ghost.id, ghost);
          ghost.disconnectedAtPos = { x: round2(ghost.x), y: round2(ghost.y), z: round2(ghost.z) };
          this.room.disconnectedByToken.set(prevHostCache.sessionToken, ghost);
          this._logQa('player_disconnected', {
            playerId: ghost.id,
            playerName: ghost.name,
            phase: this.room.phase,
            mode: this.room.selectedModeId,
            reason: 'host_left',
            pos: ghost.disconnectedAtPos,
            scale: round2(ghost.scale),
            scaleLevel: ghost.scaleLevel,
            score: ghost.score,
            alive: ghost.alive,
          });
        } else if (prevHostCache) {
          this._logQa('player_disconnected', {
            playerId: prevHostCache.id,
            playerName: prevHostCache.name,
            phase: this.room.phase,
            mode: this.room.selectedModeId,
            reason: 'host_left',
            pos: { x: round2(prevHostCache.x || 0), y: round2(prevHostCache.y || 0), z: round2(prevHostCache.z || 0) },
            scale: round2(prevHostCache.scale || 2),
            scaleLevel: prevHostCache.scaleLevel || 1,
            score: prevHostCache.score || 0,
            alive: prevHostCache.alive !== false,
          });
        }
        const wasReady = !!(prevHostCache && prevHostCache.isReady);
        const hadVoted = !!(prevHostCache && prevHostCache.votedModeId);
        this._evaluateDepartureRollback(departedHostId, prevHostCache?.name || '이전 방장', wasReady, hadVoted, nowMs);
      }

      this._syncRoomMeta(true);
      this._emitToAll(this._buildPhasePayload(nowMs, null));
      this._emitToAll(this._buildSnapshotPayload(nowMs), { dropIfBusy: true });
      this._startTickLoop();
    }

    stop() {
      this.active = false;
      this.lastTickMs = 0;
      this.lastWallTickMs = 0;
      this.monoClockMs = 0;
      if (this.tickTimer) {
        clearInterval(this.tickTimer);
        this.tickTimer = null;
      }
      if (this.tickWorker) {
        try { this.tickWorker.terminate(); } catch (_) { /* ignore */ }
        this.tickWorker = null;
      }
      if (this.tickWorkerUrl) {
        try { URL.revokeObjectURL(this.tickWorkerUrl); } catch (_) { /* ignore */ }
        this.tickWorkerUrl = null;
      }
      this.players.clear();
      this.lastMetaJson = '';
    }

    _startTickLoop() {
      if (this.tickTimer) {
        clearInterval(this.tickTimer);
        this.tickTimer = null;
      }
      if (this.tickWorker) {
        try { this.tickWorker.terminate(); } catch (_) { /* ignore */ }
        this.tickWorker = null;
      }
      if (this.tickWorkerUrl) {
        try { URL.revokeObjectURL(this.tickWorkerUrl); } catch (_) { /* ignore */ }
        this.tickWorkerUrl = null;
      }
      this.lastTickMs = this._monoNow();
      this.lastWallTickMs = this._now();

      // Use a Web Worker timer when available so background host tabs keep ticking at 20Hz
      if (typeof Worker === 'function' && typeof Blob === 'function' && typeof URL === 'function' && typeof URL.createObjectURL === 'function') {
        try {
          const blob = new Blob([`setInterval(() => postMessage(0), ${SYNC_INTERVAL_MS});`], { type: 'application/javascript' });
          const url = URL.createObjectURL(blob);
          const worker = new Worker(url);
          worker.onmessage = () => {
            if (!this.active) return;
            this._tick();
          };
          worker.onerror = () => {
            if (this.tickWorker === worker) {
              try { worker.terminate(); } catch (_) { /* ignore */ }
              this.tickWorker = null;
            }
            if (this.active && !this.tickTimer) {
              this.tickTimer = setInterval(() => {
                if (!this.active) return;
                this._tick();
              }, SYNC_INTERVAL_MS);
            }
          };
          this.tickWorker = worker;
          this.tickWorkerUrl = url;
          return;
        } catch (_) {
          // Fall back to standard setInterval below
        }
      }

      this.tickTimer = setInterval(() => {
        if (!this.active) return;
        this._tick();
      }, SYNC_INTERVAL_MS);
    }

    // --------------------------------------------------------------------------
    // Relay Emission Helpers
    // --------------------------------------------------------------------------
    _emitToAll(payload, opts = {}) {
      if (!this.active) return;
      if (this.onLocalMessage) this.onLocalMessage(payload);
      if (this.sendRelay) {
        this.sendRelay('others', payload, {
          includeChat: !!opts.includeChat,
          dropIfBusy: !!opts.dropIfBusy,
        });
      }
    }

    _emitToOthers(payload, opts = {}) {
      if (!this.active || !this.sendRelay) return;
      this.sendRelay('others', payload, {
        includeChat: !!opts.includeChat,
        dropIfBusy: !!opts.dropIfBusy,
      });
    }

    _emitToOne(targetId, payload) {
      if (!this.active) return;
      if (targetId === this.myId) {
        if (this.onLocalMessage) this.onLocalMessage(payload);
      } else if (this.sendRelay) {
        this.sendRelay(targetId, payload, { includeChat: false, dropIfBusy: false });
      }
    }

    _syncRoomMeta(force = false) {
      if (!this.active || !this.sendRoomMeta) return;
      const mode = findMode(this.room.selectedModeId);
      const locked = this.room.phase !== 'waiting';
      const meta = {
        phase: this.room.phase,
        selectedModeId: this.room.selectedModeId,
        selectedModeName: mode ? mode.shortName : null,
      };
      const serialized = JSON.stringify({ locked, meta });
      if (!force && serialized === this.lastMetaJson) return;
      this.lastMetaJson = serialized;
      this.sendRoomMeta(locked, meta);
    }

    // --------------------------------------------------------------------------
    // Peer Join / Leave Events from Pure Echo Server
    // --------------------------------------------------------------------------
    onPeerJoined(peer) {
      if (!this.active || !peer || peer.clientType !== 'game') return;
      const nowMs = this._now();
      let rejoined = false;

      // Find existing disconnected player matching sessionToken (either still standing in this.players or in disconnectedByToken)
      let saved = null;
      let oldIdToRemove = null;
      if (this.room.phase === 'playing' && peer.sessionToken) {
        for (const [pid, existing] of this.players.entries()) {
          if (existing.disconnected && existing.sessionToken === peer.sessionToken) {
            saved = existing;
            oldIdToRemove = pid;
            break;
          }
        }
        if (!saved && this.room.disconnectedByToken.has(peer.sessionToken)) {
          saved = this.room.disconnectedByToken.get(peer.sessionToken);
        }
      }

      if (saved) {
        if (oldIdToRemove && oldIdToRemove !== peer.id) {
          this.players.delete(oldIdToRemove);
        }
        this.room.disconnectedByToken.delete(peer.sessionToken);

        const oldPlayerId = oldIdToRemove || saved.id;
        const rec = this._createPlayerRecord(peer.id, peer.nickname || saved.name, peer.sessionToken);
        rec.x = typeof saved.x === 'number' ? saved.x : 0;
        rec.y = typeof saved.y === 'number' ? saved.y : 0;
        rec.z = typeof saved.z === 'number' ? saved.z : 0;
        rec.prevX = rec.x;
        rec.prevZ = rec.z;
        rec.hasPrevPos = true;
        rec.yaw = typeof saved.yaw === 'number' ? saved.yaw : 0;
        rec.scale = typeof saved.scale === 'number' ? saved.scale : 2.0;
        rec.scaleLevel = typeof saved.scaleLevel === 'number' ? saved.scaleLevel : 1;
        rec.r = typeof saved.r === 'number' ? saved.r : 255;
        rec.g = typeof saved.g === 'number' ? saved.g : 255;
        rec.b = typeof saved.b === 'number' ? saved.b : 255;
        rec.score = saved.score || 0;
        rec.cleared = !!saved.cleared;
        rec.clearRank = saved.clearRank || 0;
        rec.kills = saved.kills || 0;
        rec.deaths = saved.deaths || 0;
        rec.eatenUntilMs = saved.eatenUntilMs > nowMs ? saved.eatenUntilMs : 0;
        rec.shieldUntilMs = this.room.selectedModeId === 'eat_battle'
          ? Math.max(saved.shieldUntilMs || 0, nowMs + 2500)
          : (saved.shieldUntilMs || 0);
        rec.alive = saved.alive !== false;
        rec.disconnected = false;
        rec.disconnectedAtMs = 0;
        rec.justRejoined = true;
        rec.survivalJelliesEaten = saved.survivalJelliesEaten || saved.survivalProgress || 0;
        rec.paintCount = saved.paintCount || 0;
        rec.assignedR = typeof saved.assignedR === 'number' ? saved.assignedR : null;
        rec.assignedG = typeof saved.assignedG === 'number' ? saved.assignedG : null;
        rec.assignedB = typeof saved.assignedB === 'number' ? saved.assignedB : null;
        rec.lastStateAtMs = nowMs;

        // Mode 3: cancel reconnect-grace end timer and place on a safe tile ONLY if saved tile is gone
        if (this.room.selectedModeId === 'survival') {
          this.room.survivalPendingEndAtMs = null;
          if (rec.alive && this.room.survival) {
            const sv = this.room.survival;
            const halfTile = SURVIVAL_TILE_SIZE * 0.5 + 0.55;
            const onSafe = sv.tiles.some(
              (t) => t.state !== 'gone' && Math.abs(rec.x - t.x) <= halfTile && Math.abs(rec.z - t.z) <= halfTile
            );
            if (!onSafe || rec.y < -2) {
              const normalTiles = sv.tiles.filter((t) => t.state === 'normal');
              const pool = normalTiles.length > 0 ? normalTiles : sv.tiles.filter((t) => t.state !== 'gone');
              const pick = pool.length > 0 ? pool[Math.floor(Math.random() * pool.length)] : { x: 0, z: 0 };
              rec.x = pick.x;
              rec.y = SURVIVAL_FLOOR_Y + 2.0;
              rec.z = pick.z;
            }
          }
        }

        // Mode 4: transfer painted jelly ownership from old clientId to rejoined clientId
        if (this.room.selectedModeId === 'color_paint' && this.room.colorPaint && oldPlayerId) {
          let count = 0;
          for (const j of this.room.colorPaint.jellies) {
            if (j.ownerId === oldPlayerId) {
              j.ownerId = peer.id;
            }
            if (j.ownerId === peer.id) count++;
          }
          rec.paintCount = count;
          rec.score = count * 100;
        }

        this.players.set(peer.id, rec);
        rejoined = true;
        const dcPos = saved.disconnectedAtPos || { x: round2(saved.x || 0), y: round2(saved.y || 0), z: round2(saved.z || 0) };
        const rjPos = { x: round2(rec.x), y: round2(rec.y), z: round2(rec.z) };
        const movedDist = round2(Math.hypot(rjPos.x - dcPos.x, rjPos.z - dcPos.z));
        const awaySec = saved.disconnectedAtMs ? round2(Math.max(0, (nowMs - saved.disconnectedAtMs) / 1000)) : 0;
        this._logQa('player_rejoined', {
          oldPlayerId,
          newPlayerId: peer.id,
          playerName: rec.name,
          mode: this.room.selectedModeId,
          disconnectPos: dcPos,
          rejoinPos: rjPos,
          movedWhileDisconnected: movedDist,
          scale: round2(rec.scale),
          scaleLevel: rec.scaleLevel,
          score: rec.score,
          alive: rec.alive,
          awaySeconds: awaySec,
        });
        this._emitToAll(
          {
            type: 'system',
            serverTimeMs: nowMs,
            content: `🔄 ${rec.name} 님이 원래 위치에서 경기에 재접속했습니다!`,
          },
          { includeChat: true }
        );
      } else if (!this.players.has(peer.id)) {
        this.players.set(peer.id, this._createPlayerRecord(peer.id, peer.nickname, peer.sessionToken));
      } else {
        const existing = this.players.get(peer.id);
        if (peer.sessionToken && !existing.sessionToken) existing.sessionToken = peer.sessionToken;
        rejoined = !!existing.justRejoined;
      }

      // If waiting countdown is running and new join breaks majority, cancel countdown
      if (this.room.phase === 'waiting' && this.room.phaseEndsAtMs !== null) {
        const req = requiredMajority(this.players.size);
        if (this.room.readyPlayers.size < req) {
          this.room.phaseEndsAtMs = null;
          this._emitToAll(
            this._buildPhasePayload(nowMs, `⏸️ 새 플레이어 입장(${this.players.size}명)으로 과반수(${req}명)가 미달되어 카운트다운이 취소되었습니다.`)
          );
        }
      }

      // Send full state sync to the newly joined (or rejoined) peer
      this._emitToOne(peer.id, this._buildWelcomePayload(peer.id, rejoined));
      if (rejoined) {
        this._emitToAll(this._buildSnapshotPayload(nowMs), { dropIfBusy: false });
      }
    }

    onPeerLeft(peerId, peerName, clientType) {
      if (!this.active || clientType !== 'game') return;
      const nowMs = this._now();
      const leaving = this.players.get(peerId);
      const wasReady = !!(leaving && (leaving.isReady || this.room.readyPlayers.has(peerId)));
      const hadVoted = !!(leaving && (leaving.votedModeId || this.room.votes.has(peerId)));
      const displayName = leaving?.name || peerName || '플레이어';

      // During an active match, keep the player's bear standing in place waiting for reconnect!
      if (leaving) {
        const leavePos = { x: round2(leaving.x), y: round2(leaving.y), z: round2(leaving.z) };
        this._logQa('player_disconnected', {
          playerId: peerId,
          playerName: displayName,
          phase: this.room.phase,
          mode: this.room.selectedModeId,
          reason: 'peer_left',
          pos: leavePos,
          scale: round2(leaving.scale),
          scaleLevel: leaving.scaleLevel,
          score: leaving.score,
          alive: leaving.alive,
        });
      }

      if (this.room.phase === 'playing' && leaving && leaving.sessionToken) {
        leaving.disconnected = true;
        leaving.disconnectedAtMs = nowMs;
        leaving.disconnectedAtPos = { x: round2(leaving.x), y: round2(leaving.y), z: round2(leaving.z) };
        leaving.isBackground = true;
        leaving.anim = 'idle';
        this.room.disconnectedByToken.set(leaving.sessionToken, leaving);

        this._emitToAll({
          type: 'system',
          serverTimeMs: nowMs,
          content: `🔌 ${displayName} 님의 연결이 끊겼습니다. (그 자리에 대기 · 재접속 가능)`,
        });
      } else {
        this.players.delete(peerId);
        this._emitToAll({
          type: 'player_left',
          playerId: peerId,
          serverTimeMs: nowMs,
          content: `👋 ${displayName} 님이 퇴장했습니다.`,
        });
      }

      this.room.readyPlayers.delete(peerId);
      this.room.loadedPlayers.delete(peerId);
      this.room.votes.delete(peerId);

      this._evaluateDepartureRollback(peerId, displayName, wasReady, hadVoted, nowMs);
      this._syncRoomMeta();
    }

    _evaluateDepartureRollback(_departedId, departedName, wasReady, hadVoted, nowMs) {
      const remaining = this.players.size;
      if (remaining === 0) {
        this._resetRoomToWaiting();
        return;
      }

      if (this.room.phase === 'waiting') {
        const req = requiredMajority(remaining);
        if (this.room.phaseEndsAtMs !== null) {
          if (remaining < MIN_PLAYERS_TO_START || wasReady || this.room.readyPlayers.size < req) {
            this.room.phaseEndsAtMs = null;
            this.room.readyPlayers.clear();
            for (const p of this.players.values()) p.isReady = false;
            this._emitToAll(
              this._buildPhasePayload(nowMs, `↩️ ${departedName} 님이 퇴장하여 시작 준비 단계로 되돌아갔습니다.`)
            );
          }
        } else {
          if (remaining < MIN_PLAYERS_TO_START) {
            this.room.readyPlayers.clear();
            for (const p of this.players.values()) p.isReady = false;
          }
          if (wasReady || remaining < MIN_PLAYERS_TO_START) {
            this._emitToAll(this._buildReadyPayload(nowMs, null));
          }
        }
      } else if (
        this.room.phase === 'voting' ||
        this.room.phase === 'roulette' ||
        this.room.phase === 'loading' ||
        this.room.phase === 'countdown'
      ) {
        if (remaining < MIN_PLAYERS_TO_START || wasReady || hadVoted) {
          this._resetRoomToWaiting();
          this._emitToAll(
            this._buildPhasePayload(nowMs, `↩️ 진행 도중 ${departedName} 님이 퇴장하여 시작 준비 단계로 되돌아갔습니다.`)
          );
        } else if (this.room.phase === 'loading' && this._areAllActivePlayersLoaded()) {
          this._transitionToCountdown(nowMs);
          const mode = findMode(this.room.selectedModeId);
          this._emitToAll(
            this._buildPhasePayload(nowMs, `⏱️ 모든 플레이어 로딩 완료! [${mode ? mode.name : this.room.selectedModeId}] 곧 시작합니다!`)
          );
        }
      } else if (this.room.phase === 'playing' && this.room.selectedModeId === 'survival') {
        const connectedSurvivors = Array.from(this.players.values()).filter((p) => p.alive && !p.disconnected);
        const disconnectedSurvivors = Array.from(this.players.values()).filter((p) => p.alive && p.disconnected);
        if (connectedSurvivors.length <= 1) {
          if (connectedSurvivors.length === 1 && disconnectedSurvivors.length > 0) {
            // Allow 10s reconnect grace window before declaring sole connected survivor winner
            if (this.room.survivalPendingEndAtMs === null) {
              this.room.survivalPendingEndAtMs = nowMs + 10000;
              this._emitToAll({
                type: 'system',
                serverTimeMs: nowMs,
                content: `⏳ ${departedName} 님 연결 끊김 — 10초 내 재접속하지 않으면 우승 처리됩니다.`,
              });
            }
          } else {
            const winner = connectedSurvivors[0] || null;
            this.room.phase = 'ended';
            this.room.phaseEndsAtMs = nowMs + ENDED_RESET_DURATION_MS;
            this.room.survivalPendingEndAtMs = null;
            this.room.winnerId = winner ? winner.id : null;
            this.room.winnerName = winner ? winner.name : null;
            this._emitToAll(
              this._buildPhasePayload(
                nowMs,
                winner ? `🏆 최후의 생존자 ${winner.name} 님이 우승했습니다!` : '🏁 모든 플레이어가 퇴장하여 라운드가 종료되었습니다!'
              ),
              { includeChat: true }
            );
          }
        }
      }
    }

    // --------------------------------------------------------------------------
    // Incoming Client Messages Relayed to Host
    // --------------------------------------------------------------------------
    handleClientMessage(senderId, senderName, payload) {
      if (!this.active || !payload || typeof payload.type !== 'string') return;
      const nowMs = this._now();

      if (payload.type === 'request_sync') {
        if (!this.players.has(senderId)) {
          this.onPeerJoined({
            id: senderId,
            nickname: senderName,
            clientType: 'game',
            sessionToken: payload.sessionToken || null,
          });
          return;
        }
        const existing = this.players.get(senderId);
        this._emitToOne(senderId, this._buildWelcomePayload(senderId, !!existing.justRejoined));
        return;
      }

      if (!this.players.has(senderId)) {
        this.players.set(senderId, this._createPlayerRecord(senderId, senderName, payload.sessionToken || null));
      }
      const p = this.players.get(senderId);
      if (senderName && !p.name) p.name = senderName;

      switch (payload.type) {
        case 'state':
          if (p.disconnected) return;
          p.justRejoined = false;
          this._handleState(p, payload, nowMs);
          break;

        case 'ready_vote':
          this._handleReadyVote(p, payload.ready !== false, nowMs);
          break;

        case 'vote_mode':
          this._handleVoteMode(p, payload.modeId, nowMs);
          break;

        case 'client_loaded':
          this._handleClientLoaded(p, payload, nowMs);
          break;

        case 'jelly_eat':
          this._handleJellyEat(senderId, payload, nowMs);
          break;

        case 'world_jelly_eat':
          this._handleWorldJellyEat(senderId, payload.jellyId, nowMs);
          break;

        case 'bump_contact':
          if (p.disconnected) return;
          this._handleBumpContact(p, payload, nowMs);
          break;

        case 'cleared':
          this._handleCleared(p, payload, nowMs);
          break;

        case 'restart':
          this._handleRestart(p, nowMs);
          break;

        case 'survival_fall':
          this._handleSurvivalFall(p, nowMs);
          break;

        case 'survival_eat_jelly':
          this._handleSurvivalEatJelly(p, payload.jellyId, nowMs);
          break;
      }
    }

    _handleState(p, payload, nowMs) {
      if (typeof payload.bg === 'boolean') {
        p.isBackground = payload.bg;
      }

      if (this.room.phase === 'playing' && this.room.selectedModeId === 'eat_battle' && p.eatenUntilMs > nowMs) {
        return;
      }

      const isSurvivalPlaying = this.room.phase === 'playing' && this.room.selectedModeId === 'survival';
      const isColorPaintPlaying = this.room.phase === 'playing' && this.room.selectedModeId === 'color_paint';

      if (isSurvivalPlaying && !p.alive) return;

      const anim = (payload.anim === 'idle' || payload.anim === 'move' || payload.anim === 'jump' || payload.anim === 'fail')
        ? payload.anim
        : 'idle';

      if (isSurvivalPlaying) {
        const sinceStart = this.room.matchStartedAtMs ? (nowMs - this.room.matchStartedAtMs) : 0;
        const isBg = payload.bg === true;
        const bgPhysics = payload.bgPhysics === true;
        p.isBackground = isBg;
        if (isBg && !bgPhysics) {
          // Background tab's rAF physics is paused; do not let stale y=0 overwrite host-simulated fall
          return;
        }
        if (sinceStart < 2500 && Number(payload.y) < -14) return;
        p.lastStateAtMs = nowMs;
        const nextY = clamp(Number(payload.y) || 0, -120, 200);
        p.x = clamp(Number(payload.x) || 0, -500, 500);
        if (!p.survivalHostFallActive || nextY <= p.y + 1.0) {
          p.y = nextY;
        }
        p.z = clamp(Number(payload.z) || 0, -500, 500);
        if (!p.hasPrevPos) {
          p.prevX = p.x;
          p.prevZ = p.z;
          p.hasPrevPos = true;
        }
        p.yaw = Number(payload.yaw) || 0;
        p.anim = p.survivalHostFallActive ? 'jump' : anim;
        p.r = clamp(Math.round(Number(payload.r) || 255), 0, 255);
        p.g = clamp(Math.round(Number(payload.g) || 255), 0, 255);
        p.b = clamp(Math.round(Number(payload.b) || 255), 0, 255);
        return;
      }

      if (isColorPaintPlaying) {
        p.x = clamp(Number(payload.x) || 0, -500, 500);
        p.y = clamp(Number(payload.y) || 0, -120, 200);
        p.z = clamp(Number(payload.z) || 0, -500, 500);
        if (!p.hasPrevPos) {
          p.prevX = p.x;
          p.prevZ = p.z;
          p.hasPrevPos = true;
        }
        p.yaw = Number(payload.yaw) || 0;
        p.anim = anim;
        p.scale = 2.0;
        p.scaleLevel = 1;
        if (p.assignedR !== null && p.assignedG !== null && p.assignedB !== null) {
          p.r = p.assignedR;
          p.g = p.assignedG;
          p.b = p.assignedB;
        }
        p.score = p.paintCount * 100;
        return;
      }

      p.x = clamp(Number(payload.x) || 0, -500, 500);
      p.y = clamp(Number(payload.y) || 0, -120, 200);
      p.z = clamp(Number(payload.z) || 0, -500, 500);
      if (!p.hasPrevPos) {
        p.prevX = p.x;
        p.prevZ = p.z;
        p.hasPrevPos = true;
      }
      p.yaw = Number(payload.yaw) || 0;
      p.anim = anim;
      p.scale = clamp(Number(payload.scale) || 2.0, 1, 30);
      p.scaleLevel = clamp(Math.round(Number(payload.scaleLevel) || 1), 1, 5);
      p.r = clamp(Math.round(Number(payload.r) || 255), 0, 255);
      p.g = clamp(Math.round(Number(payload.g) || 255), 0, 255);
      p.b = clamp(Math.round(Number(payload.b) || 255), 0, 255);
      p.score = Math.max(p.kills * 500, Math.max(0, Math.round(Number(payload.score) || 0)));
    }

    _handleReadyVote(p, ready, nowMs) {
      if (this.room.phase !== 'waiting') {
        this._emitToOne(p.id, { type: 'error', serverTimeMs: nowMs, content: '대기실 상태에서만 시작 준비를 누를 수 있습니다.' });
        return;
      }
      if (this.players.size < MIN_PLAYERS_TO_START) {
        this._emitToOne(p.id, { type: 'error', serverTimeMs: nowMs, content: '최소 2명 이상 모여야 시작할 수 있습니다.' });
        return;
      }

      if (ready) {
        this.room.readyPlayers.add(p.id);
        p.isReady = true;
      } else {
        this.room.readyPlayers.delete(p.id);
        p.isReady = false;
      }

      const req = requiredMajority(this.players.size);
      const allReady = this.players.size >= MIN_PLAYERS_TO_START && this.room.readyPlayers.size >= this.players.size;
      let notice = null;
      if (allReady) {
        const fastEndsAt = nowMs + WAIT_FAST_FINISH_MS;
        if (this.room.phaseEndsAtMs === null || this.room.phaseEndsAtMs > fastEndsAt) {
          this.room.phaseEndsAtMs = fastEndsAt;
          notice = `⚡ 전원(${this.room.readyPlayers.size}/${this.players.size}명) 준비 완료! 잠시 후 모드 투표를 시작합니다!`;
        }
      } else if (this.room.readyPlayers.size >= req) {
        if (this.room.phaseEndsAtMs === null) {
          this.room.phaseEndsAtMs = nowMs + WAIT_COUNTDOWN_MS;
          notice = `🔥 과반수(${this.room.readyPlayers.size}/${this.players.size}명)가 동의했습니다! 5초 후 모드 투표를 시작합니다!`;
        }
      } else if (this.room.phaseEndsAtMs !== null) {
        this.room.phaseEndsAtMs = null;
        notice = '⏸️ 과반수 동의가 취소되어 시작 카운트다운이 중단되었습니다.';
      }

      this._emitToAll(this._buildReadyPayload(nowMs, notice));
    }

    _handleVoteMode(p, modeId, nowMs) {
      if (this.room.phase !== 'voting') {
        this._emitToOne(p.id, { type: 'error', serverTimeMs: nowMs, content: '현재는 모드 투표 단계가 아닙니다.' });
        return;
      }
      const mode = findMode(modeId);
      if (!mode) {
        this._emitToOne(p.id, { type: 'error', serverTimeMs: nowMs, content: '지원하지 않는 게임 모드입니다.' });
        return;
      }

      this.room.votes.set(p.id, mode.id);
      p.votedModeId = mode.id;

      // Fast finish if every player in the room has voted
      if (this.players.size > 0 && this.room.votes.size >= this.players.size && this.room.phaseEndsAtMs !== null) {
        const fastEnd = nowMs + VOTING_FAST_FINISH_MS;
        if (this.room.phaseEndsAtMs > fastEnd) {
          this.room.phaseEndsAtMs = fastEnd;
        }
      }

      const counts = this._buildVoteCounts();
      const playerVotes = {};
      for (const [uid, mid] of this.room.votes.entries()) playerVotes[uid] = mid;

      this._emitToAll({
        type: 'vote_update',
        serverTimeMs: nowMs,
        phase: this.room.phase,
        phaseEndsAtMs: this.room.phaseEndsAtMs,
        votes: counts,
        playerVotes,
        content: `🗳️ ${p.name} 님이 [${mode.shortName}]에 투표했습니다.`,
      });
    }

    _handleJellyEat(senderId, payload, nowMs) {
      const msg = {
        type: 'jelly_eaten',
        serverTimeMs: nowMs,
        playerId: senderId,
        x: round2(Number(payload.x) || 0),
        y: round2(Number(payload.y) || 0),
        z: round2(Number(payload.z) || 0),
      };
      // Broadcast to everyone except the eater
      if (senderId === this.myId) {
        this._emitToOthers(msg);
      } else {
        if (this.onLocalMessage) this.onLocalMessage(msg);
        for (const pid of this.players.keys()) {
          if (pid !== senderId && pid !== this.myId) {
            this._emitToOne(pid, msg);
          }
        }
      }
    }

    _handleWorldJellyEat(senderId, rawJellyId, nowMs) {
      if (this.room.phase !== 'playing') return;
      if (this.room.selectedModeId !== 'classic' && this.room.selectedModeId !== 'eat_battle') return;
      const jellyId = Number(rawJellyId);
      if (!Number.isInteger(jellyId) || jellyId < 0) return;
      if (!this.consumeWorldJelly) return;
      const res = this.consumeWorldJelly(jellyId);
      if (!res) return;
      this._emitToAll({
        type: 'world_jelly_consumed',
        room: this.roomId,
        serverTimeMs: nowMs,
        jellyId: res.id,
        eaterId: senderId,
        jellyType: res.type,
        x: round2(res.x),
        y: round2(res.y),
        z: round2(res.z),
      });
    }

    notifyHostJellyConsumed(jellyId, jellyType, pos) {
      if (!this.active || this.room.phase !== 'playing') return;
      if (this.room.selectedModeId !== 'classic' && this.room.selectedModeId !== 'eat_battle') return;
      this._emitToOthers({
        type: 'world_jelly_consumed',
        room: this.roomId,
        serverTimeMs: this._now(),
        jellyId,
        eaterId: this.myId,
        jellyType,
        x: round2(pos?.x || 0),
        y: round2(pos?.y || 0),
        z: round2(pos?.z || 0),
      });
    }

    _handleCleared(p, payload, nowMs) {
      if (this.room.phase !== 'playing' || p.cleared) return;
      this.room.clearedCount++;
      p.cleared = true;
      p.clearRank = this.room.clearedCount;
      const stars = clamp(Math.round(Number(payload.stars) || 2), 1, 3);
      const timeSec = Math.max(0, Math.round(Number(payload.clearTime) || 0));

      this._emitToAll(
        {
          type: 'player_cleared',
          serverTimeMs: nowMs,
          playerId: p.id,
          senderId: p.id,
          sender: p.name,
          room: this.roomId,
          rank: p.clearRank,
          stars,
          content: `🏆 ${p.name} 님이 ${p.clearRank}등으로 클리어했습니다! (${timeSec}초)`,
        },
        { includeChat: true }
      );
    }

    _handleRestart(p, nowMs) {
      p.cleared = false;
      p.clearRank = 0;
      p.score = 0;
      p.scale = 2.0;
      p.scaleLevel = 1;
      p.r = 255;
      p.g = 255;
      p.b = 255;

      this._emitToOne(p.id, {
        type: 'room_goal',
        serverTimeMs: nowMs,
        room: this.roomId,
        serverLabel: this.roomLabel,
        targetColor: this.room.targetColor,
        targetScaleLevel: this.room.targetScaleLevel,
      });
    }

    _handleSurvivalFall(p, nowMs) {
      if (this.room.phase !== 'playing' || this.room.selectedModeId !== 'survival' || !this.room.survival) return;
      if (!p.alive) return;
      const sinceStart = this.room.matchStartedAtMs ? (nowMs - this.room.matchStartedAtMs) : 0;
      if (sinceStart < 2200) return;
      const monoMs = this._monoNow();
      if (p.lastFallHandledAtMs > 0 && monoMs >= p.lastFallHandledAtMs && (monoMs - p.lastFallHandledAtMs) < 1500) return;
      p.lastFallHandledAtMs = monoMs;

      const evts = this._applySurvivalFall(p, nowMs);
      for (const e of evts) this._emitToAll(e);
    }

    _handleSurvivalEatJelly(p, jellyId, nowMs) {
      if (!jellyId) return;
      if (this.room.phase !== 'playing' || this.room.selectedModeId !== 'survival' || !this.room.survival) return;
      if (!p.alive) return;

      const evt = this._tryConsumeSurvivalJelly(p, jellyId, nowMs);
      if (evt) this._emitToAll(evt);
    }

    // --------------------------------------------------------------------------
    // 20Hz Authoritative Host Simulation Loop
    // --------------------------------------------------------------------------
    _tick() {
      const nowMs = this._now();
      let monoMs = this._monoNow();
      let dtMs = this.lastTickMs > 0 ? (monoMs - this.lastTickMs) : 50;
      // Support deterministic synchronous tests that advance now() without real wall sleep
      if (dtMs < 2 && this.lastWallTickMs > 0) {
        const wallStep = nowMs - this.lastWallTickMs;
        if (wallStep >= 5 && wallStep <= 250) {
          this.monoClockMs += wallStep;
          monoMs = this._monoNow();
          dtMs = wallStep;
        }
      }
      const dt = clamp(dtMs / 1000, 0.001, 0.25);
      this.lastTickMs = monoMs;
      this.lastWallTickMs = nowMs;

      if (this.players.size === 0) {
        if (this.room.phase !== 'waiting' || this.room.phaseEndsAtMs !== null) {
          this._resetRoomToWaiting();
          this._syncRoomMeta();
        }
        return;
      }

      if (this.room.phase === 'waiting' && this.room.phaseEndsAtMs !== null) {
        const req = requiredMajority(this.players.size);
        if (this.players.size < MIN_PLAYERS_TO_START || this.room.readyPlayers.size < req) {
          this.room.phaseEndsAtMs = null;
          this._emitToAll(this._buildPhasePayload(nowMs, '⏸️ 인원/과반수 조건이 충족되지 않아 시작 카운트다운이 취소되었습니다.'));
        } else if (nowMs >= this.room.phaseEndsAtMs) {
          this._transitionToVoting(nowMs);
          this._emitToAll(this._buildPhasePayload(nowMs, '🗳️ 게임 모드를 클릭해서 투표해 주세요!'));
        }
      } else if (this.room.phase === 'voting' && this.room.phaseEndsAtMs !== null && nowMs >= this.room.phaseEndsAtMs) {
        this._transitionToRoulette(nowMs);
        this._emitToAll(this._buildPhasePayload(nowMs, '🎰 투표권 중에서 게임 모드를 추첨합니다!'));
      } else if (this.room.phase === 'roulette' && this.room.phaseEndsAtMs !== null && nowMs >= this.room.phaseEndsAtMs) {
        this._transitionToLoading(nowMs);
        const mode = findMode(this.room.selectedModeId);
        this._emitToAll(
          this._buildPhasePayload(nowMs, `⏳ [${mode ? mode.name : this.room.selectedModeId}] 선택 완료! 플레이어 월드 로딩을 확인합니다...`)
        );
      } else if (this.room.phase === 'loading') {
        if (this._areAllActivePlayersLoaded()) {
          this._transitionToCountdown(nowMs);
          const mode = findMode(this.room.selectedModeId);
          this._emitToAll(
            this._buildPhasePayload(nowMs, `⏱️ 모든 플레이어 로딩 완료! [${mode ? mode.name : this.room.selectedModeId}] 곧 시작합니다!`)
          );
        } else if (this.room.phaseEndsAtMs !== null && nowMs >= this.room.phaseEndsAtMs) {
          this._transitionToCountdown(nowMs);
          const mode = findMode(this.room.selectedModeId);
          this._emitToAll(
            this._buildPhasePayload(nowMs, `⏱️ [${mode ? mode.name : this.room.selectedModeId}] 곧 시작합니다!`)
          );
        }
      } else if (this.room.phase === 'countdown' && this.room.phaseEndsAtMs !== null && nowMs >= this.room.phaseEndsAtMs) {
        this._transitionToPlaying(nowMs);
        const mode = findMode(this.room.selectedModeId);
        this._emitToAll(this._buildPhasePayload(nowMs, `🚀 [${mode ? mode.name : this.room.selectedModeId}] 게임 시작!`), { includeChat: true });
      } else if (this.room.phase === 'playing') {
        if (this.room.selectedModeId === 'eat_battle' && this.players.size >= 2) {
          const eatEvts = this._processEatBattleCollisions(nowMs);
          for (const e of eatEvts) this._emitToAll(e, { includeChat: true });
        } else if (this.room.selectedModeId === 'survival') {
          const svEvts = this._processSurvivalTick(nowMs, dt);
          for (const e of svEvts) this._emitToAll(e);
        } else if (this.room.selectedModeId === 'color_paint') {
          const cpEvts = this._processColorPaintTick(nowMs);
          for (const e of cpEvts) this._emitToAll(e);
        }

        // Authoritative cartoon jelly player-to-player bounce across all modes (skips Mode 2 edible pairs)
        if (this.room.phase === 'playing' && this.players.size >= 2) {
          const bumpEvts = this._processPlayerBumpCollisions(nowMs);
          for (const be of bumpEvts) this._emitToAll(be);
        }

        // Simulate bounce physics directly for disconnected players standing in the world
        if (this.room.phase === 'playing') {
          this._stepDisconnectedPlayerBumps(dt);
          for (const p of this.players.values()) {
            p.prevX = p.x;
            p.prevZ = p.z;
            p.hasPrevPos = true;
          }
        }

        // Check survival 10s reconnect-grace timeout
        if (
          this.room.phase === 'playing' &&
          this.room.selectedModeId === 'survival' &&
          this.room.survivalPendingEndAtMs !== null &&
          nowMs >= this.room.survivalPendingEndAtMs
        ) {
          this.room.survivalPendingEndAtMs = null;
          const connectedAlive = Array.from(this.players.values()).filter((p) => p.alive && !p.disconnected);
          if (connectedAlive.length <= 1) {
            const winner = connectedAlive[0] || null;
            this.room.phase = 'ended';
            this.room.phaseEndsAtMs = nowMs + ENDED_RESET_DURATION_MS;
            this.room.winnerId = winner ? winner.id : null;
            this.room.winnerName = winner ? winner.name : null;
            this._emitToAll(
              this._buildPhasePayload(
                nowMs,
                winner ? `🏆 최후의 생존자 ${winner.name} 님이 우승했습니다!` : '🏁 라운드가 종료되었습니다!'
              ),
              { includeChat: true }
            );
          }
        }

        // Check match time-up
        if (this.room.phase === 'playing' && this.room.matchEndsAtMs !== null && nowMs >= this.room.matchEndsAtMs) {
          this._finishMatchByTimeout(nowMs);
        }
      } else if (this.room.phase === 'ended' && this.room.phaseEndsAtMs !== null && nowMs >= this.room.phaseEndsAtMs) {
        this._resetRoomToWaiting();
        this._emitToAll(this._buildPhasePayload(nowMs, '🎪 대기실로 돌아왔습니다. 다음 라운드를 준비하세요!'));
      }

      this._syncRoomMeta();
      this._emitToAll(this._buildSnapshotPayload(nowMs), { dropIfBusy: true });
    }

    // --------------------------------------------------------------------------
    // Phase Transitions
    // --------------------------------------------------------------------------
    _resetRoomToWaiting() {
      this.room.phase = 'waiting';
      this.room.phaseEndsAtMs = null;
      this.room.matchStartedAtMs = null;
      this.room.matchEndsAtMs = null;
      this.room.selectedModeId = null;
      this.room.readyPlayers.clear();
      this.room.loadedPlayers.clear();
      this.room.loadingToken = 0;
      this.room.votes.clear();
      this.room.rouletteTickets = [];
      this.room.winningTicketIndex = null;
      this.room.targetColor = randomTargetColor();
      this.room.targetScaleLevel = randomTargetScaleLevel();
      this.room.worldMatchId = null;
      this.room.worldSeed = null;
      this.room.clearedCount = 0;
      this.room.winnerId = null;
      this.room.winnerName = null;
      this.room.survival = null;
      this.room.colorPaint = null;
      this.room.survivalPendingEndAtMs = null;
      if (this.room.bumpCooldowns) this.room.bumpCooldowns.clear();
      if (this.room.disconnectedByToken) this.room.disconnectedByToken.clear();

      for (const [pid, p] of Array.from(this.players.entries())) {
        if (p.disconnected) {
          this.players.delete(pid);
          continue;
        }
        p.isReady = false;
        p.isLoaded = false;
        p.votedModeId = null;
        p.cleared = false;
        p.clearRank = 0;
        p.kills = 0;
        p.deaths = 0;
        p.eatenUntilMs = 0;
        p.shieldUntilMs = 0;
        p.alive = true;
        p.disconnected = false;
        p.justRejoined = false;
        p.survivalJelliesEaten = 0;
        p.paintCount = 0;
        p.assignedR = null;
        p.assignedG = null;
        p.assignedB = null;
        p.score = 0;
        p.scale = 2.0;
        p.scaleLevel = 1;
      }
    }

    _transitionToVoting(nowMs) {
      this.room.phase = 'voting';
      this.room.phaseEndsAtMs = nowMs + VOTING_DURATION_MS;
      this.room.votes.clear();
      this.room.rouletteTickets = [];
      this.room.winningTicketIndex = null;
      this.room.selectedModeId = null;
      for (const p of this.players.values()) p.votedModeId = null;
    }

    _transitionToRoulette(nowMs) {
      const tickets = [];
      for (const p of this.players.values()) {
        const mid = this.room.votes.get(p.id);
        const mode = mid ? findMode(mid) : null;
        if (mode) {
          tickets.push({
            playerId: p.id,
            playerName: p.name,
            modeId: mode.id,
            modeName: mode.shortName,
            icon: mode.icon,
            accentColor: mode.accentColor,
          });
        }
      }
      if (tickets.length === 0) {
        for (const mode of GAME_MODES) {
          tickets.push({
            playerId: 'system',
            playerName: '기본 추첨',
            modeId: mode.id,
            modeName: mode.shortName,
            icon: mode.icon,
            accentColor: mode.accentColor,
          });
        }
      }

      const winIdx = Math.floor(Math.random() * tickets.length);
      this.room.rouletteTickets = tickets;
      this.room.winningTicketIndex = winIdx;
      this.room.selectedModeId = tickets[winIdx].modeId;
      this.room.phase = 'roulette';
      this.room.phaseEndsAtMs = nowMs + ROULETTE_DURATION_MS;
    }

    _areAllActivePlayersLoaded() {
      if (this.room.selectedModeId === 'color_paint' && !navCache.loaded) {
        void ensurePlayMapLoaded();
        return false;
      }
      let activeCount = 0;
      for (const p of this.players.values()) {
        if (p.disconnected) continue;
        activeCount++;
        if (!this.room.loadedPlayers.has(p.id)) return false;
      }
      return activeCount > 0;
    }

    _handleClientLoaded(p, payload, nowMs) {
      if (this.room.phase !== 'loading') return;
      if (
        payload &&
        typeof payload.loadingToken === 'number' &&
        this.room.loadingToken > 0 &&
        payload.loadingToken !== this.room.loadingToken
      ) {
        return;
      }
      const already = this.room.loadedPlayers.has(p.id);
      this.room.loadedPlayers.add(p.id);
      p.isLoaded = true;

      if (this._areAllActivePlayersLoaded()) {
        this._transitionToCountdown(nowMs);
        const mode = findMode(this.room.selectedModeId);
        this._emitToAll(
          this._buildPhasePayload(nowMs, `⏱️ 모든 플레이어 로딩 완료! [${mode ? mode.name : this.room.selectedModeId}] 곧 시작합니다!`)
        );
      } else if (!already) {
        this._emitToAll(this._buildPhasePayload(nowMs, null));
      }
    }

    _transitionToLoading(nowMs) {
      this.room.phase = 'loading';
      this.room.loadingToken = nowMs;
      this.room.phaseEndsAtMs = nowMs + LOADING_MAX_WAIT_MS;
      this.room.loadedPlayers.clear();
      for (const p of this.players.values()) {
        p.isLoaded = false;
      }

      // Pre-assign match world seed during loading so every client can initialize PhysicsWorld before 3-2-1 START
      if (this.room.selectedModeId === 'classic' || this.room.selectedModeId === 'eat_battle') {
        this.room.worldMatchId = nowMs;
        this.room.worldSeed = ((nowMs ^ 0x9e3779b9) >>> 0) || 1;
      } else {
        this.room.worldMatchId = null;
        this.room.worldSeed = null;
        if (this.room.selectedModeId === 'color_paint') {
          void ensurePlayMapLoaded();
        }
      }
    }

    _transitionToCountdown(nowMs) {
      this.room.phase = 'countdown';
      this.room.phaseEndsAtMs = nowMs + COUNTDOWN_DURATION_MS;
      this.room.matchStartedAtMs = this.room.phaseEndsAtMs;
    }

    _transitionToPlaying(nowMs) {
      this.room.phase = 'playing';
      this.room.matchStartedAtMs = nowMs;
      this.room.clearedCount = 0;
      this.room.winnerId = null;
      this.room.winnerName = null;
      this.room.survival = null;
      this.room.colorPaint = null;
      this.room.survivalPendingEndAtMs = null;
      if (this.room.bumpCooldowns) this.room.bumpCooldowns.clear();
      if (this.room.disconnectedByToken) this.room.disconnectedByToken.clear();

      let durationMs = MATCH_DURATION_MS;
      if (this.room.selectedModeId === 'survival') durationMs = SURVIVAL_DURATION_MS;
      else if (this.room.selectedModeId === 'color_paint') durationMs = COLOR_PAINT_DURATION_MS;

      this.room.matchEndsAtMs = nowMs + durationMs;
      this.room.phaseEndsAtMs = this.room.matchEndsAtMs;

      if (this.room.selectedModeId === 'classic' || this.room.selectedModeId === 'eat_battle') {
        if (!this.room.worldMatchId) this.room.worldMatchId = nowMs;
        if (!this.room.worldSeed) this.room.worldSeed = ((this.room.worldMatchId ^ 0x9e3779b9) >>> 0) || 1;
      } else {
        this.room.worldMatchId = null;
        this.room.worldSeed = null;
      }

      for (const p of this.players.values()) {
        p.cleared = false;
        p.clearRank = 0;
        p.kills = 0;
        p.deaths = 0;
        p.eatenUntilMs = 0;
        p.shieldUntilMs = this.room.selectedModeId === 'eat_battle' ? (nowMs + 3000) : 0;
        p.score = 0;
        p.scale = 2.0;
        p.scaleLevel = 1;
        p.r = 255;
        p.g = 255;
        p.b = 255;
        p.alive = true;
        p.survivalJelliesEaten = 0;
        p.lastFallHandledAtMs = 0;
        p.paintCount = 0;
        p.assignedR = null;
        p.assignedG = null;
        p.assignedB = null;
      }

      if (this.room.selectedModeId === 'survival') {
        this._initSurvivalState(nowMs);
      } else if (this.room.selectedModeId === 'color_paint') {
        this._initColorPaintState(nowMs);
      }

      this._logQa('match_started', {
        mode: this.room.selectedModeId,
        worldMatchId: this.room.worldMatchId,
        players: Array.from(this.players.values()).map((pl) => ({ id: pl.id, name: pl.name })),
      });
    }

    _finishMatchByTimeout(nowMs) {
      const sorted = this._getSortedPlayers();
      const top = sorted[0] || null;
      this.room.phase = 'ended';
      this.room.phaseEndsAtMs = nowMs + ENDED_RESET_DURATION_MS;
      this.room.winnerId = top ? top.id : null;
      this.room.winnerName = top ? top.name : null;

      this._logQa('match_ended', {
        mode: this.room.selectedModeId,
        reason: 'timeout',
        winnerId: this.room.winnerId,
        winnerName: this.room.winnerName,
      });

      const msg = top
        ? `🏁 시간 종료! 🏆 우승: ${top.name}`
        : '🏁 라운드가 종료되었습니다!';
      this._emitToAll(this._buildPhasePayload(nowMs, msg), { includeChat: true });
    }

    // --------------------------------------------------------------------------
    // All Modes: Cartoon Jelly Player-to-Player Bounce (Mode 2 edible exception)
    // --------------------------------------------------------------------------
    _tryCreatePlayerBumpEvent(a, b, nowMs, opts = {}) {
      if (!a || !b || a.id === b.id) return null;
      if (!a.alive || !b.alive) return null;

      const modeId = this.room.selectedModeId;
      const isEatBattle = modeId === 'eat_battle';
      const isSurvival = modeId === 'survival';
      if (isEatBattle && (a.eatenUntilMs > nowMs || b.eatenUntilMs > nowMs)) return null;

      // Mode 2 exception: skip bounce whenever either player can eat the other
      if (isEatBattle) {
        const aBigger = (a.scaleLevel > b.scaleLevel) || (a.scale >= b.scale * 1.12);
        const bBigger = (b.scaleLevel > a.scaleLevel) || (b.scale >= a.scale * 1.12);
        if ((aBigger && b.shieldUntilMs <= nowMs) || (bBigger && a.shieldUntilMs <= nowMs)) {
          return null;
        }
      }

      const aScale = Math.max(1.5, a.scale || 2);
      const bScale = Math.max(1.5, b.scale || 2);
      const vertAllowance = opts.vertAllowance || 0;
      const maxVert = Math.max(2.2, Math.max(aScale, bScale) * 1.0) + vertAllowance;
      if (Math.abs(a.y - b.y) > maxVert) return null;

      const rA = Math.max(1.05, aScale * 0.54);
      const rB = Math.max(1.05, bScale * 0.54);
      const latencyAllowance = opts.latencyAllowance || 0;
      const minDist = rA + rB + latencyAllowance;

      const ax0 = a.hasPrevPos ? a.prevX : a.x;
      const az0 = a.hasPrevPos ? a.prevZ : a.z;
      const bx0 = b.hasPrevPos ? b.prevX : b.x;
      const bz0 = b.hasPrevPos ? b.prevZ : b.z;
      const approach = closestMovingApproach2D(ax0, az0, a.x, a.z, bx0, bz0, b.x, b.z);
      if (approach.distSq > minDist * minDist) return null;

      if (!this.room.bumpCooldowns) this.room.bumpCooldowns = new Map();
      const cooldowns = this.room.bumpCooldowns;
      const pairKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
      const monoMs = this._monoNow();
      const lastAt = cooldowns.get(pairKey) || 0;
      if (lastAt > 0 && monoMs >= lastAt && (monoMs - lastAt) < 460) return null;
      cooldowns.set(pairKey, monoMs);

      const baseSpeed = isSurvival ? 15.0 : 19.5;
      const decay = isSurvival ? 7.8 : 7.2;
      const baseStunMs = isSurvival ? 200 : 220;
      const baseHop = isSurvival ? 4.8 : 5.6;

      // Prefer instantaneous separation vector if non-zero, else swept approach, else client hint, else deterministic tie-break
      const curDx = a.x - b.x;
      const curDz = a.z - b.z;
      const curDistSq = curDx * curDx + curDz * curDz;
      let nx;
      let nz;
      if (curDistSq > 1e-5) {
        const dist = Math.sqrt(curDistSq);
        nx = curDx / dist;
        nz = curDz / dist;
      } else if (approach.distSq > 1e-5) {
        const dist = Math.sqrt(approach.distSq);
        nx = approach.dx / dist;
        nz = approach.dz / dist;
      } else if (typeof opts.hintDx === 'number' && typeof opts.hintDz === 'number' && (opts.hintDx * opts.hintDx + opts.hintDz * opts.hintDz) > 1e-5) {
        const hLen = Math.hypot(opts.hintDx, opts.hintDz);
        nx = opts.hintDx / hLen;
        nz = opts.hintDz / hLen;
      } else {
        const sign = a.id < b.id ? -1 : 1;
        nx = sign * 0.7071;
        nz = -sign * 0.7071;
      }

      // Smaller bear bounces further & gets stunned slightly longer; bigger bear barely budges
      const ratioA = clamp(Math.pow(bScale / aScale, 0.8), 0.45, 2.0);
      const ratioB = clamp(Math.pow(aScale / bScale, 0.8), 0.45, 2.0);

      const speedA = baseSpeed * ratioA;
      const speedB = baseSpeed * ratioB;
      const stunA = Math.round(clamp(baseStunMs * Math.pow(ratioA, 0.55), 120, 340));
      const stunB = Math.round(clamp(baseStunMs * Math.pow(ratioB, 0.55), 120, 340));
      const hopA = round2(clamp(baseHop * Math.pow(ratioA, 0.45), 2.8, 8.0));
      const hopB = round2(clamp(baseHop * Math.pow(ratioB, 0.45), 2.8, 8.0));

      // Disconnected players have no running client, so Host directly applies the bounce impulse to them
      const applyDisconnectedBump = (p, vx, vz, hop) => {
        p.hostBumpVx = vx;
        p.hostBumpVz = vz;
        p.hostBumpDecay = decay;
        p.hostBumpVy = hop;
        if (!p.hostBumpInAir) {
          p.hostBumpBaseY = p.y;
          const approxOffset = Math.max(1.2, (p.scale || 2) * 0.79);
          const hasNav = !isSurvival && navCache.loaded && navCache.navTris.length > 0;
          const navFloor = hasNav ? trySampleNavMesh(p.x, p.z, p.y - approxOffset, 3.5) : null;
          p.hostBumpFloorOffset = navFloor !== null
            ? clamp(p.y - navFloor, (p.scale || 2) * 0.55, (p.scale || 2) * 1.15)
            : approxOffset;
        }
        p.hostBumpInAir = true;
      };
      if (a.disconnected) {
        applyDisconnectedBump(a, nx * speedA, nz * speedA, hopA);
      }
      if (b.disconnected) {
        applyDisconnectedBump(b, -nx * speedB, -nz * speedB, hopB);
      }

      return {
        type: 'player_bump',
        serverTimeMs: nowMs,
        aId: a.id,
        aVx: round2(nx * speedA),
        aVz: round2(nz * speedA),
        aStunMs: stunA,
        aHop: hopA,
        bId: b.id,
        bVx: round2(-nx * speedB),
        bVz: round2(-nz * speedB),
        bStunMs: stunB,
        bHop: hopB,
        decay,
        x: round2((a.x + b.x) * 0.5),
        y: round2((a.y + b.y) * 0.5 + 0.6),
        z: round2((a.z + b.z) * 0.5),
      };
    }

    _handleBumpContact(reporter, payload, nowMs) {
      if (this.room.phase !== 'playing') return;
      const sinceStart = this.room.matchStartedAtMs ? (nowMs - this.room.matchStartedAtMs) : 0;
      if (sinceStart < 1000) return;

      const targetId = payload && typeof payload.targetId === 'string' ? payload.targetId : null;
      if (!targetId || targetId === reporter.id) return;
      const target = this.players.get(targetId);
      if (!target) return;

      // Adopt reporter's fresh coordinates if plausible (eliminates waiting for the next 50ms state tick)
      if (typeof payload.x === 'number' && typeof payload.z === 'number') {
        const px = clamp(payload.x, -500, 500);
        const pz = clamp(payload.z, -500, 500);
        const jumpSq = (px - reporter.x) ** 2 + (pz - reporter.z) ** 2;
        if (jumpSq <= 144) {
          reporter.x = px;
          reporter.z = pz;
          if (typeof payload.y === 'number' && !reporter.survivalHostFallActive) {
            reporter.y = clamp(payload.y, -120, 200);
          }
        }
      }

      const aScale = Math.max(1.5, reporter.scale || 2);
      const bScale = Math.max(1.5, target.scale || 2);
      const latencyAllowance = Math.max(3.8, (aScale + bScale) * 0.45);
      const hintDx = (typeof payload.x === 'number' && typeof payload.tx === 'number') ? (payload.x - payload.tx) : undefined;
      const hintDz = (typeof payload.z === 'number' && typeof payload.tz === 'number') ? (payload.z - payload.tz) : undefined;

      const evt = this._tryCreatePlayerBumpEvent(reporter, target, nowMs, {
        latencyAllowance,
        vertAllowance: 1.5,
        hintDx,
        hintDz,
      });
      if (evt) {
        this._emitToAll(evt);
      }
    }

    _processPlayerBumpCollisions(nowMs) {
      const sinceStart = this.room.matchStartedAtMs ? (nowMs - this.room.matchStartedAtMs) : 0;
      // Short spawn grace so players spawning at the exact same coordinate do not explode on frame 0
      if (sinceStart < 1000) return [];

      const events = [];
      const list = Array.from(this.players.values());

      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const evt = this._tryCreatePlayerBumpEvent(list[i], list[j], nowMs);
          if (evt) events.push(evt);
        }
      }

      return events;
    }

    _stepDisconnectedPlayerBumps(dt) {
      const isSurvival = this.room.selectedModeId === 'survival';
      const hasNav = navCache.loaded && navCache.navTris.length > 0;

      for (const p of this.players.values()) {
        if (!p.disconnected || !p.alive) continue;
        const hSpeed = Math.hypot(p.hostBumpVx || 0, p.hostBumpVz || 0);
        const hasVert = Math.abs(p.hostBumpVy || 0) > 0.05 || (!isSurvival && p.y > (p.hostBumpBaseY || 0) + 0.02);
        if (hSpeed <= 0.12 && !hasVert) continue;

        if (isSurvival) {
          if (hSpeed > 0.12) {
            p.x = round2(clamp(p.x + p.hostBumpVx * dt, -500, 500));
            p.z = round2(clamp(p.z + p.hostBumpVz * dt, -500, 500));
          }
          if (p.hostBumpVy > 0) {
            p.survivalHostVy = Math.max(p.survivalHostVy || 0, p.hostBumpVy);
            p.hostBumpVy = 0;
          }
        } else {
          const nextX = clamp(p.x + p.hostBumpVx * dt, -500, 500);
          const nextZ = clamp(p.z + p.hostBumpVz * dt, -500, 500);
          const floorOffset = p.hostBumpFloorOffset > 0.1
            ? p.hostBumpFloorOffset
            : Math.max(1.2, (p.scale || 2) * 0.79);
          const floorRefY = p.hostBumpBaseY - floorOffset;

          if (hSpeed > 0.12) {
            if (hasNav) {
              const gBoth = trySampleNavMesh(nextX, nextZ, floorRefY, 2.5);
              if (gBoth !== null) {
                p.x = round2(nextX);
                p.z = round2(nextZ);
                p.hostBumpBaseY = gBoth + floorOffset;
              } else {
                const gX = trySampleNavMesh(nextX, p.z, floorRefY, 2.5);
                if (gX !== null) {
                  p.x = round2(nextX);
                  p.hostBumpBaseY = gX + floorOffset;
                  p.hostBumpVz *= 0.2;
                } else {
                  const gZ = trySampleNavMesh(p.x, nextZ, floorRefY, 2.5);
                  if (gZ !== null) {
                    p.z = round2(nextZ);
                    p.hostBumpBaseY = gZ + floorOffset;
                    p.hostBumpVx *= 0.2;
                  } else {
                    p.hostBumpVx *= 0.2;
                    p.hostBumpVz *= 0.2;
                  }
                }
              }
            } else {
              p.x = round2(nextX);
              p.z = round2(nextZ);
            }
          }

          if (hasVert) {
            p.hostBumpVy = Math.max(-30, (p.hostBumpVy || 0) - 28.0 * dt);
            p.y = round2(p.y + p.hostBumpVy * dt);
            if (p.y <= p.hostBumpBaseY) {
              p.y = round2(p.hostBumpBaseY);
              p.hostBumpVy = 0;
              p.hostBumpInAir = false;
            }
            p.anim = p.y > p.hostBumpBaseY + 0.15 ? 'jump' : 'idle';
          } else {
            p.y = round2(p.hostBumpBaseY);
            p.hostBumpInAir = false;
            p.anim = 'idle';
          }
        }

        const d = Math.exp(-Math.max(2, p.hostBumpDecay || 7.2) * dt);
        p.hostBumpVx *= d;
        p.hostBumpVz *= d;
        if (Math.hypot(p.hostBumpVx, p.hostBumpVz) <= 0.12) {
          p.hostBumpVx = 0;
          p.hostBumpVz = 0;
        }
      }
    }

    // --------------------------------------------------------------------------
    // Mode 2: Eat Battle Collision Logic
    // --------------------------------------------------------------------------
    _processEatBattleCollisions(nowMs) {
      const events = [];
      const list = Array.from(this.players.values());

      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        if (a.eatenUntilMs > nowMs) continue;

        for (let j = i + 1; j < list.length; j++) {
          const b = list[j];
          if (b.eatenUntilMs > nowMs) continue;

          const dy = Math.abs(a.y - b.y);
          const eatRadius = Math.max(2.6, (a.scale + b.scale) * 0.58);
          const maxVert = Math.max(3.5, Math.max(a.scale, b.scale) * 1.15);
          const ax0 = a.hasPrevPos ? a.prevX : a.x;
          const az0 = a.hasPrevPos ? a.prevZ : a.z;
          const bx0 = b.hasPrevPos ? b.prevX : b.x;
          const bz0 = b.hasPrevPos ? b.prevZ : b.z;
          const approach = closestMovingApproach2D(ax0, az0, a.x, a.z, bx0, bz0, b.x, b.z);
          if (dy > maxVert || approach.distSq > eatRadius * eatRadius) continue;

          const aBigger = (a.scaleLevel > b.scaleLevel) || (a.scale >= b.scale * 1.12);
          const bBigger = (b.scaleLevel > a.scaleLevel) || (b.scale >= a.scale * 1.12);

          let killer = null;
          let victim = null;
          if (aBigger && b.shieldUntilMs <= nowMs) {
            killer = a;
            victim = b;
          } else if (bBigger && a.shieldUntilMs <= nowMs) {
            killer = b;
            victim = a;
          }

          if (!killer || !victim) continue;

          killer.kills++;
          killer.score = Math.max(killer.score + 500, killer.kills * 500);

          victim.deaths++;
          victim.eatenUntilMs = nowMs + EAT_RESPAWN_DURATION_MS;
          victim.shieldUntilMs = nowMs + EAT_RESPAWN_DURATION_MS + RESPAWN_SHIELD_DURATION_MS;
          victim.scale = 2.0;
          victim.scaleLevel = 1;
          victim.r = 255;
          victim.g = 255;
          victim.b = 255;

          events.push({
            type: 'player_eaten',
            serverTimeMs: nowMs,
            killerId: killer.id,
            killerName: killer.name,
            victimId: victim.id,
            victimName: victim.name,
            killerKills: killer.kills,
            respawnAtMs: victim.eatenUntilMs,
            shieldUntilMs: victim.shieldUntilMs,
            content: `⚔️ ${killer.name} 님이 ${victim.name} 님을 잡아먹었습니다! (총 ${killer.kills}킬)`,
          });
        }
      }

      return events;
    }

    // --------------------------------------------------------------------------
    // Mode 3: Biscuit Survival Logic
    // --------------------------------------------------------------------------
    _initSurvivalState(nowMs) {
      const pitch = SURVIVAL_TILE_SIZE + SURVIVAL_TILE_GAP;
      const halfCols = (SURVIVAL_GRID_COLS - 1) * 0.5;
      const halfRows = (SURVIVAL_GRID_ROWS - 1) * 0.5;
      const tiles = [];

      for (let r = 0; r < SURVIVAL_GRID_ROWS; r++) {
        for (let c = 0; c < SURVIVAL_GRID_COLS; c++) {
          tiles.push({
            id: r * SURVIVAL_GRID_COLS + c,
            col: c,
            row: r,
            x: round2((c - halfCols) * pitch),
            z: round2((r - halfRows) * pitch),
            state: 'normal',
            stateChangedAtMs: nowMs,
            stateEndsAtMs: 0,
          });
        }
      }

      const centerTiles = tiles.slice().sort((a, b) => (a.x * a.x + a.z * a.z) - (b.x * b.x + b.z * b.z));
      let idx = 0;
      for (const p of this.players.values()) {
        const spawnTile = centerTiles[idx % centerTiles.length];
        p.x = spawnTile.x;
        p.y = SURVIVAL_FLOOR_Y + 0.5;
        p.z = spawnTile.z;
        p.prevX = p.x;
        p.prevZ = p.z;
        p.hasPrevPos = true;
        p.scaleLevel = 1;
        p.scale = SURVIVAL_SCALES[0];
        p.alive = true;
        p.survivalJelliesEaten = 0;
        if (p.id === this.myId && typeof document !== 'undefined' && document.hidden === true) {
          p.isBackground = true;
        }
        p.lastStateAtMs = p.isBackground ? 0 : nowMs;
        p.survivalAirSinceMs = 0;
        p.survivalHostFallActive = false;
        p.survivalHostVy = 0;
        p.score = 0;
        idx++;
      }

      const jellies = [];
      const shuffledTiles = shuffleInPlace(tiles.slice());
      const count = Math.min(16, shuffledTiles.length);
      for (let i = 0; i < count; i++) {
        const t = shuffledTiles[i];
        const col = SURVIVAL_JELLY_PALETTE[Math.floor(Math.random() * SURVIVAL_JELLY_PALETTE.length)];
        const ox = (Math.random() - 0.5) * (SURVIVAL_TILE_SIZE * 0.45);
        const oz = (Math.random() - 0.5) * (SURVIVAL_TILE_SIZE * 0.45);
        jellies.push({
          id: `sj-${i + 1}-${Math.floor(Math.random() * 10000)}`,
          tileId: t.id,
          x: round2(t.x + ox),
          y: round2(SURVIVAL_FLOOR_Y + 0.1),
          z: round2(t.z + oz),
          r: col[0],
          g: col[1],
          b: col[2],
          falling: false,
          fallenAtMs: 0,
        });
      }

      const pat = computeSurvivalPattern(0);
      this.room.survival = {
        cycle: 0,
        speedTier: pat.speedTier,
        safeIntervalMs: pat.safeMs,
        blinkDurationMs: pat.blinkMs,
        nextWaveAtMs: nowMs + pat.safeMs,
        waveInProgress: false,
        tiles,
        jellies,
      };
    }

    _processSurvivalTick(nowMs, dt = 0.05) {
      const sv = this.room.survival;
      if (!sv) return [];
      const events = [];

      let anyTileChangedToNormal = false;
      for (const t of sv.tiles) {
        if (t.state === 'blinking' && nowMs >= t.stateEndsAtMs) {
          t.state = 'gone';
          t.stateChangedAtMs = nowMs;
          t.stateEndsAtMs = nowMs + SURVIVAL_GONE_MS;
          for (const j of sv.jellies) {
            if (!j.falling && j.tileId === t.id) {
              j.falling = true;
              j.fallenAtMs = nowMs;
            }
          }
        } else if (t.state === 'gone' && nowMs >= t.stateEndsAtMs) {
          t.state = 'normal';
          t.stateChangedAtMs = nowMs;
          t.stateEndsAtMs = 0;
          anyTileChangedToNormal = true;
        }
      }

      // Remove fallen jellies after 1.8s
      for (let i = sv.jellies.length - 1; i >= 0; i--) {
        if (sv.jellies[i].falling && nowMs - sv.jellies[i].fallenAtMs >= 1800) {
          sv.jellies.splice(i, 1);
        }
      }

      const anyWaveActive = sv.tiles.some((t) => t.state !== 'normal');
      if (sv.waveInProgress && !anyWaveActive && anyTileChangedToNormal) {
        const prevTier = sv.speedTier;
        sv.waveInProgress = false;
        sv.cycle++;
        const pat = computeSurvivalPattern(sv.cycle);
        sv.speedTier = pat.speedTier;
        sv.safeIntervalMs = pat.safeMs;
        sv.blinkDurationMs = pat.blinkMs;
        sv.nextWaveAtMs = nowMs + pat.safeMs;
        if (sv.speedTier > prevTier) {
          events.push({
            type: 'system',
            serverTimeMs: nowMs,
            content: `⚡ 비스킷 소멸 속도가 ${sv.speedTier + 1}단계로 빨라졌습니다!`,
          });
        }
      }

      if (!sv.waveInProgress && nowMs >= sv.nextWaveAtMs) {
        const pat = computeSurvivalPattern(sv.cycle);
        const normalTiles = sv.tiles.filter((t) => t.state === 'normal');
        const maxDrop = Math.max(1, Math.min(pat.dropCount, normalTiles.length - 4));
        shuffleInPlace(normalTiles);
        for (let i = 0; i < maxDrop; i++) {
          const t = normalTiles[i];
          t.state = 'blinking';
          t.stateChangedAtMs = nowMs;
          t.stateEndsAtMs = nowMs + pat.blinkMs;
        }
        sv.waveInProgress = true;
      }

      // Proximity jelly eat + authoritative background/stalled void-gravity + fall check
      const sinceStart = this.room.matchStartedAtMs ? (nowMs - this.room.matchStartedAtMs) : 0;
      const halfTile = SURVIVAL_TILE_SIZE * 0.5 + 0.55;
      const hostTabHidden = typeof document !== 'undefined' && document.hidden === true;
      for (const p of this.players.values()) {
        if (!p.alive) continue;

        if (sinceStart >= 2500) {
          let overSolid = false;
          for (let ti = 0; ti < sv.tiles.length; ti++) {
            const t = sv.tiles[ti];
            if (t.state === 'gone') continue;
            if (Math.abs(p.x - t.x) <= halfTile && Math.abs(p.z - t.z) <= halfTile) {
              overSolid = true;
              break;
            }
          }

          if (overSolid) {
            p.survivalAirSinceMs = 0;
            if (p.disconnected && (p.survivalHostVy > 0 || p.y > SURVIVAL_FLOOR_Y + 0.01)) {
              p.survivalHostVy = Math.max(-48, (p.survivalHostVy || 0) - 28.0 * dt);
              p.y = round2(p.y + p.survivalHostVy * dt);
              if (p.y <= SURVIVAL_FLOOR_Y) {
                p.y = SURVIVAL_FLOOR_Y;
                p.survivalHostVy = 0;
                p.survivalHostFallActive = false;
                p.anim = 'idle';
              } else {
                p.anim = 'jump';
              }
            } else if (p.survivalHostFallActive && p.y >= SURVIVAL_FLOOR_Y - 0.85) {
              p.survivalHostFallActive = false;
              p.survivalHostVy = 0;
              p.y = SURVIVAL_FLOOR_Y;
            } else if ((p.isBackground || (p.id === this.myId && hostTabHidden)) && p.y > SURVIVAL_FLOOR_Y + 0.01) {
              // Settle background-spawned players smoothly onto the biscuit surface
              p.y = Math.max(SURVIVAL_FLOOR_Y, round2(p.y - 8.0 * dt));
            }
          } else {
            if (p.survivalAirSinceMs === 0) p.survivalAirSinceMs = nowMs;
            const isHostBg = p.id === this.myId && hostTabHidden;
            const stalled = p.lastStateAtMs > 0 && (nowMs - p.lastStateAtMs) > 400;
            const hoveringTooLong = (nowMs - p.survivalAirSinceMs) > 1300 && p.y > SURVIVAL_FLOOR_Y - 4.0;
            if (p.isBackground || isHostBg || stalled || hoveringTooLong) {
              p.survivalHostFallActive = true;
            }
            if (p.survivalHostFallActive) {
              p.survivalHostVy = Math.max(-48, p.survivalHostVy - 28.0 * dt);
              p.y = round2(p.y + p.survivalHostVy * dt);
              p.anim = 'jump';
            }
          }
        }

        const monoFallMs = this._monoNow();
        if (sinceStart >= 2500 && p.y <= -12.5 && (p.lastFallHandledAtMs === 0 || monoFallMs < p.lastFallHandledAtMs || monoFallMs - p.lastFallHandledAtMs >= 1500)) {
          p.lastFallHandledAtMs = monoFallMs;
          const fallEvts = this._applySurvivalFall(p, nowMs);
          for (const fe of fallEvts) events.push(fe);
          if (!p.alive) continue;
        }

        const eatR = 1.6 + p.scale * 0.45;
        const eatRSq = eatR * eatR;
        for (let i = sv.jellies.length - 1; i >= 0; i--) {
          const j = sv.jellies[i];
          if (j.falling) continue;
          const tile = sv.tiles[j.tileId];
          if (tile && tile.state === 'gone') continue;
          const dx = p.x - j.x;
          const dz = p.z - j.z;
          const dy = Math.abs(p.y - j.y);
          if (dy <= 3.5 && (dx * dx + dz * dz) <= eatRSq) {
            const evt = this._tryConsumeSurvivalJelly(p, j.id, nowMs);
            if (evt) events.push(evt);
          }
        }
      }

      // Last-one-standing check
      if (this.room.phase === 'playing' && this.players.size >= 2) {
        const alive = Array.from(this.players.values()).filter((p) => p.alive);
        if (alive.length <= 1) {
          const winner = alive[0] || null;
          this.room.phase = 'ended';
          this.room.phaseEndsAtMs = nowMs + ENDED_RESET_DURATION_MS;
          this.room.winnerId = winner ? winner.id : null;
          this.room.winnerName = winner ? winner.name : null;
          events.push(
            this._buildPhasePayload(
              nowMs,
              winner ? `🏆 최후의 생존자 ${winner.name} 님이 우승했습니다!` : '🏁 모든 플레이어가 탈락하여 라운드가 종료되었습니다!'
            )
          );
        }
      }

      return events;
    }

    _tryConsumeSurvivalJelly(p, jellyId, nowMs) {
      const sv = this.room.survival;
      if (!sv) return null;
      const idx = sv.jellies.findIndex((j) => j.id === jellyId);
      if (idx < 0) return null;
      const j = sv.jellies[idx];
      if (j.falling) return null;
      const tile = sv.tiles[j.tileId];
      if (tile && tile.state === 'gone') return null;

      sv.jellies.splice(idx, 1);
      p.score += 100;
      p.survivalJelliesEaten++;

      let levelUpMsg = null;
      if (p.scaleLevel < 5 && p.survivalJelliesEaten >= SURVIVAL_JELLIES_PER_LEVEL) {
        p.survivalJelliesEaten = 0;
        p.scaleLevel++;
        p.scale = SURVIVAL_SCALES[p.scaleLevel - 1];
        levelUpMsg = `✨ ${p.name} 님이 Lv.${p.scaleLevel}로 성장했습니다!`;
      }

      return {
        type: 'survival_jelly_eaten',
        serverTimeMs: nowMs,
        playerId: p.id,
        sender: p.name,
        jellyId: j.id,
        x: j.x,
        y: j.y,
        z: j.z,
        scaleLevel: p.scaleLevel,
        scale: p.scale,
        content: levelUpMsg,
      };
    }

    _applySurvivalFall(p, nowMs) {
      const sv = this.room.survival;
      const events = [];
      p.survivalAirSinceMs = 0;
      p.survivalHostFallActive = false;
      p.survivalHostVy = 0;

      if (p.scaleLevel <= 1) {
        p.alive = false;
        p.deaths++;
        events.push({
          type: 'survival_eliminated',
          serverTimeMs: nowMs,
          playerId: p.id,
          sender: p.name,
          content: `💀 ${p.name} 님이 Lv.1에서 낙하하여 탈락했습니다!`,
        });

        if (this.players.size >= 2) {
          const alive = Array.from(this.players.values()).filter((pl) => pl.alive);
          if (alive.length <= 1) {
            const winner = alive[0] || null;
            this.room.phase = 'ended';
            this.room.phaseEndsAtMs = nowMs + ENDED_RESET_DURATION_MS;
            this.room.winnerId = winner ? winner.id : null;
            this.room.winnerName = winner ? winner.name : null;
            events.push(
              this._buildPhasePayload(
                nowMs,
                winner ? `🏆 최후의 생존자 ${winner.name} 님이 우승했습니다!` : '🏁 모든 플레이어가 탈락했습니다!'
              )
            );
          }
        }
        return events;
      }

      p.scaleLevel = Math.max(1, p.scaleLevel - 1);
      p.scale = SURVIVAL_SCALES[p.scaleLevel - 1];
      p.survivalJelliesEaten = 0;

      const normalTiles = sv ? sv.tiles.filter((t) => t.state === 'normal') : [];
      const fallbackTiles = normalTiles.length > 0
        ? normalTiles
        : (sv ? sv.tiles.filter((t) => t.state !== 'gone') : []);
      const pool = fallbackTiles.length > 0 ? fallbackTiles : (sv ? sv.tiles : []);
      const pick = pool.length > 0 ? pool[Math.floor(Math.random() * pool.length)] : { x: 0, z: 0 };

      p.x = pick.x;
      p.y = SURVIVAL_FLOOR_Y + 2.0;
      p.z = pick.z;
      p.prevX = p.x;
      p.prevZ = p.z;
      p.hasPrevPos = true;

      events.push({
        type: 'survival_respawn',
        serverTimeMs: nowMs,
        playerId: p.id,
        sender: p.name,
        x: p.x,
        y: p.y,
        z: p.z,
        scaleLevel: p.scaleLevel,
        scale: p.scale,
        content: `🪂 ${p.name} 님이 낙하하여 Lv.${p.scaleLevel}로 부활했습니다!`,
      });
      return events;
    }

    // --------------------------------------------------------------------------
    // Mode 4: Color Paint Logic (NavMesh AI + Touch/Paint)
    // --------------------------------------------------------------------------
    _initColorPaintState(nowMs) {
      let i = 0;
      for (const p of this.players.values()) {
        const col = PAINT_PLAYER_PALETTE[i % PAINT_PLAYER_PALETTE.length];
        p.assignedR = col[0];
        p.assignedG = col[1];
        p.assignedB = col[2];
        p.r = col[0];
        p.g = col[1];
        p.b = col[2];
        p.scale = 2.0;
        p.scaleLevel = 1;
        p.paintCount = 0;
        p.score = 0;
        i++;
      }

      const spawns = navCache.spawns.length > 0 ? navCache.spawns : [
        { x: -104.8, y: -18.4, z: -52.7 },
      ];

      const jellies = spawns.map((sp, idx) => {
        const hasAi = (idx % 2 === 0) || (idx % 5 === 1);
        const tgt = hasAi ? pickNearbyNavTarget(sp.x, sp.y, sp.z, sp.x, sp.z) : { x: sp.x, z: sp.z };
        return {
          id: `pj-${idx + 1}`,
          ownerId: null,
          x: round2(sp.x),
          y: round2(sp.y),
          z: round2(sp.z),
          homeX: sp.x,
          homeZ: sp.z,
          targetX: tgt.x,
          targetZ: tgt.z,
          yaw: Math.random() * Math.PI * 2,
          speed: 3.4 + Math.random() * 2.2,
          hasAi,
          walking: false,
          waitUntilMs: nowMs + 200 + Math.floor(Math.random() * 1200),
          r: 255,
          g: 255,
          b: 255,
        };
      });

      this.room.colorPaint = { jellies };
    }

    _processColorPaintTick(nowMs) {
      const cp = this.room.colorPaint;
      if (!cp) return [];
      const events = [];
      const dt = 0.05;

      // 1) Wandering AI on NavMesh
      for (const j of cp.jellies) {
        if (!j.hasAi) {
          j.walking = false;
          continue;
        }
        if (nowMs < j.waitUntilMs) {
          j.walking = false;
          continue;
        }
        const dx = j.targetX - j.x;
        const dz = j.targetZ - j.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.75) {
          j.walking = false;
          j.waitUntilMs = nowMs + 600 + Math.floor(Math.random() * 1200);
          const next = pickNearbyNavTarget(j.x, j.y, j.z, j.homeX, j.homeZ);
          j.targetX = next.x;
          j.targetZ = next.z;
          continue;
        }

        const dirX = dx / dist;
        const dirZ = dz / dist;
        const step = Math.min(dist, j.speed * dt);
        const nx = j.x + dirX * step;
        const nz = j.z + dirZ * step;
        const probeX = j.x + dirX * (step + 0.7);
        const probeZ = j.z + dirZ * (step + 0.7);

        const nextY = trySampleNavMesh(nx, nz, j.y, 1.6);
        const probeY = nextY !== null ? trySampleNavMesh(probeX, probeZ, nextY, 1.8) : null;
        if (nextY !== null && probeY !== null) {
          j.x = round2(nx);
          j.y = round2(nextY);
          j.z = round2(nz);
          j.yaw = Math.atan2(dx, dz);
          j.walking = true;
        } else {
          j.walking = false;
          j.waitUntilMs = nowMs + 150 + Math.floor(Math.random() * 300);
          const next = pickNearbyNavTarget(j.x, j.y, j.z, j.homeX, j.homeZ);
          j.targetX = next.x;
          j.targetZ = next.z;
        }
      }

      // 2) Touch / paint check
      let anyPainted = false;
      const touchRadiusSq = 3.3 * 3.3;

      for (const p of this.players.values()) {
        if (p.assignedR === null || p.assignedG === null || p.assignedB === null) continue;
        for (const j of cp.jellies) {
          if (j.ownerId === p.id) continue;
          const dy = Math.abs(p.y - j.y);
          if (dy > 4.5) continue;
          const dx = p.x - j.x;
          const dz = p.z - j.z;
          if (dx * dx + dz * dz <= touchRadiusSq) {
            j.ownerId = p.id;
            j.r = p.assignedR;
            j.g = p.assignedG;
            j.b = p.assignedB;
            anyPainted = true;
            events.push({
              type: 'jelly_painted',
              serverTimeMs: nowMs,
              playerId: p.id,
              sender: p.name,
              jellyId: j.id,
              x: j.x,
              y: j.y,
              z: j.z,
              r: j.r,
              g: j.g,
              b: j.b,
            });
          }
        }
      }

      if (anyPainted) {
        const counts = new Map();
        for (const j of cp.jellies) {
          if (j.ownerId) counts.set(j.ownerId, (counts.get(j.ownerId) || 0) + 1);
        }
        for (const p of this.players.values()) {
          p.paintCount = counts.get(p.id) || 0;
          p.score = p.paintCount * 100;
        }
      }

      return events;
    }

    // --------------------------------------------------------------------------
    // DTO / Payload Builders (Matches jelly-mp-bridge.js schema 1:1)
    // --------------------------------------------------------------------------
    _buildVoteCounts() {
      const counts = {};
      for (const m of GAME_MODES) counts[m.id] = 0;
      for (const mid of this.room.votes.values()) {
        if (typeof counts[mid] === 'number') counts[mid]++;
      }
      return counts;
    }

    _getSortedPlayers() {
      const list = Array.from(this.players.values());
      const mode = this.room.selectedModeId;
      if (mode === 'eat_battle') {
        list.sort((a, b) => (b.kills - a.kills) || (b.scaleLevel - a.scaleLevel) || (b.score - a.score));
      } else if (mode === 'survival') {
        list.sort((a, b) => (Number(b.alive) - Number(a.alive)) || (b.scaleLevel - a.scaleLevel) || (b.score - a.score));
      } else if (mode === 'color_paint') {
        list.sort((a, b) => (b.paintCount - a.paintCount) || a.name.localeCompare(b.name));
      } else {
        list.sort((a, b) => {
          if (a.cleared !== b.cleared) return a.cleared ? -1 : 1;
          const ar = a.clearRank || 999999;
          const br = b.clearRank || 999999;
          if (ar !== br) return ar - br;
          return (b.scaleLevel - a.scaleLevel) || (b.score - a.score);
        });
      }
      return list;
    }

    _serializePlayers() {
      return this._getSortedPlayers().map((p) => ({
        id: p.id,
        name: p.name,
        sessionToken: p.sessionToken || null,
        x: round2(p.x),
        y: round2(p.y),
        z: round2(p.z),
        yaw: round2(p.yaw),
        scale: round2(p.scale),
        scaleLevel: p.scaleLevel,
        r: p.r,
        g: p.g,
        b: p.b,
        anim: p.anim,
        score: p.score,
        cleared: p.cleared,
        clearRank: p.clearRank,
        kills: p.kills,
        deaths: p.deaths,
        eatenUntilMs: p.eatenUntilMs,
        shieldUntilMs: p.shieldUntilMs,
        votedModeId: p.votedModeId,
        isReady: p.isReady,
        isLoaded: !!p.isLoaded,
        alive: p.alive,
        disconnected: !!p.disconnected,
        survivalProgress: p.survivalJelliesEaten,
        paintCount: p.paintCount,
        assignedR: p.assignedR,
        assignedG: p.assignedG,
        assignedB: p.assignedB,
      }));
    }

    _buildSurvivalDto() {
      const sv = this.room.survival;
      if (!sv) return null;
      const aliveCount = Array.from(this.players.values()).filter((p) => p.alive).length;
      return {
        gridCols: SURVIVAL_GRID_COLS,
        gridRows: SURVIVAL_GRID_ROWS,
        tileSize: SURVIVAL_TILE_SIZE,
        tileGap: SURVIVAL_TILE_GAP,
        floorY: SURVIVAL_FLOOR_Y,
        cycle: sv.cycle,
        speedTier: sv.speedTier,
        aliveCount,
        totalCount: this.players.size,
        tiles: sv.tiles.map((t) => ({
          id: t.id,
          col: t.col,
          row: t.row,
          x: t.x,
          z: t.z,
          state: t.state,
          stateChangedAtMs: t.stateChangedAtMs,
          stateEndsAtMs: t.stateEndsAtMs,
        })),
        jellies: sv.jellies.map((j) => ({
          id: j.id,
          tileId: j.tileId,
          x: j.x,
          y: j.y,
          z: j.z,
          r: j.r,
          g: j.g,
          b: j.b,
          falling: j.falling,
          fallenAtMs: j.fallenAtMs,
        })),
      };
    }

    _buildColorPaintDto() {
      const cp = this.room.colorPaint;
      if (!cp) return null;
      const scores = Array.from(this.players.values())
        .map((p) => ({
          playerId: p.id,
          playerName: p.name,
          count: p.paintCount,
          r: p.assignedR ?? 255,
          g: p.assignedG ?? 255,
          b: p.assignedB ?? 255,
        }))
        .sort((a, b) => (b.count - a.count) || a.playerName.localeCompare(b.playerName));

      return {
        totalJellies: cp.jellies.length,
        jellies: cp.jellies.map((j) => ({
          id: j.id,
          ownerId: j.ownerId,
          x: j.x,
          y: j.y,
          z: j.z,
          yaw: round2(j.yaw),
          walking: j.walking,
          r: j.r,
          g: j.g,
          b: j.b,
        })),
        scores,
      };
    }

    _buildPhasePayload(nowMs, content) {
      const playerVotes = {};
      for (const [uid, mid] of this.room.votes.entries()) playerVotes[uid] = mid;

      return {
        type: 'phase_update',
        room: this.roomId,
        serverTimeMs: nowMs,
        phase: this.room.phase,
        phaseEndsAtMs: this.room.phaseEndsAtMs,
        matchStartedAtMs: this.room.matchStartedAtMs,
        matchEndsAtMs: this.room.matchEndsAtMs,
        targetColor: this.room.targetColor,
        targetScaleLevel: this.room.targetScaleLevel,
        worldMatchId: this.room.worldMatchId,
        worldSeed: this.room.worldSeed,
        selectedModeId: this.room.selectedModeId,
        selectedMode: findMode(this.room.selectedModeId),
        targetColor: this.room.targetColor,
        targetScaleLevel: this.room.targetScaleLevel,
        worldMatchId: this.room.worldMatchId,
        worldSeed: this.room.worldSeed,
        modes: GAME_MODES,
        votes: this._buildVoteCounts(),
        playerVotes,
        minPlayers: MIN_PLAYERS_TO_START,
        readyCount: this.room.readyPlayers.size,
        requiredMajority: requiredMajority(this.players.size),
        readyPlayerIds: Array.from(this.room.readyPlayers),
        loadingToken: this.room.loadingToken,
        loadedCount: this.room.loadedPlayers.size,
        loadedPlayerIds: Array.from(this.room.loadedPlayers),
        rouletteTickets: this.room.rouletteTickets,
        winningTicketIndex: this.room.winningTicketIndex,
        winnerId: this.room.winnerId,
        winnerName: this.room.winnerName,
        survival: this._buildSurvivalDto(),
        colorPaint: this._buildColorPaintDto(),
        content: content || undefined,
      };
    }

    _buildReadyPayload(nowMs, content) {
      return {
        type: 'ready_update',
        room: this.roomId,
        serverTimeMs: nowMs,
        phase: this.room.phase,
        phaseEndsAtMs: this.room.phaseEndsAtMs,
        minPlayers: MIN_PLAYERS_TO_START,
        readyCount: this.room.readyPlayers.size,
        requiredMajority: requiredMajority(this.players.size),
        readyPlayerIds: Array.from(this.room.readyPlayers),
        content: content || undefined,
      };
    }

    _buildWelcomePayload(targetPlayerId, rejoined = false) {
      const nowMs = this._now();
      return {
        ...this._buildPhasePayload(nowMs, null),
        type: 'welcome',
        playerId: targetPlayerId,
        rejoined: !!rejoined,
        room: this.roomId,
        serverLabel: this.roomLabel,
        targetColor: this.room.targetColor,
        targetScaleLevel: this.room.targetScaleLevel,
        players: this._serializePlayers(),
        worldJellies:
          this.room.phase === 'playing' &&
          (this.room.selectedModeId === 'classic' || this.room.selectedModeId === 'eat_battle') &&
          this.exportWorldJellies
            ? this.exportWorldJellies(this.room.worldMatchId)
            : null,
      };
    }

    _buildSnapshotPayload(nowMs) {
      return {
        type: 'players_snapshot',
        room: this.roomId,
        serverTimeMs: nowMs,
        phase: this.room.phase,
        phaseEndsAtMs: this.room.phaseEndsAtMs,
        matchStartedAtMs: this.room.matchStartedAtMs,
        matchEndsAtMs: this.room.matchEndsAtMs,
        targetColor: this.room.targetColor,
        targetScaleLevel: this.room.targetScaleLevel,
        worldMatchId: this.room.worldMatchId,
        worldSeed: this.room.worldSeed,
        readyCount: this.room.readyPlayers.size,
        requiredMajority: requiredMajority(this.players.size),
        readyPlayerIds: Array.from(this.room.readyPlayers),
        loadingToken: this.room.loadingToken,
        loadedCount: this.room.loadedPlayers.size,
        loadedPlayerIds: Array.from(this.room.loadedPlayers),
        winnerName: this.room.winnerName,
        survival: this._buildSurvivalDto(),
        colorPaint: this._buildColorPaintDto(),
        worldJellies:
          this.room.phase === 'playing' &&
          (this.room.selectedModeId === 'classic' || this.room.selectedModeId === 'eat_battle') &&
          this.exportWorldJellies
            ? this.exportWorldJellies(this.room.worldMatchId)
            : null,
        players: this._serializePlayers(),
      };
    }
  }

  window.JellyHostEngine = JellyHostEngine;
})();
