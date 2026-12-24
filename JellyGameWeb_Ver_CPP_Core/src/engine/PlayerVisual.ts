import { Cloth } from './Cloth.ts';
import type { ContentLoader } from './ContentLoader.ts';
import { VERTEX_STRIDE_FLOATS, type Geometry } from './JgmLoader.ts';
import { mat3InverseTranspose, mat3FromMat4, type Mat4, type Vec3 } from './Math3D.ts';
import { MoveMode } from './Rules.ts';

export interface MotionClipJson {
  clipId: string;
  seconds: number;
  frequency: number;
  frames: string[];
}

export interface PlayerTransitionJson {
  blendSeconds: number;
  exitSeconds: number;
  looping: boolean;
}

export interface VisualMotionConfig {
  idle: MotionClipJson;
  walk: MotionClipJson;
  jump: MotionClipJson;
  playerTransitions?: PlayerTransitionJson[];
  cloth: {
    distances: number[];
    damping: number;
    stretching: number;
    bending: number;
    rebuildFrames: number;
  };
}

function interpolatePose(out: Float32Array, from: Float32Array, to: Float32Array, t: number, vertexCount: number): void {
  const invT = 1 - t;
  for (let i = 0; i < vertexCount; i++) {
    const b = i * VERTEX_STRIDE_FLOATS;
    out[b] = from[b] * invT + to[b] * t;
    out[b + 1] = from[b + 1] * invT + to[b + 1] * t;
    out[b + 2] = from[b + 2] * invT + to[b + 2] * t;
    out[b + 3] = from[b + 3];
    out[b + 4] = from[b + 4];

    const nx = from[b + 5] * invT + to[b + 5] * t;
    const ny = from[b + 6] * invT + to[b + 6] * t;
    const nz = from[b + 7] * invT + to[b + 7] * t;
    const nLenSq = nx * nx + ny * ny + nz * nz;
    if (nLenSq > 1e-9) {
      const inv = 1 / Math.sqrt(nLenSq);
      out[b + 5] = nx * inv;
      out[b + 6] = ny * inv;
      out[b + 7] = nz * inv;
    } else {
      out[b + 5] = from[b + 5];
      out[b + 6] = from[b + 6];
      out[b + 7] = from[b + 7];
    }

    const tx = from[b + 8] * invT + to[b + 8] * t;
    const ty = from[b + 9] * invT + to[b + 9] * t;
    const tz = from[b + 10] * invT + to[b + 10] * t;
    const tLenSq = tx * tx + ty * ty + tz * tz;
    if (tLenSq > 1e-9) {
      const inv = 1 / Math.sqrt(tLenSq);
      out[b + 8] = tx * inv;
      out[b + 9] = ty * inv;
      out[b + 10] = tz * inv;
    } else {
      out[b + 8] = from[b + 8];
      out[b + 9] = from[b + 9];
      out[b + 10] = from[b + 10];
    }
    out[b + 11] = to[b + 11];
  }
}

export class PlayerVisual {
  readonly rest: Geometry;
  private readonly visual: VisualMotionConfig;
  private readonly cloth: Cloth;
  private readonly frameMap: Map<string, Geometry>;
  private readonly poseBuf: Float32Array;
  private readonly blendFromBuf: Float32Array;
  private hasBlendFrom = false;
  private mode: MoveMode = MoveMode.Idle;
  private motorMode: MoveMode = MoveMode.Idle;
  private lastJumpCount = 0;
  private time = 0;
  private transition = 0;
  private wasScaling = false;
  private failed = false;
  private currentVertices: Float32Array;

  private constructor(rest: Geometry, visual: VisualMotionConfig, frameMap: Map<string, Geometry>) {
    this.rest = rest;
    this.visual = visual;
    this.frameMap = frameMap;
    this.cloth = new Cloth(
      rest,
      visual.cloth.distances,
      visual.cloth.damping,
      visual.cloth.stretching,
      visual.cloth.bending,
      visual.cloth.rebuildFrames
    );
    this.poseBuf = new Float32Array(rest.vertices);
    this.blendFromBuf = new Float32Array(rest.vertices);
    this.currentVertices = new Float32Array(rest.vertices);
  }

  static async create(
    content: ContentLoader,
    playerMeshFile: string,
    visual: VisualMotionConfig
  ): Promise<PlayerVisual> {
    const rest = await content.loadGeometry(playerMeshFile);
    const frameFiles = new Set<string>();
    for (const clip of [visual.idle, visual.walk, visual.jump]) {
      for (const f of clip.frames) frameFiles.add(f);
    }
    const frameMap = new Map<string, Geometry>();
    await Promise.all(
      [...frameFiles].map(async (f) => {
        frameMap.set(f, await content.loadGeometry(f));
      })
    );
    return new PlayerVisual(rest, visual, frameMap);
  }

  private exitTime(selected: MoveMode): number {
    return this.visual.playerTransitions?.[selected]?.exitSeconds ?? 0;
  }

  private atWalkExit(delta: number): boolean {
    const exit = this.exitTime(MoveMode.Move);
    if (exit <= 0) return true;
    const duration = this.visual.walk.seconds;
    return Math.floor((this.time - exit) / duration) !== Math.floor((this.time + delta - exit) / duration);
  }

  private sample(animation: MotionClipJson, seconds: number, loop: boolean): void {
    const seq = animation.frames;
    const duration = animation.seconds;
    const samples = animation.frequency;
    const clampedSec = loop ? ((seconds % duration) + duration) % duration : Math.max(0, Math.min(seconds, duration));
    const frame = clampedSec * samples;
    const firstIndex = Math.min(seq.length - 1, Math.floor(frame));
    const secondIndex = Math.min(seq.length - 1, firstIndex + 1);
    const first = this.frameMap.get(seq[firstIndex]) ?? this.rest;
    const second = this.frameMap.get(seq[secondIndex]) ?? this.rest;
    if (secondIndex === firstIndex) {
      this.poseBuf.set(first.vertices);
    } else {
      interpolatePose(this.poseBuf, first.vertices, second.vertices, frame - firstIndex, this.rest.vertexCount);
    }
  }

  update(next: MoveMode, delta: number, model: Mat4, gravity: Vec3, scaling: boolean, paused: boolean, jumpCount = 0): Float32Array | null {
    if (paused) return null;

    const jumpTriggered = (next === MoveMode.Jump && this.motorMode !== MoveMode.Jump) || jumpCount !== this.lastJumpCount;
    this.lastJumpCount = jumpCount;
    this.motorMode = next;
    if (!jumpTriggered) {
      if (this.mode === MoveMode.Jump && this.time + delta < this.exitTime(this.mode)) {
        next = MoveMode.Jump;
      } else if (next === MoveMode.Jump) {
        next = MoveMode.Idle;
      }
      if (this.mode === MoveMode.Move && next === MoveMode.Idle && !this.atWalkExit(delta)) {
        next = MoveMode.Move;
      }
    }

    if (next !== this.mode || jumpTriggered) {
      this.blendFromBuf.set(this.poseBuf);
      this.hasBlendFrom = true;
      this.transition = this.visual.playerTransitions?.[this.mode]?.blendSeconds ?? 0.25;
      this.mode = next;
      this.time = 0;
    } else {
      this.time += delta;
    }

    const startingRebuild = this.wasScaling && !scaling;
    if (startingRebuild) {
      this.time = 0;
      this.hasBlendFrom = false;
    }
    this.wasScaling = scaling;

    const rebinding = startingRebuild || this.cloth.rebuildFrames() > 1;
    const animKey = rebinding || this.mode === MoveMode.Idle ? 'idle' : this.mode === MoveMode.Move ? 'walk' : 'jump';
    const anim = this.visual[animKey];
    const loop = this.visual.playerTransitions?.[this.mode]?.looping ?? this.mode !== MoveMode.Jump;
    this.sample(anim, rebinding ? 0 : this.time, loop);

    if (!rebinding && this.time < this.transition && this.hasBlendFrom) {
      const m = this.time / this.transition;
      interpolatePose(this.poseBuf, this.blendFromBuf, this.poseBuf, m, this.rest.vertexCount);
    }

    // inverse(mat3(model)) * gravity == transpose(inverseTranspose(model)) * gravity
    const m3 = mat3FromMat4(model);
    const invT = mat3InverseTranspose(model);
    // Actually inverse(m3) = transpose(invT) when using column-major! Wait: transpose(inverse(m3)) is invT.
    // So inverse(m3) * g = transpose(invT) * g! Let's compute explicit 3x3 inverse dot directly:
    const a00 = m3[0], a10 = m3[1], a20 = m3[2];
    const a01 = m3[3], a11 = m3[4], a21 = m3[5];
    const a02 = m3[6], a12 = m3[7], a22 = m3[8];
    const det = a00 * (a11 * a22 - a12 * a21) - a01 * (a10 * a22 - a12 * a20) + a02 * (a10 * a21 - a11 * a20);
    let localGravity: Vec3 = gravity;
    if (Math.abs(det) > 1e-12) {
      // invT columns are rows of inverse(m3)! So invT^T * v uses invT[0], invT[1], invT[2] as first row of inverse(m3)!
      localGravity = {
        x: invT[0] * gravity.x + invT[1] * gravity.y + invT[2] * gravity.z,
        y: invT[3] * gravity.x + invT[4] * gravity.y + invT[5] * gravity.z,
        z: invT[6] * gravity.x + invT[7] * gravity.y + invT[8] * gravity.z,
      };
    }

    this.currentVertices = this.cloth.update(this.poseBuf, delta, localGravity, scaling, false);
    return this.currentVertices;
  }

  reset(): Float32Array {
    this.cloth.reset();
    this.poseBuf.set(this.rest.vertices);
    this.blendFromBuf.set(this.rest.vertices);
    this.hasBlendFrom = false;
    this.mode = MoveMode.Idle;
    this.motorMode = MoveMode.Idle;
    this.lastJumpCount = 0;
    this.wasScaling = false;
    this.time = 0;
    this.transition = 0;
    this.failed = false;
    this.currentVertices.set(this.rest.vertices);
    return this.rest.vertices;
  }

  disableCloth(): void {
    if (!this.failed) {
      this.cloth.update(this.poseBuf, 0, { x: 0, y: 0, z: 0 }, false, true);
      this.failed = true;
    }
  }

  getDebugState(): { mode: MoveMode; time: number; rebinding: boolean } {
    return {
      mode: this.mode,
      time: this.time,
      rebinding: this.cloth.rebuildFrames() > 1,
    };
  }
}
