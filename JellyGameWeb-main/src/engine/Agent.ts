import { clamp, quatFromAxisAngle, quatRotateVec3, vec3Distance, type Quat, type Vec3 } from './Math3D.ts';
import { PatrolCursor } from './MapRules.ts';
import type { Navigation } from './Navigation.ts';
import type { Mt19937 } from './Rules.ts';
import { convertVector, type JsonVec3 } from './UnitySpace.ts';

export interface AgentNeighbor {
  position: Vec3;
  radius: number;
  priority: number;
}

export interface AgentMotion {
  position: Vec3;
  rotation: Quat;
  walking: boolean;
  started: boolean;
  arrived: boolean;
}

export interface AgentSource {
  kind: string;
  speed: number;
  acceleration: number;
  angularSpeed: number;
  radius: number;
  height: number;
  baseOffset: number;
  stoppingDistance: number;
  priority: number;
  areaMask: number;
  rotate: boolean;
  avoidance: boolean;
  anchored: boolean;
  wait: number;
  wanderRadius: number;
  minWait: number;
  maxWait: number;
  waypoints: JsonVec3[];
}

function headingOf(direction: Vec3): number {
  return Math.atan2(-direction.x, -direction.z);
}

function wrapAngleRemainder(angle: number): number {
  const twoPi = Math.PI * 2;
  let r = ((angle + Math.PI) % twoPi + twoPi) % twoPi - Math.PI;
  if (r < -Math.PI) r += twoPi;
  return r;
}

function randomInsideSphere(random: Mt19937): Vec3 {
  while (true) {
    const x = random.range(-1, 1);
    const y = random.range(-1, 1);
    const z = random.range(-1, 1);
    if (x * x + y * y + z * z <= 1) return { x, y, z };
  }
}

export class Agent {
  private readonly initialRotation: Quat;
  private readonly speed: number;
  private readonly acceleration: number;
  private readonly angularSpeed: number;
  private readonly radiusVal: number;
  private readonly heightVal: number;
  private readonly baseOffset: number;
  private readonly stop: number;
  private readonly wait: number;
  private readonly wanderRadius: number;
  private readonly minWait: number;
  private readonly maxWait: number;
  private readonly priorityVal: number;
  private readonly areaMask: number;
  private readonly avoidance: boolean;
  private readonly rotate: boolean;
  private readonly anchored: boolean;
  private readonly waypoints: Vec3[] = [];
  private readonly cursor = new PatrolCursor();

  private bound = false;
  private waiting = false;
  private position: Vec3 = { x: 0, y: 0, z: 0 };
  private initial: Vec3 = { x: 0, y: 0, z: 0 };
  private velocity: Vec3 = { x: 0, y: 0, z: 0 };
  private path: Vec3[] = [];
  private corner = 0;
  private waitRemaining = 0;
  private heading = 0;
  private initialHeading = 0;

  constructor(data: AgentSource, initialRotation: Quat, random: Mt19937) {
    this.initialRotation = initialRotation;
    this.speed = data.speed;
    this.acceleration = data.acceleration;
    this.angularSpeed = data.angularSpeed;
    this.radiusVal = data.radius;
    this.heightVal = data.height;
    this.baseOffset = data.baseOffset;
    this.stop = data.stoppingDistance;
    this.wait = data.wait;
    this.wanderRadius = data.wanderRadius;
    this.minWait = data.minWait;
    this.maxWait = data.maxWait;
    this.areaMask = data.areaMask;
    this.avoidance = data.avoidance;
    this.rotate = data.rotate;
    this.anchored = data.anchored;

    for (const v of data.waypoints) {
      this.waypoints.push(convertVector(v));
    }
    this.priorityVal = this.waypoints.length === 0 ? random.below(100) : data.priority;
    const forward = quatRotateVec3(this.initialRotation, { x: 0, y: 0, z: -1 });
    this.heading = this.initialHeading = headingOf(forward);
  }

  isBound(): boolean {
    return this.bound;
  }

  isPatrol(): boolean {
    return this.waypoints.length > 0;
  }

  radius(): number {
    return this.radiusVal;
  }

  priority(): number {
    return this.priorityVal;
  }

  bind(navigation: Navigation, origin: Vec3): boolean {
    const projected = navigation.project(
      { x: origin.x, y: origin.y - this.baseOffset, z: origin.z },
      Math.max(1.0, this.heightVal + this.radiusVal),
      this.areaMask
    );
    this.bound = projected !== null;
    if (projected) {
      this.position = { ...projected };
      this.initial = { ...projected };
      this.velocity = { x: 0, y: 0, z: 0 };
    }
    this.path = [];
    this.waiting = false;
    return this.bound;
  }

  private choosePath(navigation: Navigation, random: Mt19937): Vec3[] {
    if (this.isPatrol()) {
      return navigation.findPath(this.position, this.waypoints[this.cursor.next(this.waypoints.length)], this.areaMask)
        .corners;
    }
    const base = this.anchored ? this.initial : this.position;
    const center = { x: base.x, y: base.y + this.baseOffset, z: base.z };
    for (let attempt = 0; attempt < 30; attempt++) {
      const rnd = randomInsideSphere(random);
      const candidate = navigation.project(
        {
          x: center.x + rnd.x * this.wanderRadius,
          y: center.y + rnd.y * this.wanderRadius,
          z: center.z + rnd.z * this.wanderRadius,
        },
        1,
        this.areaMask
      );
      if (candidate) {
        return navigation.findPath(this.position, candidate, this.areaMask, 1).corners;
      }
    }
    return [];
  }

  advance(navigation: Navigation, seconds: number, neighbors: AgentNeighbor[], random: Mt19937): AgentMotion {
    let started = false;
    let arrived = false;
    let walking = false;

    if (this.waiting) {
      this.waitRemaining -= seconds;
      if (this.waitRemaining <= 0) {
        this.waiting = false;
      }
    }

    if (!this.waiting) {
      if (this.path.length === 0) {
        this.path = this.choosePath(navigation, random);
        this.corner = this.path.length > 1 ? 1 : 0;
        started = this.path.length > 1;
      }
      while (this.corner < this.path.length) {
        const tolerance = this.corner + 1 === this.path.length ? Math.max(0.12, this.stop) : 0.22;
        if (vec3Distance(this.position, this.path[this.corner]) > tolerance) {
          break;
        }
        this.corner++;
      }
      if (this.corner >= this.path.length) {
        arrived = this.path.length > 0;
        this.waiting = true;
        this.waitRemaining = this.isPatrol() ? this.wait : random.range(this.minWait, this.maxWait);
        this.velocity = { x: 0, y: 0, z: 0 };
        this.path = [];
      } else {
        const c = this.path[this.corner];
        const ox = c.x - this.position.x;
        const oy = c.y - this.position.y;
        const oz = c.z - this.position.z;
        const offsetLen = Math.hypot(ox, oy, oz);
        let sx = 0, sy = 0, sz = 0;
        if (offsetLen > 1e-8) {
          const inv = this.speed / offsetLen;
          sx = ox * inv;
          sy = oy * inv;
          sz = oz * inv;
        }

        if (this.avoidance) {
          for (const other of neighbors) {
            const awayY = this.position.y + this.baseOffset - other.position.y;
            if (Math.abs(awayY) > this.heightVal || this.priorityVal < other.priority) continue;
            const ax = this.position.x - other.position.x;
            const az = this.position.z - other.position.z;
            const distance = Math.hypot(ax, az);
            const separation = this.radiusVal + other.radius;
            if (distance > 0.01 && distance < separation * 1.5) {
              const weight = (this.speed * (1 - distance / (separation * 1.5))) / distance;
              sx += ax * weight;
              sz += az * weight;
            }
          }
        }

        const dx = sx - this.velocity.x;
        const dy = sy - this.velocity.y;
        const dz = sz - this.velocity.z;
        const diffLen = Math.hypot(dx, dy, dz);
        if (diffLen > 0) {
          const f = Math.min(1, (this.acceleration * seconds) / diffLen);
          this.velocity.x += dx * f;
          this.velocity.y += dy * f;
          this.velocity.z += dz * f;
        }

        const velLen = Math.hypot(this.velocity.x, this.velocity.y, this.velocity.z);
        const travel = Math.min(offsetLen, velLen * seconds);
        if (travel > 0 && velLen > 1e-8) {
          const prev = this.position;
          const step = travel / velLen;
          this.position = navigation.moveOnSurface(
            prev,
            {
              x: prev.x + this.velocity.x * step,
              y: prev.y + this.velocity.y * step,
              z: prev.z + this.velocity.z * step,
            },
            this.areaMask
          );
          const dir = {
            x: this.position.x - prev.x,
            y: this.position.y - prev.y,
            z: this.position.z - prev.z,
          };
          walking = dir.x * dir.x + dir.y * dir.y + dir.z * dir.z > 1e-8;
          if (walking && this.rotate) {
            const angle = wrapAngleRemainder(headingOf(dir) - this.heading);
            const maxTurn = ((this.angularSpeed * Math.PI) / 180) * seconds;
            this.heading += clamp(angle, -maxTurn, maxTurn);
          }
        }
      }
    }

    return {
      position: { x: this.position.x, y: this.position.y + this.baseOffset, z: this.position.z },
      rotation: quatFromAxisAngle({ x: 0, y: 1, z: 0 }, this.heading - this.initialHeading),
      walking,
      started,
      arrived,
    };
  }
}
