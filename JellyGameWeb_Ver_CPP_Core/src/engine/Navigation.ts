import { clamp, vec3Distance, type Vec3 } from './Math3D.ts';
import { convertVector, type JsonVec3 } from './UnitySpace.ts';

export interface NavPath {
  complete: boolean;
  corners: Vec3[];
}

export interface NavigationSource {
  areaCosts: number[];
  climb: number;
  navigation: {
    vertices: JsonVec3[];
    indices: number[];
    areas: number[];
  };
}

interface NavTriangle {
  a: number;
  b: number;
  c: number;
  area: number;
  cx: number;
  cy: number;
  cz: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  neighbors: [number, number, number]; // across ab, bc, ca
}

function closestPointOnTriangle(p: Vec3, ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number): Vec3 {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = p.x - ax, apy = p.y - ay, apz = p.z - az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return { x: ax, y: ay, z: az };

  const bpx = p.x - bx, bpy = p.y - by, bpz = p.z - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return { x: bx, y: by, z: bz };

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return { x: ax + v * abx, y: ay + v * aby, z: az + v * abz };
  }

  const cpx = p.x - cx, cpy = p.y - cy, cpz = p.z - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return { x: cx, y: cy, z: cz };

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return { x: ax + w * acx, y: ay + w * acy, z: az + w * acz };
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return { x: bx + w * (cx - bx), y: by + w * (cy - by), z: bz + w * (cz - bz) };
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return {
    x: ax + abx * v + acx * w,
    y: ay + aby * v + acy * w,
    z: az + abz * v + acz * w,
  };
}

function triArea2D(ax: number, az: number, bx: number, bz: number, cx: number, cz: number): number {
  return (cx - ax) * (bz - az) - (bx - ax) * (cz - az);
}

class MinHeap {
  private readonly items: Array<{ id: number; f: number }> = [];

  get size(): number {
    return this.items.length;
  }

  push(id: number, f: number): void {
    this.items.push({ id, f });
    let i = this.items.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.items[p].f <= this.items[i].f) break;
      const tmp = this.items[p];
      this.items[p] = this.items[i];
      this.items[i] = tmp;
      i = p;
    }
  }

  pop(): number {
    const top = this.items[0].id;
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      let i = 0;
      const n = this.items.length;
      while (true) {
        let best = i;
        const l = i * 2 + 1;
        const r = l + 1;
        if (l < n && this.items[l].f < this.items[best].f) best = l;
        if (r < n && this.items[r].f < this.items[best].f) best = r;
        if (best === i) break;
        const tmp = this.items[i];
        this.items[i] = this.items[best];
        this.items[best] = tmp;
        i = best;
      }
    }
    return top;
  }
}

export class Navigation {
  private readonly verts: Float32Array;
  private readonly tris: NavTriangle[] = [];
  private readonly areaCosts: number[];
  private readonly grid = new Map<string, number[]>();
  private readonly cellSize = 8;
  private readonly climb: number;

  constructor(source: NavigationSource) {
    const nav = source.navigation;
    const rawVerts = nav.vertices;
    const rawIndices = nav.indices;
    const areas = nav.areas;
    this.climb = source.climb || 0.75;
    this.areaCosts = source.areaCosts.map((c) => (c > 0 ? c : 1));

    // Weld nearby vertices so triangle edges exported per-island connect seamlessly.
    const weldMap = new Map<string, number>();
    const remap = new Int32Array(rawVerts.length);
    const welded: number[] = [];

    for (let i = 0; i < rawVerts.length; i++) {
      const p = convertVector(rawVerts[i]);
      const key = `${Math.round(p.x * 50)},${Math.round(p.y * 50)},${Math.round(p.z * 50)}`;
      let wid = weldMap.get(key);
      if (wid === undefined) {
        wid = welded.length / 3;
        welded.push(p.x, p.y, p.z);
        weldMap.set(key, wid);
      }
      remap[i] = wid;
    }
    this.verts = new Float32Array(welded);

    const edgeOwner = new Map<string, Array<{ tri: number; edgeIdx: number }>>();
    for (let t = 0; t < areas.length; t++) {
      // Apply UnitySpace ConvertTriangles winding flip (i1 <-> i2)
      const i0 = remap[rawIndices[t * 3]];
      const i1 = remap[rawIndices[t * 3 + 2]];
      const i2 = remap[rawIndices[t * 3 + 1]];
      const ax = this.verts[i0 * 3], ay = this.verts[i0 * 3 + 1], az = this.verts[i0 * 3 + 2];
      const bx = this.verts[i1 * 3], by = this.verts[i1 * 3 + 1], bz = this.verts[i1 * 3 + 2];
      const cx = this.verts[i2 * 3], cy = this.verts[i2 * 3 + 1], cz = this.verts[i2 * 3 + 2];
      const tri: NavTriangle = {
        a: i0,
        b: i1,
        c: i2,
        area: areas[t],
        cx: (ax + bx + cx) / 3,
        cy: (ay + by + cy) / 3,
        cz: (az + bz + cz) / 3,
        minX: Math.min(ax, bx, cx),
        maxX: Math.max(ax, bx, cx),
        minZ: Math.min(az, bz, cz),
        maxZ: Math.max(az, bz, cz),
        neighbors: [-1, -1, -1],
      };
      const triIdx = this.tris.length;
      this.tris.push(tri);

      const edges: Array<[number, number]> = [
        [i0, i1],
        [i1, i2],
        [i2, i0],
      ];
      for (let e = 0; e < 3; e++) {
        const u = Math.min(edges[e][0], edges[e][1]);
        const v = Math.max(edges[e][0], edges[e][1]);
        const ek = `${u}_${v}`;
        let list = edgeOwner.get(ek);
        if (!list) {
          list = [];
          edgeOwner.set(ek, list);
        }
        list.push({ tri: triIdx, edgeIdx: e });
      }

      const gx0 = Math.floor(tri.minX / this.cellSize);
      const gx1 = Math.floor(tri.maxX / this.cellSize);
      const gz0 = Math.floor(tri.minZ / this.cellSize);
      const gz1 = Math.floor(tri.maxZ / this.cellSize);
      for (let gx = gx0; gx <= gx1; gx++) {
        for (let gz = gz0; gz <= gz1; gz++) {
          const gk = `${gx},${gz}`;
          let cell = this.grid.get(gk);
          if (!cell) {
            cell = [];
            this.grid.set(gk, cell);
          }
          cell.push(triIdx);
        }
      }
    }

    for (const list of edgeOwner.values()) {
      if (list.length === 2) {
        const [p0, p1] = list;
        this.tris[p0.tri].neighbors[p0.edgeIdx] = p1.tri;
        this.tris[p1.tri].neighbors[p1.edgeIdx] = p0.tri;
      }
    }
  }

  private nearestTriangle(point: Vec3, radius: number, areaMask: number): { tri: number; closest: Vec3; distSq: number } | null {
    const gx0 = Math.floor((point.x - radius) / this.cellSize);
    const gx1 = Math.floor((point.x + radius) / this.cellSize);
    const gz0 = Math.floor((point.z - radius) / this.cellSize);
    const gz1 = Math.floor((point.z + radius) / this.cellSize);
    const maxDistSq = (radius + 0.001) * (radius + 0.001);

    let bestTri = -1;
    let bestDistSq = maxDistSq;
    let bestClosest: Vec3 | null = null;
    const seen = new Set<number>();

    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const cell = this.grid.get(`${gx},${gz}`);
        if (!cell) continue;
        for (const tIdx of cell) {
          if (seen.has(tIdx)) continue;
          seen.add(tIdx);
          const tri = this.tris[tIdx];
          if ((areaMask & (1 << tri.area)) === 0) continue;
          if (
            point.x + radius < tri.minX ||
            point.x - radius > tri.maxX ||
            point.z + radius < tri.minZ ||
            point.z - radius > tri.maxZ
          ) {
            continue;
          }
          const ia = tri.a * 3, ib = tri.b * 3, ic = tri.c * 3;
          const cp = closestPointOnTriangle(
            point,
            this.verts[ia], this.verts[ia + 1], this.verts[ia + 2],
            this.verts[ib], this.verts[ib + 1], this.verts[ib + 2],
            this.verts[ic], this.verts[ic + 1], this.verts[ic + 2]
          );
          const dx = cp.x - point.x;
          const dy = cp.y - point.y;
          const dz = cp.z - point.z;
          const dSq = dx * dx + dy * dy + dz * dz;
          if (dSq <= bestDistSq) {
            bestDistSq = dSq;
            bestTri = tIdx;
            bestClosest = cp;
          }
        }
      }
    }

    if (bestTri === -1 || !bestClosest) return null;
    return { tri: bestTri, closest: bestClosest, distSq: bestDistSq };
  }

  project(point: Vec3, radius: number, areaMask = -1): Vec3 | null {
    const hit = this.nearestTriangle(point, radius, areaMask);
    return hit ? hit.closest : null;
  }

  private getPortalPoints(fromTri: number, toTri: number): [Vec3, Vec3] | null {
    const tri = this.tris[fromTri];
    let vLeft = -1;
    let vRight = -1;
    // Triangle (a,b,c) winding: looking from +Y downward in RH XZ (x right, z down), check shared edge
    if (tri.neighbors[0] === toTri) {
      vLeft = tri.a;
      vRight = tri.b;
    } else if (tri.neighbors[1] === toTri) {
      vLeft = tri.b;
      vRight = tri.c;
    } else if (tri.neighbors[2] === toTri) {
      vLeft = tri.c;
      vRight = tri.a;
    }
    if (vLeft < 0) return null;
    const p1: Vec3 = { x: this.verts[vLeft * 3], y: this.verts[vLeft * 3 + 1], z: this.verts[vLeft * 3 + 2] };
    const p2: Vec3 = { x: this.verts[vRight * 3], y: this.verts[vRight * 3 + 1], z: this.verts[vRight * 3 + 2] };
    // Ensure consistent left/right orientation relative to triangle centroid -> next centroid
    const next = this.tris[toTri];
    if (triArea2D(tri.cx, tri.cz, p1.x, p1.z, next.cx, next.cz) < 0) {
      return [p2, p1];
    }
    return [p1, p2];
  }

  private funnelStringPull(start: Vec3, end: Vec3, polyPath: number[]): Vec3[] {
    if (polyPath.length <= 1) return [start, end];

    const portalsLeft: Vec3[] = [start];
    const portalsRight: Vec3[] = [start];
    for (let i = 0; i + 1 < polyPath.length; i++) {
      const portal = this.getPortalPoints(polyPath[i], polyPath[i + 1]);
      if (portal) {
        portalsLeft.push(portal[0]);
        portalsRight.push(portal[1]);
      }
    }
    portalsLeft.push(end);
    portalsRight.push(end);

    const pts: Vec3[] = [start];
    let portalApex = start;
    let portalLeft = start;
    let portalRight = start;
    let leftIndex = 0;
    let rightIndex = 0;

    for (let i = 1; i < portalsLeft.length; i++) {
      const left = portalsLeft[i];
      const right = portalsRight[i];

      if (triArea2D(portalApex.x, portalApex.z, portalRight.x, portalRight.z, right.x, right.z) <= 0) {
        if (
          (portalApex.x === portalRight.x && portalApex.z === portalRight.z) ||
          triArea2D(portalApex.x, portalApex.z, portalLeft.x, portalLeft.z, right.x, right.z) > 0
        ) {
          portalRight = right;
          rightIndex = i;
        } else {
          pts.push(portalLeft);
          portalApex = portalLeft;
          const apexIndex = leftIndex;
          portalLeft = portalApex;
          portalRight = portalApex;
          leftIndex = apexIndex;
          rightIndex = apexIndex;
          i = apexIndex;
          continue;
        }
      }

      if (triArea2D(portalApex.x, portalApex.z, portalLeft.x, portalLeft.z, left.x, left.z) >= 0) {
        if (
          (portalApex.x === portalLeft.x && portalApex.z === portalLeft.z) ||
          triArea2D(portalApex.x, portalApex.z, portalRight.x, portalRight.z, left.x, left.z) < 0
        ) {
          portalLeft = left;
          leftIndex = i;
        } else {
          pts.push(portalRight);
          portalApex = portalRight;
          const apexIndex = rightIndex;
          portalLeft = portalApex;
          portalRight = portalApex;
          leftIndex = apexIndex;
          rightIndex = apexIndex;
          i = apexIndex;
          continue;
        }
      }
    }

    const last = pts[pts.length - 1];
    if (vec3Distance(last, end) > 1e-4) {
      pts.push(end);
    }
    return pts;
  }

  findPath(from: Vec3, to: Vec3, areaMask = -1, sampleRadius = 2): NavPath {
    const startHit = this.nearestTriangle(from, sampleRadius, areaMask);
    const endHit = this.nearestTriangle(to, sampleRadius, areaMask);
    if (!startHit || !endHit) return { complete: false, corners: [] };

    if (startHit.tri === endHit.tri) {
      return { complete: true, corners: [startHit.closest, endHit.closest] };
    }

    const n = this.tris.length;
    const gScore = new Float32Array(n).fill(Infinity);
    const parent = new Int32Array(n).fill(-1);
    const closed = new Uint8Array(n);
    const heap = new MinHeap();

    gScore[startHit.tri] = 0;
    let bestPartialTri = startHit.tri;
    let bestPartialH = vec3Distance(
      { x: this.tris[startHit.tri].cx, y: this.tris[startHit.tri].cy, z: this.tris[startHit.tri].cz },
      endHit.closest
    );
    heap.push(startHit.tri, bestPartialH);

    let foundEnd = false;
    let expansions = 0;
    while (heap.size > 0 && expansions < 1500) {
      const curr = heap.pop();
      if (closed[curr]) continue;
      closed[curr] = 1;
      expansions++;

      if (curr === endHit.tri) {
        foundEnd = true;
        break;
      }

      const tri = this.tris[curr];
      for (let e = 0; e < 3; e++) {
        const nb = tri.neighbors[e];
        if (nb < 0 || closed[nb]) continue;
        const nbTri = this.tris[nb];
        if ((areaMask & (1 << nbTri.area)) === 0) continue;

        const stepCost =
          Math.hypot(nbTri.cx - tri.cx, nbTri.cy - tri.cy, nbTri.cz - tri.cz) *
          (this.areaCosts[nbTri.area] ?? 1);
        const tentative = gScore[curr] + stepCost;
        if (tentative < gScore[nb]) {
          gScore[nb] = tentative;
          parent[nb] = curr;
          const h = Math.hypot(
            endHit.closest.x - nbTri.cx,
            endHit.closest.y - nbTri.cy,
            endHit.closest.z - nbTri.cz
          );
          if (h < bestPartialH) {
            bestPartialH = h;
            bestPartialTri = nb;
          }
          heap.push(nb, tentative + h);
        }
      }
    }

    const goalTri = foundEnd ? endHit.tri : bestPartialTri;
    const polyPath: number[] = [];
    let trace = goalTri;
    while (trace !== -1) {
      polyPath.push(trace);
      trace = parent[trace];
    }
    polyPath.reverse();

    let finalEnd = endHit.closest;
    if (!foundEnd) {
      const gt = this.tris[goalTri];
      const ia = gt.a * 3, ib = gt.b * 3, ic = gt.c * 3;
      finalEnd = closestPointOnTriangle(
        endHit.closest,
        this.verts[ia], this.verts[ia + 1], this.verts[ia + 2],
        this.verts[ib], this.verts[ib + 1], this.verts[ib + 2],
        this.verts[ic], this.verts[ic + 1], this.verts[ic + 2]
      );
    }

    return {
      complete: foundEnd,
      corners: this.funnelStringPull(startHit.closest, finalEnd, polyPath),
    };
  }

  moveOnSurface(from: Vec3, to: Vec3, areaMask = -1): Vec3 {
    const startHit = this.nearestTriangle(from, 0.7, areaMask);
    if (!startHit) return from;

    const searchRadius = Math.max(0.7, Math.hypot(to.x - from.x, to.z - from.z) + 0.5);
    const gx0 = Math.floor((to.x - searchRadius) / this.cellSize);
    const gx1 = Math.floor((to.x + searchRadius) / this.cellSize);
    const gz0 = Math.floor((to.z - searchRadius) / this.cellSize);
    const gz1 = Math.floor((to.z + searchRadius) / this.cellSize);

    let bestCp: Vec3 | null = null;
    let bestDistSq = Infinity;
    const seen = new Set<number>();

    const scan = (maxTriDelta: number, maxCpDelta: number) => {
      seen.clear();
      for (let gx = gx0; gx <= gx1; gx++) {
        for (let gz = gz0; gz <= gz1; gz++) {
          const cell = this.grid.get(`${gx},${gz}`);
          if (!cell) continue;
          for (const tIdx of cell) {
            if (seen.has(tIdx)) continue;
            seen.add(tIdx);
            const tri = this.tris[tIdx];
            if ((areaMask & (1 << tri.area)) === 0) continue;
            if (Math.abs(tri.cy - startHit.closest.y) > maxTriDelta) continue;
            const ia = tri.a * 3, ib = tri.b * 3, ic = tri.c * 3;
            const cp = closestPointOnTriangle(
              to,
              this.verts[ia], this.verts[ia + 1], this.verts[ia + 2],
              this.verts[ib], this.verts[ib + 1], this.verts[ib + 2],
              this.verts[ic], this.verts[ic + 1], this.verts[ic + 2]
            );
            if (Math.abs(cp.y - startHit.closest.y) > maxCpDelta) continue;
            const dx = cp.x - to.x;
            const dz = cp.z - to.z;
            const dSq = dx * dx + dyDiff(cp.y, to.y) * 0.1 + dz * dz;
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              bestCp = cp;
            }
          }
        }
      }
    };

    const dyDiff = (a: number, b: number) => {
      const d = a - b;
      return d * d;
    };

    // Prefer triangles within vertical climb tolerance first so multi-level surfaces don't snap through floors
    scan(this.climb + 2.5, clamp(this.climb * 2.5, 1.0, 3.0));
    if (!bestCp) {
      scan(4.5, 4.0);
    }

    return bestCp ?? startHit.closest;
  }
}
