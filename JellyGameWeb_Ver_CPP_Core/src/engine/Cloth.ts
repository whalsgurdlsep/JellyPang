import { VERTEX_STRIDE_FLOATS, type Geometry } from './JgmLoader.ts';
import { clamp, type Vec3 } from './Math3D.ts';

interface ClothPoint {
  vertex: number;
  limit: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  prevX: number;
  prevY: number;
  prevZ: number;
}

interface ClothEdge {
  first: number;
  second: number;
  stiffness: number;
}

export class Cloth {
  private readonly indices: Uint32Array;
  private readonly groups: Int32Array;
  private readonly points: ClothPoint[] = [];
  private readonly edges: ClothEdge[] = [];
  private readonly unpinnedIslands: number[][] = [];
  private readonly damping: number;
  private readonly rebuild: number;
  private readonly output: Float32Array;
  private readonly normalSums: Float32Array;
  private wasScaling = false;
  private remaining = 0;

  constructor(
    rest: Geometry,
    limits: number[],
    damping: number,
    stretching: number,
    bending: number,
    rebuildFrames: number
  ) {
    if (rest.vertexCount !== limits.length) {
      throw new Error(`Cloth coefficient count ${limits.length} !== vertexCount ${rest.vertexCount}`);
    }
    this.indices = rest.indices;
    this.damping = clamp(damping, 0, 1);
    this.rebuild = rebuildFrames;
    this.groups = new Int32Array(rest.vertexCount);
    this.output = new Float32Array(rest.vertexCount * VERTEX_STRIDE_FLOATS);

    const welded = new Map<string, number>();
    for (let i = 0; i < limits.length; i++) {
      const b = i * VERTEX_STRIDE_FLOATS;
      const key = `${Math.round(rest.vertices[b] * 100000)},${Math.round(rest.vertices[b + 1] * 100000)},${Math.round(rest.vertices[b + 2] * 100000)}`;
      let g = welded.get(key);
      if (g === undefined) {
        g = this.points.length;
        welded.set(key, g);
        this.points.push({
          vertex: i,
          limit: limits[i],
          targetX: 0,
          targetY: 0,
          targetZ: 0,
          offsetX: 0,
          offsetY: 0,
          offsetZ: 0,
          prevX: 0,
          prevY: 0,
          prevZ: 0,
        });
      } else {
        this.points[g].limit = Math.min(this.points[g].limit, limits[i]);
      }
      this.groups[i] = g;
    }

    this.normalSums = new Float32Array(this.points.length * 3);

    const triangleEdges = new Map<string, number>();
    const bendEdges = new Set<string>();
    for (let i = 0; i + 2 < this.indices.length; i += 3) {
      for (let corner = 0; corner < 3; corner++) {
        const a = this.groups[this.indices[i + corner]];
        const b = this.groups[this.indices[i + ((corner + 1) % 3)]];
        const other = this.groups[this.indices[i + ((corner + 2) % 3)]];
        if (a === b) continue;
        const lo = a < b ? a : b;
        const hi = a < b ? b : a;
        const ek = `${lo}_${hi}`;
        const existing = triangleEdges.get(ek);
        if (existing === undefined) {
          triangleEdges.set(ek, other);
          this.edges.push({ first: a, second: b, stiffness: stretching });
        } else if (existing !== other) {
          const blo = existing < other ? existing : other;
          const bhi = existing < other ? other : existing;
          const bk = `${blo}_${bhi}`;
          if (!bendEdges.has(bk)) {
            bendEdges.add(bk);
            this.edges.push({ first: existing, second: other, stiffness: bending });
          }
        }
      }
    }

    const nPts = this.points.length;
    const parents = new Int32Array(nPts);
    for (let i = 0; i < nPts; i++) parents[i] = i;
    const findRoot = (idx: number): number => {
      while (parents[idx] !== idx) {
        parents[idx] = parents[parents[idx]];
        idx = parents[idx];
      }
      return idx;
    };
    for (const e of this.edges) {
      parents[findRoot(e.first)] = findRoot(e.second);
    }
    const hasPin = new Uint8Array(nPts);
    for (let i = 0; i < nPts; i++) {
      if (this.points[i].limit <= 0) {
        hasPin[findRoot(i)] = 1;
      }
    }
    const islands = new Map<number, number[]>();
    for (let i = 0; i < nPts; i++) {
      const comp = findRoot(i);
      if (!hasPin[comp]) {
        let arr = islands.get(comp);
        if (!arr) {
          arr = [];
          islands.set(comp, arr);
        }
        arr.push(i);
      }
    }
    for (const arr of islands.values()) {
      this.unpinnedIslands.push(arr);
    }
  }

  rebuildFrames(): number {
    return this.remaining;
  }

  private clearMotion(): void {
    for (const p of this.points) {
      p.offsetX = p.offsetY = p.offsetZ = 0;
      p.prevX = p.prevY = p.prevZ = 0;
    }
  }

  reset(): void {
    this.wasScaling = false;
    this.remaining = 0;
    this.clearMotion();
  }

  private anchorUnpinnedIslands(): void {
    for (const island of this.unpinnedIslands) {
      let cx = 0, cy = 0, cz = 0;
      for (const idx of island) {
        const p = this.points[idx];
        cx += p.offsetX;
        cy += p.offsetY;
        cz += p.offsetZ;
      }
      const inv = 1 / island.length;
      cx *= inv;
      cy *= inv;
      cz *= inv;

      let rangeScale = 1;
      for (const idx of island) {
        const p = this.points[idx];
        p.offsetX -= cx;
        p.offsetY -= cy;
        p.offsetZ -= cz;
        const dist = Math.hypot(p.offsetX, p.offsetY, p.offsetZ);
        if (dist > p.limit && dist > 1e-8) {
          rangeScale = Math.min(rangeScale, p.limit / dist);
        }
      }
      if (rangeScale < 1) {
        for (const idx of island) {
          const p = this.points[idx];
          p.offsetX *= rangeScale;
          p.offsetY *= rangeScale;
          p.offsetZ *= rangeScale;
        }
      }
    }
  }

  update(pose: Float32Array, seconds: number, acceleration: Vec3, scaling: boolean, failed: boolean): Float32Array {
    if (scaling || failed) {
      this.wasScaling = scaling;
      this.remaining = 0;
      this.clearMotion();
      return pose;
    }
    if (this.wasScaling) {
      this.wasScaling = false;
      this.remaining = this.rebuild;
      this.clearMotion();
      return pose;
    }
    if (this.remaining > 0) {
      this.remaining--;
      if (this.remaining > 0) return pose;
    }

    const delta = clamp(seconds, 0, 1 / 30);
    const keepVel = 1 - this.damping;
    const accScale = delta * delta;
    for (const p of this.points) {
      const b = p.vertex * VERTEX_STRIDE_FLOATS;
      p.targetX = pose[b];
      p.targetY = pose[b + 1];
      p.targetZ = pose[b + 2];
      if (p.limit > 0 && delta > 0) {
        const vx = (p.offsetX - p.prevX) * keepVel;
        const vy = (p.offsetY - p.prevY) * keepVel;
        const vz = (p.offsetZ - p.prevZ) * keepVel;
        p.prevX = p.offsetX;
        p.prevY = p.offsetY;
        p.prevZ = p.offsetZ;
        p.offsetX += vx + acceleration.x * accScale;
        p.offsetY += vy + acceleration.y * accScale;
        p.offsetZ += vz + acceleration.z * accScale;
      }
    }

    for (let iter = 0; iter < 3; iter++) {
      for (const e of this.edges) {
        const first = this.points[e.first];
        const second = this.points[e.second];
        const w = (first.limit > 0 ? 1 : 0) + (second.limit > 0 ? 1 : 0);
        if (w <= 0) continue;
        const dx = second.targetX + second.offsetX - (first.targetX + first.offsetX);
        const dy = second.targetY + second.offsetY - (first.targetY + first.offsetY);
        const dz = second.targetZ + second.offsetZ - (first.targetZ + first.offsetZ);
        const current = Math.hypot(dx, dy, dz);
        if (current <= 1e-7) continue;
        const target = Math.hypot(
          second.targetX - first.targetX,
          second.targetY - first.targetY,
          second.targetZ - first.targetZ
        );
        const factor = ((current - target) / (current * w)) * e.stiffness;
        const cx = dx * factor;
        const cy = dy * factor;
        const cz = dz * factor;
        if (first.limit > 0) {
          first.offsetX += cx;
          first.offsetY += cy;
          first.offsetZ += cz;
        }
        if (second.limit > 0) {
          second.offsetX -= cx;
          second.offsetY -= cy;
          second.offsetZ -= cz;
        }
      }
      for (const p of this.points) {
        const dist = Math.hypot(p.offsetX, p.offsetY, p.offsetZ);
        if (dist > p.limit && dist > 1e-8) {
          const s = p.limit / dist;
          p.offsetX *= s;
          p.offsetY *= s;
          p.offsetZ *= s;
        }
      }
      this.anchorUnpinnedIslands();
    }

    this.output.set(pose);
    const vCount = this.groups.length;
    for (let i = 0; i < vCount; i++) {
      const p = this.points[this.groups[i]];
      const b = i * VERTEX_STRIDE_FLOATS;
      this.output[b] += p.offsetX;
      this.output[b + 1] += p.offsetY;
      this.output[b + 2] += p.offsetZ;
    }

    this.normalSums.fill(0);
    for (let i = 0; i + 2 < this.indices.length; i += 3) {
      const ia = this.indices[i];
      const ib = this.indices[i + 1];
      const ic = this.indices[i + 2];
      const ba = ia * VERTEX_STRIDE_FLOATS;
      const bb = ib * VERTEX_STRIDE_FLOATS;
      const bc = ic * VERTEX_STRIDE_FLOATS;
      const abx = this.output[bb] - this.output[ba];
      const aby = this.output[bb + 1] - this.output[ba + 1];
      const abz = this.output[bb + 2] - this.output[ba + 2];
      const acx = this.output[bc] - this.output[ba];
      const acy = this.output[bc + 1] - this.output[ba + 1];
      const acz = this.output[bc + 2] - this.output[ba + 2];
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      const ga = this.groups[ia] * 3;
      const gb = this.groups[ib] * 3;
      const gc = this.groups[ic] * 3;
      this.normalSums[ga] += nx;
      this.normalSums[ga + 1] += ny;
      this.normalSums[ga + 2] += nz;
      this.normalSums[gb] += nx;
      this.normalSums[gb + 1] += ny;
      this.normalSums[gb + 2] += nz;
      this.normalSums[gc] += nx;
      this.normalSums[gc + 1] += ny;
      this.normalSums[gc + 2] += nz;
    }

    for (let i = 0; i < vCount; i++) {
      const g = this.groups[i] * 3;
      let nx = this.normalSums[g];
      let ny = this.normalSums[g + 1];
      let nz = this.normalSums[g + 2];
      const lenSq = nx * nx + ny * ny + nz * nz;
      if (lenSq > 1e-10) {
        const b = i * VERTEX_STRIDE_FLOATS;
        const dot = nx * pose[b + 5] + ny * pose[b + 6] + nz * pose[b + 7];
        const inv = (dot < 0 ? -1 : 1) / Math.sqrt(lenSq);
        this.output[b + 5] = nx * inv;
        this.output[b + 6] = ny * inv;
        this.output[b + 7] = nz * inv;
      }
    }

    return this.output;
  }
}
