import { ClassicScene } from './ClassicScene.ts';
import { ColorPaintScene } from './ColorPaintScene.ts';
import { EatBattleScene } from './EatBattleScene.ts';
import { LobbyScene } from './LobbyScene.ts';
import { ServerMatchScene } from './ServerMatchScene.ts';
import { SurvivalScene } from './SurvivalScene.ts';
import type {
  IGameScene,
  MultiplayerSyncState,
  SceneContext,
  SceneDescriptor,
  SceneFrameInput,
  SceneFrameTiming,
  SceneId,
  SurvivalCameraOutput,
} from './types.ts';

export class SceneManager {
  private readonly ctx: SceneContext;
  private readonly scenes: Map<SceneId, IGameScene>;
  private readonly survivalScene: SurvivalScene;
  private activeScene: IGameScene;

  constructor(ctx: SceneContext) {
    this.ctx = ctx;
    const lobby = new LobbyScene();
    const classic = new ClassicScene();
    const eatBattle = new EatBattleScene();
    const survival = new SurvivalScene();
    const colorPaint = new ColorPaintScene();
    const serverMatch = new ServerMatchScene();
    this.survivalScene = survival;

    this.scenes = new Map<SceneId, IGameScene>([
      [lobby.id, lobby],
      [classic.id, classic],
      [eatBattle.id, eatBattle],
      [survival.id, survival],
      [colorPaint.id, colorPaint],
      [serverMatch.id, serverMatch],
    ]);

    this.activeScene = lobby;
    this.activeScene.onEnter(this.ctx, null);
  }

  syncMultiplayer(partial: Partial<MultiplayerSyncState>): void {
    Object.assign(this.ctx.mp, partial);
  }

  resolveDesiredSceneId(): SceneId {
    if (!this.ctx.ui.hasWorld()) return 'lobby';
    if (this.ctx.mp.reconnecting) return 'lobby';
    if (!this.ctx.mp.connected) {
      return this.ctx.legacySuspendWorldRender ? 'survival' : 'classic';
    }
    if (this.ctx.mp.phase !== 'playing') return 'lobby';
    if (this.ctx.mp.serverJudged) {
      if (!this.ctx.mp.serverFrame) return 'lobby';
      return this.ctx.mp.selectedModeId === 'survival' ? 'survival' : 'server_match';
    }
    switch (this.ctx.mp.selectedModeId) {
      case 'eat_battle':
        return 'eat_battle';
      case 'survival':
        return 'survival';
      case 'color_paint':
        return 'color_paint';
      default:
        return 'classic';
    }
  }

  switchTo(nextId: SceneId): boolean {
    if (nextId === this.activeScene.id) return false;
    const next = this.scenes.get(nextId);
    if (!next) return false;
    const prevId = this.activeScene.id;
    this.activeScene.onExit(this.ctx, nextId);
    this.activeScene = next;
    this.activeScene.onEnter(this.ctx, prevId);
    return true;
  }

  step(frameInput: SceneFrameInput): SceneFrameTiming {
    this.switchTo(this.resolveDesiredSceneId());
    const timing = this.activeScene.update(this.ctx, frameInput);
    this.activeScene.render(this.ctx, frameInput, timing);
    return timing;
  }

  stepSimulationOnly(frameInput: SceneFrameInput): SceneFrameTiming {
    this.switchTo(this.resolveDesiredSceneId());
    return this.activeScene.update(this.ctx, frameInput);
  }

  getActiveSceneId(): SceneId {
    return this.activeScene.id;
  }

  listScenes(): SceneDescriptor[] {
    return Array.from(this.scenes.values()).map((s) => ({ id: s.id, label: s.label }));
  }

  getSurvivalCamera(): SurvivalCameraOutput {
    return this.survivalScene.getCameraOutput();
  }
}
