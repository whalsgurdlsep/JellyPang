import {
  clamp,
  mix,
  quatLookRotation,
  quatSlerp,
  vec3LenSq,
  vec3Normalize,
  type Quat,
  type Vec2,
  type Vec3,
} from './Math3D.ts';
import { cameraInput, readColor, readVec3, type JsonColor, type JsonVec3 } from './UnitySpace.ts';

export const ColorType = {
  Red: 0,
  Green: 1,
  Blue: 2,
  Cyan: 3,
  Magenta: 4,
  Yellow: 5,
  White: 6,
  Black: 7,
  Temp: 8,
  None: 9,
} as const;
export type ColorType = (typeof ColorType)[keyof typeof ColorType];

export const Outcome = {
  Playing: 0,
  Failing: 1,
  Success: 2,
  Failure: 3,
} as const;
export type Outcome = (typeof Outcome)[keyof typeof Outcome];

export const MoveMode = {
  Idle: 0,
  Move: 1,
  Jump: 2,
} as const;
export type MoveMode = (typeof MoveMode)[keyof typeof MoveMode];

export interface ColorRule {
  minPrimary: number;
  primaryDifference: number;
  minComposite: number;
}

export interface IntColor3 {
  r: number;
  g: number;
  b: number;
}

export interface Rules {
  effects: IntColor3[];
  colors: ColorRule[];
  goalColors: IntColor3[];
  scales: number[];
  initialView: IntColor3;
  initialJudged: IntColor3;
  maxImpurity: number;
  maxDifference: number;
  darkness: number;
  growthCount: number;
  scorePerJelly: number;
  targetScore: number;
  spawnScale: number;
  baseMoveSpeed: number;
  baseJumpForce: number;
  jumpBonus: number;
  initialCameraSize: number;
  baseCameraSize: number;
  cameraStep: number;
  scaleDepth: number;
  scaleSpeed: number;
  limitSeconds: number;
  starSeconds: number;
  growthSeconds: number;
  shrinkSeconds: number;
  cameraGrowSeconds: number;
  cameraShrinkSeconds: number;
  failEventSeconds: number;
}

export interface Commands {
  setTarget: boolean;
  reset: boolean;
  directLevel: number;
}

export interface Goal {
  color: ColorType;
  level: number;
}

export interface Status {
  outcome: Outcome;
  targetType: ColorType;
  targetLevel: number;
  level: number;
  score: number;
  stars: number;
  absorbedSinceGrowth: number;
  scoreMission: boolean;
  systemColor: IntColor3;
  renderedColor: IntColor3;
  judgedColor: IntColor3;
  modelScale: number;
  cameraSize: number;
  scaleDepth: number;
  moveSpeed: number;
  jumpForce: number;
  remaining: number;
  failAnimationTime: number;
}

export type EventSink = (event: string, value: number) => void;

/** Standard MT19937 matching C++ std::mt19937 and GameRandom.h. */
export class Mt19937 {
  private readonly mt = new Uint32Array(624);
  private index = 625;

  constructor(seed: number) {
    this.seed(seed);
  }

  seed(seed: number): void {
    this.mt[0] = seed >>> 0;
    for (let i = 1; i < 624; i++) {
      const x = this.mt[i - 1] ^ (this.mt[i - 1] >>> 30);
      this.mt[i] = (Math.imul(1812433253, x) + i) >>> 0;
    }
    this.index = 624;
  }

  nextU32(): number {
    if (this.index >= 624) {
      for (let kk = 0; kk < 624; kk++) {
        const y = (this.mt[kk] & 0x80000000) | (this.mt[(kk + 1) % 624] & 0x7fffffff);
        const mag = (y & 1) !== 0 ? 0x9908b0df : 0;
        this.mt[kk] = (this.mt[(kk + 397) % 624] ^ (y >>> 1) ^ mag) >>> 0;
      }
      this.index = 0;
    }
    let y = this.mt[this.index++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  }

  below(count: number): number {
    const threshold = ((0x100000000 - count) % count) >>> 0;
    const cBig = BigInt(count >>> 0);
    while (true) {
      const product = BigInt(this.nextU32()) * cBig;
      if (Number(product & 0xffffffffn) >= threshold) {
        return Number(product >> 32n);
      }
    }
  }

  unit(): number {
    return this.nextU32() * 2.3283064365386963e-10;
  }

  range(minimum: number, maximum: number): number {
    const u = (this.nextU32() >>> 8) * 5.960464477539063e-8;
    return u * (maximum - minimum) + minimum;
  }
}

function saturate(c: IntColor3): IntColor3 {
  return {
    r: clamp(Math.trunc(c.r), 0, 255),
    g: clamp(Math.trunc(c.g), 0, 255),
    b: clamp(Math.trunc(c.b), 0, 255),
  };
}

function addColor3(a: IntColor3, b: IntColor3): IntColor3 {
  return { r: a.r + b.r, g: a.g + b.g, b: a.b + b.b };
}

class Tween {
  start = 0;
  end = 0;
  seconds = 0;
  elapsed = 0;
  active = false;

  reset(start = 0, end = 0, seconds = 0, active = false): void {
    this.start = start;
    this.end = end;
    this.seconds = seconds;
    this.elapsed = 0;
    this.active = active;
  }

  advance(delta: number): number {
    this.elapsed = Math.min(this.elapsed + delta, this.seconds);
    this.active = this.elapsed < this.seconds;
    const progress = this.seconds > 0 ? this.elapsed / this.seconds : 1;
    return this.start + (this.end - this.start) * progress;
  }
}

export interface PlayJsonRulesSource {
  scales: number[];
  effects: Array<{ type: number; rgb: JsonVec3 }>;
  colorRules: Array<{ type: number; minPrimary: number; primaryDifference: number; minComposite: number; color: JsonColor }>;
  initialView: { r: number; g: number; b: number };
  initialJudged: { r: number; g: number; b: number };
  maxImpurity: number;
  maxDifference: number;
  darkness: number;
  growthCount: number;
  scorePerJelly: number;
  targetScore: number;
  playerScale: number;
  moveSpeed: number;
  jump: number;
  jumpBonus: number;
  cameraSize: number;
  baseSize: number;
  cameraStep: number;
  scaleDepth: number;
  scaleSpeed: number;
  limitSeconds: number;
  starSeconds: number;
  growthSeconds: number;
  shrinkSeconds: number;
  cameraGrowSeconds: number;
  cameraShrinkSeconds: number;
  failure: { callback: string; frames: string[]; eventSeconds: number; samplesPerSecond: number };
}

export function readRulesFromPlayJson(source: PlayJsonRulesSource): Rules {
  const effects: IntColor3[] = Array.from({ length: 10 }, () => ({ r: 0, g: 0, b: 0 }));
  for (const e of source.effects) {
    const v = readVec3(e.rgb);
    effects[e.type] = { r: Math.trunc(v.x), g: Math.trunc(v.y), b: Math.trunc(v.z) };
  }
  const colors: ColorRule[] = Array.from({ length: 6 }, () => ({
    minPrimary: 0,
    primaryDifference: 0,
    minComposite: 0,
  }));
  const goalColors: IntColor3[] = [
    { r: 255, g: 0, b: 0 },
    { r: 0, g: 255, b: 0 },
    { r: 0, g: 0, b: 255 },
    { r: 0, g: 255, b: 255 },
    { r: 255, g: 0, b: 255 },
    { r: 255, g: 255, b: 0 },
  ];
  for (const entry of source.colorRules) {
    colors[entry.type] = {
      minPrimary: entry.minPrimary,
      primaryDifference: entry.primaryDifference,
      minComposite: entry.minComposite,
    };
    const c = readColor(entry.color);
    goalColors[entry.type] = {
      r: Math.round(c.x * 255),
      g: Math.round(c.y * 255),
      b: Math.round(c.z * 255),
    };
  }
  return {
    effects,
    colors,
    goalColors,
    scales: [...source.scales],
    initialView: { r: source.initialView.r, g: source.initialView.g, b: source.initialView.b },
    initialJudged: { r: source.initialJudged.r, g: source.initialJudged.g, b: source.initialJudged.b },
    maxImpurity: source.maxImpurity,
    maxDifference: source.maxDifference,
    darkness: source.darkness,
    growthCount: source.growthCount,
    scorePerJelly: source.scorePerJelly,
    targetScore: source.targetScore,
    spawnScale: source.playerScale,
    baseMoveSpeed: source.moveSpeed,
    baseJumpForce: source.jump,
    jumpBonus: source.jumpBonus,
    initialCameraSize: source.cameraSize,
    baseCameraSize: source.baseSize,
    cameraStep: source.cameraStep,
    scaleDepth: source.scaleDepth,
    scaleSpeed: source.scaleSpeed,
    limitSeconds: source.limitSeconds,
    starSeconds: source.starSeconds,
    growthSeconds: source.growthSeconds,
    shrinkSeconds: source.shrinkSeconds,
    cameraGrowSeconds: source.cameraGrowSeconds,
    cameraShrinkSeconds: source.cameraShrinkSeconds,
    failEventSeconds: source.failure.eventSeconds,
  };
}

export class Session {
  private readonly rules: Rules;
  private readonly report?: EventSink;
  private status!: Status;
  private readonly scaleContacts = new Set<number>();
  private scaleDirection = 0;
  private directLevel = 0;
  private readonly queuedScale: number[] = [];
  private readonly queuedCamera: Array<[number, number]> = [];
  private readonly colorTween = new Tween();
  private readonly modelTween = new Tween();
  private readonly cameraTween = new Tween();
  private colorStart: IntColor3 = { r: 255, g: 255, b: 255 };
  private colorEnd: IntColor3 = { r: 255, g: 255, b: 255 };
  private colorCommitPending = false;

  constructor(rules: Rules, seed: number, report?: EventSink) {
    this.rules = rules;
    this.report = report;
    this.restart(seed);
  }

  getState(): Status {
    return this.status;
  }

  getRules(): Rules {
    return this.rules;
  }

  isScaleBlending(): boolean {
    return this.modelTween.active;
  }

  restart(seed: number, goal?: Goal): void {
    const random = new Mt19937(seed);
    const color = random.below(6) as ColorType;
    const level = random.below(2) + 4;
    const selected = goal ?? { color, level };
    this.status = {
      outcome: Outcome.Playing,
      targetType: selected.color,
      targetLevel: selected.level,
      level: 1,
      score: 0,
      stars: 0,
      absorbedSinceGrowth: 0,
      scoreMission: false,
      systemColor: { ...this.rules.initialView },
      renderedColor: { ...this.rules.initialView },
      judgedColor: { ...this.rules.initialJudged },
      modelScale: this.rules.spawnScale,
      cameraSize: this.rules.initialCameraSize,
      scaleDepth: 0,
      moveSpeed: this.rules.baseMoveSpeed,
      jumpForce: this.rules.baseJumpForce,
      remaining: this.rules.limitSeconds,
      failAnimationTime: 0,
    };
    this.scaleContacts.clear();
    this.queuedScale.length = 0;
    this.scaleDirection = 0;
    this.directLevel = 0;
    this.queuedCamera.length = 0;
    this.colorTween.reset();
    this.colorCommitPending = false;
    this.modelTween.reset();
    this.cameraTween.reset();
    this.emit('SessionStarted', seed);
  }

  resetBearForMatch(): void {
    this.status.outcome = Outcome.Playing;
    this.status.failAnimationTime = 0;
    this.status.absorbedSinceGrowth = 0;
    this.status.level = 1;
    this.status.systemColor = { ...this.rules.initialView };
    this.status.renderedColor = { ...this.rules.initialView };
    this.status.judgedColor = { ...this.rules.initialJudged };
    this.status.modelScale = this.rules.spawnScale;
    this.status.cameraSize = this.rules.initialCameraSize;
    this.status.moveSpeed = this.rules.baseMoveSpeed;
    this.status.jumpForce = this.rules.baseJumpForce;
    this.queuedScale.length = 0;
    this.scaleDirection = 0;
    this.directLevel = 0;
    this.queuedCamera.length = 0;
    this.colorTween.reset();
    this.colorCommitPending = false;
    this.modelTween.reset();
    this.cameraTween.reset();
    this.emit('ResetColorAndLevel');
  }

  setGoal(color: ColorType, level: number): void {
    this.status.targetType = color;
    this.status.targetLevel = clamp(Math.round(level), 1, this.rules.scales.length);
  }

  private cameraSizeForLevel(level: number): number {
    const lv = clamp(Math.round(level), 1, this.rules.scales.length);
    return Math.max(0.01, this.rules.initialCameraSize + (lv - 1) * this.rules.cameraStep);
  }

  restoreBearForRejoin(level: number, scale: number, r: number, g: number, b: number, score: number): void {
    const lv = clamp(Math.round(level || 1), 1, this.rules.scales.length);
    const targetScale = scale > 0 ? scale : this.rules.scales[lv - 1];
    this.status.outcome = Outcome.Playing;
    this.status.failAnimationTime = 0;
    this.status.level = lv;
    this.status.modelScale = targetScale;
    this.status.cameraSize = this.cameraSizeForLevel(lv);
    this.status.moveSpeed = this.rules.baseMoveSpeed * Math.pow(1.2, lv - 1);
    this.status.jumpForce = this.rules.baseJumpForce + (lv - 1) * this.rules.jumpBonus;
    const col: IntColor3 = {
      r: clamp(Math.round(r), 0, 255),
      g: clamp(Math.round(g), 0, 255),
      b: clamp(Math.round(b), 0, 255),
    };
    this.status.systemColor = { ...col };
    this.status.renderedColor = { ...col };
    this.status.judgedColor = { ...col };
    this.status.score = Math.max(0, Math.round(score || 0));
    this.queuedScale.length = 0;
    this.scaleDirection = 0;
    this.queuedCamera.length = 0;
    this.colorTween.reset();
    this.modelTween.reset();
    this.cameraTween.reset();
  }

  classify(color: IntColor3): ColorType {
    const ch = [color.r, color.g, color.b];
    for (let channel = 0; channel < 3; channel++) {
      const rule = this.rules.colors[channel];
      const impurities = Math.max(ch[(channel + 1) % 3], ch[(channel + 2) % 3]);
      if (
        ch[channel] >= rule.minPrimary &&
        ch[channel] - impurities >= rule.primaryDifference &&
        impurities <= this.rules.maxImpurity
      ) {
        return channel as ColorType;
      }
    }
    for (let excluded = 0; excluded < 3; excluded++) {
      const a = ch[(excluded + 1) % 3];
      const b = ch[(excluded + 2) % 3];
      if (
        Math.min(a, b) >= this.rules.colors[excluded + 3].minComposite &&
        Math.abs(a - b) <= this.rules.maxDifference &&
        ch[excluded] <= this.rules.maxImpurity
      ) {
        return (excluded + 3) as ColorType;
      }
    }
    return ColorType.None;
  }

  private emit(event: string, value = 0): void {
    if (this.report) {
      this.report(event, value);
    }
  }

  private beginColor(target: IntColor3, seconds: number): void {
    this.colorStart = { ...this.status.renderedColor };
    this.colorEnd = { ...target };
    this.colorTween.reset(0, 1, seconds, true);
    this.colorCommitPending = false;
  }

  absorb(type: ColorType, jelly = 0): void {
    if (this.status.outcome !== Outcome.Playing) return;
    this.status.score += this.rules.scorePerJelly;
    this.status.scoreMission = this.status.score >= this.rules.targetScore;
    this.emit('JellyAbsorbed', jelly);

    if (type === ColorType.White) {
      this.status.systemColor = { r: 255, g: 255, b: 255 };
      this.status.judgedColor = { r: 255, g: 255, b: 255 };
      this.beginColor({ r: 255, g: 255, b: 255 }, 0.5);
    } else {
      this.status.systemColor = saturate(addColor3(this.status.systemColor, this.rules.effects[type]));
      const classified = this.classify(this.status.systemColor);
      const target = classified === ColorType.None ? this.status.systemColor : this.rules.goalColors[classified];
      const d = this.rules.darkness;
      this.beginColor(saturate(addColor3(target, { r: d, g: d, b: d })), 0.5);
    }

    const canGrow = this.status.level < this.rules.scales.length || this.queuedScale.includes(-1);
    if (!canGrow) {
      this.status.absorbedSinceGrowth = 0;
      return;
    }

    this.status.absorbedSinceGrowth++;
    if (this.status.absorbedSinceGrowth >= this.rules.growthCount) {
      this.status.absorbedSinceGrowth = 0;
      this.queuedScale.push(1);
      this.beginScaleChange();
    }
  }

  drinkMilk(): boolean {
    if (this.status.level <= 1 || this.status.outcome !== Outcome.Playing) {
      return false;
    }
    this.queuedScale.push(-1);
    this.beginScaleChange();
    return true;
  }

  private beginScaleChange(): void {
    while (this.queuedScale.length > 0 && !this.modelTween.active) {
      const direction = this.queuedScale.shift()!;
      const next = this.status.level + direction;
      if (next < 1 || next > this.rules.scales.length) continue;
      this.status.level = next;
      this.scaleDirection = direction;
      this.status.jumpForce = this.rules.baseJumpForce + (this.status.level >= 3 ? this.rules.jumpBonus : 0);
      this.queuedCamera.push([
        this.cameraSizeForLevel(this.status.level),
        direction > 0 ? this.rules.cameraGrowSeconds : this.rules.cameraShrinkSeconds,
      ]);
      this.modelTween.reset(
        this.status.modelScale,
        this.rules.scales[this.status.level - 1],
        direction > 0 ? this.rules.growthSeconds : this.rules.shrinkSeconds,
        true
      );
      this.emit(direction > 0 ? 'GrowthStarted' : 'ShrinkStarted', this.status.level);
    }
  }

  private setDirectLevel(level: number): void {
    const previous = this.status.level;
    this.status.level = level;
    this.status.moveSpeed *= Math.pow(1.2, level - previous);
    this.status.jumpForce = this.rules.baseJumpForce + (level >= 3 ? this.rules.jumpBonus : 0);
    this.emit('LevelChanged', level);
  }

  contactScale(collider: number, entered: boolean): void {
    const changed = entered
      ? !this.scaleContacts.has(collider) && (this.scaleContacts.add(collider), true)
      : this.scaleContacts.delete(collider);
    if (changed) {
      this.emit(entered ? 'ScaleEnter' : 'ScaleExit', collider);
    }
  }

  update(seconds: number, commands: Commands, suspendTimer = false): void {
    if (this.status.outcome !== Outcome.Playing) return;

    if (commands.reset) {
      this.status.absorbedSinceGrowth = 0;
      this.status.level = 1;
      this.status.cameraSize = this.rules.baseCameraSize;
      this.beginColor(this.rules.initialView, 0.25);
      this.emit('ResetColorAndLevel');
    }
    if (commands.directLevel > 0 && commands.directLevel !== this.status.level) {
      this.directLevel = clamp(commands.directLevel, 1, this.rules.scales.length);
      this.modelTween.reset(this.status.modelScale, this.rules.scales[this.directLevel - 1], this.rules.growthSeconds, true);
    }
    if (this.colorCommitPending) {
      this.status.judgedColor = { ...this.colorEnd };
      this.colorCommitPending = false;
      this.emit('ColorCommitted', this.classify(this.colorEnd));
    }
    if (this.colorTween.active) {
      const f = this.colorTween.advance(seconds);
      this.status.renderedColor = {
        r: Math.round(mix(this.colorStart.r, this.colorEnd.r, f)),
        g: Math.round(mix(this.colorStart.g, this.colorEnd.g, f)),
        b: Math.round(mix(this.colorStart.b, this.colorEnd.b, f)),
      };
      this.colorCommitPending = !this.colorTween.active;
    }
    if (this.modelTween.active) {
      this.status.modelScale = this.modelTween.advance(seconds);
      if (!this.modelTween.active) {
        if (this.directLevel > 0) {
          this.setDirectLevel(this.directLevel);
          this.directLevel = 0;
        } else if (this.scaleDirection !== 0) {
          this.status.moveSpeed *= this.scaleDirection > 0 ? 1.2 : 1.0 / 1.2;
          this.emit(this.scaleDirection > 0 ? 'GrowthFinished' : 'ShrinkFinished', this.status.level);
        }
        this.scaleDirection = 0;
        this.beginScaleChange();
      }
    }
    if (commands.setTarget) {
      this.status.judgedColor = { ...this.rules.goalColors[this.status.targetType] };
      this.status.level = this.status.targetLevel;
      this.emit('TargetOverride');
    }

    const wasPressed = this.status.scaleDepth > this.rules.scaleDepth - 0.01 && this.scaleContacts.size > 0;
    const scaleDelta = this.rules.scaleSpeed * seconds;
    this.status.scaleDepth =
      this.scaleContacts.size === 0
        ? Math.max(0, this.status.scaleDepth - scaleDelta)
        : Math.min(this.rules.scaleDepth, this.status.scaleDepth + scaleDelta);

    if (this.status.scaleDepth > this.rules.scaleDepth - 0.01 && this.scaleContacts.size > 0) {
      if (!wasPressed) {
        this.emit('ScalePressed');
      }
      if (this.classify(this.status.judgedColor) === this.status.targetType && this.status.level === this.status.targetLevel) {
        const elapsed = this.rules.limitSeconds - this.status.remaining;
        this.status.stars = elapsed <= this.rules.starSeconds ? 3 : 2;
        this.status.outcome = Outcome.Success;
        this.emit('ClearJudgementMs', Math.round(elapsed * 1000));
        this.emit('SuccessResult', this.status.stars);
        return;
      }
    }

    if (suspendTimer) return;

    if (this.status.remaining <= 0) {
      this.status.outcome = Outcome.Failing;
      this.status.stars = 0;
      this.queuedCamera.length = 0;
      this.cameraTween.reset(this.status.cameraSize, this.status.cameraSize * 0.5, 0.5, true);
      this.emit('FailureAnimationStarted');
    } else {
      this.status.remaining = Math.max(0, this.status.remaining - seconds);
    }
  }

  updateUnscaled(seconds: number): void {
    if (!this.cameraTween.active && this.queuedCamera.length > 0) {
      const [targetSize, duration] = this.queuedCamera.shift()!;
      this.cameraTween.reset(this.status.cameraSize, Math.max(0.01, targetSize), duration, true);
    }
    if (this.cameraTween.active) {
      this.status.cameraSize = this.cameraTween.advance(seconds);
    }
    if (this.status.outcome === Outcome.Failing) {
      this.status.failAnimationTime += seconds;
      if (this.status.failAnimationTime >= this.rules.failEventSeconds) {
        this.status.failAnimationTime = this.rules.failEventSeconds;
        this.emit('OnFailAnimationFinished', Math.round(this.status.failAnimationTime * 1000));
        this.status.outcome = Outcome.Failure;
        this.emit('FailureResult', 0);
      }
    }
  }
}

export class Jelly {
  id = 0;
  type: ColorType = ColorType.None;
  position: Vec3 = { x: 0, y: 0, z: 0 };
  velocity: Vec3 = { x: 0, y: 0, z: 0 };
  rotation: Quat = { x: 0, y: 0, z: 0, w: 1 };
  timer = 0;
  walkTime = 0;
  visualTemplate = -1;
  walking = false;
  absorbing = false;
  consumed = false;
  aiEnabled = true;
  gravityEnabled = true;
  trigger = false;
  private readonly stays = new Set<number>();

  begin(): boolean {
    if (this.absorbing || this.consumed) return false;
    this.absorbing = true;
    this.trigger = true;
    this.aiEnabled = false;
    this.gravityEnabled = false;
    this.walking = false;
    this.velocity = { x: 0, y: 0, z: 0 };
    this.timer = 0;
    return true;
  }

  fixedUpdate(seconds: number, target: Vec3, topSpeed: number, duration: number): void {
    this.stays.clear();
    if (!this.absorbing) return;
    const dx = target.x - this.position.x;
    const dy = target.y - this.position.y;
    const dz = target.z - this.position.z;
    this.timer += seconds;
    const t = clamp(this.timer / duration, 0, 1);
    const lenSq = dx * dx + dy * dy + dz * dz;
    if (lenSq > 1e-10) {
      const invLen = 1 / Math.sqrt(lenSq);
      const speed = 2 + (topSpeed - 2) * t * t;
      this.velocity = { x: dx * invLen * speed, y: dy * invLen * speed, z: dz * invLen * speed };
    } else {
      this.velocity = { x: 0, y: 0, z: 0 };
    }
  }

  stay(otherCollider: number, seconds: number, duration: number): boolean {
    if (!this.absorbing || this.stays.has(otherCollider)) return false;
    this.stays.add(otherCollider);
    this.timer += seconds;
    if (this.timer < duration) return false;
    this.consumed = true;
    this.absorbing = false;
    return true;
  }

  isConsumed(): boolean {
    return this.consumed;
  }
}

export interface MoveResult {
  position: Vec3;
  grounded: boolean;
  ceiling: boolean;
}

export interface MotionInput {
  axes: Vec2;
  jump: boolean;
}

const JUMP_BUFFER_SECONDS = 0.12;
const COYOTE_TIME_SECONDS = 0.10;
const AXIS_DEADZONE = 0.02;

export class PlayerMotor {
  private position: Vec3;
  private rotation: Quat;
  private readonly gravity: number;
  private readonly terminal: number;
  private readonly rotateSpeed: number;
  private verticalSpeed = 0;
  private grounded = false;
  private mode: MoveMode = MoveMode.Idle;
  private jumpBufferTimer = 0;
  private coyoteTimer = 0;
  private jumpCount = 0;

  constructor(position: Vec3, rotation: Quat, gravity: number, terminal: number, rotateSpeed: number) {
    this.position = { ...position };
    this.rotation = { ...rotation };
    this.gravity = gravity;
    this.terminal = terminal;
    this.rotateSpeed = rotateSpeed;
  }

  getMode(): MoveMode {
    return this.mode;
  }

  getPosition(): Vec3 {
    return this.position;
  }

  setPosition(position: Vec3): void {
    this.position = { ...position };
  }

  applyVerticalImpulse(vy: number): void {
    if (vy > this.verticalSpeed) {
      this.verticalSpeed = vy;
      this.grounded = false;
      this.mode = MoveMode.Jump;
    }
  }

  getRotation(): Quat {
    return this.rotation;
  }

  getVerticalSpeed(): number {
    return this.verticalSpeed;
  }

  getJumpCount(): number {
    return this.jumpCount;
  }

  update(
    seconds: number,
    input: MotionInput,
    unityCameraRotation: Quat,
    speed: number,
    jumpForce: number,
    move: (delta: Vec3, allowGroundSnap: boolean) => MoveResult
  ): void {
    if (seconds <= 0) return;

    this.jumpBufferTimer = input.jump ? JUMP_BUFFER_SECONDS : Math.max(0, this.jumpBufferTimer - seconds);
    this.coyoteTimer = this.grounded ? COYOTE_TIME_SECONDS : Math.max(0, this.coyoteTimer - seconds);

    const inputMag = Math.min(1, Math.hypot(input.axes.x, input.axes.y));
    const moving = inputMag > AXIS_DEADZONE;
    const wasGrounded = this.grounded;
    let launchedJump = false;

    if (this.jumpBufferTimer > 0 && this.coyoteTimer > 0) {
      this.mode = MoveMode.Jump;
      this.verticalSpeed = jumpForce;
      this.grounded = false;
      this.jumpBufferTimer = 0;
      this.coyoteTimer = 0;
      this.jumpCount++;
      launchedJump = true;
    } else if (this.mode !== MoveMode.Jump) {
      this.mode = moving ? MoveMode.Move : MoveMode.Idle;
    }

    if (!launchedJump && this.grounded && this.verticalSpeed < 0) {
      this.verticalSpeed = -2;
    }
    this.verticalSpeed = Math.max(this.terminal, this.verticalSpeed + this.gravity * seconds);

    let direction: Vec3 =
      this.mode === MoveMode.Idle ? { x: 0, y: 0, z: 0 } : cameraInput(unityCameraRotation, input.axes);
    const horizSpeed = this.mode === MoveMode.Idle ? 0 : speed * inputMag;
    if (vec3LenSq(direction) > 1e-10) {
      direction = vec3Normalize(direction);
      const target = quatLookRotation(direction, { x: 0, y: 1, z: 0 });
      this.rotation = quatSlerp(this.rotation, target, Math.min(1, this.rotateSpeed * seconds));
    }

    const allowGroundSnap = wasGrounded && !launchedJump && this.mode !== MoveMode.Jump;
    const result = move(
      {
        x: direction.x * horizSpeed * seconds,
        y: this.verticalSpeed * seconds,
        z: direction.z * horizSpeed * seconds,
      },
      allowGroundSnap
    );
    this.position = result.position;
    this.grounded = result.grounded;

    if (result.ceiling && this.verticalSpeed > 0) {
      this.verticalSpeed = 0;
    }
    if (this.grounded) {
      this.coyoteTimer = COYOTE_TIME_SECONDS;
    }

    if (this.mode === MoveMode.Jump && this.verticalSpeed < 0 && this.grounded) {
      if (this.jumpBufferTimer > 0) {
        this.mode = MoveMode.Jump;
        this.verticalSpeed = jumpForce;
        this.grounded = false;
        this.jumpBufferTimer = 0;
        this.coyoteTimer = 0;
        this.jumpCount++;
      } else {
        this.mode = moving ? MoveMode.Move : MoveMode.Idle;
        this.verticalSpeed = 0;
      }
    } else if (this.mode !== MoveMode.Jump && this.grounded && this.jumpBufferTimer > 0) {
      this.mode = MoveMode.Jump;
      this.verticalSpeed = jumpForce;
      this.grounded = false;
      this.jumpBufferTimer = 0;
      this.coyoteTimer = 0;
      this.jumpCount++;
    }
  }
}
