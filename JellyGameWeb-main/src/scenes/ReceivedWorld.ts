import type { DrawnJelly, DrawnWorld } from '../engine/DrawnWorld.ts';
import { FollowCamera } from '../engine/FollowCamera.ts';
import { mat4Identity, type Mat4, type Quat, type Vec3 } from '../engine/Math3D.ts';
import { MoveMode, type IntColor3, type Status } from '../engine/Rules.ts';
import type { ServerColor, ServerFrame, ServerPlayer, ServerRotation, ServerVector } from './types.ts';

function vector(v: ServerVector): Vec3 {
  return { x: v[0], y: v[1], z: v[2] };
}

function rotation(q: ServerRotation): Quat {
  return { x: q[0], y: q[1], z: q[2], w: q[3] };
}

function color(c: ServerColor): IntColor3 {
  return { r: c[0], g: c[1], b: c[2] };
}

function readStatus(p: ServerPlayer): Status {
  return {
    outcome: p.outcome,
    targetType: p.targetType,
    targetLevel: p.targetLevel,
    level: p.level,
    score: p.score,
    stars: p.stars,
    absorbedSinceGrowth: p.absorbedSinceGrowth,
    scoreMission: p.scoreMission,
    systemColor: color(p.systemColor),
    renderedColor: color(p.renderedColor),
    judgedColor: color(p.judgedColor),
    modelScale: p.modelScale,
    cameraSize: p.cameraSize,
    scaleDepth: p.scaleDepth,
    moveSpeed: p.moveSpeed,
    jumpForce: p.jumpForce,
    remaining: p.remaining,
    failAnimationTime: p.failAnimationTime,
  };
}

/** Shows the match that the game server judges. Nothing here decides anything. */
export class ReceivedWorld implements DrawnWorld {
  private readonly jellyIndices: ReadonlyMap<string, number>;
  private readonly camera: FollowCamera;
  private frame: ServerFrame | null = null;
  private status: Status;
  private position: Vec3 = { x: 0, y: 0, z: 0 };
  private rotation: Quat = { x: 0, y: 0, z: 0, w: 1 };
  private jellies: DrawnJelly[] = [];
  private jumpCount = 0;

  /** authoredJellyIds has the order of SceneContext.jellyDraws. */
  constructor(authoredJellyIds: readonly string[], initial: Status, camera: FollowCamera) {
    this.jellyIndices = new Map(authoredJellyIds.map((id, index) => [id, index]));
    this.status = initial;
    this.camera = camera;
  }

  reset(): void {
    this.frame = null;
    this.jumpCount = 0;
  }

  show(frame: ServerFrame, seconds: number): void {
    const { me } = frame;
    const previous = this.frame?.me;
    this.frame = frame;
    this.status = readStatus(me);
    this.position = vector(me.position);
    this.rotation = rotation(me.rotation);
    if (me.motion === MoveMode.Jump && previous?.motion !== MoveMode.Jump) this.jumpCount++;

    this.jellies = [];
    for (const jelly of frame.jellies) {
      // Bears of the map are known by their scene ID. Spawned ones only name their template.
      const id = jelly.visualTemplate < 0 ? this.jellyIndices.get(jelly.id) : -1;
      if (id === undefined) continue;
      this.jellies.push({
        id,
        visualTemplate: jelly.visualTemplate,
        position: vector(jelly.position),
        rotation: rotation(jelly.rotation),
        walkTime: jelly.walkTime,
        walking: jelly.walking,
        consumed: false,
      });
    }

    // A respawn moves the bear across the map.
    if (previous && (previous.alive || !me.alive)) {
      this.camera.follow(this.position, seconds);
    } else {
      this.camera.jumpTo(this.position);
    }
  }

  getStatus(): Status {
    return this.status;
  }

  getPlayerPosition(): Vec3 {
    return this.position;
  }

  getPlayerRotation(): Quat {
    return this.rotation;
  }

  getPlayerMode(): MoveMode {
    return this.frame ? this.frame.me.motion : MoveMode.Idle;
  }

  getJumpCount(): number {
    return this.jumpCount;
  }

  isPlayerVisible(): boolean {
    return !!this.frame && this.frame.me.alive;
  }

  isScaleBlending(): boolean {
    return !!this.frame && this.frame.me.scaleBlending;
  }

  isSteppingMilk(): boolean {
    return !!this.frame && this.frame.me.steppingMilk;
  }

  isGoalReached(): boolean {
    return !!this.frame && this.frame.me.goalReached;
  }

  /** A match goes on while this player has a menu open. */
  isPaused(): boolean {
    return false;
  }

  getCameraPosition(): Vec3 {
    return this.camera.getPosition();
  }

  getJellies(): readonly DrawnJelly[] {
    return this.jellies;
  }

  rendererHidden(id: string): boolean {
    return !!this.frame && this.frame.hidden.has(id);
  }

  puddingTime(id: string): number | null {
    return this.frame?.pudding[id] ?? null;
  }

  bodyTransform(id: string): Mat4 {
    const values = this.frame?.bodies[id];
    return values ? new Float32Array(values) : mat4Identity();
  }

  rotorTransform(id: string): Mat4 {
    const values = this.frame?.rotors[id];
    return values ? new Float32Array(values) : mat4Identity();
  }
}
