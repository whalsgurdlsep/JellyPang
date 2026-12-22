import type { AudioEngine } from '../engine/AudioEngine.ts';
import type { Game } from '../engine/Game.ts';
import type { Mat4, Vec2, Vec3 } from '../engine/Math3D.ts';
import type { MobileControls } from '../engine/MobileControls.ts';
import type { MotionClipJson, PlayerVisual } from '../engine/PlayerVisual.ts';
import type { Command, UiFlow } from '../engine/UiFlow.ts';
import type { DrawSourceJson, MeshBuffer, WebGLRenderer } from '../engine/WebGLRenderer.ts';

export type SceneId = 'lobby' | 'classic' | 'eat_battle' | 'survival' | 'color_paint';

export interface SceneDescriptor {
  id: SceneId;
  label: string;
}

export type MaterialSurfaceList = Awaited<ReturnType<WebGLRenderer['prepareMaterials']>>;

export interface TerrainDraw {
  source: DrawSourceJson;
  baseModel: Mat4;
  baseMesh: MeshBuffer;
  scale: boolean;
  id: string;
  bodyId: string;
}

export interface JellyDraw {
  source: DrawSourceJson;
  baseModel: Mat4;
  baseMesh: MeshBuffer;
  start: Vec3;
  motion: MotionClipJson | null;
}

export interface CameraState {
  vp: Float32Array;
  view: Float32Array;
  pos: [number, number, number];
  playerYaw: number;
  hasPlayerYaw: boolean;
  renderWidth: number;
  renderHeight: number;
  valid: boolean;
}

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface SurvivalTileSync {
  id: number;
  x: number;
  z: number;
  state: string;
}

export interface SurvivalJellySync {
  id: string;
  x: number;
  y: number;
  z: number;
  falling?: boolean;
}

export interface SurvivalServerState {
  tiles?: SurvivalTileSync[];
  jellies?: SurvivalJellySync[];
  tileSize?: number;
  floorY?: number;
  aliveCount?: number;
  speedTier?: number;
}

export interface SurvivalLocalState {
  x: number;
  y: number;
  z: number;
  vy: number;
  yaw: number;
  grounded: boolean;
  level: number;
  scale: number;
  progress: number;
  r: number;
  g: number;
  b: number;
  anim: string;
  alive: boolean;
  fallSentAtMs: number;
  camTargetX: number;
  camTargetZ: number;
  initialized: boolean;
}

export interface RemoteAvatarHint {
  cx: number;
  cz: number;
  alive: boolean;
}

export interface SurvivalCameraOutput {
  vp: Float32Array;
  camPos: [number, number, number];
  valid: boolean;
}

export interface MultiplayerSyncState {
  connected: boolean;
  phase: string;
  selectedModeId: string | null;
  matchEndsAtMs: number | null;
  serverNowMs: number;
  myAssignedColor: RgbColor | null;
  myEatenUntilMs: number;
  baseMoveSpeed: number;
  survival: SurvivalServerState | null;
  survivalLocal: SurvivalLocalState | null;
  avatars: RemoteAvatarHint[];
  onSurvivalFall: (() => void) | null;
  onSurvivalEatJelly: ((jellyId: string) => void) | null;
  onMode2SpeedPct: ((pct: number) => void) | null;
}

export interface SceneFrameInput {
  now: number;
  rawSeconds: number;
  width: number;
  height: number;
  renderWidth: number;
  renderHeight: number;
  canvasScale: Vec2;
  heldKeys: ReadonlySet<string>;
  pressedKeys: ReadonlySet<string>;
  lastHorizDir: -1 | 0 | 1;
  lastVertDir: -1 | 0 | 1;
  command: Command;
  restarting: boolean;
  orthographic: boolean;
  previewLens: boolean;
}

export interface SceneFrameTiming {
  cpuGameMs: number;
  cpuClothMs: number;
  cpuSubmitMs: number;
}

export interface SceneContext {
  game: Game;
  renderer: WebGLRenderer;
  ui: UiFlow;
  audio: AudioEngine;
  mobileControls: MobileControls;
  playerVisual: PlayerVisual;
  playerDynamicMesh: MeshBuffer;
  terrain: readonly TerrainDraw[];
  jellyDraws: readonly JellyDraw[];
  spawnedDraws: readonly JellyDraw[];
  puddingMotions: ReadonlyMap<string, MotionClipJson>;
  surfaceLookup: Map<DrawSourceJson, MaterialSurfaceList>;
  syncMeshCache: ReadonlyMap<string, MeshBuffer>;
  sceneVisual: { perspectiveFov: number };
  cameraNear: number;
  cameraFar: number;
  playerSource: DrawSourceJson;
  failureFrames: readonly string[];
  failureSamplesPerSecond: number;
  childModel: Mat4;
  gravity: Vec3;
  cameraState: CameraState;
  sceneTime: number;
  legacyHideOriginalJellies: boolean;
  legacySuspendWorldRender: boolean;
  mp: MultiplayerSyncState;
  getAnimatedMeshSync: (clip: MotionClipJson, time: number, loop: boolean) => MeshBuffer | null;
}

export interface IGameScene {
  readonly id: SceneId;
  readonly label: string;
  onEnter(ctx: SceneContext, prevSceneId: SceneId | null): void;
  onExit(ctx: SceneContext, nextSceneId: SceneId): void;
  update(ctx: SceneContext, input: SceneFrameInput): SceneFrameTiming;
  render(ctx: SceneContext, input: SceneFrameInput, timing: SceneFrameTiming): void;
}
