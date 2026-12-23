import type { ContentLoader } from './ContentLoader.ts';
import type { Geometry } from './JgmLoader.ts';
import { VERTEX_STRIDE_FLOATS } from './JgmLoader.ts';
import {
  clamp,
  mat4FromQuat,
  mat4Identity,
  mat4Mul,
  mat4RotateAxis,
  mat4Scale,
  mat4TransformPoint,
  mat4Translate,
  quatFromAxisAngle,
  quatInvert,
  quatMul,
  quatNormalize,
  quatRotateVec3,
  quatSlerp,
  vec3LenSq,
  vec3Normalize,
  type Mat4,
  type Quat,
  type Vec3,
} from './Math3D.ts';
import { Agent, type AgentNeighbor, type AgentSource } from './Agent.ts';
import { curveValue, FluidFlow, MachineClock, MilkContact, MilkEvent, weightedIndex, type CurveKey } from './MapRules.ts';
import { Navigation, type NavigationSource } from './Navigation.ts';
import { ColorType, Jelly, Mt19937, Session, type EventSink, type MoveResult } from './Rules.ts';
import {
  convertMatrix,
  convertRotation,
  convertTriangles,
  readRotation,
  readVec3,
  reversesWinding,
  worldVector,
  type JsonVec3,
  type JsonVec4,
} from './UnitySpace.ts';

export interface ColliderJson {
  id: string;
  name: string;
  type: 'BoxCollider' | 'SphereCollider' | 'CapsuleCollider' | 'MeshCollider' | 'CharacterController';
  bodyId: string;
  meshFile: string;
  localToWorld: JsonVec4[];
  rotation: JsonVec4;
  center: JsonVec3;
  size: JsonVec3;
  worldScale: JsonVec3;
  boundsCenter: JsonVec3;
  boundsSize: JsonVec3;
  radius: number;
  height: number;
  slope: number;
  step: number;
  skin: number;
  minimumMove: number;
  mass: number;
  axis: number;
  layer: number;
  convex: boolean;
  scale: boolean;
}

export interface JellyJson {
  id: string;
  type: number;
  position: JsonVec3;
  rotation: JsonVec4;
  hasAi: boolean;
  speed: number;
  duration: number;
  mass: number;
  colliders: ColliderJson[];
  agent: AgentSource;
}

export interface PlayMapJson extends NavigationSource {
  milk: Array<{
    hiddenRenderers: string[];
    collider: ColliderJson;
    respawnSeconds: number;
  }>;
  chocolate: Array<{
    collider: ColliderJson;
    interval: number;
    flow: number;
    buoyancy: number;
    waveSpeed: number;
    waveForce: number;
    surfaceY: number;
    viscosity: number;
  }>;
  pudding: Array<{
    rendererId: string;
    collider: ColliderJson;
    motion: { seconds: number };
  }>;
  machines: Array<{
    id: string;
    clipSeconds: number;
    pitch: number;
    cooldown: number;
    position: JsonVec3;
    pivot: JsonVec3;
    rotation: JsonVec4;
    rendererIds: string[];
    rotationKeys: CurveKey[];
    choices: Array<{ index: number; weight: number }>;
  }>;
  templates: JellyJson[];
}

export interface PlayScenePhysicsJson {
  spawn: JsonVec3;
  gravity: JsonVec3;
  pushPower: number;
  playerScale: number;
  playerRotation: JsonVec4;
  playerCollider: ColliderJson;
  scaleTrigger: ColliderJson;
  wholeMap?: boolean;
  colliders: ColliderJson[];
  jellies: JellyJson[];
  map?: PlayMapJson;
}

interface WorldTriangle {
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  cx: number; cy: number; cz: number;
  nx: number; ny: number; nz: number;
  isScale: boolean;
}

interface ObbShape {
  kind: 'box';
  id: string;
  isScale: boolean;
  center: Vec3;
  invRot: Quat;
  rot: Quat;
  halfExtents: Vec3;
  minX: number; minY: number; minZ: number;
  maxX: number; maxY: number; maxZ: number;
}

interface CapsuleShape {
  kind: 'capsule';
  id: string;
  isScale: boolean;
  a: Vec3;
  b: Vec3;
  radius: number;
  minX: number; minY: number; minZ: number;
  maxX: number; maxY: number; maxZ: number;
}

interface DynamicSphere {
  bodyId: string;
  initial: Vec3;
  position: Vec3;
  velocity: Vec3;
  rotation: Quat;
  radius: number;
  mass: number;
}

// [id, visualTemplate, colorType, x, y, z, yaw, walking(0|1)]
export type WorldJellyTuple = [number, number, number, number, number, number, number, number];

export interface JellySyncConfig {
  remoteSync: boolean;
  onLocalJellyAbsorbed?: ((jellyId: number, type: ColorType, pos: Vec3) => void) | null;
  onRemoteJellyTouchRequest?: ((jellyId: number) => void) | null;
}

interface JellyEntry {
  source: JellyJson;
  speed: number;
  duration: number;
  inScene: boolean;
  agent: Agent | null;
  fluids: number[];
  colliderOffset: Vec3;
  colliderRadius: number;
  colliderHalfH: number;
  stopGrace: number;
  syncTargetPos: Vec3 | null;
  syncTargetYaw: number;
  syncWalking: boolean;
  hasSyncTarget: boolean;
}

export interface Point2D {
  x: number;
  z: number;
}

export function buildConvexHull2D(points: readonly Point2D[]): Point2D[] {
  if (points.length < 3) return [];
  const sorted = [...points].sort((a, b) => a.x - b.x || a.z - b.z);
  const cross = (o: Point2D, a: Point2D, b: Point2D): number =>
    (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);

  const lower: Point2D[] = [];
  for (const pt of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], pt) <= 1e-9) {
      lower.pop();
    }
    lower.push(pt);
  }

  const upper: Point2D[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const pt = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], pt) <= 1e-9) {
      upper.pop();
    }
    upper.push(pt);
  }

  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

export function circleOverlapsConvexHull2D(
  px: number,
  pz: number,
  radiusSq: number,
  hull: readonly Point2D[]
): boolean {
  if (hull.length < 3) return false;
  let inside = true;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const dx = px - a.x;
    const dz = pz - a.z;
    if (ex * dz - ez * dx < 0) {
      inside = false;
      const lenSq = ex * ex + ez * ez;
      if (lenSq > 1e-12) {
        const t = clamp((dx * ex + dz * ez) / lenSq, 0, 1);
        const cx = a.x + ex * t - px;
        const cz = a.z + ez * t - pz;
        if (cx * cx + cz * cz <= radiusSq) return true;
      } else if (dx * dx + dz * dz <= radiusSq) {
        return true;
      }
    }
  }
  return inside;
}

interface MilkVolume {
  bounds:
    | ObbShape
    | CapsuleShape
    | { kind: 'aabb'; minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number }
    | {
        kind: 'hull2d';
        minX: number;
        minY: number;
        minZ: number;
        maxX: number;
        maxY: number;
        maxZ: number;
        hull: Point2D[];
      };
  contact: MilkContact;
}

interface ChocolateVolume {
  bounds: ObbShape;
  flow: FluidFlow;
  surfaceY: number;
  viscosity: number;
}

interface PuddingVolume {
  bounds: ObbShape;
  duration: number;
  elapsed: number;
  touching: boolean;
}

interface MachineState {
  clock: MachineClock;
  position: Vec3;
  pivot: Vec3;
  axis: Vec3;
  curve: CurveKey[];
  choices: number[];
  weights: number[];
}

function closestPointOnTri(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number
): Vec3 {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return { x: ax, y: ay, z: az };

  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return { x: bx, y: by, z: bz };

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return { x: ax + v * abx, y: ay + v * aby, z: az + v * abz };
  }

  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return { x: cx, y: cy, z: cz };

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return { x: ax + w * acx, y: ay + w * acy, z: az + w * acz };
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return { x: bx + w * (cx - bx), y: by + w * (cy - by), z: bz + w * (cz - bz) };
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return {
    x: ax + abx * v + acx * w,
    y: ay + aby * v + acy * w,
    z: az + abz * v + acz * w,
  };
}

function closestPointsSegmentSegment(a0: Vec3, a1: Vec3, b0: Vec3, b1: Vec3): { pA: Vec3; pB: Vec3 } {
  const dx = a1.x - a0.x, dy = a1.y - a0.y, dz = a1.z - a0.z;
  const ex = b1.x - b0.x, ey = b1.y - b0.y, ez = b1.z - b0.z;
  const rx = a0.x - b0.x, ry = a0.y - b0.y, rz = a0.z - b0.z;
  const a = dx * dx + dy * dy + dz * dz;
  const e = ex * ex + ey * ey + ez * ez;
  const f = ex * rx + ey * ry + ez * rz;

  let s = 0, t = 0;
  if (a <= 1e-10 && e <= 1e-10) {
    return { pA: a0, pB: b0 };
  }
  if (a <= 1e-10) {
    t = clamp(f / e, 0, 1);
  } else {
    const c = dx * rx + dy * ry + dz * rz;
    if (e <= 1e-10) {
      s = clamp(-c / a, 0, 1);
    } else {
      const b = dx * ex + dy * ey + dz * ez;
      const denom = a * e - b * b;
      s = denom !== 0 ? clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a, 0, 1);
      }
    }
  }
  return {
    pA: { x: a0.x + dx * s, y: a0.y + dy * s, z: a0.z + dz * s },
    pB: { x: b0.x + ex * t, y: b0.y + ey * t, z: b0.z + ez * t },
  };
}

function makeObb(source: ColliderJson): ObbShape {
  const model = convertMatrix(source.localToWorld);
  const wScale = readVec3(source.worldScale);
  const sx = Math.abs(wScale.x);
  const sy = Math.abs(wScale.y);
  const sz = Math.abs(wScale.z);
  const rot = quatNormalize(convertRotation(readRotation(source.rotation)));
  const invRot = quatInvert(rot);
  const center = mat4TransformPoint(model, worldVector(source.center));
  const rawSize = readVec3(source.size);
  const halfExtents: Vec3 = {
    x: Math.max(rawSize.x * sx * 0.5, 0.002),
    y: Math.max(rawSize.y * sy * 0.5, 0.002),
    z: Math.max(rawSize.z * sz * 0.5, 0.002),
  };

  // Exact world AABB of rotated box
  const rMat = mat4FromQuat(rot);
  const ex =
    Math.abs(rMat[0]) * halfExtents.x +
    Math.abs(rMat[4]) * halfExtents.y +
    Math.abs(rMat[8]) * halfExtents.z;
  const ey =
    Math.abs(rMat[1]) * halfExtents.x +
    Math.abs(rMat[5]) * halfExtents.y +
    Math.abs(rMat[9]) * halfExtents.z;
  const ez =
    Math.abs(rMat[2]) * halfExtents.x +
    Math.abs(rMat[6]) * halfExtents.y +
    Math.abs(rMat[10]) * halfExtents.z;

  return {
    kind: 'box',
    id: source.id,
    isScale: source.scale,
    center,
    invRot,
    rot,
    halfExtents,
    minX: center.x - ex,
    minY: center.y - ey,
    minZ: center.z - ez,
    maxX: center.x + ex,
    maxY: center.y + ey,
    maxZ: center.z + ez,
  };
}

function makeCapsule(source: ColliderJson): CapsuleShape {
  const model = convertMatrix(source.localToWorld);
  const wScale = readVec3(source.worldScale);
  const scales = [Math.abs(wScale.x), Math.abs(wScale.y), Math.abs(wScale.z)];
  const axis = source.axis;
  const rot = quatNormalize(convertRotation(readRotation(source.rotation)));
  const center = mat4TransformPoint(model, worldVector(source.center));
  const worldRadius = source.radius * Math.max(scales[(axis + 1) % 3], scales[(axis + 2) % 3]);
  const halfCyl = Math.max(0, source.height * scales[axis] * 0.5 - worldRadius);
  const localDir: Vec3 = axis === 0 ? { x: 1, y: 0, z: 0 } : axis === 1 ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 1 };
  const dir = quatRotateVec3(rot, localDir);
  const a: Vec3 = { x: center.x - dir.x * halfCyl, y: center.y - dir.y * halfCyl, z: center.z - dir.z * halfCyl };
  const b: Vec3 = { x: center.x + dir.x * halfCyl, y: center.y + dir.y * halfCyl, z: center.z + dir.z * halfCyl };
  return {
    kind: 'capsule',
    id: source.id,
    isScale: source.scale,
    a,
    b,
    radius: worldRadius,
    minX: Math.min(a.x, b.x) - worldRadius,
    minY: Math.min(a.y, b.y) - worldRadius,
    minZ: Math.min(a.z, b.z) - worldRadius,
    maxX: Math.max(a.x, b.x) + worldRadius,
    maxY: Math.max(a.y, b.y) + worldRadius,
    maxZ: Math.max(a.z, b.z) + worldRadius,
  };
}

function obbOverlapsSphere(obb: ObbShape, pos: Vec3, radius: number): boolean {
  const rel = { x: pos.x - obb.center.x, y: pos.y - obb.center.y, z: pos.z - obb.center.z };
  const local = quatRotateVec3(obb.invRot, rel);
  const cx = clamp(local.x, -obb.halfExtents.x, obb.halfExtents.x);
  const cy = clamp(local.y, -obb.halfExtents.y, obb.halfExtents.y);
  const cz = clamp(local.z, -obb.halfExtents.z, obb.halfExtents.z);
  const dx = local.x - cx;
  const dy = local.y - cy;
  const dz = local.z - cz;
  return dx * dx + dy * dy + dz * dz <= radius * radius;
}

function obbPushCapsule(
  obb: ObbShape,
  capCenter: Vec3,
  halfCyl: number,
  radius: number,
  scaleDepth: number
): { push: Vec3; normal: Vec3 } | null {
  const yShift = obb.isScale ? scaleDepth : 0;
  const qx = capCenter.x;
  const qy = capCenter.y + yShift;
  const qz = capCenter.z;

  let bestPen = 0;
  let bestPush: Vec3 | null = null;
  let bestNormal: Vec3 | null = null;

  // Test 3 samples along the vertical capsule spine against the OBB
  const samples = halfCyl > 1e-4 ? [-halfCyl, 0, halfCyl] : [0];
  for (const offset of samples) {
    const p: Vec3 = { x: qx, y: qy + offset, z: qz };
    const rel = { x: p.x - obb.center.x, y: p.y - obb.center.y, z: p.z - obb.center.z };
    const local = quatRotateVec3(obb.invRot, rel);
    const clampedX = clamp(local.x, -obb.halfExtents.x, obb.halfExtents.x);
    const clampedY = clamp(local.y, -obb.halfExtents.y, obb.halfExtents.y);
    const clampedZ = clamp(local.z, -obb.halfExtents.z, obb.halfExtents.z);

    let dx = local.x - clampedX;
    let dy = local.y - clampedY;
    let dz = local.z - clampedZ;
    const distSq = dx * dx + dy * dy + dz * dz;

    let localNormal: Vec3;
    let pen: number;
    if (distSq > 1e-10) {
      const dist = Math.sqrt(distSq);
      if (dist >= radius) continue;
      pen = radius - dist;
      const inv = 1 / dist;
      localNormal = { x: dx * inv, y: dy * inv, z: dz * inv };
    } else {
      // Capsule sample inside OBB: push out along nearest face
      const px = obb.halfExtents.x - Math.abs(local.x);
      const py = obb.halfExtents.y - Math.abs(local.y);
      const pz = obb.halfExtents.z - Math.abs(local.z);
      if (px <= py && px <= pz) {
        localNormal = { x: local.x >= 0 ? 1 : -1, y: 0, z: 0 };
        pen = px + radius;
      } else if (py <= pz) {
        localNormal = { x: 0, y: local.y >= 0 ? 1 : -1, z: 0 };
        pen = py + radius;
      } else {
        localNormal = { x: 0, y: 0, z: local.z >= 0 ? 1 : -1 };
        pen = pz + radius;
      }
    }

    if (pen > bestPen) {
      bestPen = pen;
      bestNormal = quatRotateVec3(obb.rot, localNormal);
      bestPush = { x: bestNormal.x * pen, y: bestNormal.y * pen, z: bestNormal.z * pen };
    }
  }

  return bestPush && bestNormal ? { push: bestPush, normal: bestNormal } : null;
}

export class PhysicsWorld {
  private readonly spawn: Vec3;
  private readonly gravity: Vec3;
  private readonly pushPower: number;
  private playerScale: number;
  private readonly baseRadius: number;
  private readonly baseHeight: number;
  private readonly stepOffset: number;
  private readonly skinWidth: number;
  private readonly center: Vec3;
  private readonly slopeLimitCos: number;

  private controllerPos: Vec3;
  private scaleDepth = 0;
  private onScale = false;
  private supportedByScale = false;

  private readonly cellSize = 8;
  private readonly staticGrid = new Map<string, number[]>();
  private readonly triangles: WorldTriangle[] = [];
  private readonly obbGrid = new Map<string, number[]>();
  private readonly obbs: ObbShape[] = [];
  private readonly capsules: CapsuleShape[] = [];
  private readonly dynamicSpheres: DynamicSphere[] = [];
  private readonly dynamicById = new Map<string, DynamicSphere>();

  private readonly scaleTriggerCenter: Vec3;
  private readonly scaleTriggerRadius: number;
  private readonly scaleTriggerHalfH: number;

  private readonly jellies: Jelly[] = [];
  private readonly jellyEntries: JellyEntry[] = [];
  private readonly jellyIndexById = new Map<number, number>();
  private nextJellyId = 0;
  private readonly pendingAbsorb: number[] = [];
  private remoteJellySync = false;
  private onLocalJellyAbsorbed: ((jellyId: number, type: ColorType, pos: Vec3) => void) | null = null;
  private onRemoteJellyTouchRequest: ((jellyId: number) => void) | null = null;
  private readonly remoteEatPending = new Map<number, number>();

  private navigation: Navigation | null = null;
  private templates: JellyJson[] = [];
  private readonly milk: MilkVolume[] = [];
  private readonly chocolate: ChocolateVolume[] = [];
  private readonly pudding: PuddingVolume[] = [];
  private readonly machines: MachineState[] = [];
  private readonly milkRenderers = new Map<string, number>();
  private readonly puddingRenderers = new Map<string, number>();
  private readonly rotorRenderers = new Map<string, number>();

  private readonly sceneRef: PlayScenePhysicsJson;
  private readonly random: Mt19937;
  private readonly report?: EventSink;

  private constructor(
    scene: PlayScenePhysicsJson,
    meshes: Map<string, Geometry>,
    report: EventSink | undefined,
    seed: number
  ) {
    this.sceneRef = scene;
    this.report = report;
    this.random = new Mt19937(seed);
    this.spawn = worldVector(scene.spawn);
    this.gravity = worldVector(scene.gravity);
    this.pushPower = scene.pushPower;

    const pc = scene.playerCollider;
    this.playerScale = scene.playerScale;
    this.baseRadius = pc.radius;
    this.baseHeight = pc.height;
    this.stepOffset = pc.step;
    this.skinWidth = pc.skin;
    this.center = worldVector(pc.center);
    this.slopeLimitCos = pc.slope >= 90 ? 0 : Math.cos((pc.slope * Math.PI) / 180);
    this.controllerPos = {
      x: this.spawn.x + this.center.x * this.playerScale,
      y: this.spawn.y + this.center.y * this.playerScale,
      z: this.spawn.z + this.center.z * this.playerScale,
    };

    const st = scene.scaleTrigger;
    this.scaleTriggerCenter = worldVector(st.boundsCenter);
    const stSize = readVec3(st.boundsSize);
    this.scaleTriggerRadius = Math.max(stSize.x, stSize.z) * 0.5;
    this.scaleTriggerHalfH = stSize.y * 0.5;

    for (const c of scene.colliders) {
      this.addWorldShape(c, meshes);
    }

    if (scene.wholeMap && scene.map) {
      this.loadMap(scene.map, meshes);
    }

    for (const j of scene.jellies) {
      this.addJelly(j);
    }
  }

  static async create(
    content: ContentLoader,
    scene: PlayScenePhysicsJson,
    report: EventSink | undefined,
    seed: number
  ): Promise<PhysicsWorld> {
    const meshFiles = new Set<string>();
    for (const c of scene.colliders) {
      if (c.type === 'MeshCollider' && c.meshFile) {
        meshFiles.add(c.meshFile);
      }
    }
    if (scene.wholeMap && scene.map) {
      for (const m of scene.map.milk) {
        if (m.collider.type === 'MeshCollider' && m.collider.meshFile) {
          meshFiles.add(m.collider.meshFile);
        }
      }
    }
    const meshes = new Map<string, Geometry>();
    await Promise.all(
      [...meshFiles].map(async (f) => {
        meshes.set(f, await content.loadGeometry(f));
      })
    );
    return new PhysicsWorld(scene, meshes, report, seed);
  }

  private insertGrid(grid: Map<string, number[]>, idx: number, minX: number, minZ: number, maxX: number, maxZ: number): void {
    const gx0 = Math.floor(minX / this.cellSize);
    const gx1 = Math.floor(maxX / this.cellSize);
    const gz0 = Math.floor(minZ / this.cellSize);
    const gz1 = Math.floor(maxZ / this.cellSize);
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const key = `${gx},${gz}`;
        let cell = grid.get(key);
        if (!cell) {
          cell = [];
          grid.set(key, cell);
        }
        cell.push(idx);
      }
    }
  }

  private addWorldShape(source: ColliderJson, meshes: Map<string, Geometry>): void {
    if (source.bodyId) {
      const model = convertMatrix(source.localToWorld);
      const wScale = readVec3(source.worldScale);
      const maxS = Math.max(Math.abs(wScale.x), Math.abs(wScale.y), Math.abs(wScale.z));
      const pos = mat4TransformPoint(model, worldVector(source.center));
      const sphere: DynamicSphere = {
        bodyId: source.bodyId,
        initial: { ...pos },
        position: { ...pos },
        velocity: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        radius: source.radius * maxS,
        mass: Math.max(0.01, source.mass),
      };
      this.dynamicSpheres.push(sphere);
      this.dynamicById.set(source.bodyId, sphere);
      return;
    }

    if (source.type === 'BoxCollider') {
      const obb = makeObb(source);
      const idx = this.obbs.length;
      this.obbs.push(obb);
      this.insertGrid(this.obbGrid, idx, obb.minX, obb.minZ, obb.maxX, obb.maxZ);
    } else if (source.type === 'CapsuleCollider') {
      this.capsules.push(makeCapsule(source));
    } else if (source.type === 'MeshCollider') {
      const geom = meshes.get(source.meshFile);
      if (!geom) return;
      const model = convertMatrix(source.localToWorld);
      const rev = reversesWinding(model);
      let indices = geom.indices;
      if (rev) {
        indices = new Uint32Array(geom.indices);
        convertTriangles(indices);
      }
      const verts = geom.vertices;
      const wx = new Float32Array(geom.vertexCount);
      const wy = new Float32Array(geom.vertexCount);
      const wz = new Float32Array(geom.vertexCount);
      for (let i = 0; i < geom.vertexCount; i++) {
        const b = i * VERTEX_STRIDE_FLOATS;
        const p = mat4TransformPoint(model, { x: verts[b], y: verts[b + 1], z: verts[b + 2] });
        wx[i] = p.x;
        wy[i] = p.y;
        wz[i] = p.z;
      }
      for (let t = 0; t + 2 < indices.length; t += 3) {
        const ia = indices[t], ib = indices[t + 1], ic = indices[t + 2];
        const ax = wx[ia], ay = wy[ia], az = wz[ia];
        const bx = wx[ib], by = wy[ib], bz = wz[ib];
        const cx = wx[ic], cy = wy[ic], cz = wz[ic];
        const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
        const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
        let nx = e1y * e2z - e1z * e2y;
        let ny = e1z * e2x - e1x * e2z;
        let nz = e1x * e2y - e1y * e2x;
        const lenSq = nx * nx + ny * ny + nz * nz;
        if (lenSq < 1e-12) continue;
        const inv = 1 / Math.sqrt(lenSq);
        nx *= inv;
        ny *= inv;
        nz *= inv;
        const idx = this.triangles.length;
        this.triangles.push({ ax, ay, az, bx, by, bz, cx, cy, cz, nx, ny, nz, isScale: source.scale });
        this.insertGrid(
          this.staticGrid,
          idx,
          Math.min(ax, bx, cx),
          Math.min(az, bz, cz),
          Math.max(ax, bx, cx),
          Math.max(az, bz, cz)
        );
      }
    }
  }

  private loadMap(map: PlayMapJson, meshes: Map<string, Geometry>): void {
    this.navigation = new Navigation(map);
    this.templates = map.templates;

    for (const item of map.milk) {
      const volIdx = this.milk.length;
      for (const id of item.hiddenRenderers) {
        this.milkRenderers.set(id, volIdx);
      }
      const c = item.collider;
      let bounds: MilkVolume['bounds'] | null = null;
      if (c.type === 'BoxCollider') {
        bounds = makeObb(c);
      } else if (c.type === 'MeshCollider' && c.meshFile) {
        const geom = meshes.get(c.meshFile);
        if (geom && geom.vertexCount > 0) {
          const model = convertMatrix(c.localToWorld);
          const pts: Point2D[] = new Array(geom.vertexCount);
          let minX = Infinity, minY = Infinity, minZ = Infinity;
          let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
          for (let i = 0; i < geom.vertexCount; i++) {
            const b = i * VERTEX_STRIDE_FLOATS;
            const v = mat4TransformPoint(model, {
              x: geom.vertices[b],
              y: geom.vertices[b + 1],
              z: geom.vertices[b + 2],
            });
            pts[i] = { x: v.x, z: v.z };
            if (v.x < minX) minX = v.x;
            if (v.x > maxX) maxX = v.x;
            if (v.y < minY) minY = v.y;
            if (v.y > maxY) maxY = v.y;
            if (v.z < minZ) minZ = v.z;
            if (v.z > maxZ) maxZ = v.z;
          }
          const hull = buildConvexHull2D(pts);
          if (hull.length >= 3) {
            bounds = { kind: 'hull2d', minX, minY, minZ, maxX, maxY, maxZ, hull };
          }
        }
      }
      if (!bounds) {
        const bc = worldVector(c.boundsCenter);
        const bs = readVec3(c.boundsSize);
        bounds = {
          kind: 'aabb',
          minX: bc.x - bs.x * 0.5,
          minY: bc.y - bs.y * 0.5,
          minZ: bc.z - bs.z * 0.5,
          maxX: bc.x + bs.x * 0.5,
          maxY: bc.y + bs.y * 0.5,
          maxZ: bc.z + bs.z * 0.5,
        };
      }
      this.milk.push({ bounds, contact: new MilkContact(item.respawnSeconds) });
    }

    for (const item of map.chocolate) {
      this.chocolate.push({
        bounds: makeObb(item.collider),
        flow: new FluidFlow(item.interval, item.flow, item.buoyancy, item.waveSpeed, item.waveForce, this.random),
        surfaceY: item.surfaceY,
        viscosity: item.viscosity,
      });
    }

    for (const item of map.pudding) {
      this.puddingRenderers.set(item.rendererId, this.pudding.length);
      this.pudding.push({
        bounds: makeObb(item.collider),
        duration: item.motion.seconds,
        elapsed: -1,
        touching: false,
      });
    }

    for (const item of map.machines) {
      const rot = convertRotation(readRotation(item.rotation));
      this.rotorRenderers.set(item.rendererIds[0] ?? '', this.machines.length);
      for (const id of item.rendererIds) {
        this.rotorRenderers.set(id, this.machines.length);
      }
      this.machines.push({
        clock: new MachineClock(item.clipSeconds / item.pitch, item.cooldown),
        position: worldVector(item.position),
        pivot: worldVector(item.pivot),
        axis: quatRotateVec3(rot, { x: 0, y: 0, z: 1 }),
        curve: item.rotationKeys,
        choices: item.choices.map((ch) => ch.index),
        weights: item.choices.map((ch) => ch.weight),
      });
    }
  }

  private addJelly(source: JellyJson, placement?: Vec3, visualTemplate = -1, explicitId?: number): void {
    const id = explicitId !== undefined ? explicitId : this.nextJellyId++;
    if (id >= this.nextJellyId) {
      this.nextJellyId = id + 1;
    }

    const jelly = new Jelly();
    jelly.id = id;
    jelly.type = source.type as ColorType;
    const authored = worldVector(source.position);
    jelly.position = placement ? { ...placement } : { ...authored };
    jelly.visualTemplate = visualTemplate;
    jelly.aiEnabled = source.hasAi;

    const c = source.colliders[0];
    let colliderOffset: Vec3 = { x: 0, y: 0, z: 0 };
    let colliderRadius = 1.1;
    let colliderHalfH = 0.5;
    if (c) {
      const bc = worldVector(c.boundsCenter);
      const bs = readVec3(c.boundsSize);
      colliderOffset = { x: bc.x - authored.x, y: bc.y - authored.y, z: bc.z - authored.z };
      colliderRadius = Math.max(bs.x, bs.z) * 0.5;
      colliderHalfH = Math.max(0, bs.y * 0.5 - colliderRadius);
    }

    let agent: Agent | null = null;
    if (!this.remoteJellySync && this.navigation && source.agent.kind !== '') {
      agent = new Agent(source.agent, convertRotation(readRotation(source.rotation)), this.random);
      const bound = agent.bind(this.navigation, jelly.position);
      if (this.report) {
        this.report(bound ? 'AgentBound' : 'AgentOffMesh', this.jellies.length);
      }
    }

    this.jellyIndexById.set(id, this.jellies.length);
    this.jellies.push(jelly);
    this.jellyEntries.push({
      source,
      speed: source.speed,
      duration: source.duration,
      inScene: true,
      agent,
      fluids: [],
      colliderOffset,
      colliderRadius,
      colliderHalfH,
      stopGrace: 0,
      syncTargetPos: null,
      syncTargetYaw: 0,
      syncWalking: false,
      hasSyncTarget: false,
    });
  }

  resetWorldEntitiesForMatch(seed: number): void {
    this.random.seed(seed);
    this.jellies.length = 0;
    this.jellyEntries.length = 0;
    this.jellyIndexById.clear();
    this.pendingAbsorb.length = 0;
    this.remoteEatPending.clear();
    this.nextJellyId = 0;

    if (this.sceneRef.wholeMap && this.sceneRef.map) {
      const map = this.sceneRef.map;
      for (let i = 0; i < this.milk.length && i < map.milk.length; i++) {
        this.milk[i].contact = new MilkContact(map.milk[i].respawnSeconds);
      }
      for (let i = 0; i < this.chocolate.length && i < map.chocolate.length; i++) {
        const item = map.chocolate[i];
        this.chocolate[i].flow = new FluidFlow(
          item.interval,
          item.flow,
          item.buoyancy,
          item.waveSpeed,
          item.waveForce,
          this.random
        );
      }
      for (let i = 0; i < this.machines.length && i < map.machines.length; i++) {
        const item = map.machines[i];
        this.machines[i].clock = new MachineClock(item.clipSeconds / item.pitch, item.cooldown);
      }
    }

    for (const p of this.pudding) {
      p.elapsed = -1;
      p.touching = false;
    }

    for (const sp of this.dynamicSpheres) {
      sp.position = { ...sp.initial };
      sp.velocity = { x: 0, y: 0, z: 0 };
      sp.rotation = { x: 0, y: 0, z: 0, w: 1 };
    }

    for (const j of this.sceneRef.jellies) {
      this.addJelly(j);
    }
  }

  setJellySyncConfig(cfg: JellySyncConfig): void {
    const wasRemote = this.remoteJellySync;
    this.onLocalJellyAbsorbed = cfg.onLocalJellyAbsorbed ?? null;
    this.onRemoteJellyTouchRequest = cfg.onRemoteJellyTouchRequest ?? null;
    this.remoteJellySync = cfg.remoteSync;

    if (wasRemote && !cfg.remoteSync) {
      this.remoteEatPending.clear();
      for (let i = 0; i < this.jellies.length; i++) {
        const jelly = this.jellies[i];
        const entry = this.jellyEntries[i];
        entry.hasSyncTarget = false;
        entry.syncTargetPos = null;
        if (entry.inScene && !jelly.isConsumed() && jelly.aiEnabled && !entry.agent && this.navigation && entry.source.agent.kind !== '') {
          const agent = new Agent(entry.source.agent, convertRotation(readRotation(entry.source.rotation)), this.random);
          agent.bind(this.navigation, jelly.position);
          entry.agent = agent;
        }
      }
    }
  }

  exportWorldJellies(): WorldJellyTuple[] {
    const out: WorldJellyTuple[] = [];
    for (let i = 0; i < this.jellies.length; i++) {
      const jelly = this.jellies[i];
      const entry = this.jellyEntries[i];
      if (!entry.inScene || jelly.isConsumed()) continue;
      const yaw = 2 * Math.atan2(jelly.rotation.y, jelly.rotation.w);
      out.push([
        jelly.id,
        jelly.visualTemplate,
        jelly.type,
        Math.round(jelly.position.x * 100) / 100,
        Math.round(jelly.position.y * 100) / 100,
        Math.round(jelly.position.z * 100) / 100,
        Math.round(yaw * 100) / 100,
        jelly.walking ? 1 : 0,
      ]);
    }
    return out;
  }

  tryConsumeJellyById(jellyId: number): { id: number; type: ColorType; x: number; y: number; z: number } | null {
    const idx = this.jellyIndexById.get(jellyId);
    if (idx === undefined) return null;
    const jelly = this.jellies[idx];
    const entry = this.jellyEntries[idx];
    if (!entry.inScene || jelly.isConsumed()) return null;
    jelly.consumed = true;
    jelly.absorbing = false;
    entry.inScene = false;
    this.remoteEatPending.delete(jellyId);
    return {
      id: jelly.id,
      type: jelly.type,
      x: jelly.position.x,
      y: jelly.position.y,
      z: jelly.position.z,
    };
  }

  applyWorldJelliesSnapshot(tuples: readonly WorldJellyTuple[]): void {
    const seen = new Set<number>();
    for (let i = 0; i < tuples.length; i++) {
      const t = tuples[i];
      const id = t[0];
      const visualTemplate = t[1];
      const colorType = t[2];
      const x = t[3];
      const y = t[4];
      const z = t[5];
      const yaw = t[6];
      const walking = t[7] !== 0;

      seen.add(id);
      let idx = this.jellyIndexById.get(id);
      if (idx === undefined) {
        const src = visualTemplate >= 0 && this.templates[visualTemplate]
          ? this.templates[visualTemplate]
          : this.sceneRef.jellies[id];
        if (!src) continue;
        this.addJelly(src, { x, y, z }, visualTemplate, id);
        idx = this.jellyIndexById.get(id);
        if (idx === undefined) continue;
        this.jellies[idx].type = colorType as ColorType;
        this.jellies[idx].rotation = quatFromAxisAngle({ x: 0, y: 1, z: 0 }, yaw);
      }

      const jelly = this.jellies[idx];
      const entry = this.jellyEntries[idx];
      entry.inScene = true;
      jelly.consumed = false;
      jelly.absorbing = false;
      entry.syncTargetPos = { x, y, z };
      entry.syncTargetYaw = yaw;
      entry.syncWalking = walking;
      entry.hasSyncTarget = true;

      const dx = x - jelly.position.x;
      const dy = y - jelly.position.y;
      const dz = z - jelly.position.z;
      if (dx * dx + dy * dy + dz * dz > 100) {
        jelly.position = { x, y, z };
        jelly.rotation = quatFromAxisAngle({ x: 0, y: 1, z: 0 }, yaw);
      }
    }

    for (let i = 0; i < this.jellies.length; i++) {
      const jelly = this.jellies[i];
      const entry = this.jellyEntries[i];
      if (entry.inScene && !seen.has(jelly.id)) {
        jelly.consumed = true;
        jelly.absorbing = false;
        entry.inScene = false;
        this.remoteEatPending.delete(jelly.id);
      }
    }
  }

  applyRemoteJellyConsumed(jellyId: number): boolean {
    this.remoteEatPending.delete(jellyId);
    const idx = this.jellyIndexById.get(jellyId);
    if (idx === undefined) return false;
    this.jellies[idx].consumed = true;
    this.jellies[idx].absorbing = false;
    this.jellyEntries[idx].inScene = false;
    return true;
  }

  playerPosition(): Vec3 {
    return {
      x: this.controllerPos.x - this.center.x * this.playerScale,
      y: this.controllerPos.y - this.center.y * this.playerScale,
      z: this.controllerPos.z - this.center.z * this.playerScale,
    };
  }

  placePlayer(position: Vec3): void {
    this.controllerPos = {
      x: position.x + this.center.x * this.playerScale,
      y: position.y + this.center.y * this.playerScale,
      z: position.z + this.center.z * this.playerScale,
    };
    this.supportedByScale = false;
  }

  setPlayerScale(scale: number): void {
    if (this.playerScale === scale) return;
    const pos = this.playerPosition();
    this.playerScale = scale;
    this.placePlayer(pos);
  }

  setScaleDepth(depth: number): void {
    this.scaleDepth = depth;
  }

  private getCapsuleDims(): { radius: number; halfCyl: number; skin: number; step: number } {
    return {
      radius: this.baseRadius * this.playerScale,
      halfCyl: Math.max(0, (this.baseHeight - 2 * this.baseRadius) * 0.5 * this.playerScale),
      skin: this.skinWidth * this.playerScale,
      step: this.stepOffset * this.playerScale,
    };
  }

  private resolveAt(
    pos: Vec3,
    moveDir: Vec3,
    pushedSet: Set<DynamicSphere>
  ): { grounded: boolean; ceiling: boolean; scaleGround: boolean } {
    const { radius, halfCyl, skin } = this.getCapsuleDims();
    const r = radius + skin * 0.5;
    let grounded = false;
    let ceiling = false;
    let scaleGround = false;

    for (let iter = 0; iter < 4; iter++) {
      const minX = pos.x - r - 0.1;
      const maxX = pos.x + r + 0.1;
      const minY = pos.y - halfCyl - r - 0.1;
      const maxY = pos.y + halfCyl + r + 0.1;
      const minZ = pos.z - r - 0.1;
      const maxZ = pos.z + r + 0.1;

      const gx0 = Math.floor(minX / this.cellSize);
      const gx1 = Math.floor(maxX / this.cellSize);
      const gz0 = Math.floor(minZ / this.cellSize);
      const gz1 = Math.floor(maxZ / this.cellSize);

      // 1. OBB colliders
      const seenObb = new Set<number>();
      for (let gx = gx0; gx <= gx1; gx++) {
        for (let gz = gz0; gz <= gz1; gz++) {
          const cell = this.obbGrid.get(`${gx},${gz}`);
          if (!cell) continue;
          for (const idx of cell) {
            if (seenObb.has(idx)) continue;
            seenObb.add(idx);
            const obb = this.obbs[idx];
            const yOff = obb.isScale ? this.scaleDepth : 0;
            if (
              maxX < obb.minX || minX > obb.maxX ||
              maxY + yOff < obb.minY || minY + yOff > obb.maxY ||
              maxZ < obb.minZ || minZ > obb.maxZ
            ) {
              continue;
            }
            const res = obbPushCapsule(obb, pos, halfCyl, r, this.scaleDepth);
            if (res) {
              pos.x += res.push.x;
              pos.y += res.push.y;
              pos.z += res.push.z;
              if (res.normal.y > Math.max(0.15, this.slopeLimitCos)) {
                grounded = true;
                if (obb.isScale) scaleGround = true;
              }
              if (res.normal.y < -0.5) ceiling = true;
            }
          }
        }
      }

      // 2. Capsule colliders
      for (const cap of this.capsules) {
        if (
          maxX < cap.minX || minX > cap.maxX ||
          maxY < cap.minY || minY > cap.maxY ||
          maxZ < cap.minZ || minZ > cap.maxZ
        ) {
          continue;
        }
        const segA = { x: pos.x, y: pos.y - halfCyl, z: pos.z };
        const segB = { x: pos.x, y: pos.y + halfCyl, z: pos.z };
        const { pA, pB } = closestPointsSegmentSegment(segA, segB, cap.a, cap.b);
        const dx = pA.x - pB.x, dy = pA.y - pB.y, dz = pA.z - pB.z;
        const distSq = dx * dx + dy * dy + dz * dz;
        const sumR = r + cap.radius;
        if (distSq < sumR * sumR && distSq > 1e-12) {
          const dist = Math.sqrt(distSq);
          const pen = sumR - dist;
          const nx = dx / dist, ny = dy / dist, nz = dz / dist;
          pos.x += nx * pen;
          pos.y += ny * pen;
          pos.z += nz * pen;
          if (ny > Math.max(0.15, this.slopeLimitCos)) grounded = true;
          if (ny < -0.5) ceiling = true;
        }
      }

      // 3. Triangle meshes (scale-aware)
      const seenTri = new Set<number>();
      for (let gx = gx0; gx <= gx1; gx++) {
        for (let gz = gz0; gz <= gz1; gz++) {
          const cell = this.staticGrid.get(`${gx},${gz}`);
          if (!cell) continue;
          for (const tIdx of cell) {
            if (seenTri.has(tIdx)) continue;
            seenTri.add(tIdx);
            const t = this.triangles[tIdx];
            const yShift = t.isScale ? this.scaleDepth : 0;
            const ay = t.ay - yShift, by = t.by - yShift, cy = t.cy - yShift;
            if (
              maxX < Math.min(t.ax, t.bx, t.cx) || minX > Math.max(t.ax, t.bx, t.cx) ||
              maxY < Math.min(ay, by, cy) || minY > Math.max(ay, by, cy) ||
              maxZ < Math.min(t.az, t.bz, t.cz) || minZ > Math.max(t.az, t.bz, t.cz)
            ) {
              continue;
            }
            const midY = (ay + by + cy) / 3;
            const sy0 = pos.y - halfCyl;
            const sy1 = pos.y + halfCyl;
            const testY = clamp(midY, sy0, sy1);
            // Evaluate at bottom sphere, top sphere, and clamped midpoint
            const ys = halfCyl > 1e-4 ? [sy0, testY, sy1] : [pos.y];
            for (const qy of ys) {
              const cp = closestPointOnTri(pos.x, qy, pos.z, t.ax, ay, t.az, t.bx, by, t.bz, t.cx, cy, t.cz);
              const dx = pos.x - cp.x;
              const dy = qy - cp.y;
              const dz = pos.z - cp.z;
              const distSq = dx * dx + dy * dy + dz * dz;
              if (distSq < r * r && distSq > 1e-12) {
                const dist = Math.sqrt(distSq);
                // Ignore backface pushes for thin single-sided faces unless shallow
                if (dx * t.nx + dy * t.ny + dz * t.nz < -r * 0.65) continue;
                const pen = r - dist;
                const nx = dx / dist, ny = dy / dist, nz = dz / dist;
                pos.x += nx * pen;
                pos.y += ny * pen;
                pos.z += nz * pen;
                if (ny > Math.max(0.15, this.slopeLimitCos)) {
                  grounded = true;
                  if (t.isScale) scaleGround = true;
                }
                if (ny < -0.5) ceiling = true;
              }
            }
          }
        }
      }

      // 4. Dynamic pushable spheres
      for (const sp of this.dynamicSpheres) {
        const sy = clamp(sp.position.y, pos.y - halfCyl, pos.y + halfCyl);
        const dx = pos.x - sp.position.x;
        const dy = sy - sp.position.y;
        const dz = pos.z - sp.position.z;
        const distSq = dx * dx + dy * dy + dz * dz;
        const sumR = r + sp.radius;
        if (distSq < sumR * sumR && distSq > 1e-12) {
          const dist = Math.sqrt(distSq);
          const pen = sumR - dist;
          const nx = dx / dist, ny = dy / dist, nz = dz / dist;
          pos.x += nx * pen;
          pos.y += ny * pen;
          pos.z += nz * pen;
          if (ny > Math.max(0.15, this.slopeLimitCos)) grounded = true;

          const hLenSq = moveDir.x * moveDir.x + moveDir.z * moveDir.z;
          if (moveDir.y >= -0.3 && hLenSq > 1e-8 && !pushedSet.has(sp)) {
            pushedSet.add(sp);
            const hLen = Math.sqrt(hLenSq);
            const hx = moveDir.x / hLen;
            const hz = moveDir.z / hLen;
            const impulse = this.pushPower / sp.mass;
            sp.velocity.x += hx * impulse;
            sp.velocity.z += hz * impulse;
            if (this.report) {
              this.report('SpherePushed', 0);
            }
          }
        }
      }
    }

    return { grounded, ceiling, scaleGround };
  }

  private checkJellyTouch(pos: Vec3): void {
    const { radius, halfCyl } = this.getCapsuleDims();
    for (let i = 0; i < this.jellies.length; i++) {
      const jelly = this.jellies[i];
      const entry = this.jellyEntries[i];
      if (!entry.inScene || jelly.absorbing || jelly.isConsumed()) continue;
      const jx = jelly.position.x + entry.colliderOffset.x;
      const jy = jelly.position.y + entry.colliderOffset.y;
      const jz = jelly.position.z + entry.colliderOffset.z;
      const { pA, pB } = closestPointsSegmentSegment(
        { x: pos.x, y: pos.y - halfCyl, z: pos.z },
        { x: pos.x, y: pos.y + halfCyl, z: pos.z },
        { x: jx, y: jy - entry.colliderHalfH, z: jz },
        { x: jx, y: jy + entry.colliderHalfH, z: jz }
      );
      const dx = pA.x - pB.x, dy = pA.y - pB.y, dz = pA.z - pB.z;
      const sumR = radius + entry.colliderRadius + 0.15;
      if (dx * dx + dy * dy + dz * dz <= sumR * sumR) {
        this.pendingAbsorb.push(i);
      }
    }
  }

  private startPending(): void {
    if (this.remoteJellySync) {
      const now = performance.now();
      for (const idx of this.pendingAbsorb) {
        const jelly = this.jellies[idx];
        const entry = this.jellyEntries[idx];
        if (!entry.inScene || jelly.isConsumed()) continue;
        const prev = this.remoteEatPending.get(jelly.id) ?? 0;
        if (now - prev >= 350) {
          this.remoteEatPending.set(jelly.id, now);
          this.onRemoteJellyTouchRequest?.(jelly.id);
        }
      }
      this.pendingAbsorb.length = 0;
      return;
    }

    for (const idx of this.pendingAbsorb) {
      const jelly = this.jellies[idx];
      if (!jelly.begin()) continue;
      if (this.report) {
        this.report('AbsorptionStarted', idx);
      }
    }
    this.pendingAbsorb.length = 0;
  }

  movePlayer(delta: Vec3, _seconds: number, allowGroundSnap = false): MoveResult {
    this.pendingAbsorb.length = 0;
    this.supportedByScale = false;
    const pushedSet = new Set<DynamicSphere>();
    const moveDir = vec3LenSq(delta) > 0 ? vec3Normalize(delta) : { x: 0, y: 0, z: 0 };
    const { radius, step } = this.getCapsuleDims();

    const maxStepDist = Math.max(0.25, radius * 0.4);
    const totalHoriz = Math.hypot(delta.x, delta.z);
    const hSteps = Math.max(1, Math.ceil(totalHoriz / maxStepDist));
    const hx = delta.x / hSteps;
    const hz = delta.z / hSteps;

    const pos = { ...this.controllerPos };
    let grounded = false;
    let ceiling = false;
    let scaleGround = false;

    // Horizontal pass with step-up support
    for (let i = 0; i < hSteps; i++) {
      const prev = { ...pos };
      pos.x += hx;
      pos.z += hz;
      const res = this.resolveAt(pos, moveDir, pushedSet);
      grounded = grounded || res.grounded;
      scaleGround = scaleGround || res.scaleGround;

      if (step > 0.01 && (Math.abs(hx) > 1e-5 || Math.abs(hz) > 1e-5)) {
        const stepDist = Math.hypot(hx, hz);
        const moved = Math.hypot(pos.x - prev.x, pos.z - prev.z);
        if (moved < stepDist * 0.85) {
          const stepped = { x: prev.x + hx, y: prev.y + step, z: prev.z + hz };
          this.resolveAt(stepped, moveDir, pushedSet);
          stepped.y -= step;
          const downRes = this.resolveAt(stepped, moveDir, pushedSet);
          const steppedMoved = Math.hypot(stepped.x - prev.x, stepped.z - prev.z);
          if (downRes.grounded && steppedMoved > moved + 0.005 && stepped.y <= prev.y + step + 0.02) {
            pos.x = stepped.x;
            pos.y = stepped.y;
            pos.z = stepped.z;
            grounded = grounded || downRes.grounded;
            scaleGround = scaleGround || downRes.scaleGround;
          }
        }
      }
      this.checkJellyTouch(pos);
    }

    // Vertical pass
    const vSteps = Math.max(1, Math.ceil(Math.abs(delta.y) / maxStepDist));
    const vy = delta.y / vSteps;
    for (let i = 0; i < vSteps; i++) {
      pos.y += vy;
      const res = this.resolveAt(pos, moveDir, pushedSet);
      if (res.grounded) grounded = true;
      if (res.ceiling) ceiling = true;
      if (res.scaleGround) scaleGround = true;
      this.checkJellyTouch(pos);
    }

    // Ground probe / downward slope snap when moving downward
    if (!grounded && delta.y <= 0) {
      if (allowGroundSnap) {
        const snapDist = Math.min(step, 0.22 * this.playerScale);
        const probe = { x: pos.x, y: pos.y - snapDist, z: pos.z };
        const probeRes = this.resolveAt(probe, moveDir, pushedSet);
        if (
          probeRes.grounded &&
          probe.y <= pos.y + 0.01 &&
          probe.y >= pos.y - snapDist - 0.01 &&
          Math.hypot(probe.x - pos.x, probe.z - pos.z) < 0.08 * this.playerScale
        ) {
          pos.y = Math.min(pos.y, probe.y);
          grounded = true;
          if (probeRes.scaleGround) scaleGround = true;
        }
      } else {
        const probe = { x: pos.x, y: pos.y - 0.06 * this.playerScale, z: pos.z };
        const probeRes = this.resolveAt(probe, moveDir, pushedSet);
        if (probeRes.grounded) {
          grounded = true;
          if (probeRes.scaleGround) scaleGround = true;
        }
      }
    }

    this.controllerPos = pos;
    this.startPending();
    this.supportedByScale = scaleGround && grounded;

    return {
      position: this.playerPosition(),
      grounded,
      ceiling,
    };
  }

  preparePhysics(seconds: number): void {
    if (this.remoteJellySync) {
      const alpha = 1 - Math.exp(-16 * seconds);
      for (let i = 0; i < this.jellies.length; i++) {
        const jelly = this.jellies[i];
        const entry = this.jellyEntries[i];
        if (!entry.inScene || jelly.isConsumed() || !entry.hasSyncTarget || !entry.syncTargetPos) continue;
        jelly.position.x += (entry.syncTargetPos.x - jelly.position.x) * alpha;
        jelly.position.y += (entry.syncTargetPos.y - jelly.position.y) * alpha;
        jelly.position.z += (entry.syncTargetPos.z - jelly.position.z) * alpha;
        const targetRot = quatFromAxisAngle({ x: 0, y: 1, z: 0 }, entry.syncTargetYaw);
        jelly.rotation = quatSlerp(jelly.rotation, targetRot, alpha);
        if (entry.syncWalking) {
          jelly.walkTime = jelly.walking ? jelly.walkTime + seconds : 0;
          jelly.walking = true;
        } else {
          jelly.walking = false;
        }
      }

      for (const sp of this.dynamicSpheres) {
        for (const vol of this.chocolate) {
          if (obbOverlapsSphere(vol.bounds, sp.position, sp.radius)) {
            const acc = vol.flow.acceleration(sp.position.y, vol.surfaceY);
            sp.velocity.x += acc.x * seconds;
            sp.velocity.y += acc.y * seconds;
            sp.velocity.z += acc.z * seconds;
          }
        }
      }
      return;
    }

    const target = this.playerPosition();
    for (let i = 0; i < this.jellies.length; i++) {
      const jelly = this.jellies[i];
      const entry = this.jellyEntries[i];
      if (!entry.inScene) continue;

      jelly.fixedUpdate(seconds, target, entry.speed, entry.duration);
      if (jelly.aiEnabled && entry.agent && entry.agent.isBound()) {
        const neighbors: AgentNeighbor[] = [];
        for (let j = 0; j < this.jellies.length; j++) {
          if (j === i) continue;
          const other = this.jellies[j];
          const otherEntry = this.jellyEntries[j];
          if (!otherEntry.inScene || !other.aiEnabled || !otherEntry.agent) continue;
          const dx = jelly.position.x - other.position.x;
          const dy = jelly.position.y - other.position.y;
          const dz = jelly.position.z - other.position.z;
          if (dx * dx + dy * dy + dz * dz < 36) {
            neighbors.push({
              position: other.position,
              radius: otherEntry.agent.radius(),
              priority: otherEntry.agent.priority(),
            });
          }
        }
        const motion = entry.agent.advance(this.navigation!, seconds, neighbors, this.random);
        jelly.position = motion.position;
        jelly.rotation = motion.rotation;
        if (motion.walking) {
          jelly.walkTime = jelly.walking ? jelly.walkTime + seconds : 0;
          jelly.walking = true;
          entry.stopGrace = 3;
        } else if (entry.stopGrace > 0 && jelly.walking) {
          entry.stopGrace--;
          jelly.walkTime += seconds;
        } else {
          jelly.walking = false;
        }
        if (this.report && motion.started) {
          this.report(entry.agent.isPatrol() ? 'PatrolDeparted' : 'WanderDeparted', i);
        }
        if (this.report && motion.arrived) {
          this.report(entry.agent.isPatrol() ? 'PatrolWaiting' : 'WanderWaiting', i);
        }
      }

      for (const cIdx of entry.fluids) {
        const vol = this.chocolate[cIdx];
        const acc = vol.flow.acceleration(jelly.position.y, vol.surfaceY);
        jelly.velocity.x += acc.x * seconds;
        jelly.velocity.y += acc.y * seconds;
        jelly.velocity.z += acc.z * seconds;
      }
    }

    for (const sp of this.dynamicSpheres) {
      for (const vol of this.chocolate) {
        if (obbOverlapsSphere(vol.bounds, sp.position, sp.radius)) {
          const acc = vol.flow.acceleration(sp.position.y, vol.surfaceY);
          sp.velocity.x += acc.x * seconds;
          sp.velocity.y += acc.y * seconds;
          sp.velocity.z += acc.z * seconds;
        }
      }
    }
  }

  private applyGroundContactResponse(vel: Vec3, nx: number, ny: number, nz: number, friction: number): void {
    const vn = vel.x * nx + vel.y * ny + vel.z * nz;
    if (vn >= 0) return;
    vel.x -= nx * vn;
    vel.y -= ny * vn;
    vel.z -= nz * vn;
    if (friction <= 0 || ny <= 0.35) return;

    const tangentSpeed = Math.hypot(vel.x, vel.y, vel.z);
    if (tangentSpeed <= 1e-8) return;
    const stopImpulse = friction * Math.abs(vn);
    if (tangentSpeed <= stopImpulse || (ny > 0.7 && tangentSpeed < 0.35 && friction >= 0.5)) {
      vel.x = 0;
      vel.y = 0;
      vel.z = 0;
    } else {
      const scale = Math.max(0, 1 - stopImpulse / tangentSpeed);
      vel.x *= scale;
      vel.y *= scale;
      vel.z *= scale;
    }
  }

  private resolveSphereWorld(pos: Vec3, vel: Vec3, radius: number, damping: number, friction = 0): void {
    const damp = Math.exp(-damping * 0.02);
    vel.x *= damp;
    vel.y *= damp;
    vel.z *= damp;

    const minX = pos.x - radius, maxX = pos.x + radius;
    const minY = pos.y - radius, maxY = pos.y + radius;
    const minZ = pos.z - radius, maxZ = pos.z + radius;
    const gx0 = Math.floor(minX / this.cellSize);
    const gx1 = Math.floor(maxX / this.cellSize);
    const gz0 = Math.floor(minZ / this.cellSize);
    const gz1 = Math.floor(maxZ / this.cellSize);

    const seenObb = new Set<number>();
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const cell = this.obbGrid.get(`${gx},${gz}`);
        if (!cell) continue;
        for (const idx of cell) {
          if (seenObb.has(idx)) continue;
          seenObb.add(idx);
          const obb = this.obbs[idx];
          if (maxX < obb.minX || minX > obb.maxX || maxY < obb.minY || minY > obb.maxY || maxZ < obb.minZ || minZ > obb.maxZ) {
            continue;
          }
          const res = obbPushCapsule(obb, pos, 0, radius, this.scaleDepth);
          if (res) {
            pos.x += res.push.x;
            pos.y += res.push.y;
            pos.z += res.push.z;
            this.applyGroundContactResponse(vel, res.normal.x, res.normal.y, res.normal.z, friction);
          }
        }
      }
    }

    for (const cap of this.capsules) {
      if (maxX < cap.minX || minX > cap.maxX || maxY < cap.minY || minY > cap.maxY || maxZ < cap.minZ || minZ > cap.maxZ) {
        continue;
      }
      const { pB } = closestPointsSegmentSegment(pos, pos, cap.a, cap.b);
      const dx = pos.x - pB.x, dy = pos.y - pB.y, dz = pos.z - pB.z;
      const distSq = dx * dx + dy * dy + dz * dz;
      const sumR = radius + cap.radius;
      if (distSq < sumR * sumR && distSq > 1e-12) {
        const dist = Math.sqrt(distSq);
        const pen = sumR - dist;
        const nx = dx / dist, ny = dy / dist, nz = dz / dist;
        pos.x += nx * pen;
        pos.y += ny * pen;
        pos.z += nz * pen;
        this.applyGroundContactResponse(vel, nx, ny, nz, friction);
      }
    }

    const seenTri = new Set<number>();
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const cell = this.staticGrid.get(`${gx},${gz}`);
        if (!cell) continue;
        for (const tIdx of cell) {
          if (seenTri.has(tIdx)) continue;
          seenTri.add(tIdx);
          const t = this.triangles[tIdx];
          if (
            maxX < Math.min(t.ax, t.bx, t.cx) || minX > Math.max(t.ax, t.bx, t.cx) ||
            maxY < Math.min(t.ay, t.by, t.cy) || minY > Math.max(t.ay, t.by, t.cy) ||
            maxZ < Math.min(t.az, t.bz, t.cz) || minZ > Math.max(t.az, t.bz, t.cz)
          ) {
            continue;
          }
          const cp = closestPointOnTri(pos.x, pos.y, pos.z, t.ax, t.ay, t.az, t.bx, t.by, t.bz, t.cx, t.cy, t.cz);
          const dx = pos.x - cp.x, dy = pos.y - cp.y, dz = pos.z - cp.z;
          const distSq = dx * dx + dy * dy + dz * dz;
          if (distSq < radius * radius && distSq > 1e-12) {
            const dist = Math.sqrt(distSq);
            const pen = radius - dist;
            const nx = dx / dist, ny = dy / dist, nz = dz / dist;
            pos.x += nx * pen;
            pos.y += ny * pen;
            pos.z += nz * pen;
            this.applyGroundContactResponse(vel, nx, ny, nz, friction);
          }
        }
      }
    }
  }

  simulate(seconds: number): void {
    if (!this.remoteJellySync) {
      for (let i = 0; i < this.jellies.length; i++) {
        const jelly = this.jellies[i];
        const entry = this.jellyEntries[i];
        if (!entry.inScene) continue;

        if (jelly.absorbing) {
          jelly.position.x += jelly.velocity.x * seconds;
          jelly.position.y += jelly.velocity.y * seconds;
          jelly.position.z += jelly.velocity.z * seconds;
        } else if (!jelly.aiEnabled) {
          if (jelly.gravityEnabled) {
            jelly.velocity.x += this.gravity.x * seconds;
            jelly.velocity.y += this.gravity.y * seconds;
            jelly.velocity.z += this.gravity.z * seconds;
          }
          jelly.position.x += jelly.velocity.x * seconds;
          jelly.position.y += jelly.velocity.y * seconds;
          jelly.position.z += jelly.velocity.z * seconds;
          const inFluid = entry.fluids.length > 0;
          const damping = inFluid ? this.chocolate[entry.fluids[0]].viscosity : 0.05;
          const friction = inFluid ? 0 : 0.6;
          const footOffY = entry.colliderOffset.y - entry.colliderHalfH;
          const spherePos: Vec3 = {
            x: jelly.position.x + entry.colliderOffset.x,
            y: jelly.position.y + footOffY,
            z: jelly.position.z + entry.colliderOffset.z,
          };
          this.resolveSphereWorld(spherePos, jelly.velocity, Math.max(0.8, entry.colliderRadius), damping, friction);
          jelly.position.x = spherePos.x - entry.colliderOffset.x;
          jelly.position.y = spherePos.y - footOffY;
          jelly.position.z = spherePos.z - entry.colliderOffset.z;
        }
      }
    }

    for (const sp of this.dynamicSpheres) {
      const prevX = sp.position.x;
      const prevZ = sp.position.z;
      sp.velocity.x += this.gravity.x * seconds;
      sp.velocity.y += this.gravity.y * seconds;
      sp.velocity.z += this.gravity.z * seconds;
      sp.position.x += sp.velocity.x * seconds;
      sp.position.y += sp.velocity.y * seconds;
      sp.position.z += sp.velocity.z * seconds;
      this.resolveSphereWorld(sp.position, sp.velocity, sp.radius, 0.35, 0.25);
      const dx = sp.position.x - prevX;
      const dz = sp.position.z - prevZ;
      const dist = Math.hypot(dx, dz);
      if (dist > 1e-6) {
        const dq = quatFromAxisAngle({ x: dz, y: 0, z: -dx }, dist / Math.max(0.01, sp.radius));
        sp.rotation = quatNormalize(quatMul(dq, sp.rotation));
      }
    }
  }

  private playerOverlapsBox(obb: ObbShape): boolean {
    const { radius, halfCyl, skin } = this.getCapsuleDims();
    return obbPushCapsule(obb, this.controllerPos, halfCyl, radius + skin, 0) !== null;
  }

  private playerOverlapsMilk(bounds: MilkVolume['bounds']): boolean {
    if (bounds.kind === 'box') {
      return this.playerOverlapsBox(bounds);
    }
    const { radius, halfCyl, skin } = this.getCapsuleDims();
    const r = radius + skin;
    const segBotY = this.controllerPos.y - halfCyl;
    const segTopY = this.controllerPos.y + halfCyl;

    if (bounds.kind === 'hull2d') {
      const px = this.controllerPos.x;
      const pz = this.controllerPos.z;
      if (
        px + r < bounds.minX || px - r > bounds.maxX ||
        pz + r < bounds.minZ || pz - r > bounds.maxZ ||
        segTopY + r < bounds.minY || segBotY - r > bounds.maxY
      ) {
        return false;
      }
      const targetY = clamp(this.controllerPos.y, bounds.minY, bounds.maxY);
      const testY = clamp(targetY, segBotY, segTopY);
      const cy = clamp(testY, bounds.minY, bounds.maxY);
      const dy = testY - cy;
      const horizRSq = r * r - dy * dy;
      if (horizRSq < 0) return false;
      return circleOverlapsConvexHull2D(px, pz, horizRSq, bounds.hull);
    }

    const targetY = clamp(this.controllerPos.y, bounds.minY, bounds.maxY);
    const testY = clamp(targetY, segBotY, segTopY);
    const cx = clamp(this.controllerPos.x, bounds.minX, bounds.maxX);
    const cy = clamp(testY, bounds.minY, bounds.maxY);
    const cz = clamp(this.controllerPos.z, bounds.minZ, bounds.maxZ);
    const dx = this.controllerPos.x - cx;
    const dy = testY - cy;
    const dz = this.controllerPos.z - cz;
    return dx * dx + dy * dy + dz * dz <= r * r;
  }

  dispatchContacts(seconds: number, _playerRotation: Quat, game: Session): void {
    const pos = this.playerPosition();
    const { radius, halfCyl, skin } = this.getCapsuleDims();
    const playerBottom = this.controllerPos.y - halfCyl - radius;
    const playerTop = this.controllerPos.y + halfCyl + radius;

    // Scale trigger overlap (cylinder test + downward CCT skin gap bridge)
    const dx = pos.x - this.scaleTriggerCenter.x;
    const dz = pos.z - this.scaleTriggerCenter.z;
    const horizOk = dx * dx + dz * dz <= (this.scaleTriggerRadius + radius * 0.7) * (this.scaleTriggerRadius + radius * 0.7);
    const trigTop = this.scaleTriggerCenter.y + this.scaleTriggerHalfH;
    const trigBot = this.scaleTriggerCenter.y - this.scaleTriggerHalfH;
    let onScale = horizOk && playerBottom <= trigTop + 0.05 && playerTop >= trigBot;
    if (!onScale && this.supportedByScale) {
      onScale = horizOk && playerBottom - skin <= trigTop + 0.1 && playerTop >= trigBot;
    }
    if (onScale !== this.onScale) {
      game.contactScale(1, onScale);
      this.onScale = onScale;
    }

    for (let i = 0; i < this.milk.length; i++) {
      const vol = this.milk[i];
      const overlaps = vol.contact.isVisible() && this.playerOverlapsMilk(vol.bounds);
      const ev = vol.contact.touch(overlaps, game.getState().level > 1);
      if (ev === MilkEvent.Consumed) {
        game.drinkMilk();
        if (this.report) this.report('MilkHidden', i);
      } else if (this.report && ev !== MilkEvent.None) {
        this.report(ev === MilkEvent.Entered ? 'MilkStepEnter' : 'MilkStepExit', i);
      }
    }

    for (let i = 0; i < this.pudding.length; i++) {
      const vol = this.pudding[i];
      const overlaps = this.playerOverlapsBox(vol.bounds);
      if (overlaps && !vol.touching) {
        vol.elapsed = 0;
        if (this.report) this.report('PuddingWiggle', i);
      }
      vol.touching = overlaps;
    }

    if (!this.remoteJellySync) {
      for (let i = 0; i < this.jellies.length; i++) {
        const jelly = this.jellies[i];
        const entry = this.jellyEntries[i];
        if (!entry.inScene) continue;

        if (this.chocolate.length > 0) {
          const contacts: number[] = [];
          for (let c = 0; c < this.chocolate.length; c++) {
            if (obbOverlapsSphere(this.chocolate[c].bounds, jelly.position, entry.colliderRadius)) {
              contacts.push(c);
            }
          }
          if (contacts.length > 0 && entry.fluids.length === 0) {
            jelly.aiEnabled = false;
            jelly.walking = false;
            jelly.gravityEnabled = false;
            if (this.report) this.report('ChocolateEnter', i);
          } else if (contacts.length === 0 && entry.fluids.length > 0) {
            jelly.gravityEnabled = true;
            if (this.report) this.report('ChocolateExit', i);
          }
          entry.fluids = contacts;
        }

        if (!jelly.absorbing) continue;
        const jx = jelly.position.x + entry.colliderOffset.x;
        const jy = jelly.position.y + entry.colliderOffset.y;
        const jz = jelly.position.z + entry.colliderOffset.z;
        const { pA, pB } = closestPointsSegmentSegment(
          { x: this.controllerPos.x, y: this.controllerPos.y - halfCyl, z: this.controllerPos.z },
          { x: this.controllerPos.x, y: this.controllerPos.y + halfCyl, z: this.controllerPos.z },
          { x: jx, y: jy - entry.colliderHalfH, z: jz },
          { x: jx, y: jy + entry.colliderHalfH, z: jz }
        );
        const odx = pA.x - pB.x, ody = pA.y - pB.y, odz = pA.z - pB.z;
        const sumR = radius + entry.colliderRadius + 0.35;
        if (odx * odx + ody * ody + odz * odz <= sumR * sumR && jelly.stay(1, seconds, entry.duration)) {
          game.absorb(jelly.type, jelly.id);
          entry.inScene = false;
          this.onLocalJellyAbsorbed?.(jelly.id, jelly.type, jelly.position);
        }
      }
    }
  }

  advanceMap(seconds: number): void {
    for (let i = 0; i < this.machines.length; i++) {
      const m = this.machines[i];
      const count = m.clock.advance(seconds);
      if (this.remoteJellySync) continue;
      for (let s = 0; s < count; s++) {
        const chance = this.random.unit();
        const type = m.choices[weightedIndex(m.weights, chance)];
        if (this.templates[type]) {
          this.addJelly(this.templates[type], m.position, type);
        }
        if (this.report) {
          this.report('MachineSpawn', i);
          this.report('MachineSpawnMs', Math.round(m.clock.time() * 1000));
        }
      }
    }

    for (let i = 0; i < this.milk.length; i++) {
      if (this.milk[i].contact.advance(seconds) && this.report) {
        this.report('MilkRespawned', i);
      }
    }

    for (const vol of this.chocolate) {
      vol.flow.advance(seconds, this.random);
    }

    for (const vol of this.pudding) {
      if (vol.elapsed >= 0) {
        vol.elapsed += seconds;
        if (vol.elapsed > vol.duration) {
          vol.elapsed = -1;
        }
      }
    }
  }

  bodyOffset(id: string): Vec3 {
    const sp = this.dynamicById.get(id);
    if (!sp) return { x: 0, y: 0, z: 0 };
    return {
      x: sp.position.x - sp.initial.x,
      y: sp.position.y - sp.initial.y,
      z: sp.position.z - sp.initial.z,
    };
  }

  bodyTransform(id: string): Mat4 {
    const sp = this.dynamicById.get(id);
    if (!sp) return mat4Identity();
    const toOrigin = mat4Translate({ x: -sp.initial.x, y: -sp.initial.y, z: -sp.initial.z });
    const rot = mat4FromQuat(sp.rotation);
    const toPos = mat4Translate(sp.position);
    return mat4Mul(toPos, mat4Mul(rot, toOrigin));
  }

  getJellies(): readonly Jelly[] {
    return this.jellies;
  }

  rendererHidden(id: string): boolean {
    const idx = this.milkRenderers.get(id);
    return idx !== undefined && !this.milk[idx].contact.isVisible();
  }

  isSteppingMilk(): boolean {
    return this.milk.some((m) => m.contact.isStepping());
  }

  puddingTime(id: string): number | null {
    const idx = this.puddingRenderers.get(id);
    if (idx === undefined) return null;
    const e = this.pudding[idx].elapsed;
    return e >= 0 ? e : null;
  }

  rotorTransform(id: string): Mat4 {
    const idx = this.rotorRenderers.get(id);
    if (idx === undefined) return mat4Identity();
    const m = this.machines[idx];
    const progress = curveValue(m.curve, m.clock.progress());
    const tPos = mat4Translate(m.pivot);
    const rot = mat4RotateAxis(m.axis, Math.PI * 2 * progress);
    const tNeg = mat4Translate({ x: -m.pivot.x, y: -m.pivot.y, z: -m.pivot.z });
    return mat4Mul(tPos, mat4Mul(rot, tNeg));
  }
}

export { mat4Scale };
