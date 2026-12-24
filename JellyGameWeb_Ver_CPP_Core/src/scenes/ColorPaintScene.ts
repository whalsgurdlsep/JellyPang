import type { IGameScene, SceneContext, SceneFrameInput, SceneFrameTiming, SceneId } from './types.ts';
import {
  applyPendingRejoinRestore,
  renderPlayWorld,
  stepPlayWorld,
  syncServerClock,
} from './WorldPlaySceneBase.ts';

export class ColorPaintScene implements IGameScene {
  readonly id: SceneId = 'color_paint';
  readonly label = '모드 4 · 젤리 색채우기';

  private applyLocks(ctx: SceneContext): void {
    if (ctx.mp.coreInput) return;
    const status = ctx.game.getSession().getState();
    status.absorbedSinceGrowth = 0;
    status.level = 1;
    status.modelScale = 2;
    status.cameraSize = 9;
    if (ctx.mp.myAssignedColor) {
      const c = ctx.mp.myAssignedColor;
      status.renderedColor = { r: c.r, g: c.g, b: c.b };
      status.systemColor = { r: c.r, g: c.g, b: c.b };
      status.judgedColor = { r: c.r, g: c.g, b: c.b };
    }
  }

  onEnter(ctx: SceneContext, _prevSceneId: SceneId | null): void {
    ctx.game.getPhysics().setJellySyncConfig({
      remoteSync: false,
      onLocalJellyAbsorbed: null,
      onRemoteJellyTouchRequest: null,
    });
    if (!ctx.mp.coreInput) ctx.game.getSession().resetBearForMatch();
    applyPendingRejoinRestore(ctx);
    this.applyLocks(ctx);
  }

  onExit(_ctx: SceneContext, _nextSceneId: SceneId): void {
    // No teardown required.
  }

  update(ctx: SceneContext, input: SceneFrameInput): SceneFrameTiming {
    syncServerClock(ctx, false);
    applyPendingRejoinRestore(ctx);
    this.applyLocks(ctx);
    const cpuGameMs = stepPlayWorld(ctx, input, {
      allowControl: true,
      allowResultScreen: false,
    });
    this.applyLocks(ctx);
    return { cpuGameMs, cpuClothMs: 0, cpuSubmitMs: 0 };
  }

  render(ctx: SceneContext, input: SceneFrameInput, timing: SceneFrameTiming): void {
    const r = renderPlayWorld(ctx, input, {
      hideOriginalJellies: true,
      playerColorOverride: ctx.mp.myAssignedColor,
    });
    timing.cpuClothMs = r.cpuClothMs;
    timing.cpuSubmitMs = r.cpuSubmitMs;
  }
}
