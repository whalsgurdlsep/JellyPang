import {
  mat3Det,
  mat4FromQuat,
  mat4Mul,
  mat4Scale,
  mat4Translate,
  quatRotateVec3,
  vec3Len,
  vec3Normalize,
  type Mat4,
  type Quat,
  type Vec2,
  type Vec3,
  type Vec4,
} from './Math3D.ts';

export interface JsonVec2 {
  x: number;
  y: number;
}
export interface JsonVec3 {
  x: number;
  y: number;
  z: number;
}
export interface JsonVec4 {
  x: number;
  y: number;
  z: number;
  w: number;
}
export interface JsonColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export function readVec2(v: JsonVec2): Vec2 {
  return { x: v.x, y: v.y };
}

export function readVec3(v: JsonVec3): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}

export function readColor(c: JsonColor): Vec4 {
  return { x: c.r, y: c.g, z: c.b, w: c.a };
}

export function readRotation(q: JsonVec4): Quat {
  return { x: q.x, y: q.y, z: q.z, w: q.w };
}

/** Unity +Z forward maps to OpenGL/WebGL -Z forward. */
export function convertVector(v: Vec3): Vec3 {
  return { x: v.x, y: v.y, z: -v.z };
}

export function convertRotation(q: Quat): Quat {
  return { x: -q.x, y: -q.y, z: q.z, w: q.w };
}

/** Applies R * M * R where R = diag(1, 1, -1, 1). */
export function convertMatrix(cols: JsonVec4[]): Mat4 {
  const m = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    const col = cols[c];
    m[c * 4 + 0] = col.x;
    m[c * 4 + 1] = col.y;
    m[c * 4 + 2] = col.z;
    m[c * 4 + 3] = col.w;
  }
  // Flip entries where exactly one of (row === 2, col === 2) is true
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      if ((r === 2) !== (c === 2)) {
        m[c * 4 + r] = -m[c * 4 + r];
      }
    }
  }
  return m;
}

export function convertTangent(x: number, y: number, z: number, w: number): [number, number, number, number] {
  return [x, y, -z, -w];
}

export function convertTriangles(indices: Uint32Array): void {
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const tmp = indices[i + 1];
    indices[i + 1] = indices[i + 2];
    indices[i + 2] = tmp;
  }
}

export function makeTransform(position: Vec3, rotation: Quat, scale: Vec3): Mat4 {
  const tr = mat4Mul(mat4Translate(position), mat4FromQuat(rotation));
  return mat4Mul(tr, mat4Scale(scale));
}

export function reversesWinding(model: Mat4): boolean {
  return mat3Det(model) < 0;
}

export function worldVector(v: JsonVec3): Vec3 {
  return convertVector(readVec3(v));
}

export function cameraInput(unityRotation: Quat, axes: Vec2): Vec3 {
  const rotation = convertRotation(unityRotation);
  const flatten = (dir: Vec3): Vec3 => {
    const flat = { x: dir.x, y: 0, z: dir.z };
    return flat.x * flat.x + flat.z * flat.z > 1e-10 ? vec3Normalize(flat) : { x: 0, y: 0, z: 0 };
  };
  const right = flatten(quatRotateVec3(rotation, { x: 1, y: 0, z: 0 }));
  const forward = flatten(quatRotateVec3(rotation, { x: 0, y: 0, z: -1 }));
  return {
    x: right.x * axes.x + forward.x * axes.y,
    y: 0,
    z: right.z * axes.x + forward.z * axes.y,
  };
}

export function axisDirNorm(v: Vec3): Vec3 {
  return vec3Len(v) > 1 ? vec3Normalize(v) : v;
}
