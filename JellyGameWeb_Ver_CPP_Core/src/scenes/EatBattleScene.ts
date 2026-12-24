import type { IGameScene, SceneContext, SceneFrameInput, SceneFrameTiming, SceneId } from './types.ts';
import {
  renderPlayWorld,
  stepPlayWorld,
  syncServerClock,
  syncWorldMatchAndJellies,
} from './WorldPlaySceneBase.ts';

export class EatBattleScene implements IGameScene {
  readonly id: SceneId = 'eat_battle';
  readonly label = '모드 2 · 잡아먹기 배틀';

  private wasEaten = false;

  onEnter(ctx: SceneContext, _prevSceneId: SceneId | null): void {
    this.wasEaten = false;
    syncWorldMatchAndJellies(ctx, false);
  }

  onExit(ctx: SceneContext, _nextSceneId: SceneId): void {
    this.wasEaten = false;
    ctx.game.getPhysics().setJellySyncConfig({
      remoteSync: false,
      onLocalJellyAbsorbed: null,
      onRemoteJellyTouchRequest: null,
    });
    const st = ctx.game.getSession().getState();
    const lv = Math.max(1, st.level || 1);
    st.moveSpeed = ctx.mp.baseMoveSpeed * Math.pow(1.2, lv - 1);
    ctx.mp.onMode2SpeedPct?.(100);
  }

  update(ctx: SceneContext, input: SceneFrameInput): SceneFrameTiming {
    syncServerClock(ctx, false);
    syncWorldMatchAndJellies(ctx, false);

    const isEaten = ctx.mp.myEatenUntilMs > ctx.mp.serverNowMs;
    if (!ctx.mp.coreInput && this.wasEaten && !isEaten) {
      ctx.game.getSession().resetBearForMatch();
    }
    this.wasEaten = isEaten;

    const status = ctx.game.getSession().getState();
    if (ctx.mp.coreInput) {
      const me = ctx.mp.coreSnapshot?.players.find(p => p.id === ctx.mp.myId);
      if (me) ctx.mp.onMode2SpeedPct?.(Math.round(me.moveSpeed / ctx.mp.baseMoveSpeed * 100));
    } else if (typeof status.moveSpeed === 'number') {
      const scale = Math.max(2, typeof status.modelScale === 'number' ? status.modelScale : 2);
      const factor = 1 / (1 + 0.032 * (scale - 2));
      status.moveSpeed = ctx.mp.baseMoveSpeed * factor;
      ctx.mp.onMode2SpeedPct?.(Math.round(factor * 100));
    }

    const cpuGameMs = stepPlayWorld(ctx, input, {
      allowControl: !isEaten,
      allowResultScreen: false,
    });
    return { cpuGameMs, cpuClothMs: 0, cpuSubmitMs: 0 };
  }

  render(ctx: SceneContext, input: SceneFrameInput, timing: SceneFrameTiming): void {
    const r = renderPlayWorld(ctx, input, { hideOriginalJellies: false });
    timing.cpuClothMs = r.cpuClothMs;
    timing.cpuSubmitMs = r.cpuSubmitMs;
  }
}
