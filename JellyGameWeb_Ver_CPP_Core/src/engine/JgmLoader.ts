import { convertTangent, convertTriangles } from './UnitySpace.ts';
import type { Vec3 } from './Math3D.ts';

export interface Submesh {
  first: number;
  count: number;
}

/** Interleaved vertex stride = 12 floats (48 bytes): pos(3), uv(2), normal(3), tangent(4). */
export const VERTEX_STRIDE_FLOATS = 12;

export interface Geometry {
  vertexCount: number;
  vertices: Float32Array;
  indices: Uint32Array;
  submeshes: Submesh[];
  boundsMin: Vec3;
  boundsMax: Vec3;
}

const JGM1_MAGIC = 0x314d474a;
const JGM2_MAGIC = 0x324d474a;

function initDefaultAttributes(vertices: Float32Array, vertexCount: number): void {
  for (let i = 0; i < vertexCount; i++) {
    const base = i * VERTEX_STRIDE_FLOATS;
    // Default normal (0, 1, 0) and tangent (1, 0, 0, 1) match StageAsset.h defaults
    vertices[base + 5] = 0;
    vertices[base + 6] = 1;
    vertices[base + 7] = 0;
    vertices[base + 8] = 1;
    vertices[base + 9] = 0;
    vertices[base + 10] = 0;
    vertices[base + 11] = 1;
  }
}

export function parseJgm(input: ArrayBuffer | Uint8Array, label = ''): Geometry {
  const view =
    input instanceof Uint8Array
      ? new DataView(input.buffer, input.byteOffset, input.byteLength)
      : new DataView(input);
  let offset = 0;

  const readU16 = (): number => {
    const v = view.getUint16(offset, true);
    offset += 2;
    return v;
  };
  const readI16 = (): number => {
    const v = view.getInt16(offset, true);
    offset += 2;
    return v;
  };
  const readU32 = (): number => {
    const v = view.getUint32(offset, true);
    offset += 4;
    return v;
  };
  const readF32 = (): number => {
    const v = view.getFloat32(offset, true);
    offset += 4;
    return v;
  };
  const readCount = (max: number, tag: string): number => {
    const c = readU32();
    if (c > max) {
      throw new Error(`Invalid ${tag} array size ${c} (${label})`);
    }
    return c;
  };

  const magic = readU32();
  if (magic !== JGM1_MAGIC && magic !== JGM2_MAGIC) {
    throw new Error(`Expected JGM1/JGM2 magic header, got 0x${magic.toString(16)} (${label})`);
  }

  if (magic === JGM2_MAGIC) {
    const vertexCount = readCount(10_000_000, 'JGM2');
    const normalCount = readCount(vertexCount, 'JGM2');
    const tangentCount = readCount(vertexCount, 'JGM2');
    const uv0Count = readCount(vertexCount, 'JGM2');
    const submeshCount = readCount(1024, 'JGM2');

    const vertices = new Float32Array(vertexCount * VERTEX_STRIDE_FLOATS);
    initDefaultAttributes(vertices, vertexCount);

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

    for (let i = 0; i < vertexCount; i++) {
      const x = readF32();
      const y = readF32();
      const z = -readF32();
      const base = i * VERTEX_STRIDE_FLOATS;
      vertices[base + 0] = x;
      vertices[base + 1] = y;
      vertices[base + 2] = z;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }

    const invI16 = 1 / 32767;
    for (let i = 0; i < normalCount; i++) {
      const nx = readI16() * invI16;
      const ny = readI16() * invI16;
      const nz = -(readI16() * invI16);
      const base = i * VERTEX_STRIDE_FLOATS;
      vertices[base + 5] = nx;
      vertices[base + 6] = ny;
      vertices[base + 7] = nz;
    }

    for (let i = 0; i < tangentCount; i++) {
      const [tx, ty, tz, tw] = convertTangent(
        readI16() * invI16,
        readI16() * invI16,
        readI16() * invI16,
        readI16() * invI16
      );
      const base = i * VERTEX_STRIDE_FLOATS;
      vertices[base + 8] = tx;
      vertices[base + 9] = ty;
      vertices[base + 10] = tz;
      vertices[base + 11] = tw;
    }

    for (let i = 0; i < uv0Count; i++) {
      const base = i * VERTEX_STRIDE_FLOATS;
      vertices[base + 3] = readF32();
      vertices[base + 4] = readF32();
    }

    const submeshCounts: number[] = [];
    for (let s = 0; s < submeshCount; s++) {
      const count = readCount(30_000_000, 'JGM2');
      if (count % 3 !== 0) {
        throw new Error(`Incomplete triangle in index buffer (${label})`);
      }
      submeshCounts.push(count);
    }

    const useU16 = vertexCount <= 65535;
    const submeshes: Submesh[] = [];
    const submeshIndexArrays: Uint32Array[] = [];
    let totalIndices = 0;

    for (let s = 0; s < submeshCount; s++) {
      const count = submeshCounts[s];
      const idx = new Uint32Array(count);
      for (let k = 0; k < count; k++) {
        const vIdx = useU16 ? readU16() : readU32();
        if (vIdx >= vertexCount) {
          throw new Error(`Mesh index ${vIdx} outside vertex buffer ${vertexCount} (${label})`);
        }
        idx[k] = vIdx;
      }
      convertTriangles(idx);
      submeshes.push({ first: totalIndices, count });
      submeshIndexArrays.push(idx);
      totalIndices += count;
    }

    const indices = new Uint32Array(totalIndices);
    let cursor = 0;
    for (const arr of submeshIndexArrays) {
      indices.set(arr, cursor);
      cursor += arr.length;
    }

    return {
      vertexCount,
      vertices,
      indices,
      submeshes,
      boundsMin: vertexCount > 0 ? { x: minX, y: minY, z: minZ } : { x: 0, y: 0, z: 0 },
      boundsMax: vertexCount > 0 ? { x: maxX, y: maxY, z: maxZ } : { x: 0, y: 0, z: 0 },
    };
  }

  const vertexCount = readCount(10_000_000, 'JGM1');
  const vertices = new Float32Array(vertexCount * VERTEX_STRIDE_FLOATS);
  initDefaultAttributes(vertices, vertexCount);

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (let i = 0; i < vertexCount; i++) {
    const x = readF32();
    const y = readF32();
    const z = -readF32();
    const base = i * VERTEX_STRIDE_FLOATS;
    vertices[base + 0] = x;
    vertices[base + 1] = y;
    vertices[base + 2] = z;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  const normalCount = readCount(vertexCount, 'JGM1');
  for (let i = 0; i < normalCount; i++) {
    const nx = readF32();
    const ny = readF32();
    const nz = -readF32();
    const base = i * VERTEX_STRIDE_FLOATS;
    vertices[base + 5] = nx;
    vertices[base + 6] = ny;
    vertices[base + 7] = nz;
  }

  const tangentCount = readCount(vertexCount, 'JGM1');
  for (let i = 0; i < tangentCount; i++) {
    const [tx, ty, tz, tw] = convertTangent(readF32(), readF32(), readF32(), readF32());
    const base = i * VERTEX_STRIDE_FLOATS;
    vertices[base + 8] = tx;
    vertices[base + 9] = ty;
    vertices[base + 10] = tz;
    vertices[base + 11] = tw;
  }

  for (let channel = 0; channel < 8; channel++) {
    const size = readCount(vertexCount, 'JGM1');
    if (channel === 0) {
      for (let i = 0; i < size; i++) {
        const base = i * VERTEX_STRIDE_FLOATS;
        vertices[base + 3] = readF32();
        vertices[base + 4] = readF32();
        offset += 8;
      }
    } else {
      offset += size * 16;
    }
  }

  const colorCount = readCount(vertexCount, 'JGM1');
  offset += colorCount * 16;

  const submeshCount = readCount(1024, 'JGM1');
  const submeshes: Submesh[] = [];
  const submeshIndexArrays: Uint32Array[] = [];
  let totalIndices = 0;

  for (let s = 0; s < submeshCount; s++) {
    const topology = readU32();
    if (topology !== 0) {
      throw new Error(`Expected triangle topology 0, got ${topology} (${label})`);
    }
    const count = readCount(30_000_000, 'JGM1');
    if (count % 3 !== 0) {
      throw new Error(`Incomplete triangle in index buffer (${label})`);
    }
    const idx = new Uint32Array(count);
    for (let k = 0; k < count; k++) {
      const vIdx = readU32();
      if (vIdx >= vertexCount) {
        throw new Error(`Mesh index ${vIdx} outside vertex buffer ${vertexCount} (${label})`);
      }
      idx[k] = vIdx;
    }
    convertTriangles(idx);
    submeshes.push({ first: totalIndices, count });
    submeshIndexArrays.push(idx);
    totalIndices += count;
  }

  const indices = new Uint32Array(totalIndices);
  let cursor = 0;
  for (const arr of submeshIndexArrays) {
    indices.set(arr, cursor);
    cursor += arr.length;
  }

  return {
    vertexCount,
    vertices,
    indices,
    submeshes,
    boundsMin: vertexCount > 0 ? { x: minX, y: minY, z: minZ } : { x: 0, y: 0, z: 0 },
    boundsMax: vertexCount > 0 ? { x: maxX, y: maxY, z: maxZ } : { x: 0, y: 0, z: 0 },
  };
}

export function computeBounds(vertices: Float32Array, vertexCount: number): { min: Vec3; max: Vec3 } {
  if (vertexCount === 0) {
    return { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } };
  }
  let minX = vertices[0], minY = vertices[1], minZ = vertices[2];
  let maxX = minX, maxY = minY, maxZ = minZ;
  for (let i = 1; i < vertexCount; i++) {
    const base = i * VERTEX_STRIDE_FLOATS;
    const x = vertices[base];
    const y = vertices[base + 1];
    const z = vertices[base + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  return {
    min: { x: minX, y: minY, z: minZ },
    max: { x: maxX, y: maxY, z: maxZ },
  };
}
