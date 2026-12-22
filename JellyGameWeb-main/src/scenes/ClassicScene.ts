import type { IGameScene, SceneContext, SceneFrameInput, SceneFrameTiming, SceneId } from './types.ts';
import { renderPlayWorld, stepPlayWorld, syncServerClock } from './WorldPlaySceneBase.ts';

export class ClassicScene implements IGameScene {
  readonly id: SceneId = 'classic';
  readonly label = '모드 1 · 클래식';

  onEnter(ctx: SceneContext, prevSceneId: SceneId | null): void {
    if (ctx.mp.connected && prevSceneId !== null) {
      ctx.game.getSession().resetBearForMatch();
    }
  }

  onExit(_ctx: SceneContext, _nextSceneId: SceneId): void {
    // No teardown required.
  }

  update(ctx: SceneContext, input: SceneFrameInput): SceneFrameTiming {
    syncServerClock(ctx, true);
    const cpuGameMs = stepPlayWorld(ctx, input, {
      allowControl: true,
      allowResultScreen: true,
    });
    return { cpuGameMs, cpuClothMs: 0, cpuSubmitMs: 0 };
  }

  render(ctx: SceneContext, input: SceneFrameInput, timing: SceneFrameTiming): void {
    const r = renderPlayWorld(ctx, input, { hideOriginalJellies: false });
    timing.cpuClothMs = r.cpuClothMs;
    timing.cpuSubmitMs = r.cpuSubmitMs;
  }
}
