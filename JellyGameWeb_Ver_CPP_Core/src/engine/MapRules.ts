import { clamp, vec2, type Vec2, type Vec3 } from './Math3D.ts';
import type { Mt19937 } from './Rules.ts';

export class PatrolCursor {
  private index = 0;
  private forward = true;

  next(count: number): number {
    if (count <= 1) return 0;
    const result = this.index;
    if (this.index === 0) {
      this.forward = true;
    } else if (this.index === count - 1) {
      this.forward = false;
    }
    if (this.forward) {
      this.index++;
    } else {
      this.index--;
    }
    return result;
  }
}

export interface CurveKey {
  time: number;
  value: number;
  inTangent: number;
  outTangent: number;
}

export function curveValue(keys: CurveKey[], time: number): number {
  if (keys.length === 0) return clamp(time, 0, 1);
  let nextIdx = keys.length;
  for (let i = 0; i < keys.length; i++) {
    if (time < keys[i].time) {
      nextIdx = i;
      break;
    }
  }
  if (nextIdx === 0) return keys[0].value;
  if (nextIdx === keys.length) return keys[keys.length - 1].value;
  const lower = keys[nextIdx - 1];
  const next = keys[nextIdx];
  const length = next.time - lower.time;
  const x = (time - lower.time) / length;
  const x2 = x * x;
  const x3 = x2 * x;
  return (
    (2 * x3 - 3 * x2 + 1) * lower.value +
    (x3 - 2 * x2 + x) * length * lower.outTangent +
    (-2 * x3 + 3 * x2) * next.value +
    (x3 - x2) * length * next.inTangent
  );
}

export function weightedIndex(weights: number[], chance: number): number {
  let sum = 0;
  for (const w of weights) sum += Math.max(0, w);
  if (sum <= 0) {
    throw new Error('The machine needs a positive spawn weight.');
  }
  let target = clamp(chance, 0, 1 - Number.EPSILON) * sum;
  let lastPositive = 0;
  for (let i = 0; i < weights.length; i++) {
    if (weights[i] > 0) {
      lastPositive = i;
      if (target < weights[i]) return i;
      target -= weights[i];
    }
  }
  return lastPositive;
}

export class MachineClock {
  private readonly duration: number;
  private readonly period: number;
  private elapsed = 0;
  private next: number;

  constructor(clipSeconds: number, cooldown: number) {
    this.duration = clipSeconds;
    this.period = Math.max(clipSeconds, cooldown);
    this.next = clipSeconds;
    if (this.duration < 0 || this.period <= 0) {
      throw new Error('Invalid machine cycle.');
    }
  }

  advance(seconds: number): number {
    this.elapsed += seconds;
    let spawns = 0;
    while (this.next <= this.elapsed + 1e-8) {
      spawns++;
      this.next += this.period;
    }
    return spawns;
  }

  progress(): number {
    if (this.duration === 0) return 0;
    const cycleStart = this.next - this.duration;
    return clamp((this.elapsed - cycleStart) / this.duration, 0, 1);
  }

  time(): number {
    return this.elapsed;
  }
}

export const MilkEvent = {
  None: 0,
  Entered: 1,
  Exited: 2,
  Consumed: 3,
} as const;
export type MilkEvent = (typeof MilkEvent)[keyof typeof MilkEvent];

export class MilkContact {
  private readonly respawnSeconds: number;
  private remaining = 0;
  private stepping = false;

  constructor(respawnSeconds: number) {
    this.respawnSeconds = respawnSeconds;
  }

  isVisible(): boolean {
    return this.remaining <= 0;
  }

  isStepping(): boolean {
    return this.stepping;
  }

  advance(seconds: number): boolean {
    if (this.remaining > 0) {
      this.remaining -= seconds;
      return this.remaining <= 0;
    }
    return false;
  }

  touch(overlaps: boolean, canShrink: boolean): MilkEvent {
    overlaps = overlaps && this.isVisible();
    if (overlaps === this.stepping) return MilkEvent.None;
    this.stepping = overlaps;
    if (!this.stepping) return MilkEvent.Exited;
    if (!canShrink) return MilkEvent.Entered;
    this.remaining = this.respawnSeconds;
    return MilkEvent.Consumed;
  }
}

export class FluidFlow {
  private readonly interval: number;
  private remaining: number;
  private readonly flowForce: number;
  private readonly buoyancy: number;
  private readonly waveSpeed: number;
  private readonly waveForce: number;
  private time = 0;
  private direction: Vec2 = vec2(1, 0);

  constructor(
    interval: number,
    flowForce: number,
    buoyancy: number,
    waveSpeed: number,
    waveForce: number,
    random: Mt19937
  ) {
    this.interval = interval;
    this.remaining = interval;
    this.flowForce = flowForce;
    this.buoyancy = buoyancy;
    this.waveSpeed = waveSpeed;
    this.waveForce = waveForce;
    if (interval <= 0) {
      throw new Error('Invalid chocolate direction interval.');
    }
    this.changeDirection(random);
  }

  private changeDirection(random: Mt19937): void {
    const x = random.range(-1, 1);
    const y = random.range(-1, 1);
    const lenSq = x * x + y * y;
    if (lenSq > 1e-10) {
      const inv = 1 / Math.sqrt(lenSq);
      this.direction = { x: x * inv, y: y * inv };
    }
  }

  advance(seconds: number, random: Mt19937): void {
    this.time += seconds;
    this.remaining -= seconds;
    while (this.remaining <= 0) {
      this.changeDirection(random);
      this.remaining += this.interval;
    }
  }

  acceleration(bodyY: number, surfaceY: number): Vec3 {
    const wave = Math.sin(this.time * this.waveSpeed) * this.waveForce;
    return {
      x: this.direction.x * this.flowForce,
      y: wave + (bodyY < surfaceY ? this.buoyancy : 0),
      z: this.direction.y * this.flowForce,
    };
  }
}
