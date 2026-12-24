import { presentPlayer, visibleJellies } from './CorePresentation.ts';
import { createEmptyInput, type GameInput } from '../engine/Game.ts';
import {
  mat4Identity,
  mat4Invert,
  mat4Mul,
  mat4Ortho,
  mat4Perspective,
  mat4Translate,
  quatFromAxisAngle,
  type Mat4,
  type Vec2,
  type Vec3,
  type Vec4,
} from '../engine/Math3D.ts';
import { ColorType, MoveMode, Outcome } from '../engine/Rules.ts';
import { Command, Screen } from '../engine/UiFlow.ts';
import { convertRotation, makeTransform } from '../engine/UnitySpace.ts';
import type { RenderItem } from '../engine/WebGLRenderer.ts';
import type { RgbColor, SceneContext, SceneFrameInput } from './types.ts';

const TARGET_COLOR_TO_ENUM: Readonly<Record<string, ColorType>> = {
  Red: ColorType.Red,
  Green: ColorType.Green,
  Blue: ColorType.Blue,
  Cyan: ColorType.Cyan,
  Magenta: ColorType.Magenta,
  Yellow: ColorType.Yellow,
};

export function applyPendingRejoinRestore(ctx: SceneContext): void {
  const r = ctx.mp.pendingRejoinRestore;
  if (!r || ctx.isRestarting || !ctx.ui.hasWorld()) return;
  ctx.game.getSession().restoreBearForRejoin(r.scaleLevel, r.scale, r.r, r.g, r.b, r.score);
  if (r.scale > 0) {
    ctx.game.getPhysics().setPlayerScale(r.scale);
  }
  if (Math.abs(r.x) + Math.abs(r.y) + Math.abs(r.z) > 0.01) {
    ctx.game.placePlayer({ x: r.x, y: r.y, z: r.z });
  }
  ctx.mp.pendingRejoinRestore = null;
  ctx.mp.onRejoinRestoreApplied?.();
}

export function syncWorldMatchAndJellies(ctx: SceneContext, applySharedGoal: boolean): void {
  if (ctx.isRestarting || ctx.mp.coreInput) return;
  const physics = ctx.game.getPhysics();
  if (!ctx.mp.connected) {
    physics.setJellySyncConfig({
      remoteSync: false,
      onLocalJellyAbsorbed: null,
      onRemoteJellyTouchRequest: null,
    });
    return;
  }

  const remoteSync = !ctx.mp.isHost;
  const onLocalJellyAbsorbed = remoteSync ? null : ctx.mp.onHostWorldJellyConsumed;
  const onRemoteJellyTouchRequest = remoteSync ? ctx.mp.onWorldJellyEatRequest : null;

  if (ctx.mp.worldMatchId !== null && ctx.preparedWorldMatchId !== ctx.mp.worldMatchId) {
    physics.setJellySyncConfig({
      remoteSync,
      onLocalJellyAbsorbed,
      onRemoteJellyTouchRequest,
    });
    const seed = ctx.mp.worldSeed ?? ((ctx.mp.worldMatchId >>> 0) || 1);
    ctx.game.resetMatchWorld(seed);
    ctx.preparedWorldMatchId = ctx.mp.worldMatchId;
  } else {
    physics.setJellySyncConfig({
      remoteSync,
      onLocalJellyAbsorbed,
      onRemoteJellyTouchRequest,
    });
  }

  applyPendingRejoinRestore(ctx);

  if (applySharedGoal && ctx.mp.targetColor && typeof ctx.mp.targetScaleLevel === 'number') {
    const mapped = TARGET_COLOR_TO_ENUM[ctx.mp.targetColor];
    if (mapped !== undefined) {
      ctx.game.getSession().setGoal(mapped, ctx.mp.targetScaleLevel);
    }
  }
}

export function getModeDurationSec(modeId: string | null): number {
  if (modeId === 'color_paint') return 90;
  if (modeId === 'survival') return 240;
  return 150;
}

export function syncServerClock(ctx: SceneContext, allowClassicSuccess: boolean): void {
  if (!ctx.mp.connected || ctx.mp.coreInput) return;
  const status = ctx.game.getSession().getState();
  if (typeof status.remaining === 'number') {
    if (ctx.mp.phase === 'playing' && typeof ctx.mp.matchEndsAtMs === 'number') {
      status.remaining = Math.max(0.25, (ctx.mp.matchEndsAtMs - ctx.mp.serverNowMs) / 1000);
    } else if (ctx.mp.phase === 'ended') {
      status.remaining = 0.25;
    } else {
      status.remaining = getModeDurationSec(ctx.mp.selectedModeId);
    }
  }
  if (status.outcome === Outcome.Failing || status.outcome === Outcome.Failure) {
    status.outcome = Outcome.Playing;
    status.failAnimationTime = 0;
  }
  if (!allowClassicSuccess && status.outcome === Outcome.Success) {
    status.outcome = Outcome.Playing;
  }
}

export function buildPlayInput(
  ctx: SceneContext,
  frameInput: SceneFrameInput,
  allowControl: boolean
): GameInput {
  const input = createEmptyInput();
  const canControl = allowControl && ctx.ui.acceptsGameInput() && !frameInput.restarting;
  ctx.mobileControls.setGameplayActive(canControl);
  if (canControl) {
    const { heldKeys, pressedKeys, lastHorizDir, lastVertDir } = frameInput;
    const rightHeld = heldKeys.has('KeyD') || heldKeys.has('ArrowRight');
    const leftHeld = heldKeys.has('KeyA') || heldKeys.has('ArrowLeft');
    const upHeld = heldKeys.has('KeyW') || heldKeys.has('ArrowUp');
    const downHeld = heldKeys.has('KeyS') || heldKeys.has('ArrowDown');
    const kbAxisX = rightHeld && leftHeld ? lastHorizDir : rightHeld ? 1 : leftHeld ? -1 : 0;
    const kbAxisY = upHeld && downHeld ? lastVertDir : upHeld ? 1 : downHeld ? -1 : 0;
    const touchInput = ctx.mobileControls.consumeInput();
    input.axes = {
      x: kbAxisX !== 0 ? kbAxisX : touchInput.axisX,
      y: kbAxisY !== 0 ? kbAxisY : touchInput.axisY,
    };
    input.jump = pressedKeys.has('Space') || touchInput.jumpPressed;
    input.commands.setTarget = pressedKeys.has('KeyO');
    input.commands.reset = pressedKeys.has('KeyR');
    for (let lv = 1; lv <= 5; lv++) {
      if (pressedKeys.has(`Digit${lv}`)) {
        input.commands.directLevel = lv;
      }
    }
  } else {
    ctx.mobileControls.consumeInput();
  }
  return input;
}

const lastBumpReportByTarget = new Map<string, number>();

function stepLocalBumpAndAntiClip(ctx: SceneContext, rawSeconds: number, nowMs: number): void {
  if (!ctx.mp.connected || ctx.mp.phase !== 'playing') {
    ctx.localBump.vx = 0;
    ctx.localBump.vz = 0;
    ctx.localBump.pendingHopVy = 0;
    ctx.localBump.stunUntilMs = 0;
    if (lastBumpReportByTarget.size > 0) lastBumpReportByTarget.clear();
    return;
  }

  const dt = Math.min(0.1, Math.max(0.001, rawSeconds));
  const bump = ctx.localBump;
  const bumpSpeed = Math.hypot(bump.vx, bump.vz);
  if (bumpSpeed > 0.12 || bump.pendingHopVy > 0) {
    ctx.game.applyBounceImpulse(bump.vx * dt, bump.vz * dt, bump.pendingHopVy, dt);
    bump.pendingHopVy = 0;
    const d = Math.exp(-Math.max(2, bump.decay || 7.2) * dt);
    bump.vx *= d;
    bump.vz *= d;
    if (Math.hypot(bump.vx, bump.vz) <= 0.12) {
      bump.vx = 0;
      bump.vz = 0;
    }
    return;
  }

  // Client-assisted bump contact report (eliminates cross-PC latency misses) + soft anti-clipping
  if (bump.stunUntilMs > nowMs) return;
  const avatars = ctx.mp.avatars;
  if (!avatars || avatars.length === 0) return;

  const status = ctx.game.getSession().getState();
  const myPos = ctx.game.getPlayer().getPosition();
  const myScale = Math.max(1.5, status.modelScale || 2);
  const myLevel = Math.max(1, status.level || 1);
  const myRadius = Math.max(0.7, myScale * 0.4);
  const myBumpR = Math.max(1.05, myScale * 0.54);
  const now = ctx.mp.serverNowMs;
  const isEatBattle = ctx.mp.selectedModeId === 'eat_battle';
  if (isEatBattle && ctx.mp.myEatenUntilMs > now) return;

  let pushX = 0;
  let pushZ = 0;
  const myId = ctx.mp.myId || '';

  for (let i = 0; i < avatars.length; i++) {
    const av = avatars[i];
    if (!av.alive) continue;
    if (av.eatenUntilMs > now) continue;

    const avScale = Math.max(1.5, av.cscale || 2);
    const avLevel = Math.max(1, av.scaleLevel || 1);

    // Exception in Mode 2 (eat_battle): skip push & bounce whenever either player can eat the other
    if (isEatBattle) {
      const iCanEat = (myLevel > avLevel || myScale >= avScale * 1.12) && av.shieldUntilMs <= now;
      const theyCanEat = (avLevel > myLevel || avScale >= myScale * 1.12) && ctx.mp.myShieldUntilMs <= now;
      if (iCanEat || theyCanEat) continue;
    }

    const maxVert = Math.max(2.2, Math.max(myScale, avScale) * 1.0);
    if (Math.abs(myPos.y - av.cy) > maxVert) continue;

    const dx = myPos.x - av.cx;
    const dz = myPos.z - av.cz;
    const distSq = dx * dx + dz * dz;
    const bumpMinDist = myBumpR + Math.max(1.05, avScale * 0.54);
    if (distSq <= bumpMinDist * bumpMinDist && ctx.mp.onBumpContact) {
      const prevAt = lastBumpReportByTarget.get(av.id) ?? 0;
      if (nowMs - prevAt >= 220) {
        lastBumpReportByTarget.set(av.id, nowMs);
        ctx.mp.onBumpContact(av.id, myPos.x, myPos.y, myPos.z, av.cx, av.cy, av.cz);
      }
    }

    const minDist = myRadius + Math.max(0.7, avScale * 0.4);
    if (distSq >= minDist * minDist) continue;

    let nx: number;
    let nz: number;
    let dist: number;
    if (distSq > 1e-6) {
      dist = Math.sqrt(distSq);
      nx = dx / dist;
      nz = dz / dist;
    } else {
      dist = 0;
      const sign = myId < av.id ? -1 : 1;
      nx = sign * 0.7071;
      nz = -sign * 0.7071;
    }

    const overlap = minDist - dist;
    if (overlap <= 0.15) continue;
    const ratio = Math.min(2.0, Math.max(0.45, Math.pow(avScale / myScale, 0.8)));
    const step = Math.min(overlap * 0.35 * ratio, 4.5 * ratio * dt);
    pushX += nx * step;
    pushZ += nz * step;
  }

  const pushMag = Math.hypot(pushX, pushZ);
  if (pushMag > 1e-5) {
    const maxStep = Math.min(0.28, 5.5 * dt);
    if (pushMag > maxStep) {
      const scale = maxStep / pushMag;
      pushX *= scale;
      pushZ *= scale;
    }
    ctx.game.nudgePlayer(pushX, pushZ, dt);
  }
}

export function stepPlayWorld(
  ctx: SceneContext,
  frameInput: SceneFrameInput,
  opts: { allowControl: boolean; allowResultScreen: boolean; suspendAdvance?: boolean }
): number {
  const tStart = performance.now();
  if (ctx.mp.coreInput) {
    const input = buildPlayInput(ctx, frameInput, opts.allowControl && !document.hidden);
    ctx.game.setPaused(!ctx.ui.playsGame());
    ctx.mp.coreInput(input.axes, input.jump);
    presentPlayer(ctx, frameInput);
    const me = ctx.mp.coreSnapshot?.players.find(p => p.id === ctx.mp.myId);
    ctx.audio.setFootsteps(ctx.ui.playsGame() && me?.motion === MoveMode.Move, !!me?.steppingMilk);
    return performance.now() - tStart;
  }
  const helpOpen = ctx.ui.getScreen() === Screen.Help;
  const bumpStunned = ctx.localBump.stunUntilMs > frameInput.now;
  const effectiveAllowControl = opts.allowControl && !bumpStunned;
  const input = buildPlayInput(ctx, frameInput, effectiveAllowControl);

  ctx.game.setPaused(!ctx.ui.playsGame() && !helpOpen);
  if (ctx.ui.hasWorld() && !frameInput.restarting && !opts.suspendAdvance) {
    ctx.game.advance(
      frameInput.command === Command.Restart ? 0 : frameInput.rawSeconds,
      input,
      helpOpen
    );
    if (opts.allowControl && !ctx.game.isPaused() && ctx.game.getSession().getState().outcome === Outcome.Playing) {
      stepLocalBumpAndAntiClip(ctx, frameInput.rawSeconds, frameInput.now);
    }
  }

  const status = ctx.game.getSession().getState();
  if (
    opts.allowResultScreen &&
    !frameInput.restarting &&
    frameInput.command !== Command.Restart &&
    (ctx.ui.playsGame() || helpOpen) &&
    (status.outcome === Outcome.Success || status.outcome === Outcome.Failure)
  ) {
    ctx.ui.showResult(status.stars);
  }

  ctx.audio.setFootsteps(
    ctx.ui.playsGame() &&
      opts.allowControl &&
      status.outcome === Outcome.Playing &&
      ctx.game.getPlayer().getMode() === MoveMode.Move,
    ctx.game.getPhysics().isSteppingMilk()
  );

  const delta =
    ctx.game.isPaused() || status.outcome !== Outcome.Playing
      ? 0
      : Math.min(frameInput.rawSeconds, 1 / 15);
  ctx.sceneTime += delta;
  return performance.now() - tStart;
}

export function renderUiOnly(ctx: SceneContext, frameInput: SceneFrameInput): number {
  ctx.cameraState.valid = false;
  const tSub = performance.now();
  const status = ctx.game.getSession().getState();
  ctx.renderer.beginGpuTimer();
  ctx.renderer.clearScreen(frameInput.width, frameInput.height);
  const sprites = ctx.ui.draw(
    status,
    false,
    mat4Identity(),
    { x: 0, y: 0, z: 0 },
    frameInput.canvasScale
  );
  ctx.renderer.drawSprites(sprites, frameInput.canvasScale, frameInput.width, frameInput.height);
  ctx.renderer.endGpuTimer();
  return performance.now() - tSub;
}

export function renderLobbyBackdrop(ctx: SceneContext, frameInput: SceneFrameInput): number {
  ctx.cameraState.valid = false;
  const tSub = performance.now();
  ctx.renderer.beginGpuTimer();
  ctx.renderer.clearScreen(frameInput.width, frameInput.height);
  const sprites = ctx.ui.drawLobbyBackdrop();
  ctx.renderer.drawSprites(sprites, frameInput.canvasScale, frameInput.width, frameInput.height);
  ctx.renderer.endGpuTimer();
  return performance.now() - tSub;
}

export function renderPlayWorld(
  ctx: SceneContext,
  frameInput: SceneFrameInput,
  opts: { hideOriginalJellies: boolean; playerColorOverride?: RgbColor | null }
): { cpuClothMs: number; cpuSubmitMs: number } {
  const { width, height, renderWidth, renderHeight, canvasScale, orthographic, previewLens } =
    frameInput;
  const status = ctx.game.getSession().getState();
  const delta =
    ctx.game.isPaused() || status.outcome !== Outcome.Playing
      ? 0
      : Math.min(frameInput.rawSeconds, 1 / 15);

  const tCloth = performance.now();
  const aspect = width / height;
  const size = status.cameraSize;
  const pose = ctx.mp.coreSnapshot ? ctx.corePose : null;
  const playerPos = pose?.position ?? ctx.game.getPlayer().getPosition();
  const cameraPos = ctx.game.getCameraPosition();
  const playerRot = pose?.rotation ?? ctx.game.getPlayer().getRotation();
  const camRot = convertRotation(ctx.game.getCameraRotation());
  const view = mat4Invert(makeTransform(cameraPos, camRot, { x: 1, y: 1, z: 1 }));
  const projection = orthographic
    ? mat4Ortho(-size * aspect, size * aspect, -size, size, ctx.cameraNear, ctx.cameraFar)
    : mat4Perspective(
        (ctx.sceneVisual.perspectiveFov * Math.PI) / 180,
        aspect,
        ctx.cameraNear,
        ctx.cameraFar
      );
  const viewProjection = mat4Mul(projection, view);

  ctx.cameraState.vp.set(viewProjection);
  ctx.cameraState.view.set(view);
  ctx.cameraState.pos[0] = cameraPos.x;
  ctx.cameraState.pos[1] = cameraPos.y;
  ctx.cameraState.pos[2] = cameraPos.z;
  ctx.cameraState.renderWidth = renderWidth;
  ctx.cameraState.renderHeight = renderHeight;
  ctx.cameraState.valid = true;

  const items: RenderItem[] = [];
  const physics = ctx.game.getPhysics();

  const frame = ctx.mp.coreSnapshot;
  for (const item of ctx.terrain) {
    if (frame ? frame.hidden.includes(item.id) : physics.rendererHidden(item.id)) continue;
    let model: Mat4 = new Float32Array(item.baseModel);
    let mesh = item.baseMesh;
    if (item.bodyId) {
      const body = frame ? new Float32Array(frame.bodies[item.bodyId] ?? mat4Identity()) : physics.bodyTransform(item.bodyId);
      model = mat4Mul(body, model);
    }
    if (item.scale) {
      model[13] -= status.scaleDepth;
    }
    const pt = frame ? frame.pudding[item.id] ?? null : physics.puddingTime(item.id);
    if (pt !== null) {
      const clip = ctx.puddingMotions.get(item.id);
      if (clip) {
        const anim = ctx.getAnimatedMeshSync(clip, pt, false);
        if (anim) mesh = anim;
      }
    }
    if (!frame) {
      model = mat4Mul(physics.rotorTransform(item.id), model);
    } else if (frame.rotors[item.id]) {
      model = mat4Mul(new Float32Array(frame.rotors[item.id]), model);
    }
    items.push({ source: item.source, mesh, model, isPlayer: false });
  }

  const npcShadowCandidates: Array<{
    distSq: number;
    shadow: Vec4;
    dir: Vec2;
  }> = [];
  if (!opts.hideOriginalJellies && !ctx.legacyHideOriginalJellies) {
    const jellies = frame ? visibleJellies(frame, ctx.jellyIndex) : physics.getJellies();
    const maxNpcShadowDistSq = 95 * 95;
    for (let i = 0; i < jellies.length; i++) {
      const jelly = jellies[i];
      if ('isConsumed' in jelly && jelly.isConsumed()) continue;
      const visual =
        jelly.visualTemplate >= 0 ? ctx.spawnedDraws[jelly.visualTemplate] : ctx.jellyDraws[jelly.id];
      if (!visual) continue;
      const jTrans = makeTransform(jelly.position, jelly.rotation, { x: 1, y: 1, z: 1 });
      const negStart = mat4Translate({
        x: -visual.start.x,
        y: -visual.start.y,
        z: -visual.start.z,
      });
      const model = mat4Mul(jTrans, mat4Mul(negStart, visual.baseModel));
      let mesh = visual.baseMesh;
      if (jelly.walking && visual.motion) {
        const anim = ctx.getAnimatedMeshSync(visual.motion, jelly.walkTime, true);
        if (anim) mesh = anim;
      }
      items.push({ source: visual.source, mesh, model, isPlayer: false });

      const jdx = jelly.position.x - playerPos.x;
      const jdz = jelly.position.z - playerPos.z;
      const distSq = jdx * jdx + jdz * jdz;
      if (distSq <= maxNpcShadowDistSq) {
        const rLen = Math.hypot(jTrans[0], jTrans[2]);
        npcShadowCandidates.push({
          distSq,
          shadow: {
            x: jelly.position.x,
            y: jelly.position.y + visual.shadowFootOffsetY,
            z: jelly.position.z,
            w: visual.shadowRadius,
          },
          dir: rLen > 1e-4 ? { x: jTrans[0] / rLen, y: jTrans[2] / rLen } : { x: 1, y: 0 },
        });
      }
    }
  }

  const pTransform = makeTransform(playerPos, playerRot, {
    x: status.modelScale,
    y: status.modelScale,
    z: status.modelScale,
  });
  const pModel = mat4Mul(pTransform, ctx.childModel);
  const pcx = pModel[0];
  const pcz = pModel[2];
  if (pcx * pcx + pcz * pcz > 1e-6) {
    ctx.cameraState.playerYaw = Math.atan2(-pcz, pcx);
    ctx.cameraState.hasPlayerYaw = true;
  }

  let activePlayerMesh = ctx.playerDynamicMesh;
  if (status.outcome === Outcome.Failing || status.outcome === Outcome.Failure) {
    ctx.playerVisual.disableCloth();
    const idx = Math.min(
      ctx.failureFrames.length - 1,
      Math.floor(status.failAnimationTime * ctx.failureSamplesPerSecond)
    );
    activePlayerMesh = ctx.syncMeshCache.get(ctx.failureFrames[idx]) ?? ctx.playerDynamicMesh;
  } else {
    const verts = ctx.playerVisual.update(
      pose?.player.motion ?? ctx.game.getPlayer().getMode(),
      delta,
      pModel,
      ctx.gravity,
      pose?.player.scaleBlending ?? ctx.game.getSession().isScaleBlending(),
      ctx.game.isPaused(),
      pose?.player.lastJumpId ?? ctx.game.getPlayer().getJumpCount()
    );
    if (verts) ctx.playerDynamicMesh.updateVertices(verts);
  }

  const activeColor = opts.playerColorOverride ?? status.renderedColor;
  const playerColor: Vec3 = {
    x: activeColor.r / 255,
    y: activeColor.g / 255,
    z: activeColor.b / 255,
  };
  items.push({ source: ctx.playerSource, mesh: activePlayerMesh, model: pModel, isPlayer: true });

  const dropShadows: Vec4[] = [];
  const dropShadowDirs: Vec2[] = [];
  const isLocalEaten =
    ctx.mp.connected &&
    ctx.mp.selectedModeId === 'eat_battle' &&
    ctx.mp.myEatenUntilMs > ctx.mp.serverNowMs;
  if (!isLocalEaten && status.outcome !== Outcome.Failure) {
    const footY = playerPos.y - 0.74 * status.modelScale;
    const rLen = Math.hypot(pTransform[0], pTransform[2]);
    dropShadows.push({
      x: playerPos.x,
      y: footY,
      z: playerPos.z,
      w: Math.max(0.85, status.modelScale * 0.56),
    });
    dropShadowDirs.push(
      rLen > 1e-4 ? { x: pTransform[0] / rLen, y: pTransform[2] / rLen } : { x: 1, y: 0 }
    );
  }

  if (ctx.mp.connected && ctx.mp.avatars.length > 0) {
    const clips = ctx.remotePlayerClips;
    const nowMs = ctx.mp.serverNowMs;
    for (const av of ctx.mp.avatars) {
      if (av.eatenUntilMs > nowMs) continue;
      const frames =
        av.anim === 'move' ? clips.walk : av.anim === 'jump' ? clips.jump : clips.idle;
      const clipSec =
        av.anim === 'move' ? clips.walkSeconds : av.anim === 'jump' ? clips.jumpSeconds : clips.idleSeconds;
      let mesh = clips.rest;
      if (frames.length > 0 && clipSec > 0) {
        const phase = (((ctx.sceneTime + av.animOffset) % clipSec) + clipSec) % clipSec / clipSec;
        mesh = frames[Math.min(frames.length - 1, Math.floor(phase * frames.length))];
      }
      const rot = quatFromAxisAngle({ x: 0, y: 1, z: 0 }, av.cyaw);
      const s = Math.max(0.5, av.cscale);
      const model = mat4Mul(
        makeTransform({ x: av.cx, y: av.cy, z: av.cz }, rot, { x: s, y: s, z: s }),
        ctx.childModel
      );
      const shielded = av.shieldUntilMs > nowMs;
      items.push({
        source: ctx.playerSource,
        mesh,
        model,
        isPlayer: false,
        colorOverride: { x: av.cr / 255, y: av.cg / 255, z: av.cb / 255 },
        fresnelOverride: shielded ? { x: 1.0, y: 0.85, z: 0.2 } : undefined,
        fresnelPowerOverride: shielded ? 1.6 : undefined,
      });
      if (dropShadows.length < 16) {
        dropShadows.push({
          x: av.cx,
          y: av.cy - 0.74 * s,
          z: av.cz,
          w: Math.max(0.85, s * 0.56),
        });
        dropShadowDirs.push({ x: Math.cos(av.cyaw), y: -Math.sin(av.cyaw) });
      }
    }
  }

  if (npcShadowCandidates.length > 0 && dropShadows.length < 40) {
    npcShadowCandidates.sort((a, b) => a.distSq - b.distSq);
    for (let i = 0; i < npcShadowCandidates.length && dropShadows.length < 40; i++) {
      dropShadows.push(npcShadowCandidates[i].shadow);
      dropShadowDirs.push(npcShadowCandidates[i].dir);
    }
  }

  const cpuClothMs = performance.now() - tCloth;

  const tSub = performance.now();
  ctx.renderer.beginGpuTimer();
  ctx.renderer.renderWorld(
    items,
    ctx.surfaceLookup,
    {
      view,
      projection,
      camera: cameraPos,
      player: playerPos,
      rotation: playerRot,
      playerColor,
      time: ctx.sceneTime,
      delta,
      orthographic,
      previewLens,
      hideMinimap: !ctx.ui.showsMinimap(),
      dropShadows,
      dropShadowDirs,
    },
    width,
    height,
    renderWidth,
    renderHeight
  );

  const goalReached = pose?.player.goalReached ?? (
    ctx.game.getSession().classify(status.systemColor) === status.targetType &&
    status.level === status.targetLevel
  );
  const sprites = ctx.ui.draw(status, goalReached, viewProjection, playerPos, canvasScale);
  ctx.renderer.drawSprites(sprites, canvasScale, width, height, false);
  ctx.renderer.endGpuTimer();
  const cpuSubmitMs = performance.now() - tSub;

  return { cpuClothMs, cpuSubmitMs };
}
