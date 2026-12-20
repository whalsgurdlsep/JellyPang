/**
 * JellyGameWeb v2 Unified Match API + Voting / Roulette / 3-2-1 Countdown / Mode 2 Battle Bridge
 *
 * Original JellyGameWeb-main remains completely unmodified.
 * Playflow:
 *  1) Lobby/Menu: Pick an open waiting room (in-progress rooms are locked) or create a new room via POST /api/rooms
 *  2) Press game START -> auto-join room -> Waiting Room (server-synced timer)
 *  3) Voting Phase -> click Mode 1 (Classic) or Mode 2 (Eat Battle) to cast a vote ticket
 *  4) Roulette Phase -> slot-machine animation spins players' vote tickets & lands on winning mode
 *  5) Countdown Phase -> server-clock-synchronized 3 · 2 · 1 · START!
 *  6) Playing Phase -> synchronized server clock, Mode 1 (classic) or Mode 2 (eat smaller bears + respawn + shield)
 */
(function () {
  'use strict';

  if (window.__jellyMpBridgeInstalled) return;
  window.__jellyMpBridgeInstalled = true;

  // ============================================================================
  // 1. WebGL2 Main Camera & Player Matrix Spy
  // ============================================================================
  const cameraCapture = {
    vp: new Float32Array(16),
    view: new Float32Array(16),
    pos: [0, 0, 0],
    valid: false,
    lastFrameMs: 0,
    playerYaw: 0,
    hasPlayerYaw: false,
  };

  (function installWebGLSpy() {
    if (typeof WebGL2RenderingContext === 'undefined') return;
    const proto = WebGL2RenderingContext.prototype;
    const origGetUniformLocation = proto.getUniformLocation;
    const origUseProgram = proto.useProgram;
    const origUniformMatrix4fv = proto.uniformMatrix4fv;
    const origUniform1i = proto.uniform1i;
    const origUniform2f = proto.uniform2f;
    const origUniform3f = proto.uniform3f;

    const programUniforms = new WeakMap();
    const glState = new WeakMap();

    function getState(gl) {
      let s = glState.get(gl);
      if (!s) {
        s = {
          program: null,
          pendingVp: new Float32Array(16),
          pendingView: new Float32Array(16),
          pendingPos: [0, 0, 0],
          shadowPass: 1,
          surfaceKind: 0,
          inMainPass: false,
          lastModel: new Float32Array(16),
        };
        glState.set(gl, s);
      }
      return s;
    }

    function isGameCanvas(gl) {
      return !!(gl && gl.canvas && gl.canvas.id === 'gl-canvas');
    }

    proto.getUniformLocation = function (program, name) {
      const loc = origGetUniformLocation.call(this, program, name);
      if (loc && isGameCanvas(this)) {
        let map = programUniforms.get(program);
        if (!map) {
          map = new Map();
          programUniforms.set(program, map);
        }
        map.set(loc, name);
      }
      return loc;
    };

    proto.useProgram = function (program) {
      if (isGameCanvas(this)) {
        const st = getState(this);
        st.program = program;
        st.inMainPass = false;
      }
      return origUseProgram.call(this, program);
    };

    proto.uniformMatrix4fv = function (loc, transpose, value) {
      if (loc && isGameCanvas(this)) {
        const st = getState(this);
        const map = st.program ? programUniforms.get(st.program) : null;
        const name = map ? map.get(loc) : null;
        if (name === 'viewProjection' && value && value.length >= 16) {
          st.pendingVp.set(value.subarray ? value.subarray(0, 16) : value.slice(0, 16));
        } else if (name === 'cameraView' && value && value.length >= 16) {
          st.pendingView.set(value.subarray ? value.subarray(0, 16) : value.slice(0, 16));
        } else if (name === 'model' && st.inMainPass && value && value.length >= 16) {
          st.lastModel.set(value.subarray ? value.subarray(0, 16) : value.slice(0, 16));
        }
      }
      return origUniformMatrix4fv.call(this, loc, transpose, value);
    };

    proto.uniform1i = function (loc, v) {
      if (loc && isGameCanvas(this)) {
        const st = getState(this);
        const map = st.program ? programUniforms.get(st.program) : null;
        const name = map ? map.get(loc) : null;
        if (name === 'shadowPass') {
          st.shadowPass = v ? 1 : 0;
        } else if (name === 'surfaceKind') {
          st.surfaceKind = v;
          if (v === 1 && st.inMainPass && window.__jellyDebug && typeof window.__jellyDebug.getPlayerPos === 'function') {
            try {
              const pp = window.__jellyDebug.getPlayerPos();
              const m = st.lastModel;
              const dx = m[12] - pp.x;
              const dy = m[13] - pp.y;
              const dz = m[14] - pp.z;
              if (dx * dx + dy * dy + dz * dz < 9.0) {
                const cx = m[0];
                const cz = m[2];
                if (cx * cx + cz * cz > 1e-6) {
                  cameraCapture.playerYaw = Math.atan2(-cz, cx);
                  cameraCapture.hasPlayerYaw = true;
                }
              }
            } catch (_) { /* ignore */ }
          }
        }
      }
      return origUniform1i.call(this, loc, v);
    };

    proto.uniform3f = function (loc, x, y, z) {
      if (loc && isGameCanvas(this)) {
        const st = getState(this);
        const map = st.program ? programUniforms.get(st.program) : null;
        const name = map ? map.get(loc) : null;
        if (name === 'cameraPosition') {
          st.pendingPos[0] = x;
          st.pendingPos[1] = y;
          st.pendingPos[2] = z;
        }
      }
      return origUniform3f.call(this, loc, x, y, z);
    };

    proto.uniform2f = function (loc, x, y) {
      if (loc && isGameCanvas(this)) {
        const st = getState(this);
        const map = st.program ? programUniforms.get(st.program) : null;
        const name = map ? map.get(loc) : null;
        if (name === 'renderSize') {
          const cw = this.canvas.width || 1;
          const ch = this.canvas.height || 1;
          const isMain = st.shadowPass === 0 && x >= cw * 0.45 && y >= ch * 0.45;
          st.inMainPass = isMain;
          if (isMain) {
            cameraCapture.vp.set(st.pendingVp);
            cameraCapture.view.set(st.pendingView);
            cameraCapture.pos[0] = st.pendingPos[0];
            cameraCapture.pos[1] = st.pendingPos[1];
            cameraCapture.pos[2] = st.pendingPos[2];
            cameraCapture.valid = true;
            cameraCapture.lastFrameMs = performance.now();
          }
        }
      }
      return origUniform2f.call(this, loc, x, y);
    };
  })();

  // ============================================================================
  // 2. 3D Math + UnitySpace + JGM2/JGP1 Loader
  // ============================================================================
  const JGP1_MAGIC = 0x3150474a;
  const JGM1_MAGIC = 0x314d474a;
  const JGM2_MAGIC = 0x324d474a;

  function mat4Identity() {
    const m = new Float32Array(16);
    m[0] = m[5] = m[10] = m[15] = 1;
    return m;
  }

  function mat4Mul(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      const b0 = b[c * 4 + 0], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
      out[c * 4 + 0] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
      out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
      out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
      out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
    return out;
  }

  function mat4Translate(v) {
    const m = mat4Identity();
    m[12] = v.x; m[13] = v.y; m[14] = v.z;
    return m;
  }

  function mat4Scale(s) {
    const m = new Float32Array(16);
    m[0] = s.x; m[5] = s.y; m[10] = s.z; m[15] = 1;
    return m;
  }

  function mat4FromQuat(q) {
    const { x, y, z, w } = q;
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2;
    const yy = y * y2, yz = y * z2, zz = z * z2;
    const wx = w * x2, wy = w * y2, wz = w * z2;
    const m = new Float32Array(16);
    m[0] = 1 - (yy + zz); m[1] = xy + wz; m[2] = xz - wy;
    m[4] = xy - wz; m[5] = 1 - (xx + zz); m[6] = yz + wx;
    m[8] = xz + wy; m[9] = yz - wx; m[10] = 1 - (xx + yy);
    m[15] = 1;
    return m;
  }

  function mat4Invert(a) {
    const out = new Float32Array(16);
    const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
    const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
    const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
    const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
    const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
    const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
    const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
    const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
    let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
    if (Math.abs(det) < 1e-12) return mat4Identity();
    det = 1 / det;
    out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
    out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
    out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
    out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
    out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
    out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
    out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
    out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
    out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
    out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
    out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
    out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
    out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
    out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
    out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
    out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
    return out;
  }

  function convertMatrix(cols) {
    const m = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      const col = cols[c];
      m[c * 4 + 0] = col.x; m[c * 4 + 1] = col.y; m[c * 4 + 2] = col.z; m[c * 4 + 3] = col.w;
    }
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        if ((r === 2) !== (c === 2)) m[c * 4 + r] = -m[c * 4 + r];
      }
    }
    return m;
  }

  function worldVector(v) { return { x: v.x, y: v.y, z: -v.z }; }
  function convertRotation(q) { return { x: -q.x, y: -q.y, z: q.z, w: q.w }; }
  function makeTransform(pos, rot, scale) { return mat4Mul(mat4Mul(mat4Translate(pos), mat4FromQuat(rot)), mat4Scale(scale)); }
  function quatFromYaw(yaw) { const h = yaw * 0.5; return { x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) }; }
  function mat3Det(m) {
    return m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
  }

  function projectWorldToScreen(vp, x, y, z, width, height) {
    const cx = vp[0] * x + vp[4] * y + vp[8] * z + vp[12];
    const cy = vp[1] * x + vp[5] * y + vp[9] * z + vp[13];
    const cz = vp[2] * x + vp[6] * y + vp[10] * z + vp[14];
    const cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
    if (Math.abs(cw) < 1e-6) return null;
    const invW = 1 / cw;
    const ndcX = cx * invW, ndcY = cy * invW, ndcZ = cz * invW;
    if (ndcZ < -1.2 || ndcZ > 1.2) return null;
    return { x: (ndcX * 0.5 + 0.5) * width, y: (0.5 - ndcY * 0.5) * height, ndcZ };
  }

  function normalizeContentKey(relPath) {
    return relPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/#/g, '__hash__');
  }

  async function gunzipBuffer(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(stream).arrayBuffer();
  }

  function parseJgm(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 0;
    const readU16 = () => { const v = view.getUint16(offset, true); offset += 2; return v; };
    const readI16 = () => { const v = view.getInt16(offset, true); offset += 2; return v; };
    const readU32 = () => { const v = view.getUint32(offset, true); offset += 4; return v; };
    const readF32 = () => { const v = view.getFloat32(offset, true); offset += 4; return v; };

    const magic = readU32();
    if (magic !== JGM2_MAGIC && magic !== JGM1_MAGIC) throw new Error('Unsupported JGM');
    const vertexCount = readU32(), normalCount = readU32(), tangentCount = readU32(), uv0Count = readU32(), submeshCount = readU32();
    const verts = new Float32Array(vertexCount * 6);
    for (let i = 0; i < vertexCount; i++) {
      verts[i * 6 + 0] = readF32();
      verts[i * 6 + 1] = readF32();
      verts[i * 6 + 2] = -readF32();
      verts[i * 6 + 3] = 0; verts[i * 6 + 4] = 1; verts[i * 6 + 5] = 0;
    }
    if (magic === JGM2_MAGIC) {
      const invI16 = 1 / 32767;
      for (let i = 0; i < normalCount; i++) {
        verts[i * 6 + 3] = readI16() * invI16;
        verts[i * 6 + 4] = readI16() * invI16;
        verts[i * 6 + 5] = -(readI16() * invI16);
      }
      offset += tangentCount * 8 + uv0Count * 8;
    } else {
      for (let i = 0; i < normalCount; i++) {
        verts[i * 6 + 3] = readF32(); verts[i * 6 + 4] = readF32(); verts[i * 6 + 5] = -readF32();
      }
      offset += tangentCount * 16 + uv0Count * 8;
    }
    const counts = [];
    let totalIndices = 0;
    for (let s = 0; s < submeshCount; s++) { const c = readU32(); counts.push(c); totalIndices += c; }
    const useU16 = magic === JGM2_MAGIC && vertexCount <= 65535;
    const indices = new Uint32Array(totalIndices);
    let cursor = 0;
    for (let s = 0; s < submeshCount; s++) {
      const c = counts[s];
      for (let k = 0; k < c; k++) indices[cursor + k] = useU16 ? readU16() : readU32();
      for (let k = 0; k + 2 < c; k += 3) {
        const tmp = indices[cursor + k + 1];
        indices[cursor + k + 1] = indices[cursor + k + 2];
        indices[cursor + k + 2] = tmp;
      }
      cursor += c;
    }
    return { verts, indices, vertexCount, indexCount: totalIndices };
  }

  // ============================================================================
  // 3. 3D Remote Jelly Bear Renderer (#mp-gl-overlay)
  // ============================================================================
  class RemoteBearRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.gl = canvas.getContext('webgl2', { alpha: true, antialias: true, depth: true, premultipliedAlpha: false });
      this.ready = false;
      this.loading = false;
      this.childModel = mat4Identity();
      this.lightDir = [-0.11, 0.76, 0.64];
      this.clips = { idle: [], walk: [], jump: [] };
      this.clipMeta = { idle: { seconds: 1 }, walk: { seconds: 1 }, jump: { seconds: 1 } };
      this.restMesh = null;
      this.shadowMesh = null;
      this.program = null;
      this.shadowProgram = null;
      if (this.gl) {
        this.initShaders();
        this.initShadowDisc();
      }
    }

    compile(type, src) {
      const gl = this.gl;
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null;
    }

    initShaders() {
      const gl = this.gl;
      const vs = this.compile(gl.VERTEX_SHADER, `#version 300 es
        precision highp float;
        layout(location=0) in vec3 aPos;
        layout(location=1) in vec3 aNormal;
        uniform mat4 uViewProj;
        uniform mat4 uModel;
        out vec3 vWorldPos;
        out vec3 vNormal;
        void main() {
          vec4 wp = uModel * vec4(aPos, 1.0);
          vWorldPos = wp.xyz;
          vNormal = normalize(mat3(uModel) * aNormal);
          gl_Position = uViewProj * wp;
        }
      `);
      const fs = this.compile(gl.FRAGMENT_SHADER, `#version 300 es
        precision highp float;
        in vec3 vWorldPos;
        in vec3 vNormal;
        uniform vec3 uColor;
        uniform vec3 uLightDir;
        uniform vec3 uCamPos;
        uniform float uAlpha;
        uniform float uShield;
        out vec4 fragColor;
        void main() {
          vec3 N = normalize(vNormal);
          vec3 L = normalize(uLightDir);
          vec3 V = normalize(uCamPos - vWorldPos);
          float NdotL = max(dot(N, L), 0.0);
          float hemi = N.y * 0.5 + 0.5;
          vec3 ambient = mix(vec3(0.42, 0.34, 0.36), vec3(0.86, 0.88, 0.94), hemi) * 0.58;
          vec3 H = normalize(L + V);
          float spec = pow(max(dot(N, H), 0.0), 36.0) * 0.55;
          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.4);
          vec3 rimTint = uShield > 0.5 ? vec3(1.0, 0.88, 0.25) : mix(uColor, vec3(1.0), 0.16);
          vec3 lit = uColor * (ambient + NdotL * 0.72) + rimTint * fresnel * (uShield > 0.5 ? 0.85 : 0.42) + vec3(spec);
          fragColor = vec4(clamp(lit, 0.0, 1.0), uAlpha);
        }
      `);
      if (vs && fs) {
        const prog = gl.createProgram();
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        this.program = {
          id: prog,
          uViewProj: gl.getUniformLocation(prog, 'uViewProj'),
          uModel: gl.getUniformLocation(prog, 'uModel'),
          uColor: gl.getUniformLocation(prog, 'uColor'),
          uLightDir: gl.getUniformLocation(prog, 'uLightDir'),
          uCamPos: gl.getUniformLocation(prog, 'uCamPos'),
          uAlpha: gl.getUniformLocation(prog, 'uAlpha'),
          uShield: gl.getUniformLocation(prog, 'uShield'),
        };
      }

      const svs = this.compile(gl.VERTEX_SHADER, `#version 300 es
        precision highp float;
        layout(location=0) in vec2 aLocal;
        uniform mat4 uViewProj;
        uniform vec3 uCenter;
        uniform float uRadius;
        out vec2 vUv;
        void main() {
          vUv = aLocal;
          vec3 wp = uCenter + vec3(aLocal.x * uRadius, 0.08, aLocal.y * uRadius);
          gl_Position = uViewProj * vec4(wp, 1.0);
        }
      `);
      const sfs = this.compile(gl.FRAGMENT_SHADER, `#version 300 es
        precision highp float;
        in vec2 vUv;
        out vec4 fragColor;
        void main() {
          float d = length(vUv);
          float a = smoothstep(1.0, 0.2, d) * 0.34;
          if (a < 0.01) discard;
          fragColor = vec4(0.08, 0.04, 0.06, a);
        }
      `);
      if (svs && sfs) {
        const sprog = gl.createProgram();
        gl.attachShader(sprog, svs);
        gl.attachShader(sprog, sfs);
        gl.linkProgram(sprog);
        this.shadowProgram = {
          id: sprog,
          uViewProj: gl.getUniformLocation(sprog, 'uViewProj'),
          uCenter: gl.getUniformLocation(sprog, 'uCenter'),
          uRadius: gl.getUniformLocation(sprog, 'uRadius'),
        };
      }
    }

    initShadowDisc() {
      const gl = this.gl;
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);
      this.shadowMesh = { vao, count: 6 };
    }

    uploadGeometry(geom) {
      const gl = this.gl;
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, geom.verts, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
      const ibo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geom.indices, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      return { vao, indexCount: geom.indexCount };
    }

    async ensureAssetsLoaded() {
      if (this.ready || this.loading || !this.gl || !this.program) return;
      this.loading = true;
      try {
        const [playRes, pakRes] = await Promise.all([fetch('/content/play.json'), fetch('/content/meshes.jgmpak')]);
        if (!playRes.ok || !pakRes.ok) throw new Error('Asset fetch failed');
        const scene = await playRes.json();
        const pakBuf = await pakRes.arrayBuffer();

        const spawnPos = worldVector(scene.spawn);
        const spawnRot = convertRotation(scene.playerRotation);
        const playerBaseModel = convertMatrix(scene.player.localToWorld);
        const spawnTransform = makeTransform(spawnPos, spawnRot, { x: scene.playerScale, y: scene.playerScale, z: scene.playerScale });
        this.childModel = mat4Mul(mat4Invert(spawnTransform), playerBaseModel);

        if (scene.visual && scene.visual.lightDirection) {
          const ld = scene.visual.lightDirection;
          this.lightDir = [ld.x, ld.y, -ld.z];
        }

        const magic = new DataView(pakBuf).getUint32(0, true);
        if (magic !== JGP1_MAGIC) throw new Error('Invalid meshes.jgmpak');
        const raw = await gunzipBuffer(new Uint8Array(pakBuf, 4));
        const view = new DataView(raw);
        const manifestLen = view.getUint32(0, true);
        const dataStart = 4 + manifestLen;
        const manifest = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, manifestLen)));

        const loadEntry = (relPath) => {
          const pair = manifest[normalizeContentKey(relPath)];
          if (!pair) return null;
          return this.uploadGeometry(parseJgm(new Uint8Array(raw, dataStart + pair[0], pair[1])));
        };

        this.restMesh = loadEntry(scene.player.meshFile);
        const loadClip = (clipKey, clipJson) => {
          if (!clipJson || !Array.isArray(clipJson.frames) || clipJson.frames.length === 0) return;
          const step = Math.max(1, Math.floor(clipJson.frames.length / 16));
          const list = [];
          for (let i = 0; i < clipJson.frames.length; i += step) {
            const m = loadEntry(clipJson.frames[i]);
            if (m) list.push(m);
          }
          this.clips[clipKey] = list;
          this.clipMeta[clipKey] = { seconds: Math.max(0.2, clipJson.seconds || 1) };
        };
        loadClip('idle', scene.visual.idle);
        loadClip('walk', scene.visual.walk);
        loadClip('jump', scene.visual.jump);
        this.ready = !!this.restMesh;
      } catch (err) {
        console.warn('[MP-Bridge] 3D remote bear load failed:', err);
      } finally {
        this.loading = false;
      }
    }

    syncSize(refCanvas) {
      if (!this.gl || !refCanvas) return;
      const w = refCanvas.width || 1, h = refCanvas.height || 1;
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
    }

    clear() {
      if (!this.gl) return;
      const gl = this.gl;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }

    render(avatars, vp, camPos, nowSec, serverNowMs) {
      if (!this.gl || !this.ready || !this.program) return;
      const gl = this.gl;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (avatars.size === 0) return;

      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      if (this.shadowProgram && this.shadowMesh) {
        gl.disable(gl.CULL_FACE);
        gl.depthMask(false);
        gl.useProgram(this.shadowProgram.id);
        gl.uniformMatrix4fv(this.shadowProgram.uViewProj, false, vp);
        gl.bindVertexArray(this.shadowMesh.vao);
        for (const av of avatars.values()) {
          if (av.eatenUntilMs > serverNowMs) continue;
          gl.uniform3f(this.shadowProgram.uCenter, av.cx, av.cy, av.cz);
          gl.uniform1f(this.shadowProgram.uRadius, Math.max(0.7, av.cscale * 0.72));
          gl.drawArrays(gl.TRIANGLES, 0, this.shadowMesh.count);
        }
        gl.depthMask(true);
      }

      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      gl.useProgram(this.program.id);
      gl.uniformMatrix4fv(this.program.uViewProj, false, vp);
      gl.uniform3f(this.program.uLightDir, this.lightDir[0], this.lightDir[1], this.lightDir[2]);
      gl.uniform3f(this.program.uCamPos, camPos[0], camPos[1], camPos[2]);

      for (const av of avatars.values()) {
        if (av.eatenUntilMs > serverNowMs) continue;
        const clipKey = av.anim === 'move' ? 'walk' : av.anim === 'jump' ? 'jump' : 'idle';
        const frames = this.clips[clipKey];
        let mesh = this.restMesh;
        if (frames && frames.length > 0) {
          const meta = this.clipMeta[clipKey];
          const phase = ((nowSec + av.animOffset) % meta.seconds) / meta.seconds;
          mesh = frames[Math.min(frames.length - 1, Math.floor(phase * frames.length))];
        }
        if (!mesh) continue;

        const rot = quatFromYaw(av.cyaw);
        const s = Math.max(0.5, av.cscale);
        const model = mat4Mul(makeTransform({ x: av.cx, y: av.cy, z: av.cz }, rot, { x: s, y: s, z: s }), this.childModel);
        gl.frontFace(mat3Det(model) < 0 ? gl.CW : gl.CCW);

        gl.uniformMatrix4fv(this.program.uModel, false, model);
        gl.uniform3f(this.program.uColor, av.cr / 255, av.cg / 255, av.cb / 255);
        gl.uniform1f(this.program.uAlpha, av.cleared ? 0.85 : 0.96);
        gl.uniform1f(this.program.uShield, av.shieldUntilMs > serverNowMs ? 1.0 : 0.0);

        gl.bindVertexArray(mesh.vao);
        gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_INT, 0);
      }
      gl.bindVertexArray(null);
    }
  }

  // ============================================================================
  // 4. Unified Match Flow, Server Clock Sync, Voting, Roulette, 3-2-1, Mode 2
  // ============================================================================
  const COLOR_MAP = {
    Red: { label: '빨강', hex: '#ef4444' },
    Green: { label: '초록', hex: '#22c55e' },
    Blue: { label: '파랑', hex: '#3b82f6' },
    Cyan: { label: '하늘', hex: '#06b6d4' },
    Magenta: { label: '분홍', hex: '#ec4899' },
    Yellow: { label: '노랑', hex: '#eab308' },
  };

  const DEFAULT_MODES = [
    { id: 'classic', index: 1, name: '모드 1 · 클래식 젤리팡', shortName: '클래식', description: '젤리를 먹어 목표 색과 크기를 맞추고 저울 위에서 클리어하세요!', icon: '🧸', accentColor: '#34d399' },
    { id: 'eat_battle', index: 2, name: '모드 2 · 젤리곰 잡아먹기', shortName: '잡아먹기', description: '몸집을 키운 뒤 나보다 작은 다른 플레이어를 잡아먹어 킬을 쌓으세요!', icon: '⚔️', accentColor: '#fb7185' },
  ];

  const FALLBACK_SERVERS = [
    { id: 'server-1', label: '1서버 · 초원 무대', gamePlayers: 0, chatUsers: 0, phase: 'waiting', joinable: true, isDefault: true },
    { id: 'server-2', label: '2서버 · 디저트 무대', gamePlayers: 0, chatUsers: 0, phase: 'waiting', joinable: true, isDefault: true },
    { id: 'server-3', label: '3서버 · 별빛 무대', gamePlayers: 0, chatUsers: 0, phase: 'waiting', joinable: true, isDefault: true },
  ];

  function bootBridge() {
    const gameCanvas = document.getElementById('gl-canvas');
    if (!gameCanvas) return;

    const glOverlay = document.createElement('canvas');
    glOverlay.id = 'mp-gl-overlay';
    const hudOverlay = document.createElement('canvas');
    hudOverlay.id = 'mp-2d-overlay';
    gameCanvas.insertAdjacentElement('afterend', glOverlay);
    glOverlay.insertAdjacentElement('afterend', hudOverlay);

    const bearRenderer = new RemoteBearRenderer(glOverlay);
    const ctx2d = hudOverlay.getContext('2d');

    const savedNick = localStorage.getItem('jelly_mp_nick') || '';
    const savedServer = localStorage.getItem('jelly_mp_server') || 'server-1';

    const root = document.createElement('div');
    root.id = 'mp-root';
    root.innerHTML = `
      <div id="mp-match-hud" class="mp-match-hud hidden">
        <span id="mp-mode-chip" class="mp-mode-chip">🧸 클래식</span>
        <span id="mp-server-clock" class="mp-server-clock">02:30</span>
        <span id="mp-hud-extra" class="mp-hud-extra"></span>
      </div>

      <div id="mp-mode2-quest" class="mp-mode2-quest hidden">
        <div class="mp-mode2-quest-title">⚔️ 젤리들을 먹어치우세요!</div>
        <div class="mp-mode2-quest-sub">작은 젤리곰을 잡아먹어 1등이 되세요!</div>
      </div>

      <div class="mp-topbar">
        <button id="mp-status-pill" class="mp-pill" type="button" title="방 선택 열기/닫기">
          <span id="mp-dot" class="mp-dot"></span>
          <span id="mp-pill-text">방 선택</span>
          <span id="mp-rtt" class="mp-rtt"></span>
        </button>
        <button id="mp-roster-toggle" class="mp-pill" type="button" style="display:none" title="현재 방 접속자">👥 <span id="mp-player-count">0</span></button>
      </div>

      <div id="mp-lobby-panel" class="mp-lobby-panel">
        <div class="mp-panel-header">
          <span>🎪 무대 방 선택 (게임 · 채팅 통합)</span>
          <button id="mp-lobby-close" class="mp-close-btn" type="button" aria-label="닫기">✕</button>
        </div>

        <div class="mp-field">
          <label for="mp-nick-input">닉네임</label>
          <input id="mp-nick-input" class="mp-input" type="text" maxlength="14" placeholder="젤리곰" />
        </div>

        <div class="mp-field">
          <label>방 목록 (게임 시작한 방은 입장 불가)</label>
          <div id="mp-server-list" class="mp-server-list"></div>
        </div>

        <div class="mp-custom-row">
          <input id="mp-custom-server" class="mp-input" type="text" maxlength="24" placeholder="새 방 이름 (비우면 자동생성)" />
          <button id="mp-custom-apply" class="mp-btn mp-btn-primary" type="button">+ 방 만들기</button>
        </div>

        <div id="mp-start-hint" class="mp-start-hint">
          ▶ 대기 중인 방을 고른 뒤 게임의 <b>START</b>를 누르면 입장합니다.
        </div>

        <div class="mp-links-row">
          <span id="mp-stage-mode-label">대기 중 (START 시 입장)</span>
          <a class="mp-chat-link" href="/chat.html" target="_blank" rel="noopener">통합 채팅창 ↗</a>
        </div>
      </div>

      <div id="mp-match-overlay" class="mp-match-overlay hidden"></div>

      <div id="mp-players-card" class="mp-players-card hidden">
        <div class="mp-players-title">
          <span id="mp-room-badge">1서버</span>
          <span id="mp-goal-mini"></span>
        </div>
        <div id="mp-players-list" class="mp-players-list"></div>
      </div>

      <div id="mp-chat-panel" class="mp-chat-panel hidden">
        <div class="mp-chat-header">
          <span id="mp-chat-title">💬 통합 방 채팅</span>
          <span id="mp-chat-users-count"></span>
        </div>
        <div id="mp-chat-log" class="mp-chat-log"></div>
        <form id="mp-chat-form" class="mp-chat-form" autocomplete="off">
          <input id="mp-chat-input" class="mp-chat-input" type="text" maxlength="250" placeholder="Enter로 채팅 입력..." />
          <button class="mp-chat-send" type="submit">전송</button>
        </form>
      </div>

      <div id="mp-toasts" class="mp-toasts"></div>
    `;
    document.body.appendChild(root);

    const elMatchHud = document.getElementById('mp-match-hud');
    const elMode2Quest = document.getElementById('mp-mode2-quest');
    const elModeChip = document.getElementById('mp-mode-chip');
    const elServerClock = document.getElementById('mp-server-clock');
    const elHudExtra = document.getElementById('mp-hud-extra');
    const elDot = document.getElementById('mp-dot');
    const elPillText = document.getElementById('mp-pill-text');
    const elRtt = document.getElementById('mp-rtt');
    const elStatusPill = document.getElementById('mp-status-pill');
    const elRosterToggle = document.getElementById('mp-roster-toggle');
    const elPlayerCount = document.getElementById('mp-player-count');
    const elLobbyPanel = document.getElementById('mp-lobby-panel');
    const elLobbyClose = document.getElementById('mp-lobby-close');
    const elNickInput = document.getElementById('mp-nick-input');
    const elServerList = document.getElementById('mp-server-list');
    const elCustomServer = document.getElementById('mp-custom-server');
    const elCustomApply = document.getElementById('mp-custom-apply');
    const elStartHint = document.getElementById('mp-start-hint');
    const elStageModeLabel = document.getElementById('mp-stage-mode-label');
    const elMatchOverlay = document.getElementById('mp-match-overlay');
    const elPlayersCard = document.getElementById('mp-players-card');
    const elRoomBadge = document.getElementById('mp-room-badge');
    const elGoalMini = document.getElementById('mp-goal-mini');
    const elPlayersList = document.getElementById('mp-players-list');
    const elChatPanel = document.getElementById('mp-chat-panel');
    const elChatTitle = document.getElementById('mp-chat-title');
    const elChatUsersCount = document.getElementById('mp-chat-users-count');
    const elChatLog = document.getElementById('mp-chat-log');
    const elChatForm = document.getElementById('mp-chat-form');
    const elChatInput = document.getElementById('mp-chat-input');
    const elToasts = document.getElementById('mp-toasts');

    elNickInput.value = savedNick;

    ['pointerdown', 'mousedown', 'touchstart', 'click'].forEach((evtName) => {
      root.addEventListener(evtName, (e) => {
        if (e.target !== root) e.stopPropagation();
      });
    });

    const state = {
      ws: null,
      connected: false,
      inStageFlow: false,
      joinBlockedByLock: false,
      myId: null,
      nickname: savedNick || '',
      selectedServer: savedServer || 'server-1',
      activeServer: null,
      activeServerLabel: '',
      servers: [...FALLBACK_SERVERS],
      modes: [...DEFAULT_MODES],

      // Server clock offset: serverNow() = Date.now() + serverClockOffsetMs
      serverClockOffsetMs: 0,
      hasClockSync: false,

      // Match lifecycle state (from server)
      phase: 'waiting', // waiting | voting | roulette | countdown | playing | ended
      phaseEndsAtMs: null,
      matchStartedAtMs: null,
      matchEndsAtMs: null,
      selectedModeId: null,
      selectedMode: null,
      minPlayers: 2,
      readyCount: 0,
      requiredMajority: 2,
      readyPlayerIds: [],
      myReady: false,
      votes: {},
      myVotedModeId: null,
      rouletteTickets: [],
      winningTicketIndex: null,
      rouletteStartedAtMs: 0,
      rouletteTargetOffsetPx: 0,
      rouletteBuiltKey: '',
      lastCountdownStep: '',

      // Mode 2 (eat_battle) local status
      myKills: 0,
      myEatenUntilMs: 0,
      myEatenBy: '',
      myShieldUntilMs: 0,
      pendingRespawnReset: false,
      baseMoveSpeed: 14,
      mode2SpeedActive: false,
      currentSpeedPct: 100,

      targetColor: null,
      targetScaleLevel: null,
      rosterOpen: true,
      lobbyOpen: true,
      pingTimer: null,
      reconnectTimer: null,
      reconnectAttempts: 0,
      lastPingSentAt: 0,
      rttMs: null,
      players: [],
      roomUsers: [],
      avatars: new Map(),
      eatRings: [],
      lastSendAt: 0,
      prevPos: null,
      fallbackYaw: 0,
      prevScore: -1,
      prevScreen: -1,
      clearSent: false,
      renderedOverlayPhase: '',
    };

    function serverNow() {
      return Date.now() + state.serverClockOffsetMs;
    }

    function syncClockFromServer(serverTimeMs, rttMs) {
      if (typeof serverTimeMs !== 'number' || !Number.isFinite(serverTimeMs)) return;
      const estimatedNow = serverTimeMs + (rttMs ? rttMs * 0.5 : 0);
      const nextOffset = estimatedNow - Date.now();
      if (!state.hasClockSync || Math.abs(nextOffset - state.serverClockOffsetMs) > 250) {
        state.serverClockOffsetMs = nextOffset;
        state.hasClockSync = true;
      } else {
        state.serverClockOffsetMs = state.serverClockOffsetMs * 0.75 + nextOffset * 0.25;
      }
    }

    function isGameplayInputLocked() {
      if (!state.connected) return false;
      const now = serverNow();
      if (state.phase !== 'playing') return true;
      if (state.myEatenUntilMs > now) return true;
      return false;
    }

    // Synthetic KeyR trigger to reset local JellyGameWeb bear to Lv.1 white on respawn or match start
    function triggerLocalBearReset() {
      try {
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', key: 'r', bubbles: true }));
        setTimeout(() => {
          window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyR', key: 'r', bubbles: true }));
        }, 40);
      } catch (_) { /* ignore */ }
    }

    // Capture-phase keyboard guard (chat input + match phase lock + respawn lock)
    window.addEventListener('keydown', (e) => {
      const active = document.activeElement;
      const inMpInput = !!(active && root.contains(active) && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA'));
      if (inMpInput) {
        if (e.code === 'Escape') {
          active.blur();
          e.preventDefault();
        }
        e.stopImmediatePropagation();
        return;
      }

      if (e.code === 'Enter' && state.connected && !e.repeat) {
        const dbg = window.__jellyDebug;
        const screen = dbg && typeof dbg.getScreen === 'function' ? dbg.getScreen() : 0;
        if (screen >= 8) {
          e.preventDefault();
          e.stopImmediatePropagation();
          elChatPanel.classList.remove('hidden');
          elChatInput.focus();
          return;
        }
      }

      // Block gameplay movement keys during waiting/voting/roulette/countdown or while eaten
      if (isGameplayInputLocked() && e.isTrusted) {
        const dbg = window.__jellyDebug;
        const screen = dbg && typeof dbg.getScreen === 'function' ? dbg.getScreen() : 0;
        if (screen >= 8 && (e.code === 'KeyW' || e.code === 'KeyA' || e.code === 'KeyS' || e.code === 'KeyD' || e.code === 'Space' || e.code.startsWith('Arrow'))) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      }
    }, true);

    window.addEventListener('keyup', (e) => {
      const active = document.activeElement;
      if (active && root.contains(active) && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
        e.stopImmediatePropagation();
      }
    }, true);

    function getServerLabel(serverId) {
      const found = state.servers.find((s) => s.id.toLowerCase() === (serverId || '').toLowerCase());
      return found ? found.label : `#${serverId || 'server-1'} 무대`;
    }

    function findMode(modeId) {
      return state.modes.find((m) => m.id === modeId) || null;
    }

    function normalizeServerId(raw) {
      const cleaned = (raw || '').trim().toLowerCase().replace(/[^a-z0-9가-힣_-]+/g, '-').replace(/^-+|-+$/g, '');
      return cleaned.slice(0, 24) || 'server-1';
    }

    function formatClock(ms) {
      const totalSec = Math.max(0, Math.ceil(ms / 1000));
      const min = Math.floor(totalSec / 60);
      const sec = totalSec % 60;
      return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
    }

    function showToast(text) {
      const el = document.createElement('div');
      el.className = 'mp-toast';
      el.textContent = text;
      elToasts.appendChild(el);
      setTimeout(() => {
        el.style.opacity = '0';
        el.style.transition = 'opacity 0.25s ease';
        setTimeout(() => el.remove(), 260);
      }, 3600);
    }

    function appendChat(sender, content, isSystem, clientType) {
      const line = document.createElement('div');
      line.className = 'mp-chat-line' + (isSystem ? ' system' : '');
      if (isSystem) {
        line.textContent = content;
      } else {
        const spanSender = document.createElement('span');
        spanSender.className = 'mp-chat-sender' + (clientType === 'chat' ? ' chat-role' : '');
        const badge = clientType === 'chat' ? '[채팅] ' : '';
        spanSender.textContent = `${badge}${sender}:`;
        const spanText = document.createElement('span');
        spanText.textContent = content;
        line.appendChild(spanSender);
        line.appendChild(spanText);
      }
      elChatLog.appendChild(line);
      while (elChatLog.children.length > 50) elChatLog.removeChild(elChatLog.firstChild);
      elChatLog.scrollTop = elChatLog.scrollHeight;
    }

    function phaseKorean(phase, modeName) {
      switch (phase) {
        case 'waiting': return '대기 중';
        case 'voting': return '투표 중';
        case 'roulette': return '룰렛 추첨';
        case 'countdown': return '카운트다운';
        case 'playing': return modeName ? `진행 중 · ${modeName}` : '진행 중';
        case 'ended': return '종료 중';
        default: return phase || '대기 중';
      }
    }

    function renderServerList() {
      const list = state.servers.slice();
      if (!list.some((s) => s.id.toLowerCase() === state.selectedServer.toLowerCase())) {
        list.push({
          id: state.selectedServer,
          label: `#${state.selectedServer} 무대`,
          gamePlayers: 0, chatUsers: 0, phase: 'waiting', joinable: true, isDefault: false,
        });
      }

      elServerList.innerHTML = '';
      for (const srv of list) {
        const isSelected = srv.id.toLowerCase() === state.selectedServer.toLowerCase();
        const isActive = state.connected && state.activeServer && srv.id.toLowerCase() === state.activeServer.toLowerCase();
        const isLocked = srv.joinable === false && !isActive;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mp-server-card' + (isSelected ? ' selected' : '') + (isLocked ? ' locked' : '');
        btn.dataset.serverId = srv.id;

        const info = document.createElement('div');
        info.className = 'mp-server-info';

        const name = document.createElement('div');
        name.className = 'mp-server-name';
        name.textContent = isActive ? `● ${srv.label}` : (isLocked ? `🔒 ${srv.label}` : srv.label);

        const sub = document.createElement('div');
        sub.className = 'mp-server-id';
        sub.textContent = `#${srv.id}` + (isActive ? ' · 현재 방' : isSelected ? ' · 선택됨' : '');

        info.appendChild(name);
        info.appendChild(sub);

        const right = document.createElement('div');
        right.className = 'mp-server-right';

        const counts = document.createElement('div');
        counts.className = 'mp-server-counts';
        counts.textContent = `🎮 ${srv.gamePlayers ?? 0} · 💬 ${srv.chatUsers ?? 0}`;

        const tag = document.createElement('span');
        tag.className = 'mp-phase-tag' + (isLocked ? ' locked' : '');
        tag.textContent = isLocked ? `🔒 ${phaseKorean(srv.phase, srv.selectedModeName)}` : '입장 가능';

        right.appendChild(counts);
        right.appendChild(tag);
        btn.appendChild(info);
        btn.appendChild(right);

        btn.addEventListener('click', () => {
          if (isLocked) {
            showToast(`🔒 ${srv.label}은(는) 이미 게임이 시작되어 입장할 수 없습니다.`);
            return;
          }
          selectOrSwitchServer(srv.id);
        });

        elServerList.appendChild(btn);
      }
    }

    function updateUiChrome() {
      const selectedLabel = getServerLabel(state.selectedServer);
      if (state.connected && state.activeServer) {
        const label = state.activeServerLabel || getServerLabel(state.activeServer);
        elDot.className = 'mp-dot online';
        elPillText.textContent = label;
        elRtt.textContent = state.rttMs !== null ? `${state.rttMs}ms` : '';
        elRosterToggle.style.display = '';
        elChatPanel.classList.remove('hidden');
        elChatTitle.textContent = `💬 ${label} 채팅`;
        elStartHint.className = 'mp-start-hint online';
        elStartHint.innerHTML = `✅ <b>${label}</b> 접속 중 (${phaseKorean(state.phase, state.selectedMode?.shortName)}). 대기 중인 다른 방을 누르면 이동합니다.`;
        elStageModeLabel.textContent = `접속 중 (#${state.activeServer})`;
      } else if (state.inStageFlow && !state.joinBlockedByLock) {
        elDot.className = 'mp-dot connecting';
        elPillText.textContent = `${selectedLabel} 입장 중...`;
        elRtt.textContent = '';
        elRosterToggle.style.display = 'none';
        elStartHint.className = 'mp-start-hint';
        elStartHint.textContent = `${selectedLabel} 서버에 연결 중입니다...`;
        elStageModeLabel.textContent = '서버 연결 중...';
      } else {
        elDot.className = 'mp-dot';
        elPillText.textContent = `대기 · ${selectedLabel}`;
        elRtt.textContent = '';
        elRosterToggle.style.display = 'none';
        elChatPanel.classList.add('hidden');
        elStartHint.className = 'mp-start-hint';
        elStartHint.innerHTML = state.joinBlockedByLock
          ? `🔒 선택한 방은 이미 시작되었습니다. <b>대기 중인 방</b>을 선택하거나 <b>+ 방 만들기</b>를 눌러주세요!`
          : `▶ <b>${selectedLabel}</b> 선택됨 — 게임의 <b>START</b>를 누르면 대기실에 입장합니다.`;
        elStageModeLabel.textContent = '대기 중 (START 시 입장)';
      }

      elLobbyPanel.classList.toggle('hidden', !state.lobbyOpen);
      const showRoster = state.connected && state.rosterOpen && !state.lobbyOpen;
      elPlayersCard.classList.toggle('hidden', !showRoster);
      renderServerList();
    }

    function updateMatchHudBar() {
      const dbg = window.__jellyDebug;
      const screen = dbg && typeof dbg.getScreen === 'function' ? dbg.getScreen() : 0;
      const isPlayingBattle = state.connected && screen >= 8 && state.phase === 'playing' && state.selectedModeId === 'eat_battle';

      // Position Mode 2 quest speech bubble pixel-accurately over Mode 1 quest bubble (goal-*-* rect)
      if (isPlayingBattle) {
        const cssW = window.innerWidth || 1280;
        const cssH = window.innerHeight || 720;
        const refAspect = 1280 / 720;
        const fitW = Math.max(1, Math.min(cssW, cssH * refAspect));
        const fitH = fitW / refAspect;
        const originX = (cssW - fitW) * 0.5;
        const originY = (cssH - fitH) * 0.5;

        // Exact normalized rect from presentation.json goal-*-* (slightly expanded by 4px to cover border cleanly)
        const left = originX + 0.007 * fitW;
        const width = 0.226 * fitW;
        const height = 0.172 * fitH;
        const top = originY + (1 - 0.805556 - 0.165278) * fitH - 2;

        elMode2Quest.style.left = `${Math.round(left)}px`;
        elMode2Quest.style.top = `${Math.round(top)}px`;
        elMode2Quest.style.width = `${Math.round(Math.max(150, width))}px`;
        elMode2Quest.style.height = `${Math.round(Math.max(58, height))}px`;
        elMode2Quest.classList.remove('hidden');
      } else {
        elMode2Quest.classList.add('hidden');
      }

      if (!state.connected || screen < 8 || state.phase !== 'playing') {
        elMatchHud.classList.add('hidden');
        return;
      }

      elMatchHud.classList.remove('hidden');
      const mode = state.selectedMode || findMode(state.selectedModeId) || state.modes[0];
      const isBattle = mode && mode.id === 'eat_battle';
      elModeChip.className = 'mp-mode-chip' + (isBattle ? ' battle' : '');
      elModeChip.textContent = mode ? `${mode.icon} ${mode.shortName}` : '🧸 클래식';

      const remMs = state.matchEndsAtMs ? Math.max(0, state.matchEndsAtMs - serverNow()) : 0;
      elServerClock.textContent = `⏱ ${formatClock(remMs)}`;

      if (isBattle) {
        const shieldRem = state.myShieldUntilMs > serverNow()
          ? ` · 🛡️ ${Math.ceil((state.myShieldUntilMs - serverNow()) / 1000)}s`
          : '';
        elHudExtra.textContent = `젤리들을 먹어치우세요! · ⚔️ ${state.myKills}킬 · 🏃 이속 ${state.currentSpeedPct}%${shieldRem}`;
      } else if (state.targetColor && state.targetScaleLevel) {
        const cinfo = COLOR_MAP[state.targetColor] || { label: state.targetColor };
        elHudExtra.textContent = `목표 ${cinfo.label} Lv.${state.targetScaleLevel}`;
      } else {
        elHudExtra.textContent = '';
      }
    }

    function renderPlayersList() {
      const label = state.activeServerLabel || getServerLabel(state.activeServer);
      elPlayerCount.textContent = String(state.players.length);
      elRoomBadge.textContent = `${label} (${state.players.length}명)`;
      elChatUsersCount.textContent = state.roomUsers.length > 0 ? `전체 ${state.roomUsers.length}명` : '';

      const isBattle = state.selectedModeId === 'eat_battle';
      if (isBattle) {
        elGoalMini.textContent = '⚔️ 젤리들을 먹어치우세요!';
      } else if (state.targetColor && state.targetScaleLevel) {
        const info = COLOR_MAP[state.targetColor] || { label: state.targetColor };
        elGoalMini.textContent = `목표 ${info.label} Lv.${state.targetScaleLevel}`;
      } else {
        elGoalMini.textContent = phaseKorean(state.phase, state.selectedMode?.shortName);
      }

      elPlayersList.innerHTML = '';
      for (const p of state.players) {
        const isMe = p.id === state.myId;
        if (isMe) {
          state.myKills = p.kills || 0;
          state.myEatenUntilMs = p.eatenUntilMs || 0;
          state.myShieldUntilMs = p.shieldUntilMs || 0;
        }
        const row = document.createElement('div');
        row.className = 'mp-player-row' + (isMe ? ' me' : '');

        const left = document.createElement('div');
        left.className = 'mp-player-left';

        const dot = document.createElement('span');
        dot.className = 'mp-player-color';
        dot.style.background = `rgb(${p.r},${p.g},${p.b})`;

        const name = document.createElement('span');
        name.className = 'mp-player-name';
        name.textContent = isMe ? `${p.name} (나)` : p.name;

        left.appendChild(dot);
        left.appendChild(name);

        const meta = document.createElement('span');
        meta.className = 'mp-player-meta';
        let distText = '';
        if (!isMe && window.__jellyDebug && typeof window.__jellyDebug.getPlayerPos === 'function') {
          try {
            const myPos = window.__jellyDebug.getPlayerPos();
            distText = ` · ${Math.round(Math.hypot(p.x - myPos.x, p.z - myPos.z))}m`;
          } catch (_) { /* ignore */ }
        }
        if (isBattle) {
          meta.textContent = `⚔️${p.kills || 0} · Lv.${p.scaleLevel}${distText}`;
        } else if (p.cleared && p.clearRank > 0) {
          meta.innerHTML = `<span class="mp-player-rank">🏆 ${p.clearRank}등</span>`;
        } else {
          meta.textContent = `Lv.${p.scaleLevel}${distText}`;
        }

        row.appendChild(left);
        row.appendChild(meta);
        elPlayersList.appendChild(row);
      }
    }

    // ============================================================================
    // Match Lifecycle Overlay Renderer (Waiting / Voting / Roulette / 3-2-1 / Eaten)
    // ============================================================================
    function buildRouletteOverlay() {
      const tickets = state.rouletteTickets.length > 0
        ? state.rouletteTickets
        : state.modes.map((m) => ({ playerId: 'sys', playerName: '기본 추첨', modeId: m.id, modeName: m.shortName, icon: m.icon, accentColor: m.accentColor }));

      const winIdx = Math.max(0, Math.min(tickets.length - 1, state.winningTicketIndex ?? 0));
      const tilePitch = 142; // 132px width + 10px gap
      const repeatCount = Math.max(6, Math.ceil(32 / tickets.length));
      const landingRepeat = repeatCount - 2;
      const landingAbsoluteIdx = landingRepeat * tickets.length + winIdx;

      const tiles = [];
      for (let r = 0; r < repeatCount; r++) {
        for (let i = 0; i < tickets.length; i++) {
          const absIdx = r * tickets.length + i;
          tiles.push({ ...tickets[i], isWinnerTile: absIdx === landingAbsoluteIdx });
        }
      }

      elMatchOverlay.className = 'mp-match-overlay';
      elMatchOverlay.innerHTML = `
        <div class="mp-stage-card">
          <span class="mp-stage-badge">🎰 모드 추첨 룰렛 (${tickets.length}장 투표권)</span>
          <h2 class="mp-stage-title">어떤 게임 모드가 선택될까요?</h2>
          <div class="mp-roulette-viewport" id="mp-roulette-vp">
            <div class="mp-roulette-pointer"></div>
            <div class="mp-roulette-centerline"></div>
            <div class="mp-roulette-track" id="mp-roulette-track"></div>
          </div>
          <div class="mp-roulette-result" id="mp-roulette-result">투표권 룰렛 회전 중...</div>
        </div>
      `;

      const track = document.getElementById('mp-roulette-track');
      const vp = document.getElementById('mp-roulette-vp');
      for (const tile of tiles) {
        const div = document.createElement('div');
        div.className = 'mp-roulette-tile';
        div.dataset.winner = tile.isWinnerTile ? '1' : '0';
        div.style.borderColor = tile.accentColor || 'rgba(255,255,255,0.2)';
        div.innerHTML = `
          <div class="mp-roulette-tile-icon">${tile.icon || '🎮'}</div>
          <div class="mp-roulette-tile-mode">${tile.modeName || tile.modeId}</div>
          <div class="mp-roulette-tile-voter">🗳️ ${tile.playerName}</div>
        `;
        track.appendChild(div);
      }

      const vpWidth = vp ? vp.clientWidth : 500;
      const winnerCenter = 10 + landingAbsoluteIdx * tilePitch + 66;
      state.rouletteTargetOffsetPx = Math.max(0, winnerCenter - vpWidth * 0.5);
      state.rouletteStartedAtMs = (state.phaseEndsAtMs || (serverNow() + 4500)) - 4500;
      state.rouletteBuiltKey = `${state.phaseEndsAtMs}:${winIdx}:${tickets.length}`;
    }

    function updateMatchOverlay() {
      const dbg = window.__jellyDebug;
      const screen = dbg && typeof dbg.getScreen === 'function' ? dbg.getScreen() : 0;

      // Only show match lifecycle overlays once player has pressed START and reached game screen (or GameLoading)
      if (!state.connected || screen < 7) {
        elMatchOverlay.classList.add('hidden');
        state.renderedOverlayPhase = '';
        return;
      }

      const now = serverNow();

      // 1) Playing phase: hide overlay UNLESS eaten in Mode 2
      if (state.phase === 'playing') {
        if (state.myEatenUntilMs > now) {
          const sec = Math.max(0.1, (state.myEatenUntilMs - now) / 1000).toFixed(1);
          if (state.renderedOverlayPhase !== 'eaten') {
            state.renderedOverlayPhase = 'eaten';
            elMatchOverlay.className = 'mp-match-overlay';
            elMatchOverlay.innerHTML = `
              <div class="mp-respawn-card">
                <div class="mp-respawn-title">😵 ${state.myEatenBy || '상대방'} 님에게 잡아먹혔습니다!</div>
                <div class="mp-respawn-sub" id="mp-respawn-timer">${sec}초 후 Lv.1로 부활합니다 (부활 보호막 3.5초)</div>
              </div>
            `;
          } else {
            const tEl = document.getElementById('mp-respawn-timer');
            if (tEl) tEl.textContent = `${sec}초 후 Lv.1로 부활합니다 (부활 보호막 3.5초)`;
          }
          return;
        }
        elMatchOverlay.classList.add('hidden');
        state.renderedOverlayPhase = 'playing';
        return;
      }

      // 2) Waiting phase (solo blocked; >=2 players + majority ready triggers countdown)
      if (state.phase === 'waiting') {
        const playerCount = state.players.length;
        const minPlayers = state.minPlayers || 2;
        const required = state.requiredMajority || Math.max(minPlayers, Math.floor(playerCount / 2) + 1);
        const readyCount = state.readyCount || 0;
        const hasCountdown = !!(state.phaseEndsAtMs && playerCount >= minPlayers && readyCount >= required);
        const remMs = hasCountdown ? Math.max(0, state.phaseEndsAtMs - now) : 0;
        const sec = Math.ceil(remMs / 1000);
        const pct = hasCountdown ? Math.max(0, Math.min(100, (remMs / 5000) * 100)) : 0;

        if (state.renderedOverlayPhase !== 'waiting') {
          state.renderedOverlayPhase = 'waiting';
          elMatchOverlay.className = 'mp-match-overlay';
          elMatchOverlay.innerHTML = `
            <div class="mp-stage-card">
              <span class="mp-stage-badge">🎪 ${state.activeServerLabel || state.activeServer} 대기실</span>
              <h2 class="mp-stage-title" id="mp-wait-title">다른 플레이어를 기다리는 중...</h2>
              <p class="mp-stage-sub" id="mp-wait-sub"></p>
              <div class="mp-timer-bar-wrap" id="mp-wait-bar-wrap" style="display:none"><div class="mp-timer-bar-fill" id="mp-wait-bar" style="width:0%"></div></div>
              <div class="mp-ready-status" id="mp-ready-status"></div>
              <div class="mp-waiting-players" id="mp-wait-players"></div>
              <button id="mp-ready-btn" class="mp-btn mp-btn-ready" type="button">✋ 투표 시작하자! (시작 준비)</button>
            </div>
          `;
          const rBtn = document.getElementById('mp-ready-btn');
          if (rBtn) {
            rBtn.addEventListener('click', () => {
              if (state.players.length < (state.minPlayers || 2)) return;
              sendJson({ type: 'ready_vote', ready: !state.myReady });
            });
          }
        }

        const titleEl = document.getElementById('mp-wait-title');
        const subEl = document.getElementById('mp-wait-sub');
        const barWrap = document.getElementById('mp-wait-bar-wrap');
        const barEl = document.getElementById('mp-wait-bar');
        const statusEl = document.getElementById('mp-ready-status');
        const wpEl = document.getElementById('mp-wait-players');
        const rBtn = document.getElementById('mp-ready-btn');

        if (playerCount < minPlayers) {
          if (titleEl) titleEl.textContent = `👥 다른 플레이어를 기다리는 중... (${playerCount}/${minPlayers}명)`;
          if (subEl) subEl.textContent = '혼자서는 게임을 시작할 수 없습니다. 2명 이상 모인 뒤 과반수가 동의하면 카운트다운이 시작됩니다.';
          if (barWrap) barWrap.style.display = 'none';
          if (statusEl) statusEl.textContent = `최소 ${minPlayers}명 필요 (현재 ${playerCount}명 접속 중)`;
          if (rBtn) {
            rBtn.disabled = true;
            rBtn.className = 'mp-btn mp-btn-ready';
            rBtn.textContent = `⏳ 최소 ${minPlayers}명부터 투표 시작 가능`;
          }
        } else if (hasCountdown) {
          if (titleEl) titleEl.textContent = `🔥 ${sec}초 후 모드 투표가 시작됩니다!`;
          if (subEl) subEl.textContent = '과반수가 투표 시작에 동의했습니다. 도중에 인원이 나가면 다시 시작 준비로 돌아갑니다.';
          if (barWrap) barWrap.style.display = '';
          if (barEl) barEl.style.width = `${pct}%`;
          if (statusEl) statusEl.textContent = `✅ 시작 동의 ${readyCount} / ${playerCount}명 (과반수 ${required}명 달성!)`;
          if (rBtn) {
            rBtn.disabled = false;
            rBtn.className = 'mp-btn mp-btn-ready' + (state.myReady ? ' active' : '');
            rBtn.textContent = state.myReady ? '✅ 투표 시작 동의함 (눌러서 취소)' : '✋ 나도 투표 시작 동의하기';
          }
        } else {
          if (titleEl) titleEl.textContent = `✋ 투표 시작 준비 (${playerCount}명 대기 중)`;
          if (subEl) subEl.textContent = `현재 ${playerCount}명 중 과반수(${required}명 이상)가 '투표하자!'를 누르면 카운트다운이 시작됩니다.`;
          if (barWrap) barWrap.style.display = 'none';
          if (statusEl) statusEl.textContent = `시작 동의 현황: ${readyCount} / ${playerCount}명 (과반수 ${required}명 필요)`;
          if (rBtn) {
            rBtn.disabled = false;
            rBtn.className = 'mp-btn mp-btn-ready' + (state.myReady ? ' active' : '');
            rBtn.textContent = state.myReady ? '✅ 투표 시작 동의함 (눌러서 취소)' : '✋ 투표 시작하자! (시작 준비)';
          }
        }

        if (wpEl) {
          const readySet = new Set(state.readyPlayerIds || []);
          wpEl.innerHTML = state.players
            .map((p) => {
              const isR = readySet.has(p.id) || p.isReady;
              return `<span class="mp-waiting-chip${isR ? ' ready' : ''}">${isR ? '✅' : '⏳'} ${p.name}${p.id === state.myId ? ' (나)' : ''}</span>`;
            })
            .join('');
        }
        return;
      }

      // 3) Voting phase
      if (state.phase === 'voting') {
        const remMs = state.phaseEndsAtMs ? Math.max(0, state.phaseEndsAtMs - now) : 0;
        const sec = (remMs / 1000).toFixed(1);
        const pct = Math.max(0, Math.min(100, (remMs / 8000) * 100));

        if (state.renderedOverlayPhase !== 'voting') {
          state.renderedOverlayPhase = 'voting';
          elMatchOverlay.className = 'mp-match-overlay';
          elMatchOverlay.innerHTML = `
            <div class="mp-stage-card">
              <span class="mp-stage-badge">🗳️ 게임 모드 투표 · 서버 시간 동기화</span>
              <h2 class="mp-stage-title">플레이할 게임 모드를 클릭하세요!</h2>
              <p class="mp-stage-sub" id="mp-vote-sub">남은 투표 시간 ${sec}초 · 플레이어들의 투표권 중 룰렛으로 1개가 선택됩니다.</p>
              <div class="mp-timer-bar-wrap"><div class="mp-timer-bar-fill" id="mp-vote-bar" style="width:${pct}%"></div></div>
              <div class="mp-vote-grid" id="mp-vote-grid"></div>
            </div>
          `;
          const grid = document.getElementById('mp-vote-grid');
          for (const mode of state.modes) {
            const card = document.createElement('button');
            card.type = 'button';
            card.className = 'mp-vote-card';
            card.dataset.modeId = mode.id;
            card.innerHTML = `
              <div class="mp-vote-top">
                <span class="mp-vote-icon">${mode.icon}</span>
                <span class="mp-vote-count" data-count-for="${mode.id}">0표</span>
              </div>
              <div class="mp-vote-name">${mode.name}</div>
              <div class="mp-vote-desc">${mode.description}</div>
              <div class="mp-vote-mine" data-mine-for="${mode.id}"></div>
            `;
            card.addEventListener('click', () => {
              state.myVotedModeId = mode.id;
              sendJson({ type: 'vote_mode', modeId: mode.id });
              updateVoteCardsDom();
            });
            grid.appendChild(card);
          }
        }

        const subEl = document.getElementById('mp-vote-sub');
        if (subEl) subEl.textContent = `남은 투표 시간 ${sec}초 · 플레이어들의 투표권 중 룰렛으로 1개가 선택됩니다.`;
        const barEl = document.getElementById('mp-vote-bar');
        if (barEl) barEl.style.width = `${pct}%`;
        updateVoteCardsDom();
        return;
      }

      // 4) Roulette animation phase (server-clock driven cubic ease-out)
      if (state.phase === 'roulette') {
        const key = `${state.phaseEndsAtMs}:${state.winningTicketIndex}:${state.rouletteTickets.length}`;
        if (state.renderedOverlayPhase !== 'roulette' || state.rouletteBuiltKey !== key) {
          state.renderedOverlayPhase = 'roulette';
          buildRouletteOverlay();
        }

        const spinDurationMs = 3400;
        const elapsed = Math.max(0, now - state.rouletteStartedAtMs);
        const progress = Math.min(1, elapsed / spinDurationMs);
        const eased = 1 - Math.pow(1 - progress, 4);
        const offsetPx = eased * state.rouletteTargetOffsetPx;

        const track = document.getElementById('mp-roulette-track');
        if (track) {
          track.style.transform = `translate3d(${-offsetPx.toFixed(1)}px, 0, 0)`;
          if (progress >= 1) {
            const winEl = track.querySelector('[data-winner="1"]');
            if (winEl) winEl.classList.add('winner');
          }
        }

        const resEl = document.getElementById('mp-roulette-result');
        if (resEl) {
          if (progress >= 1) {
            const winTicket = state.rouletteTickets[state.winningTicketIndex ?? 0];
            const mode = state.selectedMode || findMode(state.selectedModeId);
            resEl.textContent = `🎉 당첨! ${mode ? mode.name : state.selectedModeId} (${winTicket ? winTicket.playerName + '의 투표권' : '추첨'})`;
          } else {
            resEl.textContent = '🎰 투표권 룰렛이 돌아가는 중...';
          }
        }
        return;
      }

      // 5) Synchronized 3 · 2 · 1 · START! Countdown
      if (state.phase === 'countdown') {
        const remMs = state.phaseEndsAtMs ? Math.max(0, state.phaseEndsAtMs - now) : 0;
        const step = remMs > 2400 ? '3' : remMs > 1400 ? '2' : remMs > 400 ? '1' : 'START!';
        const mode = state.selectedMode || findMode(state.selectedModeId);

        if (state.renderedOverlayPhase !== 'countdown' || state.lastCountdownStep !== step) {
          state.renderedOverlayPhase = 'countdown';
          state.lastCountdownStep = step;
          elMatchOverlay.className = 'mp-match-overlay transparent';
          elMatchOverlay.innerHTML = `
            <div class="mp-countdown-box">
              <div class="mp-countdown-num${step === 'START!' ? ' go' : ''}">${step}</div>
              <div class="mp-countdown-mode">${mode ? `${mode.icon} ${mode.name}` : '게임 시작 준비!'}</div>
            </div>
          `;
        }
        return;
      }

      // 6) Ended phase
      if (state.phase === 'ended') {
        const remSec = state.phaseEndsAtMs ? Math.max(0, Math.ceil((state.phaseEndsAtMs - now) / 1000)) : 0;
        if (state.renderedOverlayPhase !== 'ended') {
          state.renderedOverlayPhase = 'ended';
          const top = state.players[0];
          elMatchOverlay.className = 'mp-match-overlay';
          elMatchOverlay.innerHTML = `
            <div class="mp-stage-card">
              <span class="mp-stage-badge">🏁 라운드 종료</span>
              <h2 class="mp-stage-title">${top ? `🏆 1위: ${top.name}` : '라운드 종료!'}</h2>
              <p class="mp-stage-sub" id="mp-end-sub">${remSec}초 후 다음 라운드 대기실로 이동합니다...</p>
            </div>
          `;
        } else {
          const subEl = document.getElementById('mp-end-sub');
          if (subEl) subEl.textContent = `${remSec}초 후 다음 라운드 대기실로 이동합니다...`;
        }
      }
    }

    function updateVoteCardsDom() {
      const grid = document.getElementById('mp-vote-grid');
      if (!grid) return;
      for (const card of grid.querySelectorAll('.mp-vote-card')) {
        const modeId = card.dataset.modeId;
        const count = state.votes[modeId] || 0;
        const isMine = state.myVotedModeId === modeId;
        card.classList.toggle('voted', isMine);
        const cEl = card.querySelector(`[data-count-for="${modeId}"]`);
        if (cEl) cEl.textContent = `${count}표`;
        const mEl = card.querySelector(`[data-mine-for="${modeId}"]`);
        if (mEl) mEl.textContent = isMine ? '✓ 내 투표권 선택됨' : '';
      }
    }

    // ============================================================================
    // REST API Integration (/api/time, /api/modes, /api/rooms)
    // ============================================================================
    async function syncServerTimeViaApi() {
      try {
        const t0 = performance.now();
        const res = await fetch('/api/time');
        if (!res.ok) return;
        const rtt = performance.now() - t0;
        const data = await res.json();
        syncClockFromServer(data.serverTimeMs, rtt);
      } catch (_) { /* ignore */ }
    }

    async function refreshRoomsFromApi() {
      try {
        const res = await fetch('/api/rooms');
        if (!res.ok) return;
        const data = await res.json();
        if (typeof data.serverTimeMs === 'number') syncClockFromServer(data.serverTimeMs, 10);
        if (Array.isArray(data.rooms) && data.rooms.length > 0) {
          state.servers = data.rooms;
          renderServerList();
          if (!state.connected) updateUiChrome();
        }
      } catch (_) { /* ignore */ }
    }

    async function loadModesFromApi() {
      try {
        const res = await fetch('/api/modes');
        if (!res.ok) return;
        const data = await res.json();
        if (Array.isArray(data.modes) && data.modes.length > 0) {
          state.modes = data.modes;
        }
      } catch (_) { /* ignore */ }
    }

    async function createRoomViaApi(customName) {
      try {
        const res = await fetch('/api/rooms', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roomId: customName || undefined }),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data.room && data.room.id) {
          await refreshRoomsFromApi();
          selectOrSwitchServer(data.room.id);
          showToast(`✨ 새 방 #${data.room.id} 생성 완료!`);
        }
      } catch (_) { /* ignore */ }
    }

    function sendJson(obj) {
      if (state.ws && state.ws.readyState === WebSocket.OPEN) {
        state.ws.send(JSON.stringify(obj));
      }
    }

    function clearStageEntities() {
      state.avatars.clear();
      state.eatRings.length = 0;
      state.players = [];
      state.roomUsers = [];
      bearRenderer.clear();
      if (ctx2d) ctx2d.clearRect(0, 0, hudOverlay.width, hudOverlay.height);
    }

    function applyPhaseData(msg) {
      if (typeof msg.serverTimeMs === 'number') syncClockFromServer(msg.serverTimeMs, state.rttMs || 10);
      const prevPhase = state.phase;
      if (msg.phase) state.phase = msg.phase;
      if (msg.phaseEndsAtMs !== undefined) state.phaseEndsAtMs = msg.phaseEndsAtMs;
      if (msg.matchStartedAtMs !== undefined) state.matchStartedAtMs = msg.matchStartedAtMs;
      if (msg.matchEndsAtMs !== undefined) state.matchEndsAtMs = msg.matchEndsAtMs;
      if (msg.selectedModeId !== undefined) state.selectedModeId = msg.selectedModeId;
      if (msg.selectedMode !== undefined) state.selectedMode = msg.selectedMode;
      if (Array.isArray(msg.modes) && msg.modes.length > 0) state.modes = msg.modes;
      if (msg.votes) state.votes = msg.votes;
      if (msg.playerVotes && state.myId && msg.playerVotes[state.myId]) {
        state.myVotedModeId = msg.playerVotes[state.myId];
      } else if (state.phase === 'waiting' || (prevPhase !== 'voting' && state.phase === 'voting')) {
        state.myVotedModeId = null;
      }
      if (typeof msg.minPlayers === 'number') state.minPlayers = msg.minPlayers;
      if (typeof msg.readyCount === 'number') state.readyCount = msg.readyCount;
      if (typeof msg.requiredMajority === 'number') state.requiredMajority = msg.requiredMajority;
      if (Array.isArray(msg.readyPlayerIds)) {
        state.readyPlayerIds = msg.readyPlayerIds;
        state.myReady = !!(state.myId && msg.readyPlayerIds.includes(state.myId));
      } else if (state.phase !== 'waiting') {
        state.readyPlayerIds = [];
        state.myReady = false;
      }
      if (Array.isArray(msg.rouletteTickets)) state.rouletteTickets = msg.rouletteTickets;
      if (typeof msg.winningTicketIndex === 'number') state.winningTicketIndex = msg.winningTicketIndex;

      // Reset bear to Lv.1 white when new match transitions into playing
      if (prevPhase !== 'playing' && state.phase === 'playing') {
        state.myKills = 0;
        state.myEatenUntilMs = 0;
        state.clearSent = false;
        triggerLocalBearReset();
      }
    }

    function syncSnapshot(players) {
      if (!state.myId) return;
      state.players = players;
      const seen = new Set();
      for (const p of players) {
        if (p.id === state.myId) continue;
        seen.add(p.id);
        let av = state.avatars.get(p.id);
        if (!av) {
          av = {
            id: p.id, name: p.name,
            cx: p.x, cy: p.y, cz: p.z, tx: p.x, ty: p.y, tz: p.z,
            cyaw: p.yaw, tyaw: p.yaw,
            cscale: p.scale || 2, tscale: p.scale || 2,
            scaleLevel: p.scaleLevel || 1,
            cr: p.r, cg: p.g, cb: p.b, tr: p.r, tg: p.g, tb: p.b,
            anim: p.anim || 'idle',
            score: p.score || 0,
            cleared: !!p.cleared,
            clearRank: p.clearRank || 0,
            kills: p.kills || 0,
            eatenUntilMs: p.eatenUntilMs || 0,
            shieldUntilMs: p.shieldUntilMs || 0,
            animOffset: Math.random() * 5,
          };
          state.avatars.set(p.id, av);
        } else {
          const jumpDistSq = (p.x - av.cx) ** 2 + (p.y - av.cy) ** 2 + (p.z - av.cz) ** 2;
          if (jumpDistSq > 900) { av.cx = p.x; av.cy = p.y; av.cz = p.z; }
          av.name = p.name;
          av.tx = p.x; av.ty = p.y; av.tz = p.z;
          av.tyaw = p.yaw;
          av.tscale = p.scale || 2;
          av.scaleLevel = p.scaleLevel || 1;
          av.tr = p.r; av.tg = p.g; av.tb = p.b;
          av.anim = p.anim || 'idle';
          av.score = p.score || 0;
          av.cleared = !!p.cleared;
          av.clearRank = p.clearRank || 0;
          av.kills = p.kills || 0;
          av.eatenUntilMs = p.eatenUntilMs || 0;
          av.shieldUntilMs = p.shieldUntilMs || 0;
        }
      }
      for (const id of Array.from(state.avatars.keys())) {
        if (!seen.has(id)) state.avatars.delete(id);
      }
      renderPlayersList();
    }

    function cleanupSocket() {
      if (state.pingTimer) { clearInterval(state.pingTimer); state.pingTimer = null; }
      if (state.reconnectTimer) { clearTimeout(state.reconnectTimer); state.reconnectTimer = null; }
      if (state.ws) {
        const old = state.ws;
        state.ws = null;
        try { old.close(); } catch (_) { /* ignore */ }
      }
      state.connected = false;
      state.activeServer = null;
      state.activeServerLabel = '';
      state.rttMs = null;
      state.phase = 'waiting';
      state.phaseEndsAtMs = null;
      state.selectedModeId = null;
      state.selectedMode = null;
      state.myEatenUntilMs = 0;
      state.myShieldUntilMs = 0;
    }

    function connectToSelectedServer() {
      cleanupSocket();
      state.joinBlockedByLock = false;
      const nickname = (elNickInput.value || '').trim() || '젤리곰';
      const serverId = normalizeServerId(state.selectedServer);
      state.nickname = nickname;
      state.selectedServer = serverId;
      localStorage.setItem('jelly_mp_nick', state.nickname);
      localStorage.setItem('jelly_mp_server', state.selectedServer);

      void bearRenderer.ensureAssetsLoaded();

      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${location.host}/ws/jelly`);
      state.ws = ws;
      updateUiChrome();

      ws.addEventListener('open', () => {
        if (state.ws !== ws) return;
        state.connected = true;
        state.reconnectAttempts = 0;
        state.lobbyOpen = false;
        sendJson({ type: 'join', nickname: state.nickname, room: state.selectedServer, clientType: 'game' });
        state.pingTimer = setInterval(() => {
          state.lastPingSentAt = performance.now();
          sendJson({ type: 'ping', clientTimeMs: Date.now() });
        }, 4000);
        updateUiChrome();
      });

      ws.addEventListener('message', (event) => {
        if (state.ws !== ws) return;
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }

        switch (msg.type) {
          case 'join_rejected': {
            state.joinBlockedByLock = true;
            if (Array.isArray(msg.servers)) state.servers = msg.servers;
            cleanupSocket();
            clearStageEntities();
            state.lobbyOpen = true;
            updateUiChrome();
            showToast(msg.content || '🔒 이미 게임이 시작된 방입니다. 다른 방을 선택해 주세요.');
            break;
          }

          case 'welcome': {
            const changedStage = state.activeServer && state.activeServer !== msg.room;
            clearStageEntities();
            elChatLog.innerHTML = '';

            state.myId = msg.playerId || null;
            state.activeServer = msg.room || state.selectedServer;
            state.selectedServer = state.activeServer;
            state.activeServerLabel = msg.serverLabel || getServerLabel(state.activeServer);
            state.targetColor = msg.targetColor || null;
            state.targetScaleLevel = msg.targetScaleLevel || null;
            if (Array.isArray(msg.servers)) state.servers = msg.servers;
            if (Array.isArray(msg.users)) state.roomUsers = msg.users;

            applyPhaseData(msg);
            if (Array.isArray(msg.players)) syncSnapshot(msg.players);

            updateUiChrome();
            sendCurrentStateNow();
            const notice = changedStage
              ? `🎪 ${state.activeServerLabel}(#${state.activeServer})로 이동했습니다!`
              : `🎪 ${state.activeServerLabel}(#${state.activeServer})에 입장했습니다!`;
            appendChat('', notice, true);
            showToast(notice);
            break;
          }

          case 'phase_update':
          case 'ready_update':
            applyPhaseData(msg);
            if (msg.content) {
              appendChat('', msg.content, true);
              showToast(msg.content);
            }
            updateUiChrome();
            renderPlayersList();
            break;

          case 'vote_update':
            applyPhaseData(msg);
            if (msg.content) appendChat('', msg.content, true);
            updateVoteCardsDom();
            break;

          case 'player_eaten':
            if (typeof msg.serverTimeMs === 'number') syncClockFromServer(msg.serverTimeMs, state.rttMs || 10);
            if (msg.content) {
              appendChat('', msg.content, true);
              showToast(msg.content);
            }
            if (msg.victimId === state.myId) {
              state.myEatenUntilMs = msg.respawnAtMs || (serverNow() + 3000);
              state.myShieldUntilMs = msg.shieldUntilMs || (serverNow() + 6500);
              state.myEatenBy = msg.killerName || '상대방';
              state.pendingRespawnReset = true;
            }
            break;

          case 'room_list':
            if (Array.isArray(msg.servers)) {
              state.servers = msg.servers;
              renderServerList();
            }
            break;

          case 'user_list':
            if (Array.isArray(msg.users)) {
              state.roomUsers = msg.users;
              renderPlayersList();
            }
            break;

          case 'room_goal':
            state.targetColor = msg.targetColor || state.targetColor;
            state.targetScaleLevel = msg.targetScaleLevel || state.targetScaleLevel;
            renderPlayersList();
            break;

          case 'players_snapshot':
            if (msg.room && state.activeServer && msg.room.toLowerCase() !== state.activeServer.toLowerCase()) return;
            if (typeof msg.serverTimeMs === 'number') syncClockFromServer(msg.serverTimeMs, state.rttMs || 10);
            if (msg.phase && msg.phase !== state.phase) applyPhaseData(msg);
            else {
              if (typeof msg.readyCount === 'number') state.readyCount = msg.readyCount;
              if (typeof msg.requiredMajority === 'number') state.requiredMajority = msg.requiredMajority;
              if (Array.isArray(msg.readyPlayerIds)) {
                state.readyPlayerIds = msg.readyPlayerIds;
                state.myReady = !!(state.myId && msg.readyPlayerIds.includes(state.myId));
              }
              if (msg.phaseEndsAtMs !== undefined) state.phaseEndsAtMs = msg.phaseEndsAtMs;
            }
            if (Array.isArray(msg.players)) syncSnapshot(msg.players);
            break;

          case 'jelly_eaten':
            if (typeof msg.x === 'number' && typeof msg.y === 'number' && typeof msg.z === 'number') {
              state.eatRings.push({ x: msg.x, y: msg.y, z: msg.z, born: performance.now() });
            }
            break;

          case 'player_cleared':
            if (msg.content) {
              appendChat('', msg.content, true);
              showToast(msg.content);
            }
            break;

          case 'player_left':
            if (msg.playerId) state.avatars.delete(msg.playerId);
            if (msg.content) appendChat('', msg.content, true);
            break;

          case 'chat':
            appendChat(msg.sender || '익명', msg.content || '', false, msg.clientType);
            break;

          case 'system':
            if (msg.content) {
              appendChat('', msg.content, true);
              showToast(msg.content);
            }
            break;

          case 'pong':
            if (state.lastPingSentAt > 0) {
              state.rttMs = Math.max(1, Math.round(performance.now() - state.lastPingSentAt));
              elRtt.textContent = `${state.rttMs}ms`;
              if (typeof msg.serverTimeMs === 'number') {
                syncClockFromServer(msg.serverTimeMs, state.rttMs);
              }
            }
            break;

          case 'error':
            if (msg.content) showToast(`⚠️ ${msg.content}`);
            break;
        }
      });

      ws.addEventListener('close', () => {
        if (state.ws !== ws) return;
        cleanupSocket();
        clearStageEntities();
        renderPlayersList();
        updateUiChrome();

        if (state.inStageFlow && !state.joinBlockedByLock) {
          const delay = Math.min(10000, 1000 * Math.pow(2, state.reconnectAttempts));
          state.reconnectAttempts++;
          state.reconnectTimer = setTimeout(() => {
            if (state.inStageFlow && !state.joinBlockedByLock) connectToSelectedServer();
          }, delay);
        }
      });
    }

    function leaveStage() {
      state.inStageFlow = false;
      state.joinBlockedByLock = false;
      cleanupSocket();
      clearStageEntities();
      elMatchOverlay.classList.add('hidden');
      elMatchHud.classList.add('hidden');
      state.lobbyOpen = true;
      void refreshRoomsFromApi();
      updateUiChrome();
    }

    function selectOrSwitchServer(rawServerId) {
      const nextId = normalizeServerId(rawServerId);
      state.selectedServer = nextId;
      state.joinBlockedByLock = false;
      localStorage.setItem('jelly_mp_server', nextId);

      if (state.connected && state.ws && state.ws.readyState === WebSocket.OPEN) {
        if (state.activeServer && state.activeServer.toLowerCase() === nextId.toLowerCase()) {
          state.lobbyOpen = false;
          updateUiChrome();
          return;
        }
        state.lobbyOpen = false;
        sendJson({ type: 'change_room', room: nextId });
        updateUiChrome();
      } else if (state.inStageFlow) {
        // Player was previously blocked from a locked room and now picked an open room -> connect immediately!
        connectToSelectedServer();
      } else {
        updateUiChrome();
        showToast(`${getServerLabel(nextId)} 선택됨 — START를 누르면 입장합니다.`);
      }
    }

    // UI Events
    elStatusPill.addEventListener('click', () => {
      state.lobbyOpen = !state.lobbyOpen;
      if (state.lobbyOpen) void refreshRoomsFromApi();
      updateUiChrome();
    });

    elLobbyClose.addEventListener('click', () => {
      state.lobbyOpen = false;
      updateUiChrome();
    });

    elRosterToggle.addEventListener('click', () => {
      state.lobbyOpen = false;
      state.rosterOpen = !state.rosterOpen;
      updateUiChrome();
    });

    elNickInput.addEventListener('change', () => {
      const nick = elNickInput.value.trim();
      if (nick) localStorage.setItem('jelly_mp_nick', nick);
    });

    elCustomApply.addEventListener('click', () => {
      const val = elCustomServer.value.trim();
      elCustomServer.value = '';
      void createRoomViaApi(val);
    });

    elCustomServer.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        elCustomApply.click();
      }
    });

    elChatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = elChatInput.value.trim();
      if (text && state.connected) sendJson({ type: 'chat', content: text });
      elChatInput.value = '';
      elChatInput.blur();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden && state.connected) {
        sendCurrentStateNow();
      } else if (!document.hidden) {
        if (state.inStageFlow && !state.connected && !state.joinBlockedByLock) {
          state.reconnectAttempts = 0;
          connectToSelectedServer();
        } else if (state.connected) {
          sendCurrentStateNow();
        }
      }
    });

    window.addEventListener('blur', () => {
      if (state.connected) sendCurrentStateNow();
    });

    setInterval(() => {
      if (state.connected) sendCurrentStateNow();
    }, 150);

    setInterval(() => {
      if (!state.connected || state.lobbyOpen) void refreshRoomsFromApi();
    }, 3500);

    void syncServerTimeViaApi();
    void loadModesFromApi();
    void refreshRoomsFromApi();
    updateUiChrome();

    // ============================================================================
    // 5. Screen Transition Watcher + 20Hz Sync + 3D/2D Render Loop
    // ============================================================================
    let prevLoopMs = performance.now();

    function sendCurrentStateNow() {
      if (!state.connected) return;
      const dbg = window.__jellyDebug;
      if (!dbg || typeof dbg.getStatus !== 'function' || typeof dbg.getPlayerPos !== 'function') return;
      const status = dbg.getStatus();
      const pos = dbg.getPlayerPos();
      const vis = typeof dbg.getPlayerVisual === 'function' ? dbg.getPlayerVisual() : { mode: 0 };
      const anim = status.outcome === 1 || status.outcome === 3 ? 'fail' : vis.mode === 2 ? 'jump' : vis.mode === 1 ? 'move' : 'idle';
      const rc = status.renderedColor || { r: 255, g: 255, b: 255 };
      state.lastSendAt = performance.now();
      sendJson({
        type: 'state',
        x: pos.x, y: pos.y, z: pos.z,
        yaw: cameraCapture.hasPlayerYaw ? cameraCapture.playerYaw : state.fallbackYaw,
        scale: status.modelScale || 2,
        scaleLevel: status.level || 1,
        r: Math.round(rc.r), g: Math.round(rc.g), b: Math.round(rc.b),
        anim,
        score: status.score || 0,
        cleared: status.outcome === 2,
      });
    }

    function applyMode2InverseSpeed(status) {
      if (!status || typeof status.moveSpeed !== 'number') return;
      const inMode2Playing = state.connected && state.phase === 'playing' && state.selectedModeId === 'eat_battle';

      if (inMode2Playing) {
        // Inverse-proportional slowdown as modelScale grows (scale 2 -> 100%, 6 -> 89%, 10 -> 80%, 14 -> 72%, 18 -> 66%)
        const scale = Math.max(2, typeof status.modelScale === 'number' ? status.modelScale : 2);
        const factor = 1 / (1 + 0.032 * (scale - 2));
        status.moveSpeed = state.baseMoveSpeed * factor;
        state.currentSpeedPct = Math.round(factor * 100);
        state.mode2SpeedActive = true;
      } else if (state.mode2SpeedActive) {
        // Restore original Mode 1 speed curve when leaving Mode 2
        const lv = Math.max(1, status.level || 1);
        status.moveSpeed = state.baseMoveSpeed * Math.pow(1.2, lv - 1);
        state.currentSpeedPct = 100;
        state.mode2SpeedActive = false;
      }
    }

    function handleScreenAndNetwork(nowMs) {
      const dbg = window.__jellyDebug;
      if (!dbg || typeof dbg.getScreen !== 'function' || typeof dbg.getStatus !== 'function') return;

      const screen = dbg.getScreen();
      const status = dbg.getStatus();
      const pos = dbg.getPlayerPos();

      applyMode2InverseSpeed(status);

      if (screen >= 6 && !state.inStageFlow) {
        state.inStageFlow = true;
        state.clearSent = false;
        connectToSelectedServer();
      }

      if (state.inStageFlow && state.prevScreen >= 6 && screen <= 2) {
        leaveStage();
      }

      if (state.prevScreen !== 2 && screen === 2 && !state.connected) {
        state.lobbyOpen = true;
        void refreshRoomsFromApi();
        updateUiChrome();
      }

      // Respawn reset after eaten cooldown ends in Mode 2
      if (state.pendingRespawnReset && state.myEatenUntilMs > 0 && serverNow() >= state.myEatenUntilMs) {
        state.pendingRespawnReset = false;
        triggerLocalBearReset();
        showToast('🛡️ 부활 완료! 3.5초 보호막이 적용되었습니다.');
      }

      if (state.connected) {
        if ((state.prevScreen >= 8 && screen === 7) || (state.prevScore > 0 && status.score === 0)) {
          state.clearSent = false;
          sendJson({ type: 'restart' });
        }

        if (state.prevScore >= 0 && status.score > state.prevScore && screen >= 8) {
          sendJson({ type: 'jelly_eat', x: pos.x, y: pos.y, z: pos.z });
        }
        state.prevScore = status.score;

        if (status.outcome === 2 && !state.clearSent && state.phase === 'playing') {
          state.clearSent = true;
          const clearSec = state.matchStartedAtMs ? Math.max(1, (serverNow() - state.matchStartedAtMs) / 1000) : 1;
          sendJson({ type: 'cleared', stars: status.stars || 2, clearTime: clearSec });
        }

        if (state.prevPos) {
          const dx = pos.x - state.prevPos.x, dz = pos.z - state.prevPos.z;
          if (dx * dx + dz * dz > 1e-4) state.fallbackYaw = Math.atan2(dx, dz);
        }
        state.prevPos = { x: pos.x, y: pos.y, z: pos.z };

        if (nowMs - state.lastSendAt >= 50) {
          sendCurrentStateNow();
        }
      }

      state.prevScreen = screen;
    }

    function draw2DOverlay(nowMs, showWorld, sNow) {
      if (!ctx2d) return;
      const w = gameCanvas.width || 1, h = gameCanvas.height || 1;
      if (hudOverlay.width !== w || hudOverlay.height !== h) {
        hudOverlay.width = w;
        hudOverlay.height = h;
      }
      ctx2d.clearRect(0, 0, w, h);
      if (!showWorld || !cameraCapture.valid) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

      for (let i = state.eatRings.length - 1; i >= 0; i--) {
        const ring = state.eatRings[i];
        const age = (nowMs - ring.born) / 650;
        if (age >= 1) { state.eatRings.splice(i, 1); continue; }
        const pt = projectWorldToScreen(cameraCapture.vp, ring.x, ring.y + 0.6, ring.z, w, h);
        if (!pt) continue;
        ctx2d.save();
        ctx2d.beginPath();
        ctx2d.arc(pt.x, pt.y, (10 + age * 28) * dpr, 0, Math.PI * 2);
        ctx2d.strokeStyle = `rgba(255, 226, 130, ${(1 - age) * 0.85})`;
        ctx2d.lineWidth = 3 * dpr;
        ctx2d.stroke();
        ctx2d.restore();
      }

      ctx2d.save();
      ctx2d.textAlign = 'center';
      ctx2d.textBaseline = 'middle';
      const fontSize = Math.round(12 * dpr);
      ctx2d.font = `700 ${fontSize}px Pretendard, system-ui, sans-serif`;

      const dbg = window.__jellyDebug;
      const myPos = dbg && typeof dbg.getPlayerPos === 'function' ? dbg.getPlayerPos() : null;
      const myStatus = dbg && typeof dbg.getStatus === 'function' ? dbg.getStatus() : null;
      const isBattle = state.phase === 'playing' && state.selectedModeId === 'eat_battle';

      for (const av of state.avatars.values()) {
        if (av.eatenUntilMs > sNow) continue;
        const headY = av.cy + Math.max(1.5, av.cscale * 1.15);
        const pt = projectWorldToScreen(cameraCapture.vp, av.cx, headY, av.cz, w, h);

        const margin = 36 * dpr;
        const isOffScreen = !pt || pt.x < margin || pt.x > w - margin || pt.y < margin || pt.y > h - margin;
        if (isOffScreen && pt) {
          const cx = w * 0.5, cy = h * 0.5;
          const angle = Math.atan2(pt.y - cy, pt.x - cx);
          const halfW = cx - margin, halfH = cy - margin;
          const distToEdge = Math.min(
            Math.abs(Math.cos(angle)) > 1e-4 ? halfW / Math.abs(Math.cos(angle)) : 1e9,
            Math.abs(Math.sin(angle)) > 1e-4 ? halfH / Math.abs(Math.sin(angle)) : 1e9
          );
          const ex = cx + Math.cos(angle) * distToEdge;
          const ey = cy + Math.sin(angle) * distToEdge;
          const distM = myPos ? Math.round(Math.hypot(av.cx - myPos.x, av.cz - myPos.z)) : 0;
          const arrowLabel = `${av.name} (${distM}m)`;
          const m = ctx2d.measureText(arrowLabel);
          const pw = m.width + 26 * dpr, ph = 22 * dpr;
          const clampedX = Math.max(pw * 0.5 + 8 * dpr, Math.min(w - pw * 0.5 - 8 * dpr, ex));
          const clampedY = Math.max(ph * 0.5 + 56 * dpr, Math.min(h - ph * 0.5 - 14 * dpr, ey));

          ctx2d.beginPath();
          ctx2d.roundRect(clampedX - pw * 0.5, clampedY - ph * 0.5, pw, ph, ph * 0.5);
          ctx2d.fillStyle = 'rgba(20, 12, 16, 0.84)';
          ctx2d.fill();
          ctx2d.lineWidth = 1.4 * dpr;
          ctx2d.strokeStyle = `rgb(${Math.round(av.cr)}, ${Math.round(av.cg)}, ${Math.round(av.cb)})`;
          ctx2d.stroke();
          ctx2d.fillStyle = '#fff7ed';
          ctx2d.fillText(arrowLabel, clampedX + 4 * dpr, clampedY + 0.5 * dpr);

          ctx2d.save();
          ctx2d.translate(clampedX - pw * 0.5 + 11 * dpr, clampedY);
          ctx2d.rotate(angle);
          ctx2d.beginPath();
          ctx2d.moveTo(5 * dpr, 0);
          ctx2d.lineTo(-4 * dpr, -4 * dpr);
          ctx2d.lineTo(-4 * dpr, 4 * dpr);
          ctx2d.closePath();
          ctx2d.fillStyle = `rgb(${Math.round(av.cr)}, ${Math.round(av.cg)}, ${Math.round(av.cb)})`;
          ctx2d.fill();
          ctx2d.restore();
          continue;
        }
        if (!pt) continue;

        let battleTag = '';
        let borderColor = av.cleared ? 'rgba(253, 224, 71, 0.9)' : 'rgba(255, 224, 194, 0.5)';
        if (isBattle && myStatus) {
          if (av.shieldUntilMs > sNow) {
            battleTag = ' 🛡️';
            borderColor = 'rgba(253, 224, 71, 0.95)';
          } else if (myStatus.level > av.scaleLevel || myStatus.modelScale >= av.cscale * 1.12) {
            battleTag = ' 🍽️먹기';
            borderColor = 'rgba(52, 211, 153, 0.95)';
          } else if (av.scaleLevel > myStatus.level || av.cscale >= myStatus.modelScale * 1.12) {
            battleTag = ' ⚠️위험';
            borderColor = 'rgba(251, 113, 133, 0.95)';
          }
        }

        const label = av.cleared && av.clearRank > 0
          ? `🏆 ${av.clearRank}등 ${av.name}`
          : `${av.name} Lv.${av.scaleLevel}${battleTag}`;
        const metrics = ctx2d.measureText(label);
        const padX = 10 * dpr, dotR = 4 * dpr;
        const boxW = metrics.width + padX * 2 + dotR * 2 + 6 * dpr;
        const boxH = 22 * dpr;
        const bx = pt.x - boxW * 0.5, by = pt.y - boxH * 0.5;

        ctx2d.beginPath();
        ctx2d.roundRect(bx, by, boxW, boxH, boxH * 0.5);
        ctx2d.fillStyle = 'rgba(20, 12, 16, 0.8)';
        ctx2d.fill();
        ctx2d.lineWidth = 1.4 * dpr;
        ctx2d.strokeStyle = borderColor;
        ctx2d.stroke();

        ctx2d.beginPath();
        ctx2d.arc(bx + padX + dotR, pt.y, dotR, 0, Math.PI * 2);
        ctx2d.fillStyle = `rgb(${Math.round(av.cr)}, ${Math.round(av.cg)}, ${Math.round(av.cb)})`;
        ctx2d.fill();

        ctx2d.fillStyle = av.cleared ? '#fef08a' : '#fff7ed';
        ctx2d.fillText(label, pt.x + dotR + 3 * dpr, pt.y + 0.5 * dpr);
      }
      ctx2d.restore();
    }

    function tick(nowMs) {
      const dt = Math.min(0.1, Math.max(0.001, (nowMs - prevLoopMs) / 1000));
      prevLoopMs = nowMs;

      handleScreenAndNetwork(nowMs);
      updateMatchOverlay();
      updateMatchHudBar();

      const lerp = 1 - Math.exp(-18 * dt);
      for (const av of state.avatars.values()) {
        av.cx += (av.tx - av.cx) * lerp;
        av.cy += (av.ty - av.cy) * lerp;
        av.cz += (av.tz - av.cz) * lerp;
        let dyaw = av.tyaw - av.cyaw;
        while (dyaw > Math.PI) dyaw -= Math.PI * 2;
        while (dyaw < -Math.PI) dyaw += Math.PI * 2;
        av.cyaw += dyaw * lerp;
        av.cscale += (av.tscale - av.cscale) * lerp;
        av.cr += (av.tr - av.cr) * lerp;
        av.cg += (av.tg - av.cg) * lerp;
        av.cb += (av.tb - av.cb) * lerp;
      }

      const dbg = window.__jellyDebug;
      const screen = dbg && typeof dbg.getScreen === 'function' ? dbg.getScreen() : 0;
      const showWorld = state.connected && screen >= 8 && cameraCapture.valid;
      const sNow = serverNow();

      bearRenderer.syncSize(gameCanvas);
      if (showWorld && state.avatars.size > 0) {
        bearRenderer.render(state.avatars, cameraCapture.vp, cameraCapture.pos, nowMs / 1000, sNow);
      } else {
        bearRenderer.clear();
      }
      draw2DOverlay(nowMs, showWorld, sNow);

      requestAnimationFrame(tick);
    }

    requestAnimationFrame(tick);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootBridge);
  } else {
    bootBridge();
  }
})();
