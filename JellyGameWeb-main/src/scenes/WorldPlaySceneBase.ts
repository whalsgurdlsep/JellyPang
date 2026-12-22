import { createEmptyInput, type GameInput } from '../engine/Game.ts';
import {
  mat4Identity,
  mat4Invert,
  mat4Mul,
  mat4Ortho,
  mat4Perspective,
  mat4Translate,
  type Mat4,
  type Vec3,
} from '../engine/Math3D.ts';
import { MoveMode, Outcome } from '../engine/Rules.ts';
import { Command, Screen } from '../engine/UiFlow.ts';
import { convertRotation, makeTransform } from '../engine/UnitySpace.ts';
import type { RenderItem } from '../engine/WebGLRenderer.ts';
import type { RgbColor, SceneContext, SceneFrameInput } from './types.ts';

export function getModeDurationSec(modeId: string | null): number {
  if (modeId === 'color_paint') return 90;
  if (modeId === 'survival') return 240;
  return 150;
}

export function syncServerClock(ctx: SceneContext, allowClassicSuccess: boolean): void {
  if (!ctx.mp.connected) return;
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

export function stepPlayWorld(
  ctx: SceneContext,
  frameInput: SceneFrameInput,
  opts: { allowControl: boolean; allowResultScreen: boolean; suspendAdvance?: boolean }
): number {
  const tStart = performance.now();
  const helpOpen = ctx.ui.getScreen() === Screen.Help;
  const input = buildPlayInput(ctx, frameInput, opts.allowControl);

  ctx.game.setPaused(!ctx.ui.playsGame() && !helpOpen);
  if (ctx.ui.hasWorld() && !frameInput.restarting && !opts.suspendAdvance) {
    ctx.game.advance(
      frameInput.command === Command.Restart ? 0 : frameInput.rawSeconds,
      input,
      helpOpen
    );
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
  const playerPos = ctx.game.getPlayer().getPosition();
  const cameraPos = ctx.game.getCameraPosition();
  const playerRot = ctx.game.getPlayer().getRotation();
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

  for (const item of ctx.terrain) {
    if (physics.rendererHidden(item.id)) continue;
    let model: Mat4 = new Float32Array(item.baseModel);
    let mesh = item.baseMesh;
    if (item.bodyId) {
      model = mat4Mul(physics.bodyTransform(item.bodyId), model);
    }
    if (item.scale) {
      model[13] -= status.scaleDepth;
    }
    const pt = physics.puddingTime(item.id);
    if (pt !== null) {
      const clip = ctx.puddingMotions.get(item.id);
      if (clip) {
        const anim = ctx.getAnimatedMeshSync(clip, pt, false);
        if (anim) mesh = anim;
      }
    }
    model = mat4Mul(physics.rotorTransform(item.id), model);
    items.push({ source: item.source, mesh, model, isPlayer: false });
  }

  if (!opts.hideOriginalJellies && !ctx.legacyHideOriginalJellies) {
    const jellies = physics.getJellies();
    for (let i = 0; i < jellies.length; i++) {
      const jelly = jellies[i];
      if (jelly.isConsumed()) continue;
      const visual =
        jelly.visualTemplate >= 0 ? ctx.spawnedDraws[jelly.visualTemplate] : ctx.jellyDraws[i];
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
      ctx.game.getPlayer().getMode(),
      delta,
      pModel,
      ctx.gravity,
      ctx.game.getSession().isScaleBlending(),
      ctx.game.isPaused(),
      ctx.game.getPlayer().getJumpCount()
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
    },
    width,
    height,
    renderWidth,
    renderHeight
  );

  const goalReached =
    ctx.game.getSession().classify(status.systemColor) === status.targetType &&
    status.level === status.targetLevel;
  const sprites = ctx.ui.draw(status, goalReached, viewProjection, playerPos, canvasScale);
  ctx.renderer.drawSprites(sprites, canvasScale, width, height);
  ctx.renderer.endGpuTimer();
  const cpuSubmitMs = performance.now() - tSub;

  return { cpuClothMs, cpuSubmitMs };
}
