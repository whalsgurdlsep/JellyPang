import type { IGameScene, SceneContext, SceneFrameInput, SceneFrameTiming, SceneId } from './types.ts';
import { renderLobbyBackdrop, renderUiOnly, syncServerClock } from './WorldPlaySceneBase.ts';

export class LobbyScene implements IGameScene {
  readonly id: SceneId = 'lobby';
  readonly label = '대기방';

  onEnter(ctx: SceneContext, _prevSceneId: SceneId | null): void {
    ctx.audio.setFootsteps(false, false);
    ctx.cameraState.valid = false;
    ctx.preparedWorldMatchId = null;
    ctx.corePose = undefined;
    ctx.game.getPhysics().setJellySyncConfig({
      remoteSync: false,
      onLocalJellyAbsorbed: null,
      onRemoteJellyTouchRequest: null,
    });
    ctx.ui.clearResultScreen();
    ctx.ui.setLobbyBackdrop(true);
    const st = ctx.game.getSession().getState();
    const lv = Math.max(1, st.level || 1);
    st.moveSpeed = ctx.mp.baseMoveSpeed * Math.pow(1.2, lv - 1);
    ctx.mp.onMode2SpeedPct?.(100);
  }

  onExit(ctx: SceneContext, _nextSceneId: SceneId): void {
    ctx.ui.setLobbyBackdrop(false);
  }

  update(ctx: SceneContext, _input: SceneFrameInput): SceneFrameTiming {
    const tStart = performance.now();
    syncServerClock(ctx, false);
    ctx.mobileControls.setGameplayActive(false);
    ctx.mobileControls.consumeInput();
    ctx.game.setPaused(true);
    ctx.audio.setFootsteps(false, false);
    return { cpuGameMs: performance.now() - tStart, cpuClothMs: 0, cpuSubmitMs: 0 };
  }

  render(ctx: SceneContext, input: SceneFrameInput, timing: SceneFrameTiming): void {
    if (!ctx.ui.hasWorld()) {
      timing.cpuSubmitMs = renderUiOnly(ctx, input);
      return;
    }
    timing.cpuSubmitMs = renderLobbyBackdrop(ctx, input);
  }
}
