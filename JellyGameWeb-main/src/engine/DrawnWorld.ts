import type { Game } from './Game.ts';
import type { Mat4, Quat, Vec3 } from './Math3D.ts';
import type { Jelly, MoveMode, Status } from './Rules.ts';

export type DrawnJelly = Pick<
  Jelly,
  'id' | 'visualTemplate' | 'position' | 'rotation' | 'walkTime' | 'walking' | 'consumed'
>;

/**
 * What the renderer and the HUD show. LocalWorld reads the simulation on this computer,
 * ReceivedWorld the state that the game server sent.
 */
export interface DrawnWorld {
  getStatus(): Status;
  getPlayerPosition(): Vec3;
  getPlayerRotation(): Quat;
  getPlayerMode(): MoveMode;
  getJumpCount(): number;
  isPlayerVisible(): boolean;
  isScaleBlending(): boolean;
  isSteppingMilk(): boolean;
  isGoalReached(): boolean;
  isPaused(): boolean;
  getCameraPosition(): Vec3;
  getJellies(): readonly DrawnJelly[];
  rendererHidden(id: string): boolean;
  puddingTime(id: string): number | null;
  bodyTransform(id: string): Mat4;
  rotorTransform(id: string): Mat4;
}

export class LocalWorld implements DrawnWorld {
  private readonly game: Game;

  constructor(game: Game) {
    this.game = game;
  }

  getStatus(): Status {
    return this.game.getSession().getState();
  }

  getPlayerPosition(): Vec3 {
    return this.game.getPlayer().getPosition();
  }

  getPlayerRotation(): Quat {
    return this.game.getPlayer().getRotation();
  }

  getPlayerMode(): MoveMode {
    return this.game.getPlayer().getMode();
  }

  getJumpCount(): number {
    return this.game.getPlayer().getJumpCount();
  }

  isPlayerVisible(): boolean {
    return true;
  }

  isScaleBlending(): boolean {
    return this.game.getSession().isScaleBlending();
  }

  isSteppingMilk(): boolean {
    return this.game.getPhysics().isSteppingMilk();
  }

  isGoalReached(): boolean {
    const status = this.getStatus();
    return (
      this.game.getSession().classify(status.systemColor) === status.targetType &&
      status.level === status.targetLevel
    );
  }

  isPaused(): boolean {
    return this.game.isPaused();
  }

  getCameraPosition(): Vec3 {
    return this.game.getCameraPosition();
  }

  getJellies(): readonly DrawnJelly[] {
    return this.game.getPhysics().getJellies();
  }

  rendererHidden(id: string): boolean {
    return this.game.getPhysics().rendererHidden(id);
  }

  puddingTime(id: string): number | null {
    return this.game.getPhysics().puddingTime(id);
  }

  bodyTransform(id: string): Mat4 {
    return this.game.getPhysics().bodyTransform(id);
  }

  rotorTransform(id: string): Mat4 {
    return this.game.getPhysics().rotorTransform(id);
  }
}
