import './style.css';
import { AudioEngine } from './engine/AudioEngine.ts';
import { ContentLoader } from './engine/ContentLoader.ts';
import { LocalWorld } from './engine/DrawnWorld.ts';
import { Game, type PlaySceneGameJson } from './engine/Game.ts';
import type { JellyJson, PlayMapJson, WorldJellyTuple } from './engine/PhysicsWorld.ts';
import {
  mat4Invert,
  mat4Mul,
  mat4TransformPoint,
  mat4Translate,
  srgbToLinear3,
  type Vec2,
} from './engine/Math3D.ts';
import { PlayerVisual, type MotionClipJson, type VisualMotionConfig } from './engine/PlayerVisual.ts';
import { MobileControls } from './engine/MobileControls.ts';
import { ProfilerOverlay } from './engine/ProfilerOverlay.ts';
import {
  computeRenderDimensions,
  loadSavedResolutionPreset,
  saveResolutionPreset,
  type ResolutionPreset,
} from './engine/ResolutionSettings.ts';
import { Outcome, type ColorType } from './engine/Rules.ts';
import { Command, Screen, UiFlow, type PresentationJson, type ScreenInput } from './engine/UiFlow.ts';
import { convertMatrix, convertRotation, makeTransform, readRotation, worldVector } from './engine/UnitySpace.ts';
import {
  canvasViewportFit,
  MeshBuffer,
  surfacePointToCanvas,
  WebGLRenderer,
  type DrawSourceJson,
  type VisualSettingsJson,
} from './engine/WebGLRenderer.ts';
import { SceneManager } from './scenes/SceneManager.ts';
import { ReceivedWorld } from './scenes/ReceivedWorld.ts';
import { applyPendingRejoinRestore, drawnWorld } from './scenes/WorldPlaySceneBase.ts';
import type { CameraState, JellyDraw, MultiplayerSyncState, SceneContext } from './scenes/types.ts';

interface WorldEntryJson {
  draw: DrawSourceJson;
  scale: boolean;
  bodyId: string;
}

interface JellyRenderJson extends JellyJson {
  draw: DrawSourceJson;
  agent: JellyJson['agent'] & { motion?: MotionClipJson | null };
}

interface PlayFullJson extends Omit<PlaySceneGameJson, 'jellies' | 'map'> {
  cameraNear: number;
  cameraFar: number;
  visual: VisualSettingsJson & VisualMotionConfig;
  world: WorldEntryJson[];
  player: DrawSourceJson;
  jellies: JellyRenderJson[];
  map: Omit<PlayMapJson, 'templates' | 'pudding'> & {
    templates: JellyRenderJson[];
    pudding: Array<PlayMapJson['pudding'][number] & { motion: MotionClipJson }>;
  };
}

const yieldToBrowser = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

async function runInBatches<T>(
  items: readonly T[],
  batchSize: number,
  worker: (item: T) => Promise<void>,
  onProgress?: (done: number, total: number) => void
): Promise<void> {
  const total = items.length;
  for (let i = 0; i < total; i += batchSize) {
    const slice = items.slice(i, i + batchSize);
    await Promise.all(slice.map(worker));
    onProgress?.(Math.min(i + slice.length, total), total);
    if (i + batchSize < total) {
      await yieldToBrowser();
    }
  }
}

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('gl-canvas') as HTMLCanvasElement;
  const bootOverlay = document.getElementById('boot-overlay') as HTMLDivElement;
  const bootStatus = document.getElementById('boot-status') as HTMLDivElement;
  const bootBar = document.getElementById('boot-bar') as HTMLDivElement;
  const bootRetry = document.getElementById('boot-retry') as HTMLButtonElement | null;
  const perfHud = document.getElementById('perf-hud') as HTMLDivElement;
  const resPanel = document.getElementById('settings-resolution-panel') as HTMLDivElement | null;
  const resInfo = document.getElementById('settings-res-info') as HTMLDivElement | null;
  const resButtons = resPanel
    ? Array.from(resPanel.querySelectorAll<HTMLButtonElement>('[data-res-preset]'))
    : [];

  let contextLost = false;
  let gameRef: Game | null = null;
  let audioRef: AudioEngine | null = null;
  let rendererRef: WebGLRenderer | null = null;
  let resolutionPreset: ResolutionPreset = loadSavedResolutionPreset();
  let currentRenderWidth = 1280;
  let currentRenderHeight = 720;
  let currentEffectiveDpr = 1;
  let currentResolvedAutoLabel = '자동';
  let lastResInfoText = '';
  const mobileControls = new MobileControls(() => audioRef?.unlock());

  bootRetry?.addEventListener('click', () => {
    window.location.reload();
  });

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    contextLost = true;
    gameRef?.setPaused(true);
    audioRef?.setSuspended(true);
    bootOverlay.classList.remove('hidden');
    bootStatus.textContent =
      'WebGL2 그래픽 컨텍스트가 브라우저/GPU에 의해 중단되었습니다. 복구를 기다리는 중... (지속되면 새로고침을 눌러 주세요)';
    bootRetry?.classList.remove('hidden');
  });

  canvas.addEventListener('webglcontextrestored', () => {
    const key = 'jelly_ctx_reload_at';
    const now = Date.now();
    const prev = Number(sessionStorage.getItem(key) || '0');
    if (now - prev > 10_000) {
      sessionStorage.setItem(key, String(now));
      window.location.reload();
      return;
    }
    bootStatus.textContent = 'WebGL2 컨텍스트가 복구되었습니다. 페이지를 새로고침해 주세요.';
    bootRetry?.classList.remove('hidden');
  });

  const content = new ContentLoader();
  bootStatus.textContent = '로딩중';

  const [scene, presentation] = await Promise.all([
    content.loadJson<PlayFullJson>('play.json'),
    content.loadJson<PresentationJson>('presentation.json'),
  ]);

  // Preload initial UI textures, clips, meshes & material JSONs cleanly in parallel
  const uiFiles = presentation.layers.map((l) => l.file).filter(Boolean);
  const gpuMeshFiles = new Set<string>();
  for (const w of scene.world) gpuMeshFiles.add(w.draw.meshFile);
  for (const j of scene.jellies) {
    gpuMeshFiles.add(j.draw.meshFile);
    if (j.agent?.motion) for (const f of j.agent.motion.frames) gpuMeshFiles.add(f);
  }
  for (const t of scene.map.templates) {
    gpuMeshFiles.add(t.draw.meshFile);
    if (t.agent?.motion) for (const f of t.agent.motion.frames) gpuMeshFiles.add(f);
  }
  for (const p of scene.map.pudding) {
    for (const f of p.motion.frames) gpuMeshFiles.add(f);
  }
  for (const f of scene.failure.frames) gpuMeshFiles.add(f);

  const sampleClipPaths = (clip: MotionClipJson): string[] => {
    const out: string[] = [];
    if (!clip || clip.frames.length === 0) return out;
    const step = Math.max(1, Math.floor(clip.frames.length / 16));
    for (let i = 0; i < clip.frames.length; i += step) {
      out.push(clip.frames[i]);
    }
    return out;
  };
  const remoteIdlePaths = sampleClipPaths(scene.visual.idle);
  const remoteWalkPaths = sampleClipPaths(scene.visual.walk);
  const remoteJumpPaths = sampleClipPaths(scene.visual.jump);
  gpuMeshFiles.add(scene.player.meshFile);
  for (const f of remoteIdlePaths) gpuMeshFiles.add(f);
  for (const f of remoteWalkPaths) gpuMeshFiles.add(f);
  for (const f of remoteJumpPaths) gpuMeshFiles.add(f);

  const preloadMeshFiles = new Set<string>(gpuMeshFiles);
  preloadMeshFiles.add(scene.player.meshFile);
  for (const c of scene.colliders) {
    if (c.type === 'MeshCollider' && c.meshFile) preloadMeshFiles.add(c.meshFile);
  }
  for (const m of scene.map.milk) {
    if (m.collider.type === 'MeshCollider' && m.collider.meshFile) {
      preloadMeshFiles.add(m.collider.meshFile);
    }
  }
  for (const clip of [scene.visual.idle, scene.visual.walk, scene.visual.jump]) {
    for (const f of clip.frames) preloadMeshFiles.add(f);
  }

  const preloadTasks: Array<{ kind: 'json' | 'geom' | 'bin' | 'image'; path: string }> = [
    ...Array.from(preloadMeshFiles).map((path) => ({ kind: 'geom' as const, path })),
    ...uiFiles.map((path) => ({ kind: 'image' as const, path })),
  ];
  if (scene.visual.sky?.file) {
    preloadTasks.push({ kind: 'bin', path: scene.visual.sky.file });
  }

  await content.preloadBatch(preloadTasks, (done, total) => {
    const pct = Math.round((done / Math.max(1, total)) * 84);
    bootBar.style.width = `${pct}%`;
  });

  bootBar.style.width = '86%';
  await yieldToBrowser();

  const positionResolutionPanel = (cssW: number, cssH: number) => {
    if (!resPanel) return;
    const fitCss = canvasViewportFit(cssW, cssH);
    const panelW = Math.round(Math.min(238, Math.max(176, fitCss.size.x * 0.235)));
    const preferredLeft = Math.round(fitCss.origin.x + fitCss.size.x * 0.705);
    const left = Math.min(Math.max(12, cssW - panelW - 12), Math.max(12, preferredLeft));
    const top = Math.round(fitCss.origin.y + fitCss.size.y * 0.50);
    resPanel.style.width = `${panelW}px`;
    resPanel.style.left = `${left}px`;
    resPanel.style.top = `${top}px`;
    resPanel.style.transform = 'translateY(-50%)';
  };

  const syncResolutionUi = () => {
    for (const btn of resButtons) {
      const active = btn.dataset.resPreset === resolutionPreset;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    if (resInfo) {
      const tag =
        resolutionPreset === 'auto'
          ? currentResolvedAutoLabel
          : resolutionPreset === 'native'
            ? '원본'
            : resolutionPreset;
      const nextText = `3D 출력: ${currentRenderWidth}×${currentRenderHeight} (${tag})`;
      if (nextText !== lastResInfoText) {
        resInfo.textContent = nextText;
        lastResInfoText = nextText;
      }
    }
  };

  const resizeCanvas = () => {
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(1, rect.width || window.visualViewport?.width || window.innerWidth);
    const cssH = Math.max(1, rect.height || window.visualViewport?.height || window.innerHeight);
    const rawDpr = window.devicePixelRatio || 1;
    const dims = computeRenderDimensions(
      cssW,
      cssH,
      rawDpr,
      resolutionPreset,
      rendererRef?.getRendererName() ?? ''
    );
    currentRenderWidth = dims.renderWidth;
    currentRenderHeight = dims.renderHeight;
    currentEffectiveDpr = dims.effectiveDpr;
    currentResolvedAutoLabel = dims.resolvedAutoLabel;
    if (canvas.width !== dims.canvasWidth || canvas.height !== dims.canvasHeight) {
      canvas.width = dims.canvasWidth;
      canvas.height = dims.canvasHeight;
    }
    positionResolutionPanel(cssW, cssH);
    syncResolutionUi();
  };

  const applyResolutionPreset = (next: ResolutionPreset) => {
    resolutionPreset = next;
    saveResolutionPreset(next);
    resizeCanvas();
    syncResolutionUi();
  };

  resPanel?.addEventListener('pointerdown', (e) => e.stopPropagation());
  resPanel?.addEventListener('click', (e) => e.stopPropagation());
  for (const btn of resButtons) {
    btn.addEventListener('pointerdown', (e) => e.stopPropagation());
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const preset = btn.dataset.resPreset as ResolutionPreset | undefined;
      if (preset) applyResolutionPreset(preset);
      btn.blur();
    });
  }

  resizeCanvas();

  const renderer = await WebGLRenderer.create(canvas, content, scene.visual);
  rendererRef = renderer;
  resizeCanvas();

  await runInBatches(
    uiFiles,
    12,
    async (f) => {
      await renderer.preloadUiTexture(content, f);
    },
    (done, total) => {
      const pct = 88 + Math.round((done / Math.max(1, total)) * 3);
      bootBar.style.width = `${pct}%`;
    }
  );

  const surfaceLookup = new Map<DrawSourceJson, Awaited<ReturnType<WebGLRenderer['prepareMaterials']>>>();
  const registerSource = async (src: DrawSourceJson) => {
    if (!surfaceLookup.has(src)) {
      surfaceLookup.set(src, await renderer.prepareMaterials(content, src));
    }
  };

  const allDrawSources: DrawSourceJson[] = [
    scene.player,
    ...scene.world.map((w) => w.draw),
    ...scene.jellies.map((j) => j.draw),
    ...scene.map.templates.map((t) => t.draw),
  ];
  await runInBatches(allDrawSources, 24, registerSource, (done, total) => {
    const pct = 91 + Math.round((done / Math.max(1, total)) * 4);
    bootBar.style.width = `${pct}%`;
  });

  const syncMeshCache = new Map<string, MeshBuffer>();
  await runInBatches(
    Array.from(gpuMeshFiles),
    16,
    async (path) => {
      syncMeshCache.set(path, await renderer.getMesh(content, path));
    },
    (done, total) => {
      const pct = 95 + Math.round((done / Math.max(1, total)) * 4);
      bootBar.style.width = `${pct}%`;
    }
  );

  const terrain = await Promise.all(
    scene.world.map(async (item) => ({
      source: item.draw,
      baseModel: convertMatrix(item.draw.localToWorld),
      baseMesh: await renderer.getMesh(content, item.draw.meshFile),
      scale: item.scale,
      id: item.draw.id,
      bodyId: item.bodyId,
    }))
  );

  const loadJellyDraw = async (item: JellyRenderJson): Promise<JellyDraw> => {
    item.draw.castShadows = false;
    const baseModel = convertMatrix(item.draw.localToWorld);
    const baseMesh = await renderer.getMesh(content, item.draw.meshFile);
    const start = worldVector(item.position);
    const localMat = mat4Mul(
      mat4Translate({ x: -start.x, y: -start.y, z: -start.z }),
      baseModel
    );
    const bMin = baseMesh.boundsMin;
    const bMax = baseMesh.boundsMax;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let cx = 0; cx < 2; cx++) {
      for (let cy = 0; cy < 2; cy++) {
        for (let cz = 0; cz < 2; cz++) {
          const pt = mat4TransformPoint(localMat, {
            x: cx ? bMax.x : bMin.x,
            y: cy ? bMax.y : bMin.y,
            z: cz ? bMax.z : bMin.z,
          });
          if (pt.x < minX) minX = pt.x;
          if (pt.x > maxX) maxX = pt.x;
          if (pt.y < minY) minY = pt.y;
          if (pt.z < minZ) minZ = pt.z;
          if (pt.z > maxZ) maxZ = pt.z;
        }
      }
    }
    const spanXZ = Math.max(maxX - minX, maxZ - minZ);
    return {
      source: item.draw,
      baseModel,
      baseMesh,
      start,
      motion: item.agent?.motion ?? null,
      shadowFootOffsetY: Number.isFinite(minY) ? minY + 0.14 : -0.6,
      shadowRadius: Number.isFinite(spanXZ) ? Math.max(0.6, Math.min(2.8, spanXZ * 0.42)) : 0.9,
    };
  };

  const jellyDraws = await Promise.all(scene.jellies.map(loadJellyDraw));
  const spawnedDraws = await Promise.all(scene.map.templates.map(loadJellyDraw));
  const puddingMotions = new Map<string, MotionClipJson>();
  for (const p of scene.map.pudding) {
    puddingMotions.set(p.rendererId, p.motion);
  }

  const playerVisual = await PlayerVisual.create(content, scene.player.meshFile, scene.visual);
  const playerDynamicMesh = new MeshBuffer(renderer.gl, playerVisual.rest, true);
  renderer.registerExtraGeoBytes(playerDynamicMesh.byteSize);
  const playerRestMesh = await renderer.getMesh(content, scene.player.meshFile);
  const collectMeshes = (paths: string[]): MeshBuffer[] => {
    const out: MeshBuffer[] = [];
    for (const path of paths) {
      const m = syncMeshCache.get(path);
      if (m) out.push(m);
    }
    return out;
  };
  const remotePlayerClips = {
    rest: playerRestMesh,
    idle: collectMeshes(remoteIdlePaths),
    walk: collectMeshes(remoteWalkPaths),
    jump: collectMeshes(remoteJumpPaths),
    idleSeconds: Math.max(0.2, scene.visual.idle.seconds || 1),
    walkSeconds: Math.max(0.2, scene.visual.walk.seconds || 1),
    jumpSeconds: Math.max(0.2, scene.visual.jump.seconds || 1),
  };
  const spawnPos = worldVector(scene.spawn);
  const spawnRot = convertRotation(readRotation(scene.playerRotation));
  const playerBaseModel = convertMatrix(scene.player.localToWorld);
  const spawnTransform = makeTransform(spawnPos, spawnRot, {
    x: scene.playerScale,
    y: scene.playerScale,
    z: scene.playerScale,
  });
  const childModel = mat4Mul(mat4Invert(spawnTransform), playerBaseModel);
  const gravity = worldVector(scene.gravity);

  let seed = (Date.now() ^ 0x9e3779b9) >>> 0;
  const audio = new AudioEngine(presentation.clips);
  audioRef = audio;
  let ui: UiFlow;
  const game = await Game.create(content, scene, seed, (event) => {
    ui?.handleEvent(event);
  });
  content.releaseMeshPack();
  gameRef = game;
  ui = new UiFlow(presentation, audio);
  void audio.preloadAll();

  const animatedMesh = async (clip: MotionClipJson, time: number, loop: boolean): Promise<MeshBuffer | null> => {
    if (clip.frames.length === 0 || clip.seconds <= 0) return null;
    const elapsed = loop ? ((time % clip.seconds) + clip.seconds) % clip.seconds : time;
    const idx = Math.min(clip.frames.length - 1, Math.floor(elapsed * clip.frequency));
    return renderer.getMesh(content, clip.frames[idx]);
  };
  const getAnimatedMeshSync = (clip: MotionClipJson, time: number, loop: boolean): MeshBuffer | null => {
    if (clip.frames.length === 0 || clip.seconds <= 0) return null;
    const elapsed = loop ? ((time % clip.seconds) + clip.seconds) % clip.seconds : time;
    const idx = Math.min(clip.frames.length - 1, Math.floor(elapsed * clip.frequency));
    return syncMeshCache.get(clip.frames[idx]) ?? null;
  };
  void animatedMesh;

  if (contextLost || renderer.gl.isContextLost()) {
    return;
  }
  const profiler = new ProfilerOverlay(perfHud, renderer);
  let showPerfHud = !mobileControls.isMobileMode();
  bootBar.style.width = '100%';
  bootOverlay.classList.add('hidden');
  perfHud.classList.toggle('hidden', !showPerfHud);

  // Input state
  const heldKeys = new Set<string>();
  const pressedKeys = new Set<string>();
  let lastHorizDir: -1 | 0 | 1 = 0;
  let lastVertDir: -1 | 0 | 1 = 0;
  let pointerDown = false;
  let pointerJustPressed = false;
  let pointerPosSurface: Vec2 = { x: 0, y: 0 };

  let orientationResizeTimer: number | null = null;
  const scheduleCanvasResize = () => {
    resizeCanvas();
    if (orientationResizeTimer !== null) {
      window.clearTimeout(orientationResizeTimer);
    }
    orientationResizeTimer = window.setTimeout(() => {
      orientationResizeTimer = null;
      resizeCanvas();
    }, 150);
  };
  window.addEventListener('resize', resizeCanvas);
  window.addEventListener('orientationchange', scheduleCanvasResize);
  screen.orientation?.addEventListener('change', scheduleCanvasResize);
  window.visualViewport?.addEventListener('resize', resizeCanvas);

  const updatePointerSurface = (e: MouseEvent | PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width;
    const sy = ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height;
    pointerPosSurface = { x: sx, y: sy };
  };

  window.addEventListener('keydown', (e) => {
    audio.unlock();
    if (!e.repeat) pressedKeys.add(e.code);
    heldKeys.add(e.code);
    if (e.code === 'KeyD' || e.code === 'ArrowRight') lastHorizDir = 1;
    else if (e.code === 'KeyA' || e.code === 'ArrowLeft') lastHorizDir = -1;
    if (e.code === 'KeyW' || e.code === 'ArrowUp') lastVertDir = 1;
    else if (e.code === 'KeyS' || e.code === 'ArrowDown') lastVertDir = -1;
    if (e.code === 'Tab' || e.code === 'Space' || e.code === 'Escape' || e.code.startsWith('Arrow')) {
      e.preventDefault();
    }
    if (e.code === 'F3' && !e.repeat) {
      showPerfHud = !showPerfHud;
      perfHud.classList.toggle('hidden', !showPerfHud);
    }
  });

  window.addEventListener('keyup', (e) => {
    heldKeys.delete(e.code);
  });

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  canvas.addEventListener('pointerdown', (e) => {
    audio.unlock();
    if (e.pointerType === 'touch') {
      if (!mobileControls.isMobileMode()) {
        showPerfHud = false;
        perfHud.classList.add('hidden');
      }
      mobileControls.enableTouchMode();
    }
    updatePointerSurface(e);
    if (e.button === 0 || e.pointerType === 'touch') {
      pointerDown = true;
      pointerJustPressed = true;
    } else {
      pointerJustPressed = true;
    }
  });

  window.addEventListener('pointermove', (e) => {
    updatePointerSurface(e);
  });

  window.addEventListener('pointerup', (e) => {
    updatePointerSurface(e);
    if (e.button === 0 || e.pointerType === 'touch') pointerDown = false;
  });

  window.addEventListener('pointercancel', () => {
    pointerDown = false;
  });

  const handleSuspend = () => {
    const hidden = document.hidden;
    if (hidden) {
      heldKeys.clear();
      pressedKeys.clear();
      lastHorizDir = 0;
      lastVertDir = 0;
      pointerDown = false;
      mobileControls.reset();
      ui.resetInput();
    }
    audio.setSuspended(hidden);
  };
  document.addEventListener('visibilitychange', handleSuspend);
  window.addEventListener('blur', () => {
    heldKeys.clear();
    pressedKeys.clear();
    lastHorizDir = 0;
    lastVertDir = 0;
    pointerDown = false;
    mobileControls.reset();
    ui.resetInput();
  });

  let orthographic = scene.visual.orthographic ?? true;
  let previewLens = false;
  let restarting = false;
  let prevTimestamp = performance.now();
  const cameraState: CameraState = {
    vp: new Float32Array(16),
    view: new Float32Array(16),
    pos: [0, 0, 0],
    playerYaw: 0,
    hasPlayerYaw: false,
    renderWidth: 0,
    renderHeight: 0,
    valid: false,
  };
  scene.player.castShadows = false;
  const sceneContext: SceneContext = {
    game,
    local: new LocalWorld(game),
    received: new ReceivedWorld(
      scene.jellies.map((jelly) => jelly.id),
      game.getSession().getState(),
      game.createCamera()
    ),
    renderer,
    ui,
    audio,
    mobileControls,
    playerVisual,
    playerDynamicMesh,
    remotePlayerClips,
    preparedWorldMatchId: null,
    isRestarting: false,
    terrain,
    jellyDraws,
    spawnedDraws,
    puddingMotions,
    surfaceLookup,
    syncMeshCache,
    sceneVisual: scene.visual,
    cameraNear: scene.cameraNear,
    cameraFar: scene.cameraFar,
    playerSource: scene.player,
    failureFrames: scene.failure.frames,
    failureSamplesPerSecond: scene.failure.samplesPerSecond,
    childModel,
    gravity,
    cameraState,
    localBump: {
      vx: 0,
      vz: 0,
      decay: 7.2,
      stunUntilMs: 0,
      pendingHopVy: 0,
    },
    sceneTime: 0,
    legacyHideOriginalJellies: false,
    legacySuspendWorldRender: false,
    mp: {
      connected: false,
      reconnecting: false,
      serverJudged: false,
      serverFrame: null,
      onServerInput: null,
      isHost: false,
      myId: null,
      phase: 'waiting',
      selectedModeId: null,
      matchEndsAtMs: null,
      serverNowMs: Date.now(),
      worldMatchId: null,
      worldSeed: null,
      targetColor: null,
      targetScaleLevel: null,
      myAssignedColor: null,
      myEatenUntilMs: 0,
      myShieldUntilMs: 0,
      pendingRejoinRestore: null,
      onRejoinRestoreApplied: null,
      baseMoveSpeed: 14,
      survival: null,
      survivalLocal: null,
      avatars: [],
      onSurvivalFall: null,
      onSurvivalEatJelly: null,
      onMode2SpeedPct: null,
      onWorldJellyEatRequest: null,
      onHostWorldJellyConsumed: null,
      onBumpContact: null,
    },
    getAnimatedMeshSync,
  };
  const isMenuOverlayScreen = (s: Screen): boolean =>
    s === Screen.TitleHelp ||
    s === Screen.TitleAudio ||
    s === Screen.TitleExit ||
    s === Screen.Settings ||
    s === Screen.GameAudio ||
    s === Screen.Help ||
    s === Screen.GameMenu;

  const sceneManager = new SceneManager(sceneContext);
  let postRenderHook: (() => void) | null = null;
  let backgroundTickHook: ((dt: number) => void) | null = null;
  let lastBgSimMs = performance.now();
  const emptyKeySet = new Set<string>();

  const stepBackgroundSimulation = () => {
    if (!document.hidden || !sceneContext.mp.connected || restarting) return;
    const now = performance.now();
    const rawSeconds = Math.min(0.1, Math.max(0.001, (now - lastBgSimMs) / 1000));
    lastBgSimMs = now;
    prevTimestamp = now;

    const width = Math.max(1, canvas.width || 1280);
    const height = Math.max(1, canvas.height || 720);
    const fit = canvasViewportFit(width, height);
    const canvasScale: Vec2 = { x: fit.size.x / width, y: fit.size.y / height };
    ui.setViewportScale(canvasScale);

    // Advance UI loading transition if user tabbed out right after pressing START
    const gState = drawnWorld(sceneContext).getStatus();
    const command = ui.update(
      {
        point: { x: 0, y: 0 },
        anyPressed: false,
        backPressed: false,
        menuPressed: false,
        pointerDown: false,
        focused: false,
      },
      rawSeconds,
      gState.outcome === Outcome.Failing
    );

    sceneManager.stepSimulationOnly({
      now,
      rawSeconds,
      width,
      height,
      renderWidth: currentRenderWidth || width,
      renderHeight: currentRenderHeight || height,
      canvasScale,
      heldKeys: emptyKeySet,
      pressedKeys: emptyKeySet,
      lastHorizDir: 0,
      lastVertDir: 0,
      command,
      restarting,
      orthographic,
      previewLens,
    });

    if (backgroundTickHook) {
      try {
        backgroundTickHook(rawSeconds);
      } catch {
        // Ignore bridge background hook errors
      }
    }
  };

  // Keep multiplayer physics stepping at 20Hz even when a player or Host starts/plays in a background tab
  try {
    const bgWorkerBlob = new Blob(['setInterval(() => postMessage(0), 50);'], {
      type: 'application/javascript',
    });
    const bgWorkerUrl = URL.createObjectURL(bgWorkerBlob);
    const bgWorker = new Worker(bgWorkerUrl);
    bgWorker.onmessage = () => {
      if (document.hidden && sceneContext.mp.connected) {
        stepBackgroundSimulation();
      }
    };
    window.addEventListener('beforeunload', () => {
      bgWorker.terminate();
      URL.revokeObjectURL(bgWorkerUrl);
    });
  } catch {
    setInterval(() => {
      if (document.hidden && sceneContext.mp.connected) {
        stepBackgroundSimulation();
      }
    }, 50);
  }

  document.addEventListener('visibilitychange', () => {
    const now = performance.now();
    lastBgSimMs = now;
    prevTimestamp = now;
  });

  const frameLoop = (now: number) => {
    if (contextLost || renderer.gl.isContextLost()) {
      requestAnimationFrame(frameLoop);
      return;
    }
    const rawSeconds = Math.min(0.1, Math.max(0, (now - prevTimestamp) / 1000));
    prevTimestamp = now;
    lastBgSimMs = now;
    const tGameStart = performance.now();

    resizeCanvas();
    const width = canvas.width;
    const height = canvas.height;
    const fit = canvasViewportFit(width, height);
    const canvasScale: Vec2 = { x: fit.size.x / width, y: fit.size.y / height };
    ui.setViewportScale(canvasScale);
    const canvasPoint = surfacePointToCanvas(width, height, pointerPosSurface.x, pointerPosSurface.y);

    const anyKeyJustPressed = pressedKeys.size > 0;
    const screenInput: ScreenInput = {
      point: canvasPoint,
      anyPressed: anyKeyJustPressed || pointerJustPressed,
      backPressed: pressedKeys.has('Escape'),
      menuPressed: pressedKeys.has('Tab'),
      pointerDown,
      focused: document.hasFocus(),
    };

    const gState = drawnWorld(sceneContext).getStatus();
    const command = ui.update(screenInput, rawSeconds, gState.outcome === Outcome.Failing);
    const menuOpen = isMenuOverlayScreen(ui.getScreen());
    canvas.classList.toggle('menu-overlay-active', menuOpen);
    if (resPanel) {
      const showRes = ui.getScreen() === Screen.Settings;
      resPanel.classList.toggle('hidden', !showRes);
      if (showRes) syncResolutionUi();
    }

    // A room of the game server has nothing to restart here: its world only exists on the server.
    if (command === Command.Restart && !restarting && !sceneContext.mp.serverJudged) {
      restarting = true;
      sceneContext.isRestarting = true;
      seed = (seed + 1) >>> 0;
      void game.restart(seed).then(() => {
        renderer.resetCamera();
        const resetVerts = playerVisual.reset();
        playerDynamicMesh.updateVertices(resetVerts);
        sceneContext.sceneTime = 0;
        orthographic = scene.visual.orthographic ?? true;
        previewLens = false;
        sceneContext.preparedWorldMatchId = null;

        if (sceneContext.mp.connected && sceneContext.mp.phase === 'playing') {
          const isWorldSyncMode =
            sceneContext.mp.selectedModeId === 'classic' || sceneContext.mp.selectedModeId === 'eat_battle';
          if (isWorldSyncMode) {
            const remoteSync = !sceneContext.mp.isHost;
            game.getPhysics().setJellySyncConfig({
              remoteSync,
              onLocalJellyAbsorbed: remoteSync ? null : sceneContext.mp.onHostWorldJellyConsumed,
              onRemoteJellyTouchRequest: remoteSync ? sceneContext.mp.onWorldJellyEatRequest : null,
            });
            if (sceneContext.mp.worldMatchId !== null) {
              sceneContext.preparedWorldMatchId = sceneContext.mp.worldMatchId;
            }
          }
        }

        restarting = false;
        sceneContext.isRestarting = false;
        if (sceneContext.mp.pendingRejoinRestore) {
          applyPendingRejoinRestore(sceneContext);
          renderer.resetCamera();
        }
      });
    } else if (command === Command.Title) {
      renderer.resetCamera();
      const resetVerts = playerVisual.reset();
      playerDynamicMesh.updateVertices(resetVerts);
    }

    // Cursor feedback for interactive UI
    canvas.style.cursor = ui.isHoveringClickable(canvasPoint) ? 'pointer' : 'default';

    if (pressedKeys.has('F6')) orthographic = !orthographic;
    if (pressedKeys.has('F8')) previewLens = !previewLens;

    cameraState.renderWidth = currentRenderWidth;
    cameraState.renderHeight = currentRenderHeight;

    const timing = sceneManager.step({
      now,
      rawSeconds,
      width,
      height,
      renderWidth: currentRenderWidth,
      renderHeight: currentRenderHeight,
      canvasScale,
      heldKeys,
      pressedKeys,
      lastHorizDir,
      lastVertDir,
      command,
      restarting,
      orthographic,
      previewLens,
    });

    if (postRenderHook) {
      try {
        postRenderHook();
      } catch {
        // Ignore bridge post-render hook errors so main frame loop keeps running
      }
    }

    pressedKeys.clear();
    pointerJustPressed = false;

    const totalFrameCpuMs = performance.now() - tGameStart;
    const cpuGameMs = Math.max(timing.cpuGameMs, totalFrameCpuMs - timing.cpuClothMs - timing.cpuSubmitMs);

    profiler.recordFrame({
      frameMs: rawSeconds > 0 ? rawSeconds * 1000 : cpuGameMs + timing.cpuClothMs + timing.cpuSubmitMs,
      cpuGameMs,
      cpuClothMs: timing.cpuClothMs,
      cpuSubmitMs: timing.cpuSubmitMs,
      dpr: currentEffectiveDpr,
      nowMs: now,
    });

    requestAnimationFrame(frameLoop);
  };

  // Expose minimal read-only debug handle on window without polluting production behavior
  (window as unknown as Record<string, unknown>).__jellyDebug = {
    getScreen: () => ui.getScreen(),
    isRestarting: () => restarting,
    getStatus: () => drawnWorld(sceneContext).getStatus(),
    getPlayerPos: () => drawnWorld(sceneContext).getPlayerPosition(),
    getPlayerVisual: () => playerVisual.getDebugState(),
    isSteppingMilk: () => drawnWorld(sceneContext).isSteppingMilk(),
    getStats: () => renderer.getStats(),
    getUploadStats: () => renderer.getUploadStats(),
    getProfilerSnapshot: () => profiler.getSnapshot(),
    getResolutionPreset: () => resolutionPreset,
    setResolutionPreset: (preset: ResolutionPreset) => applyResolutionPreset(preset),
    getHudLayoutMetrics: () => {
      const rect = canvas.getBoundingClientRect();
      const cssW = Math.max(1, rect.width || window.innerWidth || 1280);
      const cssH = Math.max(1, rect.height || window.innerHeight || 720);
      return ui.getHudLayoutMetrics(cssW, cssH);
    },
    setRenderFlags: (flags: Parameters<typeof renderer.setDebugFlags>[0]) => renderer.setDebugFlags(flags),
    getCameraState: () => cameraState,
    setHideOriginalJellies: (hide: boolean) => {
      sceneContext.legacyHideOriginalJellies = Boolean(hide);
    },
    resetBearForMatch: () => {
      game.getSession().resetBearForMatch();
    },
    restoreBearForRejoin: (p: {
      scaleLevel?: number;
      scale?: number;
      r?: number;
      g?: number;
      b?: number;
      score?: number;
      x?: number;
      y?: number;
      z?: number;
    }) => {
      game.getSession().restoreBearForRejoin(
        p.scaleLevel ?? 1,
        p.scale ?? 2,
        p.r ?? 255,
        p.g ?? 255,
        p.b ?? 255,
        p.score ?? 0
      );
      if (typeof p.scale === 'number' && p.scale > 0) {
        game.getPhysics().setPlayerScale(p.scale);
      }
      if (typeof p.x === 'number' && typeof p.y === 'number' && typeof p.z === 'number') {
        if (Math.abs(p.x) + Math.abs(p.y) + Math.abs(p.z) > 0.01) {
          game.placePlayer({ x: p.x, y: p.y, z: p.z });
        }
      }
    },
    setSuspendWorldRender: (suspend: boolean) => {
      sceneContext.legacySuspendWorldRender = Boolean(suspend);
    },
    getActiveScene: () => sceneManager.getActiveSceneId(),
    /** Plays the sounds and screen effects of an event that the game server reported. */
    playServerEvent: (kind: string) => ui.handleEvent(kind),
    getSceneList: () => sceneManager.listScenes(),
    syncMultiplayer: (mp: Partial<MultiplayerSyncState>) => {
      sceneManager.syncMultiplayer(mp);
      // If match starts or world resets while tab is hidden, initialize scene & physics immediately
      if (
        document.hidden &&
        sceneContext.mp.connected &&
        (sceneManager.resolveDesiredSceneId() !== sceneManager.getActiveSceneId() ||
          (sceneContext.mp.worldMatchId !== null &&
            sceneContext.preparedWorldMatchId !== sceneContext.mp.worldMatchId))
      ) {
        stepBackgroundSimulation();
      }
    },
    getSurvivalCamera: () => sceneManager.getSurvivalCamera(),
    isMenuOpen: () => isMenuOverlayScreen(ui.getScreen()),
    supportsNativeRemoteBears: true,
    setPostRenderHook: (fn: (() => void) | null) => {
      postRenderHook = typeof fn === 'function' ? fn : null;
    },
    setBackgroundTickHook: (fn: ((dt: number) => void) | null) => {
      backgroundTickHook = typeof fn === 'function' ? fn : null;
    },
    applyPlayerBump: (vx: number, vz: number, stunMs: number, hopVy = 0, decay = 7.2) => {
      sceneContext.localBump.vx = Number.isFinite(vx) ? vx : 0;
      sceneContext.localBump.vz = Number.isFinite(vz) ? vz : 0;
      sceneContext.localBump.decay = Number.isFinite(decay) && decay > 0 ? decay : 7.2;
      sceneContext.localBump.stunUntilMs = performance.now() + Math.max(0, Number(stunMs) || 0);
      sceneContext.localBump.pendingHopVy = Math.max(0, Number(hopVy) || 0);
    },
    clearPlayerBump: () => {
      sceneContext.localBump.vx = 0;
      sceneContext.localBump.vz = 0;
      sceneContext.localBump.stunUntilMs = 0;
      sceneContext.localBump.pendingHopVy = 0;
    },
    prepareMatchWorld: (matchId: number, matchSeed?: number | null) => {
      if (restarting || !ui.hasWorld()) return false;
      if (matchId != null && sceneContext.preparedWorldMatchId !== matchId) {
        const resolvedSeed = ((matchSeed ?? matchId) >>> 0) || 1;
        game.resetMatchWorld(resolvedSeed);
        sceneContext.preparedWorldMatchId = matchId;
      }
      return true;
    },
    exportWorldJellies: (expectedMatchId?: number | null) => {
      if (expectedMatchId != null && sceneContext.preparedWorldMatchId !== expectedMatchId) {
        return null;
      }
      return game.getPhysics().exportWorldJellies();
    },
    tryConsumeWorldJelly: (jellyId: number) => game.getPhysics().tryConsumeJellyById(jellyId),
    applyWorldJellies: (
      tuples: WorldJellyTuple[],
      matchId?: number | null,
      seed?: number | null
    ) => {
      if (matchId != null && sceneContext.preparedWorldMatchId !== matchId) {
        sceneContext.mp.worldMatchId = matchId;
        sceneContext.mp.worldSeed = seed ?? ((matchId >>> 0) || 1);
        game.getPhysics().setJellySyncConfig({
          remoteSync: true,
          onLocalJellyAbsorbed: null,
          onRemoteJellyTouchRequest: sceneContext.mp.onWorldJellyEatRequest,
        });
        game.resetMatchWorld(sceneContext.mp.worldSeed);
        sceneContext.preparedWorldMatchId = matchId;
      }
      game.getPhysics().applyWorldJelliesSnapshot(tuples);
    },
    applyRemoteJellyConsumed: (jellyId: number, absorbColorType?: number) => {
      game.getPhysics().applyRemoteJellyConsumed(jellyId);
      if (typeof absorbColorType === 'number' && absorbColorType >= 0) {
        game.getSession().absorb(absorbColorType as ColorType, jellyId);
      }
    },
  };

  requestAnimationFrame(frameLoop);
}

void srgbToLinear3;
bootstrap().catch((err) => {
  console.error(err);
  const bootStatus = document.getElementById('boot-status');
  if (bootStatus) {
    bootStatus.textContent = `초기화 오류: ${err instanceof Error ? err.message : String(err)}`;
  }
});
