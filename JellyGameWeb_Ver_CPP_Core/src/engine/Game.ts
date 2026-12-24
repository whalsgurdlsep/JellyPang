import type { ContentLoader } from './ContentLoader.ts';
import { clamp, type Quat, type Vec2, type Vec3 } from './Math3D.ts';
import { PhysicsWorld, type PlayScenePhysicsJson } from './PhysicsWorld.ts';
import {
  Outcome,
  PlayerMotor,
  readRulesFromPlayJson,
  Session,
  type Commands,
  type EventSink,
  type PlayJsonRulesSource,
  type Rules,
  type Status,
} from './Rules.ts';
import { readRotation, worldVector, type JsonVec3, type JsonVec4 } from './UnitySpace.ts';

export interface GameInput {
  axes: Vec2;
  jump: boolean;
  togglePause: boolean;
  commands: Commands;
}

export interface PlaySceneGameJson extends PlayScenePhysicsJson, PlayJsonRulesSource {
  fixedSeconds: number;
  maximumSeconds: number;
  playerGravity: number;
  terminalSpeed: number;
  rotateSpeed: number;
  cameraRotation: JsonVec4;
  cameraOffset: JsonVec3;
  cameraSmooth: number;
}

export function createEmptyInput(): GameInput {
  return {
    axes: { x: 0, y: 0 },
    jump: false,
    togglePause: false,
    commands: { setTarget: false, reset: false, directLevel: 0 },
  };
}

const AXIS_ACCEL_RATE = 14;
const AXIS_DECEL_RATE = 20;

export function stepAxis(current: number, requested: number, delta: number): number {
  if (requested !== 0 && current * requested < 0) current = 0;
  const rate = requested === 0 ? AXIS_DECEL_RATE : AXIS_ACCEL_RATE;
  const distance = requested - current;
  const next = current + clamp(distance, -rate * delta, rate * delta);
  return requested === 0 && Math.abs(next) < 0.02 ? 0 : next;
}

const FramePhase = {
  Input: 0,
  FixedUpdate: 1,
  Physics: 2,
  PhysicsEvents: 3,
  Update: 4,
  LateUpdate: 5,
  Ui: 6,
} as const;
type FramePhase = (typeof FramePhase)[keyof typeof FramePhase];

class FrameClock {
  private readonly fixedSeconds: number;
  private readonly maximumDeltaSeconds: number;
  private accumulator = 0;

  constructor(fixedSeconds: number, maximumDeltaSeconds: number) {
    this.fixedSeconds = fixedSeconds;
    this.maximumDeltaSeconds = maximumDeltaSeconds;
  }

  reset(): void {
    this.accumulator = 0;
  }

  advance(
    realDeltaSeconds: number,
    timeScale: number,
    callback: (phase: FramePhase, deltaSeconds: number) => void
  ): void {
    const uiDelta = Math.max(realDeltaSeconds, 0);
    const gameDelta = Math.min(uiDelta * Math.max(timeScale, 0), this.maximumDeltaSeconds);
    this.accumulator += gameDelta;

    callback(FramePhase.Input, uiDelta);
    while (gameDelta > 0 && this.accumulator + 1e-12 >= this.fixedSeconds) {
      this.accumulator = Math.max(0, this.accumulator - this.fixedSeconds);
      callback(FramePhase.FixedUpdate, this.fixedSeconds);
      callback(FramePhase.Physics, this.fixedSeconds);
      callback(FramePhase.PhysicsEvents, this.fixedSeconds);
    }
    callback(FramePhase.Update, gameDelta);
    callback(FramePhase.LateUpdate, gameDelta);
    callback(FramePhase.Ui, uiDelta);
  }
}

export class Game {
  private readonly content: ContentLoader;
  private readonly scene: PlaySceneGameJson;
  private readonly rules: Rules;
  private readonly report?: EventSink;
  private readonly clock: FrameClock;
  private readonly session: Session;
  private world: PhysicsWorld;
  private motor: PlayerMotor;
  private readonly cameraRotation: Quat;
  private readonly cameraOffset: Vec3;
  private cameraPosition: Vec3;
  private cameraVelocity: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly smoothSeconds: number;
  private inputAxes: Vec2 = { x: 0, y: 0 };
  private paused = false;

  private constructor(content: ContentLoader, scene: PlaySceneGameJson, world: PhysicsWorld, seed: number, report?: EventSink) {
    this.content = content;
    this.scene = scene;
    this.report = report;
    this.rules = readRulesFromPlayJson(scene);
    this.clock = new FrameClock(scene.fixedSeconds, scene.maximumSeconds);
    this.session = new Session(this.rules, seed, this.report);
    this.world = world;
    this.motor = this.makeMotor(worldVector(scene.spawn));
    this.cameraRotation = readRotation(scene.cameraRotation);
    this.cameraOffset = worldVector(scene.cameraOffset);
    this.cameraPosition = {
      x: this.motor.getPosition().x + this.cameraOffset.x,
      y: this.motor.getPosition().y + this.cameraOffset.y,
      z: this.motor.getPosition().z + this.cameraOffset.z,
    };
    this.smoothSeconds = Math.min(scene.cameraSmooth, 0.16);
  }

  static async create(content: ContentLoader, scene: PlaySceneGameJson, seed: number, report?: EventSink): Promise<Game> {
    const world = await PhysicsWorld.create(content, scene, report, seed);
    return new Game(content, scene, world, seed, report);
  }

  private makeMotor(position: Vec3): PlayerMotor {
    return new PlayerMotor(
      position,
      this.scene.playerRotation ? {
        x: -this.scene.playerRotation.x,
        y: -this.scene.playerRotation.y,
        z: this.scene.playerRotation.z,
        w: this.scene.playerRotation.w,
      } : { x: 0, y: 0, z: 0, w: 1 },
      this.scene.playerGravity,
      this.scene.terminalSpeed,
      Math.max(this.scene.rotateSpeed, 18)
    );
  }

  private emit(event: string, value = 0): void {
    if (this.report) this.report(event, value);
  }

  placePlayer(position: Vec3): void {
    this.world.placePlayer(position);
    this.motor = this.makeMotor(position);
    this.cameraPosition = {
      x: position.x + this.cameraOffset.x,
      y: position.y + this.cameraOffset.y,
      z: position.z + this.cameraOffset.z,
    };
    this.cameraVelocity = { x: 0, y: 0, z: 0 };
  }

  nudgePlayer(dx: number, dz: number, seconds: number): void {
    if (Math.abs(dx) < 1e-6 && Math.abs(dz) < 1e-6) return;
    const dt = Math.max(0.001, Math.min(0.1, seconds));
    const result = this.world.movePlayer({ x: dx, y: 0, z: dz }, dt, true);
    this.motor.setPosition(result.position);
  }

  applyBounceImpulse(dx: number, dz: number, hopVy: number, seconds: number): void {
    const dt = Math.max(0.001, Math.min(0.1, seconds));
    this.inputAxes = { x: 0, y: 0 };
    if (hopVy > 0) {
      this.motor.applyVerticalImpulse(hopVy);
    }
    if (Math.abs(dx) >= 1e-6 || Math.abs(dz) >= 1e-6) {
      const result = this.world.movePlayer({ x: dx, y: 0, z: dz }, dt, false);
      this.motor.setPosition(result.position);
    }
  }

  placeAtScale(): void {
    const center = worldVector(this.scene.scaleTrigger.boundsCenter);
    this.placePlayer({ x: center.x, y: center.y + 4, z: center.z });
  }

  async restart(seed: number): Promise<void> {
    this.session.restart(seed);
    this.clock.reset();
    this.paused = false;
    this.inputAxes = { x: 0, y: 0 };
    this.world = await PhysicsWorld.create(this.content, this.scene, this.report, seed);
    this.clock.reset();
    this.placePlayer(worldVector(this.scene.spawn));
  }

  resetMatchWorld(seed: number): void {
    this.session.resetBearForMatch();
    this.world.resetWorldEntitiesForMatch(seed);
    this.clock.reset();
    this.paused = false;
    this.inputAxes = { x: 0, y: 0 };
    this.placePlayer(worldVector(this.scene.spawn));
  }

  followNetworkPlayer(position: Vec3, seconds: number, snap: boolean): void {
    if (snap) {
      this.cameraPosition = {
        x: position.x + this.cameraOffset.x,
        y: position.y + this.cameraOffset.y,
        z: position.z + this.cameraOffset.z,
      };
      this.cameraVelocity = { x: 0, y: 0, z: 0 };
    } else {
      this.updateCamera(Math.min(seconds, 0.1), position);
    }
  }

  private updateCamera(seconds: number, pp = this.world.playerPosition()): void {
    const dest = { x: pp.x + this.cameraOffset.x, y: pp.y + this.cameraOffset.y, z: pp.z + this.cameraOffset.z };
    const chX = this.cameraPosition.x - dest.x;
    const chY = this.cameraPosition.y - dest.y;
    const chZ = this.cameraPosition.z - dest.z;
    const omega = 2 / Math.max(0.0001, this.smoothSeconds);
    const x = omega * seconds;
    const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const tempX = (this.cameraVelocity.x + omega * chX) * seconds;
    const tempY = (this.cameraVelocity.y + omega * chY) * seconds;
    const tempZ = (this.cameraVelocity.z + omega * chZ) * seconds;
    this.cameraVelocity = {
      x: (this.cameraVelocity.x - omega * tempX) * decay,
      y: (this.cameraVelocity.y - omega * tempY) * decay,
      z: (this.cameraVelocity.z - omega * tempZ) * decay,
    };
    this.cameraPosition = {
      x: dest.x + (chX + tempX) * decay,
      y: dest.y + (chY + tempY) * decay,
      z: dest.z + (chZ + tempZ) * decay,
    };
  }

  setPaused(value: boolean): void {
    if (this.paused !== value && this.session.getState().outcome === Outcome.Playing) {
      this.paused = value;
      if (this.report) this.report(this.paused ? 'Paused' : 'Resumed', 0);
    }
  }

  isPaused(): boolean {
    return this.paused;
  }

  advance(seconds: number, input: GameInput, suspendTimer = false): void {
    if (input.togglePause) {
      this.setPaused(!this.paused);
    }
    const playing = !this.paused && this.session.getState().outcome === Outcome.Playing;
    this.clock.advance(seconds, playing ? 1 : 0, (phase, delta) => {
      switch (phase) {
        case FramePhase.FixedUpdate:
          this.world.preparePhysics(delta);
          break;
        case FramePhase.Physics:
          this.world.simulate(delta);
          break;
        case FramePhase.PhysicsEvents:
          this.world.dispatchContacts(delta, this.motor.getRotation(), this.session);
          break;
        case FramePhase.Update:
          if (playing) {
            this.world.advanceMap(delta);
            this.inputAxes = {
              x: stepAxis(this.inputAxes.x, input.axes.x, delta),
              y: stepAxis(this.inputAxes.y, input.axes.y, delta),
            };
            const before = this.motor.getMode();
            const beforeJumps = this.motor.getJumpCount();
            const st = this.session.getState();
            this.motor.update(
              delta,
              { axes: this.inputAxes, jump: input.jump },
              this.cameraRotation,
              st.moveSpeed,
              st.jumpForce,
              (disp, allowGroundSnap) => this.world.movePlayer(disp, delta, allowGroundSnap)
            );
            const after = this.motor.getMode();
            if (this.motor.getJumpCount() !== beforeJumps) {
              this.emit('Jump', 0);
            } else if (before !== after) {
              const names = ['Idle', 'Move', 'Jump'];
              this.emit(names[after], 0);
            }
            this.session.update(delta, input.commands, suspendTimer);
            const updated: Status = this.session.getState();
            this.world.setPlayerScale(updated.modelScale);
            this.world.setScaleDepth(updated.scaleDepth);
          }
          break;
        case FramePhase.LateUpdate:
          this.updateCamera(delta);
          break;
        case FramePhase.Ui:
          this.session.updateUnscaled(delta);
          break;
        case FramePhase.Input:
          break;
      }
    });
  }

  getSession(): Session {
    return this.session;
  }

  getPlayer(): PlayerMotor {
    return this.motor;
  }

  getPhysics(): PhysicsWorld {
    return this.world;
  }

  getCameraPosition(): Vec3 {
    return this.cameraPosition;
  }

  getCameraRotation(): Quat {
    return this.cameraRotation;
  }
}
