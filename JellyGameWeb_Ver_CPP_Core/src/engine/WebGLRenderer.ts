import { gunzipBuffer, type ContentLoader } from './ContentLoader.ts';
import { VERTEX_STRIDE_FLOATS, type Geometry } from './JgmLoader.ts';
import {
  clamp,
  mat3InverseTransposeInto,
  mat4FromQuat,
  mat4Identity,
  mat4Invert,
  mat4LookAt,
  mat4Mul,
  mat4Ortho,
  mat4Perspective,
  mat4Scale,
  mat4TransformPoint,
  mat4TransformVec4,
  mat4Translate,
  mix,
  quatInvert,
  quatFromAxisAngle,
  quatMul,
  quatRotateVec3,
  srgbToLinear3,
  srgbToLinear4,
  vec3LenSq,
  vec3Normalize,
  type Mat3,
  type Mat4,
  type Quat,
  type Vec2,
  type Vec3,
  type Vec4,
} from './Math3D.ts';
import {
  BLOOM_FRAG,
  COMPOSE_FRAG,
  COMPOSE_FRAG_LOW,
  SCREEN_VERT,
  SHADOW_FRAG,
  SHADOW_VERT,
  SKY_FRAG,
  SKY_VERT,
  SPRITE_FRAG,
  SPRITE_FRAG_LOW,
  SPRITE_VERT,
  WORLD_FRAG,
  WORLD_FRAG_LOW,
  WORLD_VERT,
  WORLD_VERT_LOW,
} from './Shaders.ts';
import { isIntegratedOrSoftwareGpu } from './ResolutionSettings.ts';
import {
  convertMatrix,
  convertRotation,
  convertTriangles,
  makeTransform,
  readColor,
  readRotation,
  readVec2,
  reversesWinding,
  worldVector,
  type JsonColor,
  type JsonVec2,
  type JsonVec3,
  type JsonVec4,
} from './UnitySpace.ts';

export interface MaterialDrawJson {
  color: JsonColor;
  scale: JsonVec2;
  offset: JsonVec2;
  textureFile: string;
  srgb: boolean;
  filter: string;
  wrapU: string;
  wrapV: string;
  id?: string;
}

export interface DrawSourceJson {
  id: string;
  meshFile: string;
  localToWorld: JsonVec4[];
  layer: number;
  castShadows: boolean;
  receiveShadows: boolean;
  materials: MaterialDrawJson[];
}

export interface RenderItem {
  source: DrawSourceJson;
  mesh: MeshBuffer;
  model: Mat4;
  isPlayer: boolean;
  colorOverride?: Vec3;
  fresnelOverride?: Vec3;
  fresnelPowerOverride?: number;
}

export interface RenderFrame {
  view: Mat4;
  projection: Mat4;
  camera: Vec3;
  player: Vec3;
  rotation: Quat;
  playerColor: Vec3;
  time: number;
  delta: number;
  orthographic: boolean;
  previewLens: boolean;
  hideMinimap: boolean;
  dropShadows?: Vec4[];
  dropShadowDirs?: Vec2[];
}

export interface SpriteQuad {
  file: string;
  origin: Vec2;
  size: Vec2;
  tint: Vec4;
}

export interface RendererDebugFlags {
  shadowsEnabled: boolean;
  bloomEnabled: boolean;
  minimapEnabled: boolean;
}

export type ColorTargetFormat = 'R11F_G11F_B10F' | 'RGBA16F' | 'RGBA8';

export interface RendererStats {
  drawCalls: number;
  shadowCalls: number;
  minimapCalls: number;
  culledCalls: number;
  totalCalls: number;
  triangles: number;
  hdrEnabled: boolean;
  hdrFormat: ColorTargetFormat;
  renderWidth: number;
  renderHeight: number;
  vramTexMB: number;
  vramRtMB: number;
  vramGeoMB: number;
  gpuTimeMs: number | null;
  gpuTimerSupported: boolean;
  rendererName: string;
}

export interface VisualSettingsJson {
  cameraMask: number;
  clearFlags: number;
  shadowResolution: number;
  lightIntensity: number;
  shadowStrength: number;
  shadowBias: number;
  shadowNormalBias: number;
  shadowDistance: number;
  perspectiveFov: number;
  shadowSplits?: number[];
  reflectionIntensity?: number;
  playerLightness?: number;
  softShadows: boolean;
  orthographic?: boolean;
  clearColor: JsonColor;
  lightColor: JsonColor;
  ambientSky: JsonColor;
  ambientGround: JsonColor;
  lightDirection: JsonVec3;
  ambientProbe?: JsonVec4[];
  sky?: {
    file: string;
    size: number;
    tint: JsonColor;
    exposure: number;
    rotation: number;
  };
  lens: {
    enabled: boolean;
    intensity: number;
    scale: number;
    axis: JsonVec2;
    center: JsonVec2;
  };
  post?: {
    tonemapping?: string;
    bloomIterations?: number;
    bloomIntensity?: number;
    bloomThreshold?: number;
    bloomScatter?: number;
    vignetteIntensity?: number;
    vignetteSmoothness?: number;
    vignetteRounded?: boolean;
    vignetteCenter?: JsonVec2;
    vignetteColor?: JsonColor;
  };
  minimap: {
    initialPosition?: JsonVec3;
    offset: JsonVec3;
    arrowOffset: JsonVec3;
    arrowOrigin: JsonVec3;
    rotation: JsonVec4;
    arrowRotation: JsonVec4;
    orthographic: boolean;
    useMask: boolean;
    arrowOnlyYaw: boolean;
    fov: number;
    near: number;
    far: number;
    smooth: number;
    size: number;
    match: number;
    uiRotation?: number;
    mask: number;
    width: number;
    height: number;
    clearFlags: number;
    clear: JsonColor;
    canvasSize: JsonVec2;
    anchor: JsonVec2;
    position: JsonVec2;
    dimensions: JsonVec2;
    pivot: JsonVec2;
    contentDimensions?: JsonVec2;
    contentCenter?: JsonVec2;
    uvRect: { x: number; y: number; width: number; height: number };
    maskTexture?: string;
    maskUv?: JsonVec4;
    arrowIds: string[];
    icons: Array<{
      id: string;
      layer: number;
      texture: string;
      srgb: boolean;
      color: JsonColor;
      localToWorld: JsonVec4[];
      vertices: JsonVec2[];
      uv: JsonVec2[];
      triangles: number[];
    }>;
  };
}

interface Surface {
  id: number;
  kind: number;
  queue: number;
  cull: number;
  blend: boolean;
  depthWrite: boolean;
  clip: boolean;
  receiveShadows: boolean;
  needsDepth: boolean;
  src: number;
  dst: number;
  srcAlpha: number;
  dstAlpha: number;
  blendEquation: number;
  albedo: WebGLTexture | null;
  normal: WebGLTexture | null;
  metal: WebGLTexture | null;
  emission: WebGLTexture | null;
  occlusion: WebGLTexture | null;
  base: Vec4;
  second: Vec4;
  fresnel: Vec4;
  reflect: Vec4;
  lightEmission: Vec4;
  shallow: Vec4;
  deep: Vec4;
  uvScale: Vec2;
  uvOffset: Vec2;
  metallic: number;
  smoothness: number;
  normalStrength: number;
  smoothnessFromAlpha: number;
  cutoff: number;
  fresnelPower: number;
  reflectIntensity: number;
  reflectionSmoothness: number;
  reflectionScale: number;
  textureBrightness: number;
  colorBrightness: number;
  occlusionStrength: number;
  waveSpeed: number;
  swellSpeed: number;
  liquidDepth: number;
  edgeDistortion: number;
  displacement: number;
  noiseScale: number;
  liquidTiling: number;
  liquidSpeed: number;
}

interface RenderCall {
  mesh: MeshBuffer;
  surface: Surface;
  model: Mat4;
  center: Vec3;
  radius: number;
  slot: number;
  layer: number;
  cast: boolean;
  receive: boolean;
  player: boolean;
  colorOverride?: Vec3;
  fresnelOverride?: Vec3;
  fresnelPowerOverride?: number;
}

interface PassDrawState {
  lastSurface: Surface | null;
  lastReceiveShadows: boolean | null;
  lastFrontCw: boolean | null;
  lastCull: number | null;
  lastBlendKey: string | null;
  lastDepthMask: boolean | null;
}

interface CameraDesc {
  view: Mat4;
  projection: Mat4;
  position: Vec3;
  forward: Vec3;
  clear: Vec4;
  mask: number;
  clearFlags: number;
  fov: number;
  orthographic: boolean;
}

function floatToHalf(val: number): number {
  const f32 = new Float32Array(1);
  const u32 = new Uint32Array(f32.buffer);
  f32[0] = val;
  const x = u32[0];
  const sign = (x >>> 16) & 0x8000;
  let exp = ((x >>> 23) & 0xff) - 127 + 15;
  let mant = x & 0x7fffff;
  if (exp <= 0) {
    if (exp < -10) return sign;
    mant = (mant | 0x800000) >>> (1 - exp);
    return sign | (mant >>> 13);
  }
  if (exp >= 31) {
    return sign | 0x7c00 | (mant ? 1 : 0);
  }
  return sign | (exp << 10) | (mant >>> 13);
}

function halfToFloat(h: number): number {
  const s = (h & 0x8000) >>> 15;
  const e = (h & 0x7c00) >>> 10;
  const f = h & 0x03ff;
  if (e === 0) {
    return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
  }
  if (e === 31) {
    return f ? NaN : (s ? -1 : 1) * Infinity;
  }
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
}

function wrapMode(gl: WebGL2RenderingContext, name: string): number {
  if (name === 'Repeat') return gl.REPEAT;
  if (name === 'Mirror') return gl.MIRRORED_REPEAT;
  return gl.CLAMP_TO_EDGE;
}

function blendFactor(gl: WebGL2RenderingContext, index: number, fallback: number): number {
  const factors = [
    gl.ZERO,
    gl.ONE,
    gl.DST_COLOR,
    gl.SRC_COLOR,
    gl.ONE_MINUS_DST_COLOR,
    gl.SRC_ALPHA,
    gl.ONE_MINUS_SRC_COLOR,
    gl.DST_ALPHA,
    gl.ONE_MINUS_DST_ALPHA,
    gl.SRC_ALPHA_SATURATE,
    gl.ONE_MINUS_SRC_ALPHA,
  ];
  return index >= 0 && index < factors.length ? factors[index] : fallback;
}

export class MeshBuffer {
  readonly submeshes: Geometry['submeshes'];
  readonly byteSize: number;
  boundsMin: Vec3 = { x: 0, y: 0, z: 0 };
  boundsMax: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly gl: WebGL2RenderingContext;
  private readonly vao: WebGLVertexArrayObject;
  private readonly vbo: WebGLBuffer;
  private readonly ebo: WebGLBuffer;
  private readonly vertexCount: number;

  constructor(gl: WebGL2RenderingContext, geometry: Geometry, dynamic = false) {
    this.gl = gl;
    this.submeshes = geometry.submeshes;
    this.vertexCount = geometry.vertexCount;
    this.byteSize = geometry.vertices.byteLength + geometry.indices.byteLength;
    this.boundsMin = { ...geometry.boundsMin };
    this.boundsMax = { ...geometry.boundsMax };

    this.vao = gl.createVertexArray()!;
    this.vbo = gl.createBuffer()!;
    this.ebo = gl.createBuffer()!;

    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, geometry.vertices, dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);

    const stride = VERTEX_STRIDE_FLOATS * 4;
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 3 * 4);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, stride, 5 * 4);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, stride, 8 * 4);
    gl.enableVertexAttribArray(3);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ebo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geometry.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
  }

  updateVertices(vertices: Float32Array): void {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices);

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < this.vertexCount; i++) {
      const b = i * VERTEX_STRIDE_FLOATS;
      const x = vertices[b], y = vertices[b + 1], z = vertices[b + 2];
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
    this.boundsMin = { x: minX, y: minY, z: minZ };
    this.boundsMax = { x: maxX, y: maxY, z: maxZ };
  }

  draw(slot: number): number {
    const gl = this.gl;
    const sm = this.submeshes[slot];
    gl.bindVertexArray(this.vao);
    gl.drawElements(gl.TRIANGLES, sm.count, gl.UNSIGNED_INT, sm.first * 4);
    return sm.count / 3;
  }

  dispose(): void {
    this.gl.deleteBuffer(this.ebo);
    this.gl.deleteBuffer(this.vbo);
    this.gl.deleteVertexArray(this.vao);
  }
}

class GlProgram {
  readonly handle: WebGLProgram;
  private readonly gl: WebGL2RenderingContext;
  private readonly locs = new Map<string, WebGLUniformLocation | null>();

  constructor(gl: WebGL2RenderingContext, vertSrc: string, fragSrc: string, label: string) {
    this.gl = gl;
    const vs = this.compile(gl.VERTEX_SHADER, vertSrc, `${label}.vert`);
    const fs = this.compile(gl.FRAGMENT_SHADER, fragSrc, `${label}.frag`);
    const prog = gl.createProgram();
    if (!prog) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      throw new Error(`GL program creation failed (${label}): context lost=${gl.isContextLost()}`);
    }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog);
      gl.deleteProgram(prog);
      throw new Error(`GL program link failed (${label}): ${log}`);
    }
    this.handle = prog;
  }

  private compile(type: number, src: string, label: string): WebGLShader {
    const gl = this.gl;
    if (gl.isContextLost()) {
      throw new Error(`GL shader compile aborted (${label}): WebGL2 context lost`);
    }
    const shader = gl.createShader(type);
    if (!shader) {
      throw new Error(`GL shader creation failed (${label}): context lost=${gl.isContextLost()}`);
    }
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(`GL shader compile failed (${label}): ${log}`);
    }
    return shader;
  }

  private loc(name: string): WebGLUniformLocation | null {
    let l = this.locs.get(name);
    if (l === undefined) {
      l = this.gl.getUniformLocation(this.handle, name);
      this.locs.set(name, l);
    }
    return l;
  }

  use(): void {
    this.gl.useProgram(this.handle);
  }

  setInt(name: string, v: number): void {
    const l = this.loc(name);
    if (l === null) return;
    this.gl.uniform1i(l, v);
  }

  setBool(name: string, v: boolean): void {
    const l = this.loc(name);
    if (l === null) return;
    this.gl.uniform1i(l, v ? 1 : 0);
  }

  setFloat(name: string, v: number): void {
    const l = this.loc(name);
    if (l === null) return;
    this.gl.uniform1f(l, v);
  }

  setVec2(name: string, x: number, y: number): void {
    const l = this.loc(name);
    if (l === null) return;
    this.gl.uniform2f(l, x, y);
  }

  setVec3(name: string, x: number, y: number, z: number): void {
    const l = this.loc(name);
    if (l === null) return;
    this.gl.uniform3f(l, x, y, z);
  }

  setVec4(name: string, x: number, y: number, z: number, w: number): void {
    const l = this.loc(name);
    if (l === null) return;
    this.gl.uniform4f(l, x, y, z, w);
  }

  setMat3(name: string, m: Mat3): void {
    const l = this.loc(name);
    if (l === null) return;
    this.gl.uniformMatrix3fv(l, false, m);
  }

  setMat4(name: string, m: Mat4): void {
    const l = this.loc(name);
    if (l === null) return;
    this.gl.uniformMatrix4fv(l, false, m);
  }
}

function resolveGlColorFormat(
  gl: WebGL2RenderingContext,
  fmt: ColorTargetFormat
): { internalFormat: number; format: number; type: number } {
  if (fmt === 'R11F_G11F_B10F') {
    return { internalFormat: gl.R11F_G11F_B10F, format: gl.RGB, type: gl.UNSIGNED_INT_10F_11F_11F_REV };
  }
  if (fmt === 'RGBA16F') {
    return { internalFormat: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT };
  }
  return { internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE };
}

class RenderTarget {
  readonly gl: WebGL2RenderingContext;
  readonly fbo: WebGLFramebuffer;
  readonly copiedDepthFbo: WebGLFramebuffer;
  readonly color: WebGLTexture;
  readonly depth: WebGLTexture;
  readonly copiedDepth: WebGLTexture;
  width = 0;
  height = 0;
  private readonly colorInternalFormat: number;
  private readonly colorFormat: number;
  private readonly colorType: number;

  constructor(gl: WebGL2RenderingContext, targetFormat: ColorTargetFormat) {
    this.gl = gl;
    this.fbo = gl.createFramebuffer()!;
    this.copiedDepthFbo = gl.createFramebuffer()!;
    this.color = gl.createTexture()!;
    this.depth = gl.createTexture()!;
    this.copiedDepth = gl.createTexture()!;
    const resolved = resolveGlColorFormat(gl, targetFormat);
    this.colorInternalFormat = resolved.internalFormat;
    this.colorFormat = resolved.format;
    this.colorType = resolved.type;
  }

  private allocTex(tex: WebGLTexture, internalFmt: number, fmt: number, type: number, w: number, h: number, nearest: boolean): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, w, h, 0, fmt, type, null);
    const f = nearest ? gl.NEAREST : gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  resize(nextW: number, nextH: number, colorPass: boolean): void {
    if (nextW === this.width && nextH === this.height) return;
    const gl = this.gl;
    this.width = nextW;
    this.height = nextH;

    this.allocTex(this.depth, gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, nextW, nextH, true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.depth, 0);

    if (colorPass) {
      this.allocTex(this.color, this.colorInternalFormat, this.colorFormat, this.colorType, nextW, nextH, false);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.color, 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0]);

      this.allocTex(this.copiedDepth, gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, nextW, nextH, true);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.copiedDepthFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.copiedDepth, 0);
      gl.drawBuffers([gl.NONE]);
      gl.readBuffer(gl.NONE);
    } else {
      gl.drawBuffers([gl.NONE]);
      gl.readBuffer(gl.NONE);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  bind(): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, this.width, this.height);
  }

  copyDepth(): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.copiedDepthFbo);
    gl.blitFramebuffer(0, 0, this.width, this.height, 0, 0, this.width, this.height, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
  }
}

class BloomTarget {
  readonly gl: WebGL2RenderingContext;
  readonly fbo: WebGLFramebuffer;
  readonly color: WebGLTexture;
  width = 0;
  height = 0;
  private readonly colorInternalFormat: number;
  private readonly colorFormat: number;
  private readonly colorType: number;

  constructor(gl: WebGL2RenderingContext, targetFormat: ColorTargetFormat) {
    this.gl = gl;
    this.fbo = gl.createFramebuffer()!;
    this.color = gl.createTexture()!;
    const resolved = resolveGlColorFormat(gl, targetFormat);
    this.colorInternalFormat = resolved.internalFormat;
    this.colorFormat = resolved.format;
    this.colorType = resolved.type;
  }

  bind(nextW: number, nextH: number): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    if (this.width !== nextW || this.height !== nextH) {
      this.width = nextW;
      this.height = nextH;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.color);
      gl.texImage2D(gl.TEXTURE_2D, 0, this.colorInternalFormat, nextW, nextH, 0, this.colorFormat, this.colorType, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.color, 0);
    }
    gl.viewport(0, 0, this.width, this.height);
  }
}

interface CatalogAssetJson {
  id: string;
  type?: string;
  name?: string;
  dataFile?: string;
  originalFile?: string;
}

interface TextureDescriptorJson {
  decodedFile?: string;
  srgb?: boolean;
  filter?: string;
  wrapU?: string;
  wrapV?: string;
}

interface MaterialJson {
  shaderId?: string;
  renderQueue?: number;
  keywords: string[];
  properties: Array<{
    name: string;
    value?: JsonVec4;
    textureId?: string;
    scale?: JsonVec2;
    offset?: JsonVec2;
  }>;
}

function visibleInFrustum(mesh: MeshBuffer, transform: Mat4, padding: number): boolean {
  const lx = mesh.boundsMin.x - padding, ly = mesh.boundsMin.y - padding, lz = mesh.boundsMin.z - padding;
  const ux = mesh.boundsMax.x + padding, uy = mesh.boundsMax.y + padding, uz = mesh.boundsMax.z + padding;
  let outside = 63;
  for (let c = 0; c < 8; c++) {
    const clip = mat4TransformVec4(transform, {
      x: c & 1 ? ux : lx,
      y: c & 2 ? uy : ly,
      z: c & 4 ? uz : lz,
      w: 1,
    });
    const mask =
      (clip.x < -clip.w ? 1 : 0) |
      (clip.x > clip.w ? 2 : 0) |
      (clip.y < -clip.w ? 4 : 0) |
      (clip.y > clip.w ? 8 : 0) |
      (clip.z < -clip.w ? 16 : 0) |
      (clip.z > clip.w ? 32 : 0);
    outside &= mask;
  }
  return outside === 0;
}

export class WebGLRenderer {
  readonly gl: WebGL2RenderingContext;
  readonly hdrEnabled: boolean;
  readonly hdrFormat: ColorTargetFormat;
  private readonly isIntegratedGpu: boolean;
  private readonly settings: VisualSettingsJson;
  private readonly map: VisualSettingsJson['minimap'];
  private readonly post: NonNullable<VisualSettingsJson['post']>;
  private readonly worldProg: GlProgram;
  private readonly shadowProg: GlProgram;
  private readonly skyProg: GlProgram;
  private readonly bloomProg: GlProgram;
  private readonly composeProg: GlProgram;
  private readonly spriteProg: GlProgram;
  private readonly mainTarget: RenderTarget;
  private readonly minimapTarget: RenderTarget;
  private readonly shadowTarget: RenderTarget;
  private readonly pyramid: Array<{ down: BloomTarget; up: BloomTarget }>;
  private readonly emptyVao: WebGLVertexArrayObject;
  private readonly spriteQuad: MeshBuffer;

  private readonly assetsById = new Map<string, CatalogAssetJson>();
  private readonly texCache = new Map<string, WebGLTexture>();
  private readonly texPending = new Map<string, Promise<WebGLTexture | null>>();
  private readonly uiTexCache = new Map<string, WebGLTexture>();
  private readonly uiTexPending = new Map<string, Promise<WebGLTexture | null>>();
  private readonly surfaceCache = new Map<string, Surface>();
  private readonly surfacePending = new Map<string, Promise<Surface>>();
  private readonly meshCache = new Map<string, MeshBuffer>();
  private readonly meshPending = new Map<string, Promise<MeshBuffer>>();
  private uploadStats = {
    gpuTexturesCreated: 0,
    gpuUiTexturesCreated: 0,
    gpuSurfacesCreated: 0,
    gpuMeshesCreated: 0,
  };
  private debugFlags: RendererDebugFlags = {
    shadowsEnabled: true,
    bloomEnabled: true,
    minimapEnabled: true,
  };
  private vramTexBytes = 0;
  private vramGeoBytes = 0;
  private readonly gpuTimerExt: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null = null;
  private readonly gpuQueries: WebGLQuery[] = [];
  private gpuTimerActive = false;
  private lastGpuTimeMs: number | null = null;
  private readonly rendererName: string = 'WebGL2';

  private skyTexture: WebGLTexture | null = null;
  private hasSky = false;
  private skyMultiplier: Vec3 = { x: 1, y: 1, z: 1 };
  private skyRotation: Mat3 = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);

  private readonly lightDirection: Vec3;
  private readonly lightColor: Vec3;
  private readonly ambientSky: Vec3;
  private readonly ambientGround: Vec3;
  private hasAmbientProbe = false;
  private readonly probe: Vec4[] = Array.from({ length: 7 }, () => ({ x: 0, y: 0, z: 0, w: 0 }));

  private readonly lightProjections: Mat4[] = [mat4Identity(), mat4Identity(), mat4Identity(), mat4Identity()];
  private readonly splitRatios: [number, number, number, number] = [1, 1, 1, 1];
  private shadowEnds: [number, number, number, number] = [0, 0, 0, 0];
  private shadowSlopeBias: [number, number, number, number] = [0, 0, 0, 0];
  private readonly shadowCount: number;

  private maskTexture: WebGLTexture | null = null;
  private mapPosition: Vec3 | null = null;
  private minimapFrameCounter = 0;
  private minimapDirty = true;
  private nextSurfaceId = 1;
  private readonly scratchNormalMat3: Mat3 = new Float32Array(9);
  private readonly boundTex2D: Array<WebGLTexture | null> = new Array(8).fill(null);
  private activeTexUnit = -1;
  private readonly arrowIds = new Set<string>();
  private readonly icons: Array<{ source: VisualSettingsJson['minimap']['icons'][number]; model: Mat4; mesh: MeshBuffer; surface: Surface }> = [];
  private readonly playerLightness: number;
  private readonly reflectionIntensity: number;
  private readonly whiteFallbackTex: WebGLTexture;

  private lastStats: RendererStats = {
    drawCalls: 0,
    shadowCalls: 0,
    minimapCalls: 0,
    culledCalls: 0,
    totalCalls: 0,
    triangles: 0,
    hdrEnabled: false,
    hdrFormat: 'RGBA8',
    renderWidth: 0,
    renderHeight: 0,
    vramTexMB: 0,
    vramRtMB: 0,
    vramGeoMB: 0,
    gpuTimeMs: null,
    gpuTimerSupported: false,
    rendererName: 'WebGL2',
  };

  private constructor(
    gl: WebGL2RenderingContext,
    visual: VisualSettingsJson,
    hdrFormat: ColorTargetFormat,
    assets: CatalogAssetJson[]
  ) {
    this.gl = gl;
    this.settings = visual;
    this.map = visual.minimap;
    this.post = visual.post ?? {};
    this.playerLightness = visual.playerLightness ?? 0.6;
    this.reflectionIntensity = visual.reflectionIntensity ?? 1.0;

    for (const a of assets) this.assetsById.set(a.id, a);

    const debugExt = gl.getExtension('WEBGL_debug_renderer_info') as { UNMASKED_RENDERER_WEBGL?: number } | null;
    if (debugExt && typeof debugExt.UNMASKED_RENDERER_WEBGL === 'number') {
      const name = gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL);
      if (typeof name === 'string' && name.length > 0) {
        this.rendererName = name;
      }
    } else {
      const fallbackName = gl.getParameter(gl.RENDERER);
      if (typeof fallbackName === 'string' && fallbackName.length > 0) {
        this.rendererName = fallbackName;
      }
    }
    this.isIntegratedGpu = isIntegratedOrSoftwareGpu(this.rendererName);

    const effectiveFormat: ColorTargetFormat = this.isIntegratedGpu ? 'RGBA8' : hdrFormat;
    this.hdrFormat = effectiveFormat;
    this.hdrEnabled = effectiveFormat !== 'RGBA8';
    if (this.isIntegratedGpu) {
      this.debugFlags.bloomEnabled = false;
    }

    this.worldProg = this.isIntegratedGpu
      ? new GlProgram(gl, WORLD_VERT_LOW, WORLD_FRAG_LOW, 'world-low')
      : new GlProgram(gl, WORLD_VERT, WORLD_FRAG, 'world');
    this.shadowProg = new GlProgram(gl, SHADOW_VERT, SHADOW_FRAG, 'shadow');
    this.skyProg = new GlProgram(gl, SKY_VERT, SKY_FRAG, 'sky');
    this.bloomProg = new GlProgram(gl, SCREEN_VERT, BLOOM_FRAG, 'bloom');
    this.composeProg = this.isIntegratedGpu
      ? new GlProgram(gl, SCREEN_VERT, COMPOSE_FRAG_LOW, 'compose-low')
      : new GlProgram(gl, SCREEN_VERT, COMPOSE_FRAG, 'compose');
    this.spriteProg = this.isIntegratedGpu
      ? new GlProgram(gl, SPRITE_VERT, SPRITE_FRAG_LOW, 'sprite-low')
      : new GlProgram(gl, SPRITE_VERT, SPRITE_FRAG, 'sprite');

    this.mainTarget = new RenderTarget(gl, effectiveFormat);
    this.minimapTarget = new RenderTarget(gl, effectiveFormat);
    this.shadowTarget = new RenderTarget(gl, 'RGBA8');
    this.pyramid = Array.from({ length: 6 }, () => ({
      down: new BloomTarget(gl, effectiveFormat),
      up: new BloomTarget(gl, effectiveFormat),
    }));

    this.emptyVao = gl.createVertexArray()!;
    this.spriteQuad = new MeshBuffer(gl, {
      vertexCount: 4,
      vertices: new Float32Array([
        0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 1,
        1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0, 1,
        1, 1, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1,
        0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1,
      ]),
      indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
      submeshes: [{ first: 0, count: 6 }],
      boundsMin: { x: 0, y: 0, z: 0 },
      boundsMax: { x: 1, y: 1, z: 0 },
    });

    // 1x1 white fallback for unbound sampler2D units
    this.whiteFallbackTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.whiteFallbackTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));

    this.lightDirection = vec3Normalize(worldVector(visual.lightDirection));
    const lc = readColor(visual.lightColor);
    this.lightColor = {
      x: lc.x * visual.lightIntensity,
      y: lc.y * visual.lightIntensity,
      z: lc.z * visual.lightIntensity,
    };
    const as = readColor(visual.ambientSky);
    const ag = readColor(visual.ambientGround);
    this.ambientSky = { x: as.x, y: as.y, z: as.z };
    this.ambientGround = { x: ag.x, y: ag.y, z: ag.z };

    if (visual.ambientProbe && visual.ambientProbe.length === 7) {
      for (let i = 0; i < 7; i++) {
        const t = visual.ambientProbe[i];
        this.probe[i] = { x: t.x, y: t.y, z: t.z, w: t.w };
        if (t.x * t.x + t.y * t.y + t.z * t.z > 1e-8) {
          this.hasAmbientProbe = true;
        }
      }
    }
    if (this.isIntegratedGpu && this.hasAmbientProbe) {
      const p = this.probe;
      const evalHemisphere = (ny: number): Vec3 => ({
        x: Math.max(0, p[0].y * ny + p[0].w - p[6].x) + 0.05,
        y: Math.max(0, p[1].y * ny + p[1].w - p[6].y) + 0.05,
        z: Math.max(0, p[2].y * ny + p[2].w - p[6].z) + 0.05,
      });
      this.ambientSky = evalHemisphere(1);
      this.ambientGround = evalHemisphere(-1);
    }

    for (const id of this.map.arrowIds) this.arrowIds.add(id);

    const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    const maxShadowRes = this.isIntegratedGpu ? 512 : 2048;
    const shadowSize = clamp(visual.shadowResolution, 1, Math.min(maxTex, maxShadowRes));
    this.shadowTarget.resize(shadowSize, shadowSize, false);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTarget.depth);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const splits = visual.shadowSplits ?? [];
    this.shadowCount = Math.min(splits.length + 1, 4);
    for (let i = 0; i + 1 < this.shadowCount; i++) {
      this.splitRatios[i] = splits[i];
    }

    const miniScale = this.isIntegratedGpu ? 0.5 : 1;
    this.minimapTarget.resize(
      Math.max(128, Math.round(this.map.width * miniScale)),
      Math.max(128, Math.round(this.map.height * miniScale)),
      true
    );
    this.vramGeoBytes += this.spriteQuad.byteSize;

    const timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2') as {
      TIME_ELAPSED_EXT?: number;
      GPU_DISJOINT_EXT?: number;
    } | null;
    if (
      timerExt &&
      typeof timerExt.TIME_ELAPSED_EXT === 'number' &&
      typeof timerExt.GPU_DISJOINT_EXT === 'number' &&
      typeof gl.createQuery === 'function'
    ) {
      this.gpuTimerExt = {
        TIME_ELAPSED_EXT: timerExt.TIME_ELAPSED_EXT,
        GPU_DISJOINT_EXT: timerExt.GPU_DISJOINT_EXT,
      };
    }

    this.lastStats.gpuTimerSupported = Boolean(this.gpuTimerExt);
    this.lastStats.rendererName = this.rendererName;
    this.lastStats.hdrEnabled = this.hdrEnabled;
    this.lastStats.hdrFormat = this.hdrFormat;
  }

  private static probeColorFormat(
    gl: WebGL2RenderingContext,
    hasFloatExt: boolean,
    hasHalfFloatExt: boolean
  ): ColorTargetFormat {
    const canRenderTo = (fmt: ColorTargetFormat): boolean => {
      const resolved = resolveGlColorFormat(gl, fmt);
      const tex = gl.createTexture();
      const fbo = gl.createFramebuffer();
      if (!tex || !fbo) {
        if (tex) gl.deleteTexture(tex);
        if (fbo) gl.deleteFramebuffer(fbo);
        return false;
      }
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, resolved.internalFormat, 1, 1, 0, resolved.format, resolved.type, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      return status === gl.FRAMEBUFFER_COMPLETE;
    };

    if (hasFloatExt && canRenderTo('R11F_G11F_B10F')) {
      return 'R11F_G11F_B10F';
    }
    if ((hasFloatExt || hasHalfFloatExt) && canRenderTo('RGBA16F')) {
      return 'RGBA16F';
    }
    return 'RGBA8';
  }

  static async create(
    canvas: HTMLCanvasElement,
    content: ContentLoader,
    visual: VisualSettingsJson
  ): Promise<WebGLRenderer> {
    let contextErrorMsg = '';
    const onContextError = (ev: Event) => {
      const msg = (ev as WebGLContextEvent).statusMessage;
      if (msg) contextErrorMsg = msg;
    };
    canvas.addEventListener('webglcontextcreationerror', onContextError);

    const gpuParam =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('gpu')?.toLowerCase()
        : undefined;
    const powerPreference: WebGLPowerPreference | undefined =
      gpuParam === 'low' ? 'low-power' : gpuParam === 'high' ? 'high-performance' : undefined;
    const primaryAttrs: WebGLContextAttributes = powerPreference
      ? { alpha: false, antialias: false, powerPreference }
      : { alpha: false, antialias: false };
    const attempts: Array<WebGLContextAttributes | undefined> = [
      primaryAttrs,
      undefined,
      { failIfMajorPerformanceCaveat: false },
    ];
    let gl: WebGL2RenderingContext | null = null;
    for (const attrs of attempts) {
      gl = attrs ? canvas.getContext('webgl2', attrs) : canvas.getContext('webgl2');
      if (gl) break;
    }
    canvas.removeEventListener('webglcontextcreationerror', onContextError);

    if (!gl) {
      const probe = document.createElement('canvas');
      const hasWebGL1 = Boolean(probe.getContext('webgl') || probe.getContext('experimental-webgl'));
      const detail = contextErrorMsg ? ` (${contextErrorMsg})` : '';
      throw new Error(
        `WebGL2 context could not be created${detail}. WebGL1=${hasWebGL1}. Chrome을 완전히 종료 후 다시 실행하거나 chrome://gpu 에서 WebGL2 상태를 확인해 주세요.`
      );
    }

    const colorBufFloat = gl.getExtension('EXT_color_buffer_float');
    const colorBufHalf = gl.getExtension('EXT_color_buffer_half_float');
    const hdrFormat = WebGLRenderer.probeColorFormat(gl, Boolean(colorBufFloat), Boolean(colorBufHalf));

    const catalogJson = await content.loadJson<{ assets: CatalogAssetJson[] }>('map-assets.json');
    const renderer = new WebGLRenderer(gl, visual, hdrFormat, catalogJson.assets);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    if (gl.isContextLost()) {
      throw new Error('WebGL2 셰이더 초기화 중 그래픽 컨텍스트가 유실되었습니다.');
    }

    if (visual.sky) {
      await renderer.loadSky(content, visual.sky);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (gl.isContextLost()) {
        throw new Error('환경맵 업로드 중 WebGL2 그래픽 컨텍스트가 유실되었습니다.');
      }
    }

    // Load minimap icons and mask
    for (const icon of visual.minimap.icons) {
      const nVerts = icon.vertices.length;
      const verts = new Float32Array(nVerts * VERTEX_STRIDE_FLOATS);
      for (let i = 0; i < nVerts; i++) {
        const b = i * VERTEX_STRIDE_FLOATS;
        verts[b] = icon.vertices[i].x;
        verts[b + 1] = icon.vertices[i].y;
        verts[b + 2] = 0;
        verts[b + 3] = icon.uv[i].x;
        verts[b + 4] = icon.uv[i].y;
        verts[b + 5] = 0;
        verts[b + 6] = 0;
        verts[b + 7] = -1;
        verts[b + 8] = 1;
        verts[b + 9] = 0;
        verts[b + 10] = 0;
        verts[b + 11] = 1;
      }
      const indices = new Uint32Array(icon.triangles);
      convertTriangles(indices);
      const geom: Geometry = {
        vertexCount: nVerts,
        vertices: verts,
        indices,
        submeshes: [{ first: 0, count: indices.length }],
        boundsMin: { x: -1, y: -1, z: -1 },
        boundsMax: { x: 1, y: 1, z: 1 },
      };
      const surf = renderer.defaultSurface();
      surf.kind = 5;
      surf.queue = 3000;
      surf.cull = 0;
      surf.blend = true;
      surf.depthWrite = false;
      const c = readColor(icon.color);
      surf.base = srgbToLinear4(c.x, c.y, c.z, c.w);
      surf.albedo = await renderer.loadTextureFile(content, icon.texture, icon.srgb, 'Bilinear', gl.CLAMP_TO_EDGE, gl.CLAMP_TO_EDGE);
      const iconMesh = new MeshBuffer(gl, geom);
      renderer.vramGeoBytes += iconMesh.byteSize;
      renderer.icons.push({
        source: icon,
        model: convertMatrix(icon.localToWorld),
        mesh: iconMesh,
        surface: surf,
      });
    }

    if (visual.minimap.maskTexture) {
      renderer.maskTexture = await renderer.loadTextureFile(
        content,
        visual.minimap.maskTexture,
        false,
        'Bilinear',
        gl.CLAMP_TO_EDGE,
        gl.CLAMP_TO_EDGE
      );
    }

    return renderer;
  }

  private defaultSurface(): Surface {
    const gl = this.gl;
    return {
      id: this.nextSurfaceId++,
      kind: 0,
      queue: 2000,
      cull: 2,
      blend: false,
      depthWrite: true,
      clip: false,
      receiveShadows: true,
      needsDepth: false,
      src: gl.SRC_ALPHA,
      dst: gl.ONE_MINUS_SRC_ALPHA,
      srcAlpha: gl.ONE,
      dstAlpha: gl.ONE_MINUS_SRC_ALPHA,
      blendEquation: gl.FUNC_ADD,
      albedo: null,
      normal: null,
      metal: null,
      emission: null,
      occlusion: null,
      base: { x: 1, y: 1, z: 1, w: 1 },
      second: { x: 1, y: 1, z: 1, w: 1 },
      fresnel: { x: 1, y: 1, z: 1, w: 1 },
      reflect: { x: 1, y: 1, z: 1, w: 1 },
      lightEmission: { x: 0, y: 0, z: 0, w: 0 },
      shallow: { x: 0, y: 0, z: 0, w: 0 },
      deep: { x: 0, y: 0, z: 0, w: 0 },
      uvScale: { x: 1, y: 1 },
      uvOffset: { x: 0, y: 0 },
      metallic: 0,
      smoothness: 0.5,
      normalStrength: 1,
      smoothnessFromAlpha: 0,
      cutoff: 0.5,
      fresnelPower: 1,
      reflectIntensity: 0,
      reflectionSmoothness: 0,
      reflectionScale: 1,
      textureBrightness: 0,
      colorBrightness: 0,
      occlusionStrength: 1,
      waveSpeed: 0,
      swellSpeed: 0,
      liquidDepth: 1,
      edgeDistortion: 0,
      displacement: 0,
      noiseScale: 1,
      liquidTiling: 1,
      liquidSpeed: 0,
    };
  }

  private async loadSky(content: ContentLoader, env: NonNullable<VisualSettingsJson['sky']>): Promise<void> {
    const gl = this.gl;
    const size = env.size;
    let buf = await content.loadBinary(env.file);
    if (buf.byteLength >= 4 && new DataView(buf).getUint32(0, true) === 0x315a474a) {
      buf = await gunzipBuffer(new Uint8Array(buf, 4));
    }
    const faceFloats = size * size * 4;
    const isHalf = env.file.toLowerCase().includes('rgba16f');
    let f32: Float32Array | null = null;
    let h16: Uint16Array | null = null;
    if (isHalf) {
      h16 = new Uint16Array(buf);
      if (h16.length < faceFloats * 6) return;
    } else {
      f32 = new Float32Array(buf);
      if (f32.length < faceFloats * 6) return;
    }

    const tex = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);

    const useHdrSky = this.hdrEnabled && !this.isIntegratedGpu;
    for (let face = 0; face < 6; face++) {
      const offset = face * faceFloats;
      if (h16) {
        if (useHdrSky) {
          gl.texImage2D(
            gl.TEXTURE_CUBE_MAP_POSITIVE_X + face,
            0,
            gl.RGBA16F,
            size,
            size,
            0,
            gl.RGBA,
            gl.HALF_FLOAT,
            h16.subarray(offset, offset + faceFloats)
          );
        } else {
          const u8 = new Uint8Array(faceFloats);
          for (let i = 0; i < faceFloats; i++) {
            u8[i] = clamp(Math.round(halfToFloat(h16[offset + i]) * 255), 0, 255);
          }
          gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, u8);
        }
      } else if (f32) {
        if (useHdrSky) {
          const half = new Uint16Array(faceFloats);
          for (let i = 0; i < faceFloats; i++) {
            half[i] = floatToHalf(f32[offset + i]);
          }
          gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, 0, gl.RGBA16F, size, size, 0, gl.RGBA, gl.HALF_FLOAT, half);
        } else {
          const u8 = new Uint8Array(faceFloats);
          for (let i = 0; i < faceFloats; i++) {
            u8[i] = clamp(Math.round(f32[offset + i] * 255), 0, 255);
          }
          gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, u8);
        }
      }
    }

    gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);

    this.skyTexture = tex;
    this.hasSky = true;
    this.vramTexBytes += size * size * 6 * (useHdrSky ? 8 : 4) * 1.333;
    const rawTint = readColor(env.tint);
    const tint = srgbToLinear3(rawTint.x, rawTint.y, rawTint.z);
    const midLinear = srgbToLinear3(0.5, 0.5, 0.5).x;
    const scale = env.exposure / midLinear;
    this.skyMultiplier = { x: tint.x * scale, y: tint.y * scale, z: tint.z * scale };
    const rad = (env.rotation * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    this.skyRotation = new Float32Array([c, 0, -s, 0, 1, 0, s, 0, c]);
  }

  async getMesh(content: ContentLoader, meshFile: string, dynamic = false): Promise<MeshBuffer> {
    if (!dynamic) {
      const cached = this.meshCache.get(meshFile);
      if (cached) return cached;
      const pending = this.meshPending.get(meshFile);
      if (pending) return pending;
    }
    const task = (async () => {
      const geom = await content.loadGeometry(meshFile);
      if (this.gl.isContextLost()) {
        throw new Error('WebGL2 컨텍스트가 유실되어 메쉬 VBO를 생성할 수 없습니다.');
      }
      const mb = new MeshBuffer(this.gl, geom, dynamic);
      this.uploadStats.gpuMeshesCreated++;
      this.vramGeoBytes += mb.byteSize;
      if (!dynamic) {
        this.meshCache.set(meshFile, mb);
      }
      return mb;
    })();
    if (!dynamic) {
      this.meshPending.set(meshFile, task);
      try {
        return await task;
      } finally {
        this.meshPending.delete(meshFile);
      }
    }
    return task;
  }

  private async loadTextureFile(
    content: ContentLoader,
    file: string,
    srgb: boolean,
    filter: string,
    wrapU: number,
    wrapV: number
  ): Promise<WebGLTexture | null> {
    if (!file) return null;
    const key = `${file}|${srgb ? 1 : 0}|${filter}|${wrapU}|${wrapV}`;
    const existing = this.texCache.get(key);
    if (existing) return existing;
    const pending = this.texPending.get(key);
    if (pending) return pending;

    const task = (async () => {
      const img = await content.loadImage(file);
      const gl = this.gl;
      if (gl.isContextLost()) return null;
      const tex = gl.createTexture();
      if (!tex) return null;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      const scaled = this.isIntegratedGpu
        ? downscaleImageIfNeeded(img, 512)
        : { source: img, width: img.naturalWidth || img.width || 0, height: img.naturalHeight || img.height || 0 };
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, scaled.source);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(
        gl.TEXTURE_2D,
        gl.TEXTURE_MIN_FILTER,
        filter === 'Point' ? gl.NEAREST_MIPMAP_NEAREST : filter === 'Trilinear' ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR_MIPMAP_NEAREST
      );
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter === 'Point' ? gl.NEAREST : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapU);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapV);
      if (gl.isContextLost()) return null;
      this.vramTexBytes += scaled.width * scaled.height * 4 * 1.333;
      this.uploadStats.gpuTexturesCreated++;
      this.texCache.set(key, tex);
      return tex;
    })();
    this.texPending.set(key, task);
    try {
      return await task;
    } finally {
      this.texPending.delete(key);
    }
  }

  async preloadUiTexture(content: ContentLoader, file: string): Promise<WebGLTexture | null> {
    if (!file) return null;
    const existing = this.uiTexCache.get(file);
    if (existing) return existing;
    const pending = this.uiTexPending.get(file);
    if (pending) return pending;

    const task = (async () => {
      const img = await content.loadImage(file);
      const gl = this.gl;
      if (gl.isContextLost()) return null;
      const tex = gl.createTexture();
      if (!tex) return null;
      const scaled = this.isIntegratedGpu
        ? downscaleImageIfNeeded(img, 1280)
        : { source: img, width: img.naturalWidth || img.width || 0, height: img.naturalHeight || img.height || 0 };
      const normalizedFile = file.replace(/^\/+/, '');
      const texSource: TexImageSource = MODAL_BACKDROP_STRIP_FILES.has(normalizedFile)
        ? stripBakedModalBackdrop(scaled.source)
        : scaled.source;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, texSource);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (gl.isContextLost()) return null;
      this.vramTexBytes += scaled.width * scaled.height * 4;
      this.uploadStats.gpuUiTexturesCreated++;
      this.uiTexCache.set(file, tex);
      return tex;
    })();
    this.uiTexPending.set(file, task);
    try {
      return await task;
    } finally {
      this.uiTexPending.delete(file);
    }
  }

  private async getCatalogTexture(content: ContentLoader, id: string, linear = false): Promise<WebGLTexture | null> {
    const asset = this.assetsById.get(id);
    if (!asset || asset.type !== 'Texture2D' || !asset.dataFile) return null;
    const desc = await content.loadJson<TextureDescriptorJson>(asset.dataFile);
    const file = asset.originalFile || desc.decodedFile || '';
    const gl = this.gl;
    return this.loadTextureFile(
      content,
      file,
      !linear && (desc.srgb ?? true),
      desc.filter ?? 'Bilinear',
      wrapMode(gl, desc.wrapU ?? 'Repeat'),
      wrapMode(gl, desc.wrapV ?? 'Repeat')
    );
  }

  async loadMaterialSurface(content: ContentLoader, item: MaterialDrawJson): Promise<Surface> {
    const id = item.id ?? '';
    const cacheKey = id || `fallback:${item.textureFile}:${item.color.r}:${item.color.g}:${item.color.b}:${item.color.a}`;
    const cached = this.surfaceCache.get(cacheKey);
    if (cached) return cached;
    const pending = this.surfacePending.get(cacheKey);
    if (pending) return pending;

    const task = this.buildMaterialSurface(content, item, id, cacheKey);
    this.surfacePending.set(cacheKey, task);
    try {
      return await task;
    } finally {
      this.surfacePending.delete(cacheKey);
    }
  }

  private async buildMaterialSurface(
    content: ContentLoader,
    item: MaterialDrawJson,
    id: string,
    cacheKey: string
  ): Promise<Surface> {
    const surf = this.defaultSurface();
    const gl = this.gl;
    const asset = id ? this.assetsById.get(id) : undefined;
    if (!asset || !asset.dataFile) {
      const c = readColor(item.color);
      surf.base = srgbToLinear4(c.x, c.y, c.z, c.w);
      surf.uvScale = readVec2(item.scale);
      surf.uvOffset = readVec2(item.offset);
      surf.albedo = await this.loadTextureFile(
        content,
        item.textureFile,
        item.srgb,
        item.filter,
        wrapMode(gl, item.wrapU),
        wrapMode(gl, item.wrapV)
      );
      if (!gl.isContextLost()) {
        this.uploadStats.gpuSurfacesCreated++;
        this.surfaceCache.set(cacheKey, surf);
      }
      return surf;
    }

    const material = await content.loadJson<MaterialJson>(asset.dataFile);
    const shaderAsset = material.shaderId ? this.assetsById.get(material.shaderId) : undefined;
    const shaderName = shaderAsset?.name ?? '';
    const props = new Map<string, MaterialJson['properties'][number]>();
    for (const p of material.properties) props.set(p.name, p);

    const vec4Val = (k: string, fb: Vec4): Vec4 => {
      const e = props.get(k);
      return e?.value ? { x: e.value.x, y: e.value.y, z: e.value.z, w: e.value.w } : fb;
    };
    const numVal = (k: string, fb: number): number => {
      const e = props.get(k);
      return e?.value ? e.value.x : fb;
    };
    const colorVal = (k: string, fb: Vec4): Vec4 => {
      const v = vec4Val(k, fb);
      return srgbToLinear4(v.x, v.y, v.z, v.w);
    };
    const texVal = (k: string, linear = false): Promise<WebGLTexture | null> => {
      const e = props.get(k);
      return e?.textureId ? this.getCatalogTexture(content, e.textureId, linear) : Promise.resolve(null);
    };
    const hasKw = (k: string): boolean => material.keywords.includes(k);

    const heart = shaderName.includes('Unlit_Heartbear');
    const enemy = shaderName.includes('Unlit_EnemyBear');
    const chocolate = shaderName.includes('ChocolateShaderGraph');
    const water = shaderName.includes('WaterShaderGraph');
    const litJelly = shaderName.includes('BearJellyShader');
    const unlit = shaderName.includes('Unlit') || shaderName.includes('TextMeshPro');

    surf.kind = heart ? 1 : enemy ? 2 : chocolate ? 3 : water ? 4 : unlit ? 5 : litJelly ? 6 : 0;
    surf.queue = material.renderQueue ?? 2000;
    surf.cull = Math.trunc(numVal('_Cull', numVal('_CullMode', 2)));
    surf.blend = surf.queue >= 2501 || numVal('_Surface', 0) > 0 || water;
    surf.depthWrite = numVal('_ZWrite', surf.blend ? 0 : 1) > 0;
    surf.clip = numVal('_AlphaClip', 0) > 0 || hasKw('_ALPHATEST_ON');
    surf.cutoff = numVal('_Cutoff', 0.5);
    surf.receiveShadows = numVal('_ReceiveShadows', 1) > 0 && !hasKw('_RECEIVE_SHADOWS_OFF');
    surf.needsDepth = water;
    surf.src = blendFactor(gl, Math.trunc(numVal('_SrcBlend', 5)), surf.src);
    surf.dst = blendFactor(gl, Math.trunc(numVal('_DstBlend', 10)), surf.dst);
    surf.srcAlpha = blendFactor(gl, Math.trunc(numVal('_SrcBlendAlpha', 1)), surf.srcAlpha);
    surf.dstAlpha = blendFactor(gl, Math.trunc(numVal('_DstBlendAlpha', 10)), surf.dstAlpha);
    const eqs = [gl.FUNC_ADD, gl.FUNC_SUBTRACT, gl.FUNC_REVERSE_SUBTRACT, gl.MIN, gl.MAX];
    surf.blendEquation = eqs[clamp(Math.trunc(numVal('_BlendOp', 0)), 0, 4)];

    const baseAlbedo = await texVal('_BaseMap');
    const albedoKey = baseAlbedo ? '_BaseMap' : '_MainTex';
    surf.albedo = baseAlbedo ?? (await texVal('_MainTex'));
    const albedoProp = props.get(albedoKey);
    if (albedoProp?.scale && albedoProp?.offset) {
      surf.uvScale = readVec2(albedoProp.scale);
      surf.uvOffset = readVec2(albedoProp.offset);
    }

    const [normal, metal, emission, occlusion] = await Promise.all([
      this.isIntegratedGpu ? Promise.resolve(null) : texVal(props.has('_NormalMap') ? '_NormalMap' : '_BumpMap', true),
      this.isIntegratedGpu ? Promise.resolve(null) : texVal(litJelly ? '_MaskMap' : '_MetallicGlossMap', true),
      texVal('_EmissionMap', false),
      this.isIntegratedGpu ? Promise.resolve(null) : texVal('_OcclusionMap', true),
    ]);
    surf.normal = normal;
    surf.metal = metal;
    surf.emission = emission;
    surf.occlusion = occlusion;

    const fallbackColor = vec4Val('_Color', { x: 1, y: 1, z: 1, w: 1 });
    surf.base = colorVal(heart ? '_BaseColor_01' : '_BaseColor', fallbackColor);
    surf.second = colorVal('_BaseColor_02', { x: 1, y: 1, z: 1, w: 1 });
    surf.fresnel = colorVal(enemy ? '_Fresnel_Color' : '_FresnelColor', { x: 1, y: 1, z: 1, w: 1 });
    surf.reflect = colorVal(enemy ? '_Color' : '_ReflectColor', { x: 1, y: 1, z: 1, w: 1 });
    surf.lightEmission = colorVal(litJelly ? '_Emission' : '_EmissionColor', { x: 0, y: 0, z: 0, w: 0 });
    surf.shallow = colorVal('_ShallowWaterColor', { x: 0, y: 0, z: 0, w: 0 });
    surf.deep = colorVal('_DeepWaterColor', { x: 0, y: 0, z: 0, w: 0 });
    surf.metallic = numVal('_Metallic', numVal('_Metalic', 0));
    surf.smoothness = numVal('_Smoothness', 0.5);
    surf.normalStrength = numVal('_Normal_Strength', numVal('_BumpScale', 1));
    surf.smoothnessFromAlpha = numVal('_SmoothnessTextureChannel', 0);
    surf.occlusionStrength = numVal('_OcclusionStrength', 1);
    surf.fresnelPower = numVal(enemy ? '_Fresnel' : '_FresnelPower', 1);
    surf.reflectIntensity = numVal('_ReflectIntensity', 0);
    surf.reflectionSmoothness = numVal('_ReflectionSmoothness', 0);
    surf.reflectionScale = numVal('_Scale', 1);
    surf.textureBrightness = numVal('_TextureBrightness', 0);
    surf.colorBrightness = numVal('_ColorBrightness', 0);
    surf.waveSpeed = numVal('_WaveSpeed', 0);
    surf.swellSpeed = numVal('_Swell_Speed', 0);
    surf.liquidDepth = numVal('_Depth', 1);
    surf.edgeDistortion = numVal('_Edge_Distortion', 0);
    surf.displacement = numVal('_Displacement', 0);
    surf.noiseScale = numVal('_Noise_Scale', 1);
    surf.liquidTiling = numVal('_Tiling', 1);
    surf.liquidSpeed = numVal('_Speed', 0);

    if (!gl.isContextLost()) {
      this.uploadStats.gpuSurfacesCreated++;
      this.surfaceCache.set(cacheKey, surf);
    }
    return surf;
  }

  async prepareMaterials(content: ContentLoader, drawSource: DrawSourceJson): Promise<Surface[]> {
    const out: Surface[] = [];
    for (const m of drawSource.materials) {
      out.push(await this.loadMaterialSurface(content, m));
    }
    return out;
  }

  resetCamera(): void {
    this.mapPosition = null;
    this.minimapDirty = true;
  }

  advanceMinimap(player: Vec3, seconds: number): void {
    const off = worldVector(this.map.offset);
    const dest: Vec3 = { x: player.x + off.x, y: player.y + off.y, z: player.z + off.z };
    if (!this.mapPosition) {
      this.mapPosition = this.map.initialPosition ? worldVector(this.map.initialPosition) : { ...dest };
    }
    const t = clamp(seconds * this.map.smooth, 0, 1);
    this.mapPosition = {
      x: mix(this.mapPosition.x, dest.x, t),
      y: mix(this.mapPosition.y, dest.y, t),
      z: mix(this.mapPosition.z, dest.z, t),
    };
  }

  private arrowTransform(frame: RenderFrame): Mat4 {
    const initial = convertRotation(readRotation(this.map.arrowRotation));
    let rotation = frame.rotation;
    if (this.map.arrowOnlyYaw) {
      const axis = quatRotateVec3(rotation, { x: 0, y: 0, z: -1 });
      const yaw = Math.atan2(-axis.x, -axis.z);
      const oldAxis = quatRotateVec3(initial, { x: 0, y: 0, z: -1 });
      const oldYaw = Math.atan2(-oldAxis.x, -oldAxis.z);
      rotation = quatMul(quatFromAxisAngle({ x: 0, y: 1, z: 0 }, yaw - oldYaw), initial);
    }
    const off = worldVector(this.map.arrowOffset);
    const orig = worldVector(this.map.arrowOrigin);
    const base = makeTransform(
      { x: frame.player.x + off.x, y: frame.player.y + off.y, z: frame.player.z + off.z },
      rotation,
      { x: 1, y: 1, z: 1 }
    );
    const invInit = mat4FromQuat(quatInvert(initial));
    const negOrig = mat4Translate({ x: -orig.x, y: -orig.y, z: -orig.z });
    return mat4Mul(base, mat4Mul(invInit, negOrig));
  }

  private makeCalls(
    items: RenderItem[],
    surfaceLookup: Map<DrawSourceJson, Surface[]>,
    frame: RenderFrame
  ): RenderCall[] {
    const calls: RenderCall[] = [];
    const arrow = this.arrowTransform(frame);
    for (const item of items) {
      const data = item.source;
      let model = item.model;
      if (this.arrowIds.has(data.id)) {
        model = mat4Mul(arrow, model);
      }
      const centerLocal = {
        x: (item.mesh.boundsMin.x + item.mesh.boundsMax.x) * 0.5,
        y: (item.mesh.boundsMin.y + item.mesh.boundsMax.y) * 0.5,
        z: (item.mesh.boundsMin.z + item.mesh.boundsMax.z) * 0.5,
      };
      const center = mat4TransformPoint(model, centerLocal);
      const sx = Math.hypot(model[0], model[1], model[2]);
      const sy = Math.hypot(model[4], model[5], model[6]);
      const sz = Math.hypot(model[8], model[9], model[10]);
      const maxScale = Math.max(sx, sy, sz);
      const halfDx = (item.mesh.boundsMax.x - item.mesh.boundsMin.x) * 0.5;
      const halfDy = (item.mesh.boundsMax.y - item.mesh.boundsMin.y) * 0.5;
      const halfDz = (item.mesh.boundsMax.z - item.mesh.boundsMin.z) * 0.5;
      const radius = Math.hypot(halfDx, halfDy, halfDz) * maxScale;
      const surfs = surfaceLookup.get(data) ?? [];
      const count = Math.min(item.mesh.submeshes.length, surfs.length);
      for (let slot = 0; slot < count; slot++) {
        calls.push({
          mesh: item.mesh,
          surface: surfs[slot],
          model,
          center,
          radius,
          slot,
          layer: data.layer,
          cast: data.castShadows,
          receive: data.receiveShadows,
          player: item.isPlayer,
          colorOverride: item.colorOverride,
          fresnelOverride: item.fresnelOverride,
          fresnelPowerOverride: item.fresnelPowerOverride,
        });
      }
    }
    for (const icon of this.icons) {
      let model = icon.model;
      if (this.arrowIds.has(icon.source.id)) {
        model = mat4Mul(arrow, model);
      }
      calls.push({
        mesh: icon.mesh,
        surface: icon.surface,
        model,
        center: { x: model[12], y: model[13], z: model[14] },
        radius: 1,
        slot: 0,
        layer: icon.source.layer,
        cast: false,
        receive: false,
        player: false,
      });
    }
    return calls;
  }

  private invalidateTexCache(): void {
    this.activeTexUnit = -1;
    this.boundTex2D.fill(null);
  }

  private bindTex(unit: number, target: number, tex: WebGLTexture | null): void {
    const gl = this.gl;
    if (target === gl.TEXTURE_2D && unit >= 0 && unit < this.boundTex2D.length) {
      if (this.boundTex2D[unit] === tex) return;
      if (this.activeTexUnit !== unit) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        this.activeTexUnit = unit;
      }
      gl.bindTexture(target, tex);
      this.boundTex2D[unit] = tex;
      return;
    }
    if (this.activeTexUnit !== unit) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      this.activeTexUnit = unit;
    }
    gl.bindTexture(target, tex);
  }

  private newPassState(): PassDrawState {
    return {
      lastSurface: null,
      lastReceiveShadows: null,
      lastFrontCw: null,
      lastCull: null,
      lastBlendKey: null,
      lastDepthMask: null,
    };
  }

  private setCameraUniforms(
    camera: CameraDesc,
    target: RenderTarget,
    frame: RenderFrame,
    depthOnly: boolean,
    activeShadowCount = this.shadowCount,
    skipShadows = false
  ): void {
    const prog = this.worldProg;
    const gl = this.gl;
    prog.use();
    const vp = mat4Mul(camera.projection, camera.view);
    prog.setMat4('viewProjection', vp);
    prog.setMat4('cameraView', camera.view);
    prog.setMat4('invProjection', mat4Invert(camera.projection));
    prog.setInt('shadowCount', activeShadowCount);
    prog.setVec4('shadowEnds', this.shadowEnds[0], this.shadowEnds[1], this.shadowEnds[2], this.shadowEnds[3]);
    prog.setVec4('shadowSlopeBias', this.shadowSlopeBias[0], this.shadowSlopeBias[1], this.shadowSlopeBias[2], this.shadowSlopeBias[3]);
    const names = ['lightViewProjection[0]', 'lightViewProjection[1]', 'lightViewProjection[2]', 'lightViewProjection[3]'];
    for (let c = 0; c < activeShadowCount; c++) {
      prog.setMat4(names[c], this.lightProjections[c]);
    }
    prog.setBool('shadowPass', depthOnly);
    prog.setVec3('cameraPosition', camera.position.x, camera.position.y, camera.position.z);
    prog.setVec3('cameraForward', camera.forward.x, camera.forward.y, camera.forward.z);
    prog.setBool('orthographicCamera', camera.orthographic);
    prog.setVec2('renderSize', target.width, target.height);
    prog.setFloat('sceneTime', frame.time);
    prog.setVec3('lightDirection', this.lightDirection.x, this.lightDirection.y, this.lightDirection.z);
    prog.setVec3('lightColor', this.lightColor.x, this.lightColor.y, this.lightColor.z);
    prog.setVec3('ambientSky', this.ambientSky.x, this.ambientSky.y, this.ambientSky.z);
    prog.setVec3('ambientGround', this.ambientGround.x, this.ambientGround.y, this.ambientGround.z);
    prog.setBool('hasAmbientProbe', this.hasAmbientProbe);
    prog.setFloat('reflectionIntensity', this.reflectionIntensity);
    if (this.hasAmbientProbe && !depthOnly) {
      const pNames = [
        'ambientProbe[0]',
        'ambientProbe[1]',
        'ambientProbe[2]',
        'ambientProbe[3]',
        'ambientProbe[4]',
        'ambientProbe[5]',
        'ambientProbe[6]',
      ];
      for (let i = 0; i < 7; i++) {
        const p = this.probe[i];
        prog.setVec4(pNames[i], p.x, p.y, p.z, p.w);
      }
    }
    prog.setBool('hasSky', this.hasSky);
    prog.setMat3('skyRotation', this.skyRotation);
    prog.setVec3('skyMultiplier', this.skyMultiplier.x, this.skyMultiplier.y, this.skyMultiplier.z);
    prog.setBool('softShadows', this.settings.softShadows && !this.isIntegratedGpu);
    prog.setFloat('shadowStrength', skipShadows ? 0 : this.settings.shadowStrength);
    prog.setFloat('shadowDistance', this.settings.shadowDistance);
    const dropList = depthOnly ? undefined : frame.dropShadows;
    const dropDirs = depthOnly ? undefined : frame.dropShadowDirs;
    const dropCount = dropList ? Math.min(this.isIntegratedGpu ? 16 : 40, dropList.length) : 0;
    prog.setInt('dropShadowCount', dropCount);
    for (let i = 0; i < dropCount; i++) {
      const ds = dropList![i];
      prog.setVec4(`dropShadows[${i}]`, ds.x, ds.y, ds.z, ds.w);
      const dir = dropDirs?.[i];
      prog.setVec2(`dropShadowDirs[${i}]`, dir ? dir.x : 1, dir ? dir.y : 0);
    }
    prog.setInt('albedoMap', 0);
    prog.setInt('normalMap', 1);
    prog.setInt('metalMap', 2);
    prog.setInt('emissionMap', 3);
    prog.setInt('shadowMap', 4);
    prog.setInt('cameraDepth', 5);
    prog.setInt('skyMap', 6);
    prog.setInt('occlusionMap', 7);

    this.bindTex(4, gl.TEXTURE_2D, depthOnly ? this.whiteFallbackTex : this.shadowTarget.depth);
    this.bindTex(5, gl.TEXTURE_2D, depthOnly ? this.whiteFallbackTex : target.copiedDepth);
    if (this.hasSky && this.skyTexture) {
      this.bindTex(6, gl.TEXTURE_CUBE_MAP, this.skyTexture);
    }
  }

  private drawCall(
    call: RenderCall,
    frame: RenderFrame,
    depthOnly: boolean,
    skipShadows = false,
    state?: PassDrawState
  ): number {
    const gl = this.gl;
    const prog = this.worldProg;
    const s = call.surface;
    const reversed = reversesWinding(call.model);
    if (!state || state.lastFrontCw !== reversed) {
      gl.frontFace(reversed ? gl.CW : gl.CCW);
      if (state) state.lastFrontCw = reversed;
    }
    if (!state || state.lastCull !== s.cull) {
      if (s.cull === 0) {
        gl.disable(gl.CULL_FACE);
      } else {
        gl.enable(gl.CULL_FACE);
        gl.cullFace(s.cull === 1 ? gl.FRONT : gl.BACK);
      }
      if (state) state.lastCull = s.cull;
    }
    const wantBlend = s.blend && !depthOnly;
    const blendKey = wantBlend ? `${s.blendEquation}:${s.src}:${s.dst}:${s.srcAlpha}:${s.dstAlpha}` : 'off';
    if (!state || state.lastBlendKey !== blendKey) {
      if (wantBlend) {
        gl.enable(gl.BLEND);
        gl.blendEquation(s.blendEquation);
        gl.blendFuncSeparate(s.src, s.dst, s.srcAlpha, s.dstAlpha);
      } else {
        gl.disable(gl.BLEND);
      }
      if (state) state.lastBlendKey = blendKey;
    }
    const wantDepthMask = depthOnly || s.depthWrite;
    if (!state || state.lastDepthMask !== wantDepthMask) {
      gl.depthMask(wantDepthMask);
      if (state) state.lastDepthMask = wantDepthMask;
    }

    prog.setMat4('model', call.model);
    prog.setMat3('normalMatrix', mat3InverseTransposeInto(call.model, this.scratchNormalMat3));
    prog.setFloat('handedness', reversed ? -1 : 1);

    const isDynamicBear = (call.player || call.colorOverride !== undefined) && s.kind === 1;
    const hasFresnelOverride = call.fresnelOverride !== undefined;
    const sameMaterial = Boolean(state && !depthOnly && !isDynamicBear && !hasFresnelOverride && state.lastSurface === s);

    if (!sameMaterial) {
      prog.setInt('surfaceKind', s.kind);
      prog.setFloat('displacement', s.displacement);
      prog.setFloat('swellSpeed', s.swellSpeed);
      prog.setBool('hasAlbedo', s.albedo !== null);
      prog.setBool('alphaClip', s.clip);
      prog.setFloat('cutoff', s.cutoff);
      prog.setVec2('uvScale', s.uvScale.x, s.uvScale.y);
      prog.setVec2('uvOffset', s.uvOffset.x, s.uvOffset.y);

      let base = s.base;
      let second = s.second;
      if (isDynamicBear) {
        const col = call.colorOverride ?? frame.playerColor;
        const lin = srgbToLinear3(col.x, col.y, col.z);
        base = { x: lin.x, y: lin.y, z: lin.z, w: 1 };
        const mixR = mix(col.x, 1, this.playerLightness);
        const mixG = mix(col.y, 1, this.playerLightness);
        const mixB = mix(col.z, 1, this.playerLightness);
        const secLin = srgbToLinear3(mixR, mixG, mixB);
        second = { x: secLin.x, y: secLin.y, z: secLin.z, w: 1 };
      }
      prog.setVec4('baseColor', base.x, base.y, base.z, base.w);
      this.bindTex(0, gl.TEXTURE_2D, s.albedo ?? this.whiteFallbackTex);

      if (!depthOnly) {
        prog.setVec4('secondColor', second.x, second.y, second.z, second.w);
        let fres = isDynamicBear ? base : s.fresnel;
        if (call.fresnelOverride) {
          const fLin = srgbToLinear3(call.fresnelOverride.x, call.fresnelOverride.y, call.fresnelOverride.z);
          fres = { x: fLin.x, y: fLin.y, z: fLin.z, w: 1 };
        }
        prog.setVec4('fresnelColor', fres.x, fres.y, fres.z, fres.w);
        prog.setVec4('reflectColor', s.reflect.x, s.reflect.y, s.reflect.z, s.reflect.w);
        prog.setVec4('emissionColor', s.lightEmission.x, s.lightEmission.y, s.lightEmission.z, s.lightEmission.w);
        prog.setVec4('shallowColor', s.shallow.x, s.shallow.y, s.shallow.z, s.shallow.w);
        prog.setVec4('deepColor', s.deep.x, s.deep.y, s.deep.z, s.deep.w);
        prog.setBool('transparentSurface', s.blend);
        prog.setFloat('metallic', s.metallic);
        prog.setFloat('smoothness', s.smoothness);
        prog.setFloat('normalStrength', s.normalStrength);
        prog.setFloat('specSmoothnessFromAlpha', s.smoothnessFromAlpha);
        prog.setFloat('fresnelPower', call.fresnelPowerOverride ?? s.fresnelPower);
        prog.setFloat('reflectIntensity', s.reflectIntensity);
        prog.setFloat('reflectionSmoothness', s.reflectionSmoothness);
        prog.setFloat('reflectionScale', s.reflectionScale);
        prog.setFloat('textureBrightness', s.textureBrightness);
        prog.setFloat('colorBrightness', s.colorBrightness);
        prog.setFloat('waveSpeed', s.waveSpeed);
        prog.setFloat('liquidDepth', s.liquidDepth);
        prog.setFloat('edgeDistortion', s.edgeDistortion);
        prog.setFloat('noiseScale', s.noiseScale);
        prog.setFloat('liquidTiling', s.liquidTiling);
        prog.setFloat('liquidSpeed', s.liquidSpeed);
        prog.setFloat('occlusionStrength', s.occlusionStrength);
        prog.setBool('hasNormal', s.normal !== null);
        prog.setBool('hasMetal', s.metal !== null);
        prog.setBool('hasEmission', s.emission !== null);
        prog.setBool('hasOcclusion', s.occlusion !== null);
        this.bindTex(1, gl.TEXTURE_2D, s.normal ?? this.whiteFallbackTex);
        this.bindTex(2, gl.TEXTURE_2D, s.metal ?? this.whiteFallbackTex);
        this.bindTex(3, gl.TEXTURE_2D, s.emission ?? this.whiteFallbackTex);
        this.bindTex(7, gl.TEXTURE_2D, s.occlusion ?? this.whiteFallbackTex);
      }

      if (state) {
        state.lastSurface = isDynamicBear || hasFresnelOverride ? null : s;
      }
    }

    if (!depthOnly) {
      const wantReceive = !skipShadows && call.receive && s.receiveShadows;
      if (!state || state.lastReceiveShadows !== wantReceive) {
        prog.setBool('receiveShadows', wantReceive);
        if (state) state.lastReceiveShadows = wantReceive;
      }
    }

    return call.mesh.draw(call.slot);
  }

  private renderShadows(calls: RenderCall[], camera: CameraDesc, frame: RenderFrame): { shadowCalls: number; activeShadowCount: number } {
    const gl = this.gl;
    const distance = this.settings.shadowDistance;
    const up: Vec3 = Math.abs(this.lightDirection.y) > 0.95 ? { x: 0, y: 0, z: 1 } : { x: 0, y: 1, z: 0 };
    const invProj = mat4Invert(camera.projection);
    const nearCorner = mat4TransformVec4(invProj, { x: 1, y: 1, z: -1, w: 1 });
    const farCorner = mat4TransformVec4(invProj, { x: 1, y: 1, z: 1, w: 1 });
    const nearDistance = -nearCorner.z / nearCorner.w;
    const farDistance = Math.min(distance, -farCorner.z / farCorner.w);

    const activeShadowCount = camera.orthographic || this.isIntegratedGpu ? 1 : this.shadowCount;
    if (camera.orthographic) {
      this.shadowEnds[0] = distance;
      this.shadowEnds[1] = distance;
      this.shadowEnds[2] = distance;
      this.shadowEnds[3] = distance;
    } else {
      for (let i = 0; i < 4; i++) {
        this.shadowEnds[i] = nearDistance + this.splitRatios[i] * (farDistance - nearDistance);
      }
    }

    const tile = activeShadowCount > 1 ? Math.floor(this.shadowTarget.width / 2) : this.shadowTarget.width;
    this.shadowTarget.bind();
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1, 1);
    gl.clear(gl.DEPTH_BUFFER_BIT);

    let shadowCalls = 0;
    const lightSpace = mat4LookAt(
      { x: 0, y: 0, z: 0 },
      { x: -this.lightDirection.x, y: -this.lightDirection.y, z: -this.lightDirection.z },
      up
    );
    const invLightSpace = mat4Invert(lightSpace);

    for (let index = 0; index < activeShadowCount; index++) {
      let center: Vec3;
      let extent: number;
      if (camera.orthographic) {
        const cx = Math.abs(nearCorner.x / nearCorner.w);
        const cy = Math.abs(nearCorner.y / nearCorner.w);
        center = frame.player;
        const minExtent = this.isIntegratedGpu ? 22 : 32;
        extent = Math.ceil(clamp(Math.hypot(cx, cy) * 1.12, minExtent, 72) * 16) / 16;
      } else {
        const start = index === 0 ? nearDistance : this.shadowEnds[index - 1];
        const end = this.shadowEnds[index];
        const halfSpan = (start + end) * 0.5;
        center = {
          x: camera.position.x + camera.forward.x * halfSpan,
          y: camera.position.y + camera.forward.y * halfSpan,
          z: camera.position.z + camera.forward.z * halfSpan,
        };
        const s = end / nearDistance;
        const cx = (nearCorner.x / nearCorner.w) * s;
        const cy = (nearCorner.y / nearCorner.w) * s;
        const halfDepth = (end - start) * 0.5;
        extent = Math.ceil(Math.hypot(cx, cy, halfDepth) * 16) / 16;
      }
      const texel = (extent * 2) / tile;
      const snapped = mat4TransformVec4(lightSpace, { x: center.x, y: center.y, z: center.z, w: 1 });
      snapped.x = Math.round(snapped.x / texel) * texel;
      snapped.y = Math.round(snapped.y / texel) * texel;
      const target = mat4TransformPoint(invLightSpace, snapped);
      const zSpan = extent * 2 + distance;
      const eye: Vec3 = {
        x: target.x + this.lightDirection.x * (extent + distance),
        y: target.y + this.lightDirection.y * (extent + distance),
        z: target.z + this.lightDirection.z * (extent + distance),
      };
      const view = mat4LookAt(eye, target, up);
      const projection = mat4Ortho(-extent, extent, -extent, extent, 0, zSpan);
      const lp = mat4Mul(projection, view);
      this.lightProjections[index] = lp;
      this.shadowSlopeBias[index] = texel / zSpan;

      gl.viewport(tile * (index % 2), tile * Math.floor(index / 2), tile, tile);
      const shadowDepthBias = this.settings.shadowBias * texel;
      const shadowNormalBias = this.settings.shadowNormalBias * texel;
      const distantTinySkip = camera.orthographic && extent > 48;
      const distantDistSq = (extent * 0.75) * (extent * 0.75);

      const opaqueCasters: RenderCall[] = [];
      const specialCasters: RenderCall[] = [];
      for (const call of calls) {
        if (
          !call.cast ||
          (camera.mask & (1 << call.layer)) === 0 ||
          (call.surface.blend && !call.surface.clip && !call.surface.needsDepth)
        ) {
          continue;
        }
        if (distantTinySkip && call.radius < 1.25 && !call.player) {
          const dx = call.center.x - frame.player.x;
          const dy = call.center.y - frame.player.y;
          const dz = call.center.z - frame.player.z;
          if (dx * dx + dy * dy + dz * dz > distantDistSq) continue;
        }
        if (!visibleInFrustum(call.mesh, mat4Mul(lp, call.model), 0.1)) continue;
        if (call.surface.clip || call.surface.kind === 4) {
          specialCasters.push(call);
        } else {
          opaqueCasters.push(call);
        }
      }

      if (opaqueCasters.length > 0) {
        const sp = this.shadowProg;
        sp.use();
        gl.disable(gl.BLEND);
        gl.depthMask(true);
        sp.setMat4('viewProjection', lp);
        sp.setVec3('lightDirection', this.lightDirection.x, this.lightDirection.y, this.lightDirection.z);
        sp.setFloat('casterDepthBias', shadowDepthBias);
        sp.setFloat('casterNormalBias', shadowNormalBias);
        let lastFrontCw: boolean | null = null;
        let lastCull: number | null = null;
        for (const call of opaqueCasters) {
          const reversed = reversesWinding(call.model);
          if (lastFrontCw !== reversed) {
            gl.frontFace(reversed ? gl.CW : gl.CCW);
            lastFrontCw = reversed;
          }
          const cull = call.surface.cull;
          if (lastCull !== cull) {
            if (cull === 0) {
              gl.disable(gl.CULL_FACE);
            } else {
              gl.enable(gl.CULL_FACE);
              gl.cullFace(cull === 1 ? gl.FRONT : gl.BACK);
            }
            lastCull = cull;
          }
          sp.setMat4('model', call.model);
          sp.setMat3('normalMatrix', mat3InverseTransposeInto(call.model, this.scratchNormalMat3));
          call.mesh.draw(call.slot);
          shadowCalls++;
        }
      }

      if (specialCasters.length > 0) {
        const shadowCam: CameraDesc = {
          view,
          projection,
          position: eye,
          forward: { x: -this.lightDirection.x, y: -this.lightDirection.y, z: -this.lightDirection.z },
          clear: { x: 0, y: 0, z: 0, w: 1 },
          mask: camera.mask,
          clearFlags: 0,
          fov: camera.fov,
          orthographic: true,
        };
        this.setCameraUniforms(shadowCam, this.shadowTarget, frame, true, activeShadowCount, false);
        this.worldProg.setFloat('casterDepthBias', shadowDepthBias);
        this.worldProg.setFloat('casterNormalBias', shadowNormalBias);
        const specialState = this.newPassState();
        for (const call of specialCasters) {
          this.drawCall(call, frame, true, false, specialState);
          shadowCalls++;
        }
      }
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);
    return { shadowCalls, activeShadowCount };
  }

  private renderCamera(
    target: RenderTarget,
    camera: CameraDesc,
    calls: RenderCall[],
    frame: RenderFrame,
    activeShadowCount: number,
    skipShadows = false
  ): { draws: number; tris: number; eligible: number; culled: number } {
    const gl = this.gl;
    target.bind();
    gl.depthMask(true);
    gl.clearDepth(1.0);
    gl.clearColor(camera.clear.x, camera.clear.y, camera.clear.z, camera.clear.w);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const matrix = mat4Mul(camera.projection, camera.view);
    const hasSkyPass = camera.clearFlags === 1 && this.hasSky && this.skyTexture !== null;
    const drawSkyIfNeeded = () => {
      if (!hasSkyPass || !this.skyTexture) return;
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
      this.skyProg.use();
      this.skyProg.setInt('skyMap', 6);
      this.skyProg.setMat4('invView', mat4Invert(camera.view));
      this.skyProg.setVec3('multiplier', this.skyMultiplier.x, this.skyMultiplier.y, this.skyMultiplier.z);
      this.skyProg.setMat3('skyRotation', this.skyRotation);
      const tangent = Math.tan(((camera.fov * Math.PI) / 180) * 0.5);
      this.skyProg.setVec2('skyFov', (tangent * target.width) / target.height, tangent);
      this.bindTex(6, gl.TEXTURE_CUBE_MAP, this.skyTexture);
      gl.bindVertexArray(this.emptyVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.depthMask(true);
    };

    const visible: RenderCall[] = [];
    let eligible = 0;
    for (const call of calls) {
      if ((camera.mask & (1 << call.layer)) === 0) continue;
      eligible++;
      if (visibleInFrustum(call.mesh, mat4Mul(matrix, call.model), Math.abs(call.surface.displacement))) {
        visible.push(call);
      }
    }

    const passOf = (s: Surface): number => (s.blend ? 2 : s.needsDepth ? 1 : 0);
    const distOf = (c: RenderCall): number => {
      const dx = c.center.x - camera.position.x;
      const dy = c.center.y - camera.position.y;
      const dz = c.center.z - camera.position.z;
      return camera.orthographic
        ? dx * camera.forward.x + dy * camera.forward.y + dz * camera.forward.z
        : dx * dx + dy * dy + dz * dz;
    };

    visible.sort((first, second) => {
      const a = first.surface;
      const b = second.surface;
      const pa = passOf(a);
      const pb = passOf(b);
      if (pa !== pb) return pa - pb;
      if (a.queue !== b.queue) return a.queue - b.queue;
      if (a.blend) return distOf(second) - distOf(first);
      if (a.id !== b.id) return a.id - b.id;
      return distOf(first) - distOf(second);
    });

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    this.invalidateTexCache();
    this.setCameraUniforms(camera, target, frame, false, activeShadowCount, skipShadows);

    const passState = this.newPassState();
    let depthCopied = false;
    let skyDrawn = false;
    let tris = 0;
    for (const call of visible) {
      const pass = passOf(call.surface);
      if (pass > 0 && !skyDrawn && hasSkyPass) {
        drawSkyIfNeeded();
        skyDrawn = true;
        this.invalidateTexCache();
        this.setCameraUniforms(camera, target, frame, false, activeShadowCount, skipShadows);
        passState.lastSurface = null;
        passState.lastReceiveShadows = null;
        passState.lastFrontCw = null;
        passState.lastCull = 0;
        passState.lastBlendKey = 'off';
        passState.lastDepthMask = true;
      }
      if (call.surface.needsDepth && !depthCopied && !this.isIntegratedGpu) {
        target.copyDepth();
        depthCopied = true;
      }
      tris += this.drawCall(call, frame, false, skipShadows, passState);
    }
    if (!skyDrawn && hasSkyPass) {
      drawSkyIfNeeded();
    }
    gl.depthMask(true);
    return { draws: visible.length, tris, eligible, culled: eligible - visible.length };
  }

  private renderBloom(): WebGLTexture | null {
    const gl = this.gl;
    const maxIter = this.isIntegratedGpu ? 2 : this.pyramid.length;
    const count = clamp(this.post.bloomIterations ?? 0, 0, Math.min(this.pyramid.length, maxIter));
    if (count === 0 || (this.post.bloomIntensity ?? 0) === 0) return null;

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    this.invalidateTexCache();
    this.bloomProg.use();
    this.bloomProg.setInt('sourceImage', 0);
    this.bloomProg.setInt('distantImage', 1);
    this.bloomProg.setFloat('threshold', this.post.bloomThreshold ?? 1);
    this.bloomProg.setFloat('scatter', this.post.bloomScatter ?? 0.5);

    let width = this.mainTarget.width;
    let height = this.mainTarget.height;
    let input: WebGLTexture = this.mainTarget.color;

    gl.bindVertexArray(this.emptyVao);
    for (let level = 0; level < count; level++) {
      const target = this.pyramid[level].down;
      target.bind(Math.max(Math.floor(width / 2), 1), Math.max(Math.floor(height / 2), 1));
      this.bloomProg.setVec2('pixel', 1 / width, 1 / height);
      this.bloomProg.setInt('mode', level === 0 ? 0 : 1);
      this.bindTex(0, gl.TEXTURE_2D, input);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      input = target.color;
      width = target.width;
      height = target.height;
    }

    for (let level = count - 2; level >= 0; level--) {
      const source = this.pyramid[level].down;
      const target = this.pyramid[level].up;
      target.bind(source.width, source.height);
      this.bloomProg.setVec2('pixel', 1 / source.width, 1 / source.height);
      this.bloomProg.setInt('mode', 2);
      this.bindTex(0, gl.TEXTURE_2D, source.color);
      this.bindTex(1, gl.TEXTURE_2D, input);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      input = target.color;
    }

    return input;
  }

  private composite(
    source: RenderTarget,
    width: number,
    height: number,
    showMap: boolean,
    previewLens: boolean,
    applyPost: boolean,
    glow: WebGLTexture | null
  ): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    this.invalidateTexCache();

    const prog = this.composeProg;
    prog.use();
    prog.setInt('mainPass', 0);
    prog.setInt('minimap', 1);
    prog.setInt('minimapMask', 2);
    prog.setInt('bloomImage', 3);
    prog.setBool('encodeSrgb', true);

    this.bindTex(0, gl.TEXTURE_2D, source.color);
    this.bindTex(1, gl.TEXTURE_2D, this.minimapTarget.color);

    const lens = this.settings.lens;
    const intensity = previewLens ? -45 : lens.intensity * 100;
    const lensEnabled = applyPost && (previewLens || lens.enabled) && Math.abs(intensity) > 0;
    prog.setBool('lensEnabled', lensEnabled);
    if (lensEnabled) {
      const theta = (Math.min(160, 1.6 * Math.max(Math.abs(intensity), 1)) * Math.PI) / 180;
      const ax = Math.max(lens.axis.x, 0.0001);
      const ay = Math.max(lens.axis.y, 0.0001);
      prog.setVec4('lensOne', lens.center.x * 2 - 1, lens.center.y * 2 - 1, ax, ay);
      prog.setVec4(
        'lensTwo',
        intensity >= 0 ? theta : 1 / theta,
        2 * Math.tan(theta * 0.5),
        1 / Math.max(0.001, lens.scale),
        intensity
      );
    }

    prog.setBool('neutralTone', applyPost && this.hdrEnabled && this.post.tonemapping === 'Neutral');
    prog.setFloat('bloomIntensity', glow ? (this.post.bloomIntensity ?? 0) : 0);
    this.bindTex(3, gl.TEXTURE_2D, glow ?? this.whiteFallbackTex);

    const vignette = applyPost ? (this.post.vignetteIntensity ?? 0) : 0;
    prog.setBool('hasVignette', vignette > 0);
    if (vignette > 0) {
      const vc = this.post.vignetteCenter ?? { x: 0.5, y: 0.5 };
      const roundness = this.post.vignetteRounded ? width / height : 1;
      prog.setVec4('vignetteParams', vc.x, vc.y, vignette * 3, (this.post.vignetteSmoothness ?? 0.2) * 5);
      const rawVc = this.post.vignetteColor ? readColor(this.post.vignetteColor) : { x: 0, y: 0, z: 0, w: 1 };
      const linVc = srgbToLinear3(rawVc.x, rawVc.y, rawVc.z);
      prog.setVec4('vignetteColor', linVc.x, linVc.y, linVc.z, roundness);
    }

    prog.setBool('showMap', showMap);
    if (showMap) {
      const rx = width / this.map.canvasSize.x;
      const ry = height / this.map.canvasSize.y;
      const dpi = Math.pow(2, mix(Math.log2(rx), Math.log2(ry), this.map.match));
      const dimX = this.map.dimensions.x * dpi;
      const dimY = this.map.dimensions.y * dpi;
      const centerX = width * this.map.anchor.x + this.map.position.x * dpi + dimX * (0.5 - this.map.pivot.x);
      const centerY = height * this.map.anchor.y + this.map.position.y * dpi + dimY * (0.5 - this.map.pivot.y);
      const angle = ((this.map.uiRotation ?? 0) * Math.PI) / 180;
      const contentX = this.map.contentDimensions ? this.map.contentDimensions.x * dpi : dimX;
      const contentY = this.map.contentDimensions ? this.map.contentDimensions.y * dpi : dimY;
      const ccX = this.map.contentCenter ? this.map.contentCenter.x * dpi : 0;
      const ccY = this.map.contentCenter ? this.map.contentCenter.y * dpi : 0;
      const uv = this.map.uvRect;
      prog.setVec2('screenSize', width, height);
      prog.setVec2('mapRotation', Math.cos(angle), Math.sin(angle));
      prog.setVec4('mapPixels', centerX, centerY, dimX, dimY);
      prog.setVec4('mapContent', ccX, ccY, contentX, contentY);
      prog.setVec4('mapUv', uv.x, uv.y, uv.width, uv.height);
      prog.setBool('useMask', this.map.useMask);
      prog.setBool('hasMaskTexture', this.maskTexture !== null);
      if (this.maskTexture && this.map.maskUv) {
        const mv = this.map.maskUv;
        prog.setVec4('maskUv', mv.x, mv.y, mv.z, mv.w);
        this.bindTex(2, gl.TEXTURE_2D, this.maskTexture);
      } else {
        this.bindTex(2, gl.TEXTURE_2D, this.whiteFallbackTex);
      }
    }

    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  renderWorld(
    items: RenderItem[],
    surfaceLookup: Map<DrawSourceJson, Surface[]>,
    frame: RenderFrame,
    width: number,
    height: number,
    renderWidth = width,
    renderHeight = height
  ): void {
    if (this.gl.isContextLost()) return;
    this.invalidateTexCache();
    const targetW = Math.max(1, Math.min(width, Math.floor(renderWidth)));
    const targetH = Math.max(1, Math.min(height, Math.floor(renderHeight)));
    this.mainTarget.resize(targetW, targetH, true);
    this.advanceMinimap(frame.player, frame.delta);

    const mapPos = this.mapPosition!;
    const miniRot = convertRotation(readRotation(this.map.rotation));
    const miniView = mat4Invert(makeTransform(mapPos, miniRot, { x: 1, y: 1, z: 1 }));
    const mapAspect = this.minimapTarget.width / this.minimapTarget.height;
    const mapNear = this.map.near;
    const mapFar = this.map.far;
    const mapSize = this.map.size;
    const miniProj = this.map.orthographic
      ? mat4Ortho(-mapSize * mapAspect, mapSize * mapAspect, -mapSize, mapSize, mapNear, mapFar)
      : mat4Perspective((this.map.fov * Math.PI) / 180, mapAspect, mapNear, mapFar);
    const mcRaw = readColor(this.map.clear);
    const mcLin = srgbToLinear4(mcRaw.x, mcRaw.y, mcRaw.z, mcRaw.w);
    const miniCam: CameraDesc = {
      view: miniView,
      projection: miniProj,
      position: mapPos,
      forward: quatRotateVec3(miniRot, { x: 0, y: 0, z: -1 }),
      clear: mcLin,
      mask: this.map.mask,
      clearFlags: this.map.clearFlags,
      fov: this.map.fov,
      orthographic: this.map.orthographic,
    };

    const invMainView = mat4Invert(frame.view);
    const mainFwd = vec3Normalize({ x: -invMainView[8], y: -invMainView[9], z: -invMainView[10] });
    const ccRaw = readColor(this.settings.clearColor);
    const ccLin = srgbToLinear4(ccRaw.x, ccRaw.y, ccRaw.z, ccRaw.w);
    const mainCam: CameraDesc = {
      view: frame.view,
      projection: frame.projection,
      position: frame.camera,
      forward: vec3LenSq(mainFwd) > 1e-8 ? mainFwd : { x: 0, y: 0, z: -1 },
      clear: ccLin,
      mask: this.settings.cameraMask,
      clearFlags: this.settings.clearFlags,
      fov: this.settings.perspectiveFov,
      orthographic: frame.orthographic,
    };

    const calls = this.makeCalls(items, surfaceLookup, frame);
    const { shadowCalls, activeShadowCount } = this.debugFlags.shadowsEnabled
      ? this.renderShadows(calls, mainCam, frame)
      : { shadowCalls: 0, activeShadowCount: 0 };
    const rMain = this.renderCamera(
      this.mainTarget,
      mainCam,
      calls,
      frame,
      activeShadowCount,
      !this.debugFlags.shadowsEnabled
    );
    let rMini = { draws: 0, tris: 0, eligible: 0, culled: 0 };
    if (this.debugFlags.minimapEnabled && !frame.hideMinimap) {
      const shouldRedrawMinimap = this.minimapDirty || this.minimapFrameCounter % 3 === 0;
      this.minimapFrameCounter++;
      if (shouldRedrawMinimap) {
        rMini = this.renderCamera(this.minimapTarget, miniCam, calls, frame, 1, true);
        this.minimapDirty = false;
      }
    }
    const glow = this.debugFlags.bloomEnabled ? this.renderBloom() : null;
    this.composite(
      this.mainTarget,
      width,
      height,
      !frame.hideMinimap && this.debugFlags.minimapEnabled,
      frame.previewLens,
      true,
      glow
    );

    const mb = 1024 * 1024;
    this.lastStats = {
      drawCalls: rMain.draws,
      shadowCalls,
      minimapCalls: rMini.draws,
      culledCalls: rMain.culled,
      totalCalls: rMain.eligible,
      triangles: rMain.tris + rMini.tris,
      hdrEnabled: this.hdrEnabled,
      hdrFormat: this.hdrFormat,
      renderWidth: targetW,
      renderHeight: targetH,
      vramTexMB: this.vramTexBytes / mb,
      vramRtMB: this.estimateRtBytes() / mb,
      vramGeoMB: this.vramGeoBytes / mb,
      gpuTimeMs: this.lastGpuTimeMs,
      gpuTimerSupported: Boolean(this.gpuTimerExt),
      rendererName: this.rendererName,
    };
  }

  clearScreen(width: number, height: number): void {
    const gl = this.gl;
    if (gl.isContextLost()) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const mb = 1024 * 1024;
    this.lastStats = {
      drawCalls: 0,
      shadowCalls: 0,
      minimapCalls: 0,
      culledCalls: 0,
      totalCalls: 0,
      triangles: 0,
      hdrEnabled: this.hdrEnabled,
      hdrFormat: this.hdrFormat,
      renderWidth: width,
      renderHeight: height,
      vramTexMB: this.vramTexBytes / mb,
      vramRtMB: this.estimateRtBytes() / mb,
      vramGeoMB: this.vramGeoBytes / mb,
      gpuTimeMs: this.lastGpuTimeMs,
      gpuTimerSupported: Boolean(this.gpuTimerExt),
      rendererName: this.rendererName,
    };
  }

  drawSprites(
    sprites: SpriteQuad[],
    canvasScale: Vec2,
    width: number,
    height: number,
    clipToFit = true
  ): void {
    const gl = this.gl;
    if (gl.isContextLost()) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    this.invalidateTexCache();

    if (clipToFit) {
      const fit = canvasViewportFit(width, height);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(
        Math.max(0, Math.floor(fit.origin.x)),
        Math.max(0, Math.floor(fit.origin.y)),
        Math.max(1, Math.ceil(fit.size.x)),
        Math.max(1, Math.ceil(fit.size.y))
      );
    } else {
      gl.disable(gl.SCISSOR_TEST);
    }

    const scaleMat = mat4Scale({ x: canvasScale.x, y: canvasScale.y, z: 1 });
    const transMat = mat4Translate({ x: -1, y: -1, z: 0 });
    const doubleMat = mat4Scale({ x: 2, y: 2, z: 1 });
    const projection = mat4Mul(mat4Mul(scaleMat, transMat), doubleMat);

    this.spriteProg.use();
    this.spriteProg.setInt('image', 0);
    this.spriteProg.setVec2('uvScale', 1, 1);
    this.spriteProg.setVec2('uvOffset', 0, 0);

    for (const sp of sprites) {
      const mvp = mat4Mul(
        projection,
        mat4Mul(mat4Translate({ x: sp.origin.x, y: sp.origin.y, z: 0 }), mat4Scale({ x: sp.size.x, y: sp.size.y, z: 1 }))
      );
      this.spriteProg.setMat4('mvp', mvp);
      this.spriteProg.setVec4('tint', sp.tint.x, sp.tint.y, sp.tint.z, sp.tint.w);
      const tex = sp.file ? this.uiTexCache.get(sp.file) ?? null : null;
      this.spriteProg.setInt('mode', tex ? 1 : 0);
      this.bindTex(0, gl.TEXTURE_2D, tex ?? this.whiteFallbackTex);
      this.spriteQuad.draw(0);
    }
    gl.disable(gl.SCISSOR_TEST);
  }

  getStats(): RendererStats {
    return this.lastStats;
  }

  getRendererName(): string {
    return this.rendererName;
  }

  registerExtraGeoBytes(bytes: number): void {
    this.vramGeoBytes += bytes;
  }

  private estimateRtBytes(): number {
    const colorBpp = this.hdrFormat === 'RGBA16F' ? 8 : 4;
    let total = 0;
    if (this.mainTarget.width > 0) {
      total += this.mainTarget.width * this.mainTarget.height * (colorBpp + 8);
    }
    if (this.minimapTarget.width > 0) {
      total += this.minimapTarget.width * this.minimapTarget.height * (colorBpp + 8);
    }
    if (this.shadowTarget.width > 0) {
      total += this.shadowTarget.width * this.shadowTarget.height * 4;
    }
    for (const level of this.pyramid) {
      if (level.down.width > 0) total += level.down.width * level.down.height * colorBpp;
      if (level.up.width > 0) total += level.up.width * level.up.height * colorBpp;
    }
    return total;
  }

  beginGpuTimer(): void {
    this.pollGpuTimers();
    const gl = this.gl;
    if (!this.gpuTimerExt || gl.isContextLost() || this.gpuTimerActive || this.gpuQueries.length >= 6) return;
    const query = gl.createQuery();
    if (!query) return;
    gl.beginQuery(this.gpuTimerExt.TIME_ELAPSED_EXT, query);
    this.gpuQueries.push(query);
    this.gpuTimerActive = true;
  }

  endGpuTimer(): void {
    const gl = this.gl;
    if (!this.gpuTimerExt || !this.gpuTimerActive) return;
    if (!gl.isContextLost()) {
      gl.endQuery(this.gpuTimerExt.TIME_ELAPSED_EXT);
    }
    this.gpuTimerActive = false;
  }

  private pollGpuTimers(): void {
    const gl = this.gl;
    if (!this.gpuTimerExt || gl.isContextLost() || this.gpuQueries.length === 0) return;
    const disjoint = Boolean(gl.getParameter(this.gpuTimerExt.GPU_DISJOINT_EXT));
    while (this.gpuQueries.length > 0) {
      const q = this.gpuQueries[0];
      const available = Boolean(gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE));
      if (!available) break;
      this.gpuQueries.shift();
      if (!disjoint) {
        const ns = Number(gl.getQueryParameter(q, gl.QUERY_RESULT));
        if (Number.isFinite(ns) && ns >= 0) {
          this.lastGpuTimeMs = ns / 1_000_000;
        }
      }
      gl.deleteQuery(q);
    }
  }

  getDebugFlags(): RendererDebugFlags {
    return { ...this.debugFlags };
  }

  setDebugFlags(next: Partial<RendererDebugFlags>): void {
    const prevMap = this.debugFlags.minimapEnabled;
    this.debugFlags = { ...this.debugFlags, ...next };
    if (!prevMap && this.debugFlags.minimapEnabled) {
      this.minimapDirty = true;
    }
  }

  getUploadStats(): {
    gpuTexturesCreated: number;
    gpuUiTexturesCreated: number;
    gpuSurfacesCreated: number;
    gpuMeshesCreated: number;
  } {
    return { ...this.uploadStats };
  }
}

const MODAL_BACKDROP_STRIP_FILES = new Set([
  'ui/settings.webp',
  'ui/help.webp',
  'ui/title-help.webp',
  'ui/game-menu.webp',
]);

function downscaleImageIfNeeded(
  img: HTMLImageElement,
  maxDim: number
): { source: HTMLImageElement | HTMLCanvasElement; width: number; height: number } {
  const w = img.naturalWidth || img.width || 0;
  const h = img.naturalHeight || img.height || 0;
  const maxSide = Math.max(w, h);
  if (maxSide <= maxDim || w < 1 || h < 1) {
    return { source: img, width: w, height: h };
  }
  const scale = maxDim / maxSide;
  const tw = Math.max(1, Math.round(w * scale));
  const th = Math.max(1, Math.round(h * scale));
  const offscreen = document.createElement('canvas');
  offscreen.width = tw;
  offscreen.height = th;
  const ctx = offscreen.getContext('2d');
  if (!ctx) {
    return { source: img, width: w, height: h };
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, tw, th);
  return { source: offscreen, width: tw, height: th };
}

function stripBakedModalBackdrop(
  img: HTMLImageElement | HTMLCanvasElement
): HTMLImageElement | HTMLCanvasElement | ImageData {
  const w = img instanceof HTMLImageElement ? img.naturalWidth || img.width || 0 : img.width || 0;
  const h = img instanceof HTMLImageElement ? img.naturalHeight || img.height || 0 : img.height || 0;
  if (w < 4 || h < 4) return img;

  const offscreen = document.createElement('canvas');
  offscreen.width = w;
  offscreen.height = h;
  const ctx = offscreen.getContext('2d', { willReadFrequently: true });
  if (!ctx) return img;

  ctx.drawImage(img, 0, 0, w, h);
  const imageData = ctx.getImageData(0, 0, w, h);
  const data = imageData.data;

  const cornerOffsets = [0, (w - 1) * 4, (h - 1) * w * 4, ((h - 1) * w + (w - 1)) * 4];
  const r0 = data[cornerOffsets[0]];
  const g0 = data[cornerOffsets[0] + 1];
  const b0 = data[cornerOffsets[0] + 2];
  const a0 = data[cornerOffsets[0] + 3];

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumA = 0;
  for (let i = 0; i < cornerOffsets.length; i++) {
    const o = cornerOffsets[i];
    const r = data[o];
    const g = data[o + 1];
    const b = data[o + 2];
    const a = data[o + 3];
    if (a <= 2 || a >= 245) return img;
    if (
      Math.abs(r - r0) > 20 ||
      Math.abs(g - g0) > 20 ||
      Math.abs(b - b0) > 20 ||
      Math.abs(a - a0) > 20
    ) {
      return img;
    }
    sumR += r;
    sumG += g;
    sumB += b;
    sumA += a;
  }

  const bgR = Math.round(sumR * 0.25);
  const bgG = Math.round(sumG * 0.25);
  const bgB = Math.round(sumB * 0.25);
  const bgA = Math.round(sumA * 0.25);

  const isBackdrop = (o: number): boolean => {
    const a = data[o + 3];
    if (a <= 2) return true;
    return (
      Math.abs(a - bgA) <= 18 &&
      Math.abs(data[o] - bgR) <= 22 &&
      Math.abs(data[o + 1] - bgG) <= 22 &&
      Math.abs(data[o + 2] - bgB) <= 22
    );
  };

  const total = w * h;
  const mask = new Uint8Array(total); // 0 = unvisited, 1 = cleared backdrop, 2 = edge candidate
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const seed = (x: number, y: number) => {
    const p = y * w + x;
    if (mask[p] !== 0) return;
    if (isBackdrop(p * 4)) {
      mask[p] = 1;
      queue[tail++] = p;
    }
  };

  for (let x = 0; x < w; x++) {
    seed(x, 0);
    seed(x, h - 1);
  }
  for (let y = 1; y < h - 1; y++) {
    seed(0, y);
    seed(w - 1, y);
  }

  if (tail === 0) return img;

  const pushNeighbor = (np: number) => {
    if (mask[np] !== 0) return;
    if (isBackdrop(np * 4)) {
      mask[np] = 1;
      queue[tail++] = np;
    } else {
      mask[np] = 2;
    }
  };

  while (head < tail) {
    const p = queue[head++];
    const o = p * 4;
    data[o] = 0;
    data[o + 1] = 0;
    data[o + 2] = 0;
    data[o + 3] = 0;

    const x = p % w;
    const y = (p - x) / w;
    if (x > 0) pushNeighbor(p - 1);
    if (x + 1 < w) pushNeighbor(p + 1);
    if (y > 0) pushNeighbor(p - w);
    if (y + 1 < h) pushNeighbor(p + w);
  }

  // Smoothly un-blend anti-aliased edge pixels along the cleared backdrop boundary
  const bgAlpha = bgA / 255;
  const invOneMinusBg = 1 / Math.max(1e-4, 1 - bgAlpha);
  const edgeQueue: number[] = [];
  for (let p = 0; p < total; p++) {
    if (mask[p] === 2) edgeQueue.push(p);
  }

  let edgeHead = 0;
  const markSemiEdge = (np: number) => {
    if (mask[np] === 0 && data[np * 4 + 3] < 245) {
      mask[np] = 2;
      edgeQueue.push(np);
    }
  };

  while (edgeHead < edgeQueue.length) {
    const p = edgeQueue[edgeHead++];
    const o = p * 4;
    const aOut = data[o + 3] / 255;
    if (aOut <= bgAlpha + 0.015) {
      data[o] = 0;
      data[o + 1] = 0;
      data[o + 2] = 0;
      data[o + 3] = 0;
      mask[p] = 1;
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0) markSemiEdge(p - 1);
      if (x + 1 < w) markSemiEdge(p + 1);
      if (y > 0) markSemiEdge(p - w);
      if (y + 1 < h) markSemiEdge(p + w);
    } else if (aOut < 0.99) {
      const aFg = Math.min(1, Math.max(0, (aOut - bgAlpha) * invOneMinusBg));
      const invAFg = 1 / Math.max(aFg, 1e-4);
      const oneMinusAFg = 1 - aFg;
      data[o] = Math.round(
        Math.min(255, Math.max(0, (data[o] * aOut - bgR * bgAlpha * oneMinusAFg) * invAFg))
      );
      data[o + 1] = Math.round(
        Math.min(255, Math.max(0, (data[o + 1] * aOut - bgG * bgAlpha * oneMinusAFg) * invAFg))
      );
      data[o + 2] = Math.round(
        Math.min(255, Math.max(0, (data[o + 2] * aOut - bgB * bgAlpha * oneMinusAFg) * invAFg))
      );
      data[o + 3] = Math.round(aFg * 255);
    }
  }

  return imageData;
}

export function canvasViewportFit(width: number, height: number): { origin: Vec2; size: Vec2 } {
  const referenceAspect = 1280 / 720;
  const w = Math.max(1, Math.min(width, height * referenceAspect));
  const h = w / referenceAspect;
  return {
    origin: { x: (width - w) * 0.5, y: (height - h) * 0.5 },
    size: { x: w, y: h },
  };
}

export function surfacePointToCanvas(width: number, height: number, sx: number, sy: number): Vec2 {
  const vp = canvasViewportFit(width, height);
  // HTML/DOM mouse coordinates have Y=0 at TOP, whereas CanvasViewport in GL/presentation has Y=0 at BOTTOM
  const glY = height - sy;
  return {
    x: (sx - vp.origin.x) / vp.size.x,
    y: (glY - vp.origin.y) / vp.size.y,
  };
}
