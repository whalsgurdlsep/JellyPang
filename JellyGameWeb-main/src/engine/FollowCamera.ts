import type { Vec3 } from './Math3D.ts';

/** Follows a point at a fixed offset with a critically damped spring. */
export class FollowCamera {
  private readonly offset: Vec3;
  private readonly smoothSeconds: number;
  private position: Vec3;
  private velocity: Vec3 = { x: 0, y: 0, z: 0 };

  constructor(offset: Vec3, smoothSeconds: number, target: Vec3) {
    this.offset = offset;
    this.smoothSeconds = smoothSeconds;
    this.position = this.destination(target);
  }

  private destination(target: Vec3): Vec3 {
    return { x: target.x + this.offset.x, y: target.y + this.offset.y, z: target.z + this.offset.z };
  }

  getPosition(): Vec3 {
    return this.position;
  }

  jumpTo(target: Vec3): void {
    this.position = this.destination(target);
    this.velocity = { x: 0, y: 0, z: 0 };
  }

  follow(target: Vec3, seconds: number): void {
    const dest = this.destination(target);
    const chX = this.position.x - dest.x;
    const chY = this.position.y - dest.y;
    const chZ = this.position.z - dest.z;
    const omega = 2 / Math.max(0.0001, this.smoothSeconds);
    const x = omega * seconds;
    const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const tempX = (this.velocity.x + omega * chX) * seconds;
    const tempY = (this.velocity.y + omega * chY) * seconds;
    const tempZ = (this.velocity.z + omega * chZ) * seconds;
    this.velocity = {
      x: (this.velocity.x - omega * tempX) * decay,
      y: (this.velocity.y - omega * tempY) * decay,
      z: (this.velocity.z - omega * tempZ) * decay,
    };
    this.position = {
      x: dest.x + (chX + tempX) * decay,
      y: dest.y + (chY + tempY) * decay,
      z: dest.z + (chZ + tempZ) * decay,
    };
  }
}
