import { mat4LookAt, mat4Mul, mat4Ortho } from '../engine/Math3D.ts';
import type {
  IGameScene,
  SceneContext,
  SceneFrameInput,
  SceneFrameTiming,
  SceneId,
  SurvivalCameraOutput,
} from './types.ts';
import { buildPlayInput, renderUiOnly, syncServerClock } from './WorldPlaySceneBase.ts';

export class SurvivalScene implements IGameScene {
  readonly id: SceneId = 'survival';
  readonly label = '모드 3 · 비스킷 서바이벌';

  private readonly cameraOutput: SurvivalCameraOutput = {
    vp: new Float32Array(16),
    camPos: [0, 36, 36],
    valid: false,
  };

  getCameraOutput(): SurvivalCameraOutput {
    return this.cameraOutput;
  }

  private readonly lastBumpReportByTarget = new Map<string, number>();

  onEnter(ctx: SceneContext, _prevSceneId: SceneId | null): void {
    this.lastBumpReportByTarget.clear();
    ctx.game.getPhysics().setJellySyncConfig({
      remoteSync: false,
      onLocalJellyAbsorbed: null,
      onRemoteJellyTouchRequest: null,
    });
    ctx.audio.setFootsteps(false, false);
    ctx.cameraState.valid = false;
    this.cameraOutput.valid = false;
  }

  onExit(ctx: SceneContext, _nextSceneId: SceneId): void {
    ctx.audio.setFootsteps(false, false);
    this.cameraOutput.valid = false;
  }

  update(ctx: SceneContext, input: SceneFrameInput): SceneFrameTiming {
    const tStart = performance.now();
    syncServerClock(ctx, false);

    ctx.game.setPaused(true);
    ctx.audio.setFootsteps(false, false);

    const plays = ctx.ui.playsGame() && !input.restarting;
    const sv = ctx.mp.survival;
    const sl = ctx.mp.survivalLocal;
    const { serverJudged } = ctx.mp;
    if (serverJudged) {
      // The bridge fills survivalLocal from the server's state. Only the camera below is computed here.
      if (ctx.mp.serverFrame) ctx.received.show(ctx.mp.serverFrame, input.rawSeconds);
      const { axes, jump } = buildPlayInput(ctx, input, plays && !!sl?.alive);
      ctx.mp.onServerInput?.(axes.x, axes.y, jump);
    } else {
      ctx.mobileControls.setGameplayActive(plays);
    }
    const touch = ctx.mobileControls.consumeInput();

    if (plays && sv && sl) {
      const dt = Math.min(0.1, Math.max(0.001, input.rawSeconds));
      const tiles = Array.isArray(sv.tiles) ? sv.tiles : [];
      const jellies = Array.isArray(sv.jellies) ? sv.jellies : [];
      const tileSize = sv.tileSize || 10.0;
      const halfTile = tileSize * 0.5 + 0.55;
      const floorY = sv.floorY || 0;

      if (sl.alive && !serverJudged) {
        const bump = ctx.localBump;
        const bumpStunned = bump.stunUntilMs > input.now;

        let ax = 0;
        let az = 0;
        if (!bumpStunned) {
          if (input.heldKeys.has('KeyW') || input.heldKeys.has('ArrowUp')) az += 1;
          if (input.heldKeys.has('KeyS') || input.heldKeys.has('ArrowDown')) az -= 1;
          if (input.heldKeys.has('KeyA') || input.heldKeys.has('ArrowLeft')) ax -= 1;
          if (input.heldKeys.has('KeyD') || input.heldKeys.has('ArrowRight')) ax += 1;
          if (ax === 0 && touch.axisX !== 0) ax = touch.axisX;
          if (az === 0 && touch.axisY !== 0) az = touch.axisY;
        }

        const len = Math.hypot(ax, az);
        const speed = 15.0;
        if (len > 0.01) {
          ax /= len;
          az /= len;
          const cos45 = 0.70710678;
          const wx = az * cos45 - ax * cos45;
          const wz = az * cos45 + ax * cos45;
          sl.x += wx * speed * dt;
          sl.z += wz * speed * dt;
          sl.yaw = Math.atan2(wx, wz) + Math.PI;
        }

        // Apply cartoon jelly bounce impulse (controls locked during stun)
        if (bump.pendingHopVy > 0) {
          sl.vy = Math.max(sl.vy, bump.pendingHopVy);
          sl.grounded = false;
          bump.pendingHopVy = 0;
        }
        if (Math.hypot(bump.vx, bump.vz) > 0.12) {
          sl.x += bump.vx * dt;
          sl.z += bump.vz * dt;
          const d = Math.exp(-Math.max(2, bump.decay || 7.8) * dt);
          bump.vx *= d;
          bump.vz *= d;
          if (Math.hypot(bump.vx, bump.vz) <= 0.12) {
            bump.vx = 0;
            bump.vz = 0;
          }
        } else if (!bumpStunned) {
          // Client-assisted bump contact report + soft anti-clipping separation
          const avatars = ctx.mp.avatars;
          if (avatars && avatars.length > 0) {
            const myScale = Math.max(1.5, sl.scale || 2);
            const myRadius = Math.max(0.7, myScale * 0.4);
            const myBumpR = Math.max(1.05, myScale * 0.54);
            const myId = ctx.mp.myId || '';
            let pushX = 0;
            let pushZ = 0;
            for (let i = 0; i < avatars.length; i++) {
              const av = avatars[i];
              if (!av.alive) continue;
              const avScale = Math.max(1.5, av.cscale || 2);
              const maxVert = Math.max(2.2, Math.max(myScale, avScale) * 1.0);
              if (Math.abs(sl.y - av.cy) > maxVert) continue;
              const dx = sl.x - av.cx;
              const dz = sl.z - av.cz;
              const distSq = dx * dx + dz * dz;
              const bumpMinDist = myBumpR + Math.max(1.05, avScale * 0.54);
              if (distSq <= bumpMinDist * bumpMinDist && ctx.mp.onBumpContact) {
                const prevAt = this.lastBumpReportByTarget.get(av.id) ?? 0;
                if (input.now - prevAt >= 220) {
                  this.lastBumpReportByTarget.set(av.id, input.now);
                  ctx.mp.onBumpContact(av.id, sl.x, sl.y, sl.z, av.cx, av.cy, av.cz);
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
              const step = Math.min(overlap * 0.35 * ratio, 4.0 * ratio * dt);
              pushX += nx * step;
              pushZ += nz * step;
            }
            const pushMag = Math.hypot(pushX, pushZ);
            if (pushMag > 1e-5) {
              const maxStep = Math.min(0.24, 4.8 * dt);
              if (pushMag > maxStep) {
                const s = maxStep / pushMag;
                pushX *= s;
                pushZ *= s;
              }
              sl.x += pushX;
              sl.z += pushZ;
            }
          }
        }

        const wantJump =
          !bumpStunned &&
          (input.heldKeys.has('Space') || input.pressedKeys.has('Space') || touch.jumpPressed);
        if (wantJump && sl.grounded) {
          sl.vy = 13.0;
          sl.grounded = false;
        }

        const prevY = sl.y;
        sl.vy = Math.max(-48, sl.vy - 28.0 * dt);
        sl.y += sl.vy * dt;

        let overSolid = false;
        for (let i = 0; i < tiles.length; i++) {
          const t = tiles[i];
          if (t.state === 'gone') continue;
          if (Math.abs(sl.x - t.x) <= halfTile && Math.abs(sl.z - t.z) <= halfTile) {
            overSolid = true;
            break;
          }
        }

        if (overSolid && sl.vy <= 0 && prevY >= floorY - 0.85 && sl.y <= floorY) {
          sl.y = floorY;
          sl.vy = 0;
          sl.grounded = true;
        } else if (!overSolid || sl.y > floorY + 0.05) {
          sl.grounded = false;
        }

        sl.anim = !sl.grounded ? 'jump' : len > 0.01 ? 'move' : 'idle';

        if (sl.y <= floorY - 12.5 && input.now - sl.fallSentAtMs > 1500) {
          sl.fallSentAtMs = input.now;
          ctx.mp.onSurvivalFall?.();
        }

        const eatR = 1.65 + (sl.scale || 2) * 0.42;
        const eatRSq = eatR * eatR;
        for (let i = 0; i < jellies.length; i++) {
          const j = jellies[i];
          if (j.falling) continue;
          const dx = sl.x - j.x;
          const dz = sl.z - j.z;
          const dy = Math.abs(sl.y - j.y);
          if (dy <= 3.5 && dx * dx + dz * dz <= eatRSq) {
            ctx.mp.onSurvivalEatJelly?.(j.id);
          }
        }
      }

      let targetX = sl.x;
      let targetZ = sl.z;
      if (!sl.alive) {
        for (const av of ctx.mp.avatars) {
          if (av.alive !== false) {
            targetX = av.cx;
            targetZ = av.cz;
            break;
          }
        }
      }

      const camLerp = 1 - Math.exp(-9 * dt);
      sl.camTargetX += (targetX - sl.camTargetX) * camLerp;
      sl.camTargetZ += (targetZ - sl.camTargetZ) * camLerp;

      const eye = { x: sl.camTargetX - 48.72, y: 60.0, z: sl.camTargetZ - 48.72 };
      const look = { x: sl.camTargetX, y: floorY, z: sl.camTargetZ };
      const aspect = Math.max(0.5, (input.width || 1280) / Math.max(1, input.height || 720));
      const orthoSize = 11.5 + Math.max(0, (sl.level || 1) - 1) * 1.1;
      const proj = mat4Ortho(-orthoSize * aspect, orthoSize * aspect, -orthoSize, orthoSize, 1.0, 260.0);
      const view = mat4LookAt(eye, look, { x: 0, y: 1, z: 0 });
      this.cameraOutput.vp.set(mat4Mul(proj, view));
      this.cameraOutput.camPos[0] = eye.x;
      this.cameraOutput.camPos[1] = eye.y;
      this.cameraOutput.camPos[2] = eye.z;
      this.cameraOutput.valid = true;
    } else {
      this.cameraOutput.valid = false;
    }

    return { cpuGameMs: performance.now() - tStart, cpuClothMs: 0, cpuSubmitMs: 0 };
  }

  render(ctx: SceneContext, input: SceneFrameInput, timing: SceneFrameTiming): void {
    if (ctx.ui.playsGame()) {
      ctx.cameraState.valid = false;
      return;
    }
    timing.cpuSubmitMs = renderUiOnly(ctx, input);
  }
}
