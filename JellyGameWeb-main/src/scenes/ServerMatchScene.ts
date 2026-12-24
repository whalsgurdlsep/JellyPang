import { MoveMode, Outcome } from '../engine/Rules.ts';
import type { IGameScene, SceneContext, SceneFrameInput, SceneFrameTiming, SceneId } from './types.ts';
import { buildPlayInput, renderPlayWorld } from './WorldPlaySceneBase.ts';

/**
 * Classic, eat battle and colour paint in a room of the game server. The server judges the match, so this
 * scene never advances the local simulation: it sends the input and draws the state that came back.
 * The survival arena has its own renderer and stays in SurvivalScene.
 */
export class ServerMatchScene implements IGameScene {
  readonly id: SceneId = 'server_match';
  readonly label = '서버 판정 경기';

  private resultShown = false;

  onEnter(ctx: SceneContext, _prevSceneId: SceneId | null): void {
    this.resultShown = false;
    ctx.received.reset();
    ctx.game.setPaused(true);
    ctx.playerDynamicMesh.updateVertices(ctx.playerVisual.reset());
    ctx.renderer.resetCamera();
    ctx.sceneTime = 0;
  }

  onExit(ctx: SceneContext, _nextSceneId: SceneId): void {
    ctx.received.reset();
    ctx.audio.setFootsteps(false, false);
  }

  update(ctx: SceneContext, input: SceneFrameInput): SceneFrameTiming {
    const tStart = performance.now();
    const frame = ctx.mp.serverFrame;
    if (frame) {
      const { me } = frame;
      ctx.received.show(frame, input.rawSeconds);
      const playing = me.alive && !me.clearRank && me.outcome === Outcome.Playing;
      const { axes, jump } = buildPlayInput(ctx, input, playing);
      ctx.mp.onServerInput?.(axes.x, axes.y, jump);

      if (me.outcome === Outcome.Success && !this.resultShown && ctx.ui.playsGame()) {
        this.resultShown = true;
        ctx.ui.showResult(me.stars);
      }
      ctx.audio.setFootsteps(playing && ctx.ui.playsGame() && me.motion === MoveMode.Move, me.steppingMilk);
      ctx.sceneTime += Math.min(input.rawSeconds, 1 / 15);
    }
    return { cpuGameMs: performance.now() - tStart, cpuClothMs: 0, cpuSubmitMs: 0 };
  }

  render(ctx: SceneContext, input: SceneFrameInput, timing: SceneFrameTiming): void {
    const r = renderPlayWorld(ctx, input, {
      // The bridge draws the bears to paint in their owners' colours.
      hideOriginalJellies: ctx.mp.selectedModeId === 'color_paint',
    });
    timing.cpuClothMs = r.cpuClothMs;
    timing.cpuSubmitMs = r.cpuSubmitMs;
  }
}
