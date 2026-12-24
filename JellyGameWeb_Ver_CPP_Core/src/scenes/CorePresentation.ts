import type { MoveMode, Status } from '../engine/Rules.ts';
import type { SceneContext, SceneFrameInput } from './types.ts';

type Triple = [number, number, number];
type Rotation = [number, number, number, number];
type Player = Omit<Status, 'systemColor' | 'renderedColor' | 'judgedColor'> & {
  id: string;
  motion: MoveMode;
  position: Triple;
  rotation: Rotation;
  renderedColor: Triple;
  systemColor: Triple;
  judgedColor: Triple;
  lastJumpId: number;
  scaleBlending: boolean;
  steppingMilk: boolean;
  goalReached: boolean;
};

export interface CoreSnapshot {
  matchId: string;
  hostGeneration: number;
  tick: number;
  players: Player[];
  jellies: Array<{
    id: string;
    visualTemplate: number;
    position: Triple;
    rotation: Rotation;
    walking: boolean;
    walkTime: number;
  }>;
  hidden: string[];
  bodies: Record<string, number[]>;
  rotors: Record<string, number[]>;
  pudding: Record<string, number>;
}

const rgb = ([r, g, b]: Triple) => ({ r, g, b });
const vector = ([x, y, z]: Triple) => ({ x, y, z });
const rotation = ([x, y, z, w]: Rotation) => ({ x, y, z, w });

// Wire coordinates already use the core's world basis. Unity import transforms do not apply here.
export function presentPlayer(ctx: SceneContext, input: SceneFrameInput): void {
  const frame = ctx.mp.coreSnapshot;
  const p = frame?.players.find(player => player.id === ctx.mp.myId);
  if (!p || !frame) return;
  const session = ctx.game.getSession().getState();
  Object.assign(session, {
    outcome: p.outcome, targetType: p.targetType, targetLevel: p.targetLevel, level: p.level,
    score: p.score, stars: p.stars, absorbedSinceGrowth: p.absorbedSinceGrowth, scoreMission: p.scoreMission,
    modelScale: p.modelScale, cameraSize: p.cameraSize, scaleDepth: p.scaleDepth, moveSpeed: p.moveSpeed,
    jumpForce: p.jumpForce, remaining: p.remaining, failAnimationTime: p.failAnimationTime,
    systemColor: rgb(p.systemColor), renderedColor: rgb(p.renderedColor), judgedColor: rgb(p.judgedColor),
  });
  const pos = vector(p.position);
  const prev = ctx.corePose?.position;
  const snap = !prev || ctx.corePose?.matchId !== frame.matchId ||
    Math.hypot(prev.x - pos.x, prev.y - pos.y, prev.z - pos.z) > 15;
  ctx.corePose = { matchId: frame.matchId, position: pos, rotation: rotation(p.rotation), player: p };
  ctx.game.followNetworkPlayer(pos, input.rawSeconds, snap);
}

export function visibleJellies(frame: CoreSnapshot, index: Map<string, number>) {
  return frame.jellies.map(j => ({
    id: index.get(j.id) ?? -1, visualTemplate: j.visualTemplate,
    position: vector(j.position), rotation: rotation(j.rotation),
    walking: j.walking, walkTime: j.walkTime,
  }));
}
