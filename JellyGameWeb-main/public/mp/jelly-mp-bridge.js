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
    renderWidth: 0,
    renderHeight: 0,
    valid: false,
    lastFrameMs: 0,
    playerYaw: 0,
    hasPlayerYaw: false,
  };

  const bridgeFlags = {
    hideOriginalJellies: false,
    forcePlayerColor: null, // [r, g, b] in 0..1 when Mode 4 locks player color
    paintJellies: null, // interpolated Mode 4 jellies to render inside #gl-canvas with real depth testing
    staticJellyGeom: null, // { verts, indices, indexCount }
    staticJellyNorm: null, // Float32Array(16)
    staticJellyImage: null, // HTMLImageElement when loaded
    lightDir: [-0.11, 0.76, 0.64],
  };

  function hasDirectCameraApi() {
    return !!(window.__jellyDebug && typeof window.__jellyDebug.getCameraState === 'function');
  }

  function hasDirectHideJelliesApi() {
    return !!(window.__jellyDebug && typeof window.__jellyDebug.setHideOriginalJellies === 'function');
  }

  function hasDirectSuspendWorldApi() {
    return !!(window.__jellyDebug && typeof window.__jellyDebug.setSuspendWorldRender === 'function');
  }

  function hasDirectResetBearApi() {
    return !!(window.__jellyDebug && typeof window.__jellyDebug.resetBearForMatch === 'function');
  }

  function hasSceneManagerApi() {
    return !!(window.__jellyDebug && typeof window.__jellyDebug.syncMultiplayer === 'function');
  }

  function hasNativeRemoteBearsApi() {
    return !!(window.__jellyDebug && window.__jellyDebug.supportsNativeRemoteBears);
  }

  function hasPostRenderHookApi() {
    return !!(window.__jellyDebug && typeof window.__jellyDebug.setPostRenderHook === 'function');
  }

  function syncCameraFromDebug() {
    if (!hasDirectCameraApi()) return false;
    try {
      const cs = window.__jellyDebug.getCameraState();
      if (!cs) return false;
      if (typeof cs.renderWidth === 'number' && cs.renderWidth > 0) cameraCapture.renderWidth = cs.renderWidth;
      if (typeof cs.renderHeight === 'number' && cs.renderHeight > 0) cameraCapture.renderHeight = cs.renderHeight;
      cameraCapture.valid = !!cs.valid;
      if (cs.valid) {
        if (cs.vp && cs.vp.length >= 16) cameraCapture.vp.set(cs.vp);
        if (cs.view && cs.view.length >= 16) cameraCapture.view.set(cs.view);
        if (cs.pos && cs.pos.length >= 3) {
          cameraCapture.pos[0] = cs.pos[0];
          cameraCapture.pos[1] = cs.pos[1];
          cameraCapture.pos[2] = cs.pos[2];
        }
        cameraCapture.lastFrameMs = performance.now();
      }
      if (cs.hasPlayerYaw && typeof cs.playerYaw === 'number') {
        cameraCapture.playerYaw = cs.playerYaw;
        cameraCapture.hasPlayerYaw = true;
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  (function installWebGLSpy() {
    if (typeof WebGL2RenderingContext === 'undefined') return;
    const proto = WebGL2RenderingContext.prototype;
    const origGetUniformLocation = proto.getUniformLocation;
    const origUseProgram = proto.useProgram;
    const origUniformMatrix4fv = proto.uniformMatrix4fv;
    const origUniform1i = proto.uniform1i;
    const origUniform2f = proto.uniform2f;
    const origUniform3f = proto.uniform3f;
    const origUniform4f = proto.uniform4f;
    const origDrawElements = proto.drawElements;

    const programUniforms = new WeakMap();
    const glState = new WeakMap();
    const mainPaintHelpers = new WeakMap();

    function getOrCreateMainPaintHelper(gl) {
      let h = mainPaintHelpers.get(gl);
      if (h) {
        if (!h.texUploaded && bridgeFlags.staticJellyImage) {
          gl.bindTexture(gl.TEXTURE_2D, h.tex);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bridgeFlags.staticJellyImage);
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          h.texUploaded = true;
        }
        return h;
      }
      if (!bridgeFlags.staticJellyGeom) return null;

      const compile = (type, src) => {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null;
      };
      const vs = compile(gl.VERTEX_SHADER, `#version 300 es
        precision highp float;
        layout(location=0) in vec3 aPos;
        layout(location=1) in vec3 aNormal;
        layout(location=2) in vec2 aUv;
        uniform mat4 uViewProj;
        uniform mat4 uModel;
        out vec3 vWorldPos;
        out vec3 vNormal;
        out vec2 vUv;
        void main() {
          vec4 wp = uModel * vec4(aPos, 1.0);
          vWorldPos = wp.xyz;
          vNormal = normalize(mat3(uModel) * aNormal);
          vUv = aUv;
          gl_Position = uViewProj * wp;
        }
      `);
      const fs = compile(gl.FRAGMENT_SHADER, `#version 300 es
        precision highp float;
        in vec3 vWorldPos;
        in vec3 vNormal;
        in vec2 vUv;
        uniform sampler2D uTex;
        uniform float uUseTex;
        uniform vec3 uColor;
        uniform vec3 uLightDir;
        uniform vec3 uCamPos;
        out vec4 fragColor;
        void main() {
          vec3 N = normalize(vNormal);
          vec3 L = normalize(uLightDir);
          vec3 V = normalize(uCamPos - vWorldPos);
          float NdotL = max(dot(N, L), 0.0);
          float hemi = N.y * 0.5 + 0.5;
          vec3 ambient = mix(vec3(0.52, 0.44, 0.48), vec3(0.95, 0.94, 0.98), hemi) * 0.64;
          vec3 H = normalize(L + V);
          float spec = pow(max(dot(N, H), 0.0), 28.0) * 0.48;
          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.3);
          vec3 baseCol = uColor;
          if (uUseTex > 0.5) {
            vec3 tex = texture(uTex, vUv).rgb;
            baseCol = uColor * mix(vec3(0.35), vec3(1.0), tex);
          }
          vec3 lit = baseCol * (ambient + NdotL * 0.66) + mix(baseCol, vec3(1.0), 0.35) * fresnel * 0.40 + vec3(spec);
          fragColor = vec4(clamp(lit, 0.0, 1.0), 1.0);
        }
      `);
      if (!vs || !fs) return null;
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);

      const geom = bridgeFlags.staticJellyGeom;
      const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, geom.verts, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
      const ibo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geom.indices, gl.STATIC_DRAW);
      gl.bindVertexArray(prevVao);

      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));

      h = {
        prog,
        vao,
        indexCount: geom.indexCount,
        tex,
        texUploaded: false,
        uViewProj: origGetUniformLocation.call(gl, prog, 'uViewProj'),
        uModel: origGetUniformLocation.call(gl, prog, 'uModel'),
        uTex: origGetUniformLocation.call(gl, prog, 'uTex'),
        uUseTex: origGetUniformLocation.call(gl, prog, 'uUseTex'),
        uColor: origGetUniformLocation.call(gl, prog, 'uColor'),
        uLightDir: origGetUniformLocation.call(gl, prog, 'uLightDir'),
        uCamPos: origGetUniformLocation.call(gl, prog, 'uCamPos'),
      };
      if (bridgeFlags.staticJellyImage) {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bridgeFlags.staticJellyImage);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        h.texUploaded = true;
      }
      mainPaintHelpers.set(gl, h);
      return h;
    }

    function drawMode4JelliesInMainContext(gl, st) {
      const list = bridgeFlags.paintJellies;
      if (!list || list.length === 0 || !bridgeFlags.staticJellyNorm) return;
      const h = getOrCreateMainPaintHelper(gl);
      if (!h) return;

      syncCameraFromDebug();
      const activeVp = cameraCapture.valid ? cameraCapture.vp : st.pendingVp;
      const activePos = cameraCapture.valid ? cameraCapture.pos : st.pendingPos;

      // Save minimal GL state
      const prevProg = gl.getParameter(gl.CURRENT_PROGRAM);
      const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
      const prevActiveTex = gl.getParameter(gl.ACTIVE_TEXTURE);
      const prevCull = gl.isEnabled(gl.CULL_FACE);
      const prevCullFaceMode = gl.getParameter(gl.CULL_FACE_MODE);
      const prevBlend = gl.isEnabled(gl.BLEND);
      const prevDepthTest = gl.isEnabled(gl.DEPTH_TEST);
      const prevDepthMask = gl.getParameter(gl.DEPTH_WRITEMASK);
      const prevFrontFace = gl.getParameter(gl.FRONT_FACE);
      gl.activeTexture(gl.TEXTURE0);
      const prevTex0 = gl.getParameter(gl.TEXTURE_BINDING_2D);

      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);

      origUseProgram.call(gl, h.prog);
      origUniformMatrix4fv.call(gl, h.uViewProj, false, activeVp);
      origUniform3f.call(gl, h.uLightDir, bridgeFlags.lightDir[0], bridgeFlags.lightDir[1], bridgeFlags.lightDir[2]);
      origUniform3f.call(gl, h.uCamPos, activePos[0], activePos[1], activePos[2]);
      gl.bindTexture(gl.TEXTURE_2D, h.tex);
      origUniform1i.call(gl, h.uTex, 0);
      gl.uniform1f(h.uUseTex, h.texUploaded ? 1.0 : 0.0);
      gl.bindVertexArray(h.vao);

      const nowSec = performance.now() * 0.001;
      for (let i = 0; i < list.length; i++) {
        const pj = list[i];
        const bob = pj.walking ? Math.abs(Math.sin(nowSec * 9.0 + i)) * 0.28 : Math.sin(nowSec * 3.0 + i * 0.7) * 0.07;
        const yaw = pj.walking ? (pj.cyaw + Math.PI) : ((i * 0.9) + nowSec * 0.25);
        const model = mat4Mul(
          makeTransform({ x: pj.cx, y: pj.cy + bob, z: pj.cz }, quatFromYaw(yaw), { x: 1.05, y: 1.05, z: 1.05 }),
          bridgeFlags.staticJellyNorm
        );
        gl.frontFace(mat3Det(model) < 0 ? gl.CW : gl.CCW);
        origUniformMatrix4fv.call(gl, h.uModel, false, model);
        origUniform3f.call(gl, h.uColor, (pj.r ?? 255) / 255, (pj.g ?? 255) / 255, (pj.b ?? 255) / 255);
        origDrawElements.call(gl, gl.TRIANGLES, h.indexCount, gl.UNSIGNED_INT, 0);
      }

      // Restore GL state
      gl.bindTexture(gl.TEXTURE_2D, prevTex0);
      gl.activeTexture(prevActiveTex);
      gl.bindVertexArray(prevVao);
      origUseProgram.call(gl, prevProg);
      gl.frontFace(prevFrontFace);
      gl.depthMask(prevDepthMask);
      gl.cullFace(prevCullFaceMode);
      if (prevDepthTest) gl.enable(gl.DEPTH_TEST); else gl.disable(gl.DEPTH_TEST);
      if (prevBlend) gl.enable(gl.BLEND); else gl.disable(gl.BLEND);
      if (prevCull) gl.enable(gl.CULL_FACE); else gl.disable(gl.CULL_FACE);
    }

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
          paintJelliesDrawn: false,
          lastModel: new Float32Array(16),
        };
        glState.set(gl, s);
      }
      return s;
    }

    function isGameCanvas(gl) {
      return !!(gl && gl.canvas && gl.canvas.id === 'gl-canvas');
    }

    function isSpyActive() {
      return !!(
        bridgeFlags.forcePlayerColor ||
        bridgeFlags.paintJellies ||
        !hasDirectCameraApi() ||
        (bridgeFlags.hideOriginalJellies && !hasDirectHideJelliesApi())
      );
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
      if (!isSpyActive()) return origUseProgram.call(this, program);
      if (isGameCanvas(this)) {
        const st = getState(this);
        st.program = program;
        st.inMainPass = false;
        st.surfaceKind = 0;
        st.shadowPass = 0;
      }
      return origUseProgram.call(this, program);
    };

    proto.uniformMatrix4fv = function (loc, transpose, value) {
      if (!isSpyActive()) return origUniformMatrix4fv.call(this, loc, transpose, value);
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
      if (!isSpyActive()) return origUniform1i.call(this, loc, v);
      if (loc && isGameCanvas(this)) {
        const st = getState(this);
        const map = st.program ? programUniforms.get(st.program) : null;
        const name = map ? map.get(loc) : null;
        if (name === 'shadowPass') {
          st.shadowPass = v ? 1 : 0;
        } else if (name === 'surfaceKind') {
          st.surfaceKind = v;
          if (v === 1 && st.inMainPass && !hasDirectCameraApi() && window.__jellyDebug && typeof window.__jellyDebug.getPlayerPos === 'function') {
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
      if (!isSpyActive()) return origUniform3f.call(this, loc, x, y, z);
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
      if (!isSpyActive()) return origUniform2f.call(this, loc, x, y);
      if (loc && isGameCanvas(this)) {
        const st = getState(this);
        const map = st.program ? programUniforms.get(st.program) : null;
        const name = map ? map.get(loc) : null;
        if (name === 'renderSize') {
          const isMain = st.shadowPass === 0 && !(x === 256 && y === 256) && x >= 320 && y >= 180;
          st.inMainPass = isMain;
          if (isMain) {
            st.paintJelliesDrawn = false;
          }
          if (isMain && !hasDirectCameraApi()) {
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

    proto.uniform4f = function (loc, x, y, z, w) {
      if (!isSpyActive()) return origUniform4f.call(this, loc, x, y, z, w);
      if (loc && isGameCanvas(this) && bridgeFlags.forcePlayerColor) {
        const st = getState(this);
        if (st.surfaceKind === 1) {
          const map = st.program ? programUniforms.get(st.program) : null;
          const name = map ? map.get(loc) : null;
          if (name === 'baseColor' || name === 'fresnelColor') {
            const c = bridgeFlags.forcePlayerColor;
            return origUniform4f.call(this, loc, c[0], c[1], c[2], w);
          }
        }
      }
      return origUniform4f.call(this, loc, x, y, z, w);
    };

    proto.drawElements = function (mode, count, type, offset) {
      if (!isSpyActive()) return origDrawElements.call(this, mode, count, type, offset);
      if (isGameCanvas(this) && bridgeFlags.hideOriginalJellies) {
        const st = getState(this);
        if (!hasDirectHideJelliesApi() && (st.surfaceKind === 2 || st.surfaceKind === 6)) {
          return;
        }
        const res = origDrawElements.call(this, mode, count, type, offset);
        // Right after local player bear draws in the main pass, render Mode 4 white/painted jellies
        // directly in #gl-canvas so they share the REAL terrain & prop depth buffer!
        // Guard with paintJelliesDrawn so multiple native remote bears (surfaceKind === 1) never draw jellies repeatedly.
        if (st.surfaceKind === 1 && st.inMainPass && st.shadowPass === 0 && bridgeFlags.paintJellies && !st.paintJelliesDrawn) {
          st.paintJelliesDrawn = true;
          try {
            drawMode4JelliesInMainContext(this, st);
          } catch (_) { /* ignore */ }
        }
        return res;
      }
      return origDrawElements.call(this, mode, count, type, offset);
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

  function mat4Perspective(fovyRad, aspect, near, far) {
    const f = 1 / Math.tan(fovyRad * 0.5);
    const nf = 1 / (near - far);
    const out = new Float32Array(16);
    out[0] = f / Math.max(0.01, aspect);
    out[5] = f;
    out[10] = (far + near) * nf;
    out[11] = -1;
    out[14] = 2 * far * near * nf;
    return out;
  }

  function mat4Ortho(left, right, bottom, top, near, far) {
    const rl = 1 / (right - left);
    const tb = 1 / (top - bottom);
    const fn = 1 / (far - near);
    const out = new Float32Array(16);
    out[0] = 2 * rl;
    out[5] = 2 * tb;
    out[10] = -2 * fn;
    out[12] = -(right + left) * rl;
    out[13] = -(top + bottom) * tb;
    out[14] = -(far + near) * fn;
    out[15] = 1;
    return out;
  }

  function mat4LookAt(eye, target, up) {
    let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
    let len = Math.hypot(zx, zy, zz) || 1;
    zx /= len; zy /= len; zz /= len;
    let xx = up[1] * zz - up[2] * zy;
    let xy = up[2] * zx - up[0] * zz;
    let xz = up[0] * zy - up[1] * zx;
    len = Math.hypot(xx, xy, xz) || 1;
    xx /= len; xy /= len; xz /= len;
    const yx = zy * xz - zz * xy;
    const yy = zz * xx - zx * xz;
    const yz = zx * xy - zy * xx;
    const out = new Float32Array(16);
    out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
    out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
    out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
    out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
    out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
    out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
    out[15] = 1;
    return out;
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
    const verts = new Float32Array(vertexCount * 8);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < vertexCount; i++) {
      const px = readF32();
      const py = readF32();
      const pz = -readF32();
      verts[i * 8 + 0] = px;
      verts[i * 8 + 1] = py;
      verts[i * 8 + 2] = pz;
      verts[i * 8 + 3] = 0; verts[i * 8 + 4] = 1; verts[i * 8 + 5] = 0;
      verts[i * 8 + 6] = 0; verts[i * 8 + 7] = 0;
      if (px < minX) minX = px; if (px > maxX) maxX = px;
      if (py < minY) minY = py; if (py > maxY) maxY = py;
      if (pz < minZ) minZ = pz; if (pz > maxZ) maxZ = pz;
    }
    if (magic === JGM2_MAGIC) {
      const invI16 = 1 / 32767;
      for (let i = 0; i < normalCount; i++) {
        verts[i * 8 + 3] = readI16() * invI16;
        verts[i * 8 + 4] = readI16() * invI16;
        verts[i * 8 + 5] = -(readI16() * invI16);
      }
      offset += tangentCount * 8;
    } else {
      for (let i = 0; i < normalCount; i++) {
        verts[i * 8 + 3] = readF32(); verts[i * 8 + 4] = readF32(); verts[i * 8 + 5] = -readF32();
      }
      offset += tangentCount * 16;
    }
    for (let i = 0; i < uv0Count; i++) {
      const u = readF32();
      const v = readF32();
      if (i < vertexCount) {
        verts[i * 8 + 6] = u;
        verts[i * 8 + 7] = 1 - v;
      }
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
    return {
      verts,
      indices,
      vertexCount,
      indexCount: totalIndices,
      bounds: { minX, maxX, minY, maxY, minZ, maxZ },
    };
  }

  // ============================================================================
  // 3. 3D Remote Jelly Bear Renderer (#mp-gl-overlay)
  // ============================================================================
  class RemoteBearRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: true, premultipliedAlpha: false });
      this.ready = false;
      this.loading = false;
      this.childModel = mat4Identity();
      this.lightDir = [-0.11, 0.76, 0.64];
      this.clips = { idle: [], walk: [], jump: [] };
      this.clipMeta = { idle: { seconds: 1 }, walk: { seconds: 1 }, jump: { seconds: 1 } };
      this.restMesh = null;
      this.bearBottomLift = 0.0;
      this.biscuitMesh = null;
      this.biscuitNorm = mat4Identity();
      this.biscuitTex = null;
      this.biscuitTexReady = false;
      this.bearTex = null;
      this.bearTexReady = false;
      this.staticJellyTex = null;
      this.staticJellyTexReady = false;
      this.staticJellyMesh = null;
      this.staticJellyNorm = mat4Identity();
      this.shadowMesh = null;
      this.skyMesh = null;
      this.program = null;
      this.skyProgram = null;
      this.milkProgram = null;
      this.biscuitProgram = null;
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
        layout(location=2) in vec2 aUv;
        uniform mat4 uViewProj;
        uniform mat4 uModel;
        out vec3 vWorldPos;
        out vec3 vNormal;
        out vec2 vUv;
        void main() {
          vec4 wp = uModel * vec4(aPos, 1.0);
          vWorldPos = wp.xyz;
          vNormal = normalize(mat3(uModel) * aNormal);
          vUv = aUv;
          gl_Position = uViewProj * wp;
        }
      `);
      const fs = this.compile(gl.FRAGMENT_SHADER, `#version 300 es
        precision highp float;
        in vec3 vWorldPos;
        in vec3 vNormal;
        in vec2 vUv;
        uniform sampler2D uTex;
        uniform float uTexMode; // 0 = untextured, 1 = heart bear gummy, 2 = static jelly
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
          vec3 ambient = mix(vec3(0.54, 0.44, 0.48), vec3(0.96, 0.94, 0.98), hemi) * 0.62;
          vec3 H = normalize(L + V);
          float spec = pow(max(dot(N, H), 0.0), 32.0) * 0.58;
          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.2);

          vec3 baseCol = uColor;
          if (uTexMode > 0.5 && uTexMode < 1.5) {
            // Heart Bear shader look (eyes, heart belly, glossy gummy blend)
            vec3 tex = texture(uTex, vUv).rgb;
            vec3 invTex = 1.0 - tex;
            float darkDetail = clamp((invTex.r + invTex.g + invTex.b) * 0.333, 0.0, 1.0);
            baseCol = mix(uColor, uColor * 0.48 + vec3(0.06, 0.03, 0.05), smoothstep(0.18, 0.85, darkDetail));
            baseCol = mix(baseCol, min(vec3(1.0), baseCol * 1.12 + vec3(0.06)), 0.25);
          } else if (uTexMode >= 1.5) {
            // Static enemy bear jelly look
            vec3 tex = texture(uTex, vUv).rgb;
            baseCol = uColor * mix(vec3(0.35), vec3(1.0), tex);
          }

          vec3 rimTint = uShield > 0.5 ? vec3(1.0, 0.88, 0.25) : mix(baseCol, vec3(1.0, 0.96, 0.98), 0.42);
          vec3 lit = baseCol * (ambient + NdotL * 0.68) + rimTint * fresnel * (uShield > 0.5 ? 0.9 : 0.48) + vec3(spec);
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
          uTex: gl.getUniformLocation(prog, 'uTex'),
          uTexMode: gl.getUniformLocation(prog, 'uTexMode'),
          uColor: gl.getUniformLocation(prog, 'uColor'),
          uLightDir: gl.getUniformLocation(prog, 'uLightDir'),
          uCamPos: gl.getUniformLocation(prog, 'uCamPos'),
          uAlpha: gl.getUniformLocation(prog, 'uAlpha'),
          uShield: gl.getUniformLocation(prog, 'uShield'),
        };
      }

      // Cotton Candy Morning sky gradient backdrop for Mode 3 (matches original world atmosphere)
      const skyVs = this.compile(gl.VERTEX_SHADER, `#version 300 es
        precision highp float;
        layout(location=0) in vec2 aPos;
        out vec2 vUv;
        void main() {
          vUv = aPos * 0.5 + 0.5;
          gl_Position = vec4(aPos, 0.9999, 1.0);
        }
      `);
      const skyFs = this.compile(gl.FRAGMENT_SHADER, `#version 300 es
        precision highp float;
        in vec2 vUv;
        out vec4 fragColor;
        void main() {
          float t = clamp(vUv.y, 0.0, 1.0);
          vec3 low  = vec3(0.99, 0.82, 0.84); // soft cotton-candy pink horizon
          vec3 mid  = vec3(0.98, 0.93, 0.88); // warm cream morning glow
          vec3 high = vec3(0.68, 0.85, 0.98); // pastel morning sky blue
          vec3 col = t < 0.45 ? mix(low, mid, smoothstep(0.0, 0.45, t)) : mix(mid, high, smoothstep(0.45, 1.0, t));
          fragColor = vec4(col, 1.0);
        }
      `);
      if (skyVs && skyFs) {
        const skyProg = gl.createProgram();
        gl.attachShader(skyProg, skyVs);
        gl.attachShader(skyProg, skyFs);
        gl.linkProgram(skyProg);
        this.skyProgram = { id: skyProg };
      }

      // Creamy rippling milk sea below the biscuit tiles in Mode 3
      const mvs = this.compile(gl.VERTEX_SHADER, `#version 300 es
        precision highp float;
        layout(location=0) in vec2 aLocal;
        uniform mat4 uViewProj;
        uniform float uMilkY;
        uniform float uHalfSize;
        out vec2 vWorldXZ;
        void main() {
          vec2 xz = aLocal * uHalfSize;
          vWorldXZ = xz;
          gl_Position = uViewProj * vec4(xz.x, uMilkY, xz.y, 1.0);
        }
      `);
      const mfs = this.compile(gl.FRAGMENT_SHADER, `#version 300 es
        precision highp float;
        in vec2 vWorldXZ;
        uniform float uTime;
        uniform float uMilkY;
        uniform int uDropShadowCount;
        uniform vec4 uDropShadows[16];
        out vec4 fragColor;
        void main() {
          vec2 p = vWorldXZ * 0.14;
          float w1 = sin(p.x * 1.4 + uTime * 1.3 + cos(p.y * 1.1 - uTime * 0.9));
          float w2 = cos(p.y * 1.7 - uTime * 1.1 + sin(p.x * 1.2 + uTime * 0.7));
          float ripple = (w1 + w2) * 0.25 + 0.5;
          vec3 cream = vec3(0.99, 0.97, 0.94);
          vec3 softMilk = vec3(0.93, 0.95, 0.99);
          vec3 highlight = vec3(1.0, 0.995, 0.985);
          vec3 col = mix(softMilk, cream, smoothstep(0.25, 0.78, ripple));
          col = mix(col, highlight, smoothstep(0.75, 0.98, ripple) * 0.55);
          float darken = 0.0;
          for (int i = 0; i < 16; ++i) {
            if (i >= uDropShadowCount) break;
            vec4 c = uDropShadows[i];
            float dy = c.y - uMilkY;
            if (dy < -0.5 || dy > 22.0) continue;
            float h = max(0.0, dy);
            float jumpT = clamp(h / 18.0, 0.0, 1.0);
            float r = c.w * mix(1.0, 0.36, jumpT);
            vec2 d = vWorldXZ - c.xz;
            float distSq = dot(d, d);
            if (distSq >= r * r) continue;
            float radial = 1.0 - smoothstep(r * 0.2, r, sqrt(distSq));
            float heightFade = mix(0.45, 0.16, jumpT) * (1.0 - smoothstep(15.0, 22.0, h));
            darken = max(darken, radial * heightFade);
          }
          col *= (1.0 - darken);
          float edgeDist = length(vWorldXZ) / 95.0;
          float fade = 1.0 - smoothstep(0.65, 1.0, edgeDist);
          fragColor = vec4(col, 0.96 * fade);
        }
      `);
      if (mvs && mfs) {
        const mprog = gl.createProgram();
        gl.attachShader(mprog, mvs);
        gl.attachShader(mprog, mfs);
        gl.linkProgram(mprog);
        this.milkProgram = {
          id: mprog,
          uViewProj: gl.getUniformLocation(mprog, 'uViewProj'),
          uMilkY: gl.getUniformLocation(mprog, 'uMilkY'),
          uHalfSize: gl.getUniformLocation(mprog, 'uHalfSize'),
          uTime: gl.getUniformLocation(mprog, 'uTime'),
          uDropShadowCount: gl.getUniformLocation(mprog, 'uDropShadowCount'),
          uDropShadows: gl.getUniformLocation(mprog, 'uDropShadows'),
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

      // Textured biscuit tile shader (Mode 3 Survival) with red blink telegraph
      const bvs = this.compile(gl.VERTEX_SHADER, `#version 300 es
        precision highp float;
        layout(location=0) in vec3 aPos;
        layout(location=1) in vec3 aNormal;
        layout(location=2) in vec2 aUv;
        uniform mat4 uViewProj;
        uniform mat4 uModel;
        out vec3 vWorldPos;
        out vec3 vNormal;
        out vec2 vUv;
        void main() {
          vec4 wp = uModel * vec4(aPos, 1.0);
          vWorldPos = wp.xyz;
          vNormal = normalize(mat3(uModel) * aNormal);
          vUv = aUv;
          gl_Position = uViewProj * wp;
        }
      `);
      const bfs = this.compile(gl.FRAGMENT_SHADER, `#version 300 es
        precision highp float;
        in vec3 vWorldPos;
        in vec3 vNormal;
        in vec2 vUv;
        uniform sampler2D uTex;
        uniform float uUseTex;
        uniform float uFlashRed;
        uniform vec3 uLightDir;
        uniform vec3 uCamPos;
        uniform int uDropShadowCount;
        uniform vec4 uDropShadows[16];
        out vec4 fragColor;
        void main() {
          vec3 N = normalize(vNormal);
          vec3 L = normalize(uLightDir);
          float NdotL = max(dot(N, L), 0.0);
          float hemi = N.y * 0.5 + 0.5;
          vec3 ambient = mix(vec3(0.55, 0.44, 0.36), vec3(0.95, 0.90, 0.84), hemi) * 0.65;
          vec3 base = uUseTex > 0.5 ? texture(uTex, vUv).rgb : vec3(0.86, 0.68, 0.44);
          vec3 lit = base * (ambient + NdotL * 0.62);
          vec3 redAlert = vec3(1.0, 0.14, 0.16);
          lit = mix(lit, redAlert, clamp(uFlashRed, 0.0, 0.88));
          float slopeMask = smoothstep(0.22, 0.62, N.y);
          if (uDropShadowCount > 0 && slopeMask > 0.001) {
            float darken = 0.0;
            for (int i = 0; i < 16; ++i) {
              if (i >= uDropShadowCount) break;
              vec4 c = uDropShadows[i];
              float dy = c.y - vWorldPos.y;
              float maxDrop = max(14.0, c.w * 8.0);
              if (dy < -0.35 || dy > maxDrop) continue;
              float h = max(0.0, dy);
              float jumpT = clamp(h / max(3.6, c.w * 2.2), 0.0, 1.0);
              float r = c.w * mix(1.0, 0.38, jumpT);
              vec2 d = vWorldPos.xz - c.xz;
              float distSq = dot(d, d);
              if (distSq >= r * r) continue;
              float radial = 1.0 - smoothstep(r * 0.22, r, sqrt(distSq));
              float heightFade = mix(1.0, 0.44, jumpT) * (1.0 - smoothstep(maxDrop * 0.65, maxDrop, h));
              float underFade = smoothstep(-0.35, 0.05, dy);
              darken = max(darken, radial * heightFade * underFade * slopeMask * 0.58);
            }
            lit *= (1.0 - darken);
          }
          fragColor = vec4(clamp(lit, 0.0, 1.0), 1.0);
        }
      `);
      if (bvs && bfs) {
        const bprog = gl.createProgram();
        gl.attachShader(bprog, bvs);
        gl.attachShader(bprog, bfs);
        gl.linkProgram(bprog);
        this.biscuitProgram = {
          id: bprog,
          uViewProj: gl.getUniformLocation(bprog, 'uViewProj'),
          uModel: gl.getUniformLocation(bprog, 'uModel'),
          uTex: gl.getUniformLocation(bprog, 'uTex'),
          uUseTex: gl.getUniformLocation(bprog, 'uUseTex'),
          uFlashRed: gl.getUniformLocation(bprog, 'uFlashRed'),
          uLightDir: gl.getUniformLocation(bprog, 'uLightDir'),
          uCamPos: gl.getUniformLocation(bprog, 'uCamPos'),
          uDropShadowCount: gl.getUniformLocation(bprog, 'uDropShadowCount'),
          uDropShadows: gl.getUniformLocation(bprog, 'uDropShadows'),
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
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
      const ibo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geom.indices, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      return { vao, indexCount: geom.indexCount, bounds: geom.bounds };
    }

    loadTexture2D(url, onReady) {
      const gl = this.gl;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
        if (onReady) onReady(img);
      };
      img.src = url;
      return tex;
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
          bridgeFlags.lightDir = this.lightDir;
        }

        const magic = new DataView(pakBuf).getUint32(0, true);
        if (magic !== JGP1_MAGIC) throw new Error('Invalid meshes.jgmpak');
        const raw = await gunzipBuffer(new Uint8Array(pakBuf, 4));
        const view = new DataView(raw);
        const manifestLen = view.getUint32(0, true);
        const dataStart = 4 + manifestLen;
        const manifest = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, manifestLen)));

        const parseEntry = (relPath) => {
          const pair = manifest[normalizeContentKey(relPath)];
          if (!pair) return null;
          return parseJgm(new Uint8Array(raw, dataStart + pair[0], pair[1]));
        };
        const loadEntry = (relPath) => {
          const geom = parseEntry(relPath);
          return geom ? this.uploadGeometry(geom) : null;
        };

        this.restMesh = loadEntry(scene.player.meshFile);
        // Compute exact lowest Y of player bear after childModel at scale=1 so feet never sink into biscuit tiles
        if (this.restMesh && this.restMesh.bounds) {
          const b = this.restMesh.bounds;
          const m = this.childModel;
          let minY = Infinity;
          const xs = [b.minX, b.maxX], ys = [b.minY, b.maxY], zs = [b.minZ, b.maxZ];
          for (const px of xs) for (const py of ys) for (const pz of zs) {
            const wy = m[1] * px + m[5] * py + m[9] * pz + m[13];
            if (wy < minY) minY = wy;
          }
          if (Number.isFinite(minY)) {
            this.bearBottomLift = Math.max(0, -minY);
          }
        }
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

        // Mode 3: Load biscuit floor mesh (cookie_high) + texture & normalize flat top at y=0
        const biscuitMeshPath = 'data/4726382e0671ca9459377fd501903c01_-4434520673447221641.jgm';
        const bm = loadEntry(biscuitMeshPath);
        if (bm && bm.bounds) {
          this.biscuitMesh = bm;
          const b = bm.bounds;
          const sx = Math.max(1e-4, b.maxX - b.minX);
          const sy = Math.max(1e-4, b.maxY - b.minY);
          const sz = Math.max(1e-4, b.maxZ - b.minZ);
          const cx = (b.minX + b.maxX) * 0.5;
          const cy = (b.minY + b.maxY) * 0.5;
          const cz = (b.minZ + b.maxZ) * 0.5;
          // If Z is the thinnest axis (Blender/FBX Z-up), rotate -90 deg around X so flat face is horizontal!
          if (sz < sy * 0.6) {
            const rotX = new Float32Array([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1]);
            // After rotX: newX = x, newY = -z, newZ = y
            const pre = mat4Mul(rotX, mat4Translate({ x: -cx, y: -cy, z: -cz }));
            // Top in newY is sz*0.5 -> shift down by -sz*0.5 so top is at y=0
            const sc = mat4Scale({ x: 1 / sx, y: 1 / sz, z: 1 / sy });
            this.biscuitNorm = mat4Mul(mat4Translate({ x: 0, y: -0.5, z: 0 }), mat4Mul(sc, pre));
          } else {
            const pre = mat4Translate({ x: -cx, y: -b.maxY, z: -cz });
            this.biscuitNorm = mat4Mul(mat4Scale({ x: 1 / sx, y: 1 / sy, z: 1 / sz }), pre);
          }
          this.biscuitTex = this.loadTexture2D(
            '/content/source/Assets/Resources/Models/CookieGround/Textures/c_low__AlbedoTransparency.webp',
            () => { this.biscuitTexReady = true; }
          );
        }

        // Load Heart Bear & Static Bear Jelly textures so bears match original game look
        this.bearTex = this.loadTexture2D(
          '/content/source/Assets/Prefabs/PlayerJellies/Textures/heart_bear_UMesh_BaseMap_GreyA.webp',
          () => { this.bearTexReady = true; }
        );
        this.staticJellyTex = this.loadTexture2D(
          '/content/source/Assets/Prefabs/EnemyJellies/Textures/EnemyJelly/white_jelly_DefaultMaterial_AlbedoTransparency.webp',
          (img) => { this.staticJellyTexReady = true; bridgeFlags.staticJellyImage = img; }
        );

        // Mode 3 & Mode 4: Load static bear jelly mesh & normalize bottom at y=0
        const staticEntry = Array.isArray(scene.jellies) ? scene.jellies.find((j) => !j.hasAi && j.draw && j.draw.meshFile) : null;
        const sjPath = staticEntry ? staticEntry.draw.meshFile : 'data/775962320b45e9b429e3bbbee251ef3b_-6894053023838327084.jgm';
        const sjGeom = parseEntry(sjPath);
        const sjm = sjGeom ? this.uploadGeometry(sjGeom) : this.restMesh;
        if (sjm && sjm.bounds) {
          this.staticJellyMesh = sjm;
          const b = sjm.bounds;
          const sx = Math.max(1e-4, b.maxX - b.minX);
          const sy = Math.max(1e-4, b.maxY - b.minY);
          const sz = Math.max(1e-4, b.maxZ - b.minZ);
          const cx = (b.minX + b.maxX) * 0.5;
          const cy = (b.minY + b.maxY) * 0.5;
          const cz = (b.minZ + b.maxZ) * 0.5;
          if (sz > sy * 1.15 && sz > sx * 1.05) {
            // Upright along Z -> rotate -90 deg around X
            const rotX = new Float32Array([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1]);
            const pre = mat4Mul(rotX, mat4Translate({ x: -cx, y: -cy, z: -cz }));
            const k = 1.9 / sz;
            this.staticJellyNorm = mat4Mul(mat4Translate({ x: 0, y: 0.95, z: 0 }), mat4Mul(mat4Scale({ x: k, y: k, z: k }), pre));
          } else {
            const k = 1.9 / Math.max(sy, sx, sz);
            this.staticJellyNorm = mat4Mul(mat4Scale({ x: k, y: k, z: k }), mat4Translate({ x: -cx, y: -b.minY, z: -cz }));
          }
          if (sjGeom) {
            bridgeFlags.staticJellyGeom = sjGeom;
            bridgeFlags.staticJellyNorm = this.staticJellyNorm;
          }
        }

        this.ready = !!this.restMesh;
      } catch (err) {
        console.warn('[MP-Bridge] 3D remote bear load failed:', err);
      } finally {
        this.loading = false;
      }
    }

    syncSize(refCanvas, targetW, targetH) {
      if (!this.gl || !refCanvas) return;
      const refW = refCanvas.width || 1, refH = refCanvas.height || 1;
      const w = (targetW && targetW > 0) ? Math.min(refW, Math.round(targetW)) : refW;
      const h = (targetH && targetH > 0) ? Math.min(refH, Math.round(targetH)) : refH;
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

    render(avatars, vp, camPos, nowSec, serverNowMs, paintJellies) {
      if (!this.gl || !this.ready || !this.program) return;
      const gl = this.gl;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const hasPaint = Array.isArray(paintJellies) && paintJellies.length > 0;
      if (avatars.size === 0 && !hasPaint) return;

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
        if (hasPaint) {
          for (let i = 0; i < paintJellies.length; i++) {
            const pj = paintJellies[i];
            gl.uniform3f(this.shadowProgram.uCenter, pj.x, pj.y, pj.z);
            gl.uniform1f(this.shadowProgram.uRadius, 1.05);
            gl.drawArrays(gl.TRIANGLES, 0, this.shadowMesh.count);
          }
        }
        gl.depthMask(true);
      }

      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      gl.useProgram(this.program.id);
      gl.uniformMatrix4fv(this.program.uViewProj, false, vp);
      gl.uniform3f(this.program.uLightDir, this.lightDir[0], this.lightDir[1], this.lightDir[2]);
      gl.uniform3f(this.program.uCamPos, camPos[0], camPos[1], camPos[2]);

      // Mode 4 (Color Paint) white/painted bear jellies
      if (hasPaint && this.staticJellyMesh) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.staticJellyTex);
        gl.uniform1i(this.program.uTex, 0);
        gl.uniform1f(this.program.uTexMode, this.staticJellyTexReady ? 2.0 : 0.0);
        gl.bindVertexArray(this.staticJellyMesh.vao);
        for (let i = 0; i < paintJellies.length; i++) {
          const pj = paintJellies[i];
          const bob = Math.sin(nowSec * 3.1 + i * 0.7) * 0.10;
          const yaw = (i * 0.9) + nowSec * 0.35;
          const model = mat4Mul(
            makeTransform({ x: pj.x, y: pj.y + bob, z: pj.z }, quatFromYaw(yaw), { x: 1.05, y: 1.05, z: 1.05 }),
            this.staticJellyNorm
          );
          gl.frontFace(mat3Det(model) < 0 ? gl.CW : gl.CCW);
          gl.uniformMatrix4fv(this.program.uModel, false, model);
          gl.uniform3f(this.program.uColor, (pj.r ?? 255) / 255, (pj.g ?? 255) / 255, (pj.b ?? 255) / 255);
          gl.uniform1f(this.program.uAlpha, 0.98);
          gl.uniform1f(this.program.uShield, 0.0);
          gl.drawElements(gl.TRIANGLES, this.staticJellyMesh.indexCount, gl.UNSIGNED_INT, 0);
        }
      }

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.bearTex);
      gl.uniform1i(this.program.uTex, 0);
      gl.uniform1f(this.program.uTexMode, this.bearTexReady ? 1.0 : 0.0);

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

    renderSurvivalArena(survivalState, localPlayer, avatars, vp, camPos, nowSec, serverNowMs) {
      if (!this.gl || !this.ready || !this.program) return;
      const gl = this.gl;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(0.95, 0.88, 0.90, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      // 0) Cotton Candy Morning pastel sky gradient backdrop (reuses shadow quad in NDC)
      if (this.skyProgram && this.shadowMesh) {
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.disable(gl.CULL_FACE);
        gl.useProgram(this.skyProgram.id);
        gl.bindVertexArray(this.shadowMesh.vao);
        gl.drawArrays(gl.TRIANGLES, 0, this.shadowMesh.count);
        gl.depthMask(true);
      }

      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      const tiles = survivalState && Array.isArray(survivalState.tiles) ? survivalState.tiles : [];
      const jellies = survivalState && Array.isArray(survivalState.jellies) ? survivalState.jellies : [];
      const tileSize = (survivalState && survivalState.tileSize) || 10.0;
      const floorY = (survivalState && survivalState.floorY) || 0;

      // Collect player drop shadows (projected directly onto biscuit tiles & milk sea so they shrink on jump and conform to tile edges)
      if (!this.dropShadowsBuf) this.dropShadowsBuf = new Float32Array(16 * 4);
      let dropShadowCount = 0;
      const pushDropShadow = (x, y, z, scale) => {
        if (dropShadowCount >= 16) return;
        const off = dropShadowCount * 4;
        this.dropShadowsBuf[off] = x;
        this.dropShadowsBuf[off + 1] = y;
        this.dropShadowsBuf[off + 2] = z;
        this.dropShadowsBuf[off + 3] = Math.max(0.85, (scale || 2.0) * 0.50);
        dropShadowCount++;
      };
      if (localPlayer && localPlayer.alive) {
        pushDropShadow(localPlayer.x, localPlayer.y, localPlayer.z, localPlayer.scale);
      }
      for (const av of avatars.values()) {
        if (av.alive === false) continue;
        pushDropShadow(av.cx, av.cy, av.cz, av.cscale);
      }

      // 0.5) Creamy rippling milk sea below the biscuit arena
      if (this.milkProgram && this.shadowMesh) {
        gl.disable(gl.CULL_FACE);
        gl.useProgram(this.milkProgram.id);
        gl.uniformMatrix4fv(this.milkProgram.uViewProj, false, vp);
        gl.uniform1f(this.milkProgram.uMilkY, floorY - 12.5);
        gl.uniform1f(this.milkProgram.uHalfSize, 95.0);
        gl.uniform1f(this.milkProgram.uTime, nowSec);
        gl.uniform1i(this.milkProgram.uDropShadowCount, dropShadowCount);
        if (dropShadowCount > 0) gl.uniform4fv(this.milkProgram.uDropShadows, this.dropShadowsBuf);
        gl.bindVertexArray(this.shadowMesh.vao);
        gl.drawArrays(gl.TRIANGLES, 0, this.shadowMesh.count);
      }

      // 1) Render flat biscuit tiles (normal / red-blinking; skip 'gone' tiles!)
      if (this.biscuitProgram && this.biscuitMesh && tiles.length > 0) {
        gl.disable(gl.CULL_FACE);
        gl.useProgram(this.biscuitProgram.id);
        gl.uniformMatrix4fv(this.biscuitProgram.uViewProj, false, vp);
        gl.uniform3f(this.biscuitProgram.uLightDir, this.lightDir[0], this.lightDir[1], this.lightDir[2]);
        gl.uniform3f(this.biscuitProgram.uCamPos, camPos[0], camPos[1], camPos[2]);
        gl.uniform1i(this.biscuitProgram.uDropShadowCount, dropShadowCount);
        if (dropShadowCount > 0) gl.uniform4fv(this.biscuitProgram.uDropShadows, this.dropShadowsBuf);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.biscuitTex);
        gl.uniform1i(this.biscuitProgram.uTex, 0);
        gl.uniform1f(this.biscuitProgram.uUseTex, this.biscuitTexReady ? 1.0 : 0.0);
        gl.bindVertexArray(this.biscuitMesh.vao);

        for (let i = 0; i < tiles.length; i++) {
          const tile = tiles[i];
          if (tile.state === 'gone') continue;

          let flashRed = 0.0;
          let shakeX = 0;
          let shakeZ = 0;
          if (tile.state === 'blinking') {
            const pulse = 0.5 + 0.5 * Math.sin(nowSec * 24.0 + i * 0.6);
            flashRed = 0.25 + 0.65 * pulse;
            shakeX = Math.sin(nowSec * 48.0 + i) * 0.14;
            shakeZ = Math.cos(nowSec * 44.0 + i) * 0.14;
          }

          const tileTransform = makeTransform(
            { x: tile.x + shakeX, y: floorY, z: tile.z + shakeZ },
            { x: 0, y: 0, z: 0, w: 1 },
            { x: tileSize, y: 1.6, z: tileSize }
          );
          const model = mat4Mul(tileTransform, this.biscuitNorm);
          gl.uniformMatrix4fv(this.biscuitProgram.uModel, false, model);
          gl.uniform1f(this.biscuitProgram.uFlashRed, flashRed);
          gl.drawElements(gl.TRIANGLES, this.biscuitMesh.indexCount, gl.UNSIGNED_INT, 0);
        }
      }

      // 2) Shadows on solid tiles (jellies only; player shadows are projected directly onto biscuit/milk surfaces)
      if (this.shadowProgram && this.shadowMesh) {
        gl.disable(gl.CULL_FACE);
        gl.depthMask(false);
        gl.useProgram(this.shadowProgram.id);
        gl.uniformMatrix4fv(this.shadowProgram.uViewProj, false, vp);
        gl.bindVertexArray(this.shadowMesh.vao);

        for (let i = 0; i < jellies.length; i++) {
          const j = jellies[i];
          if (j.falling) continue;
          gl.uniform3f(this.shadowProgram.uCenter, j.x, floorY + 0.05, j.z);
          gl.uniform1f(this.shadowProgram.uRadius, 1.0);
          gl.drawArrays(gl.TRIANGLES, 0, this.shadowMesh.count);
        }
        gl.depthMask(true);
      }

      // 3) Static bear jellies (including falling jellies when their tile disappears!)
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      gl.useProgram(this.program.id);
      gl.uniformMatrix4fv(this.program.uViewProj, false, vp);
      gl.uniform3f(this.program.uLightDir, this.lightDir[0], this.lightDir[1], this.lightDir[2]);
      gl.uniform3f(this.program.uCamPos, camPos[0], camPos[1], camPos[2]);

      if (this.staticJellyMesh && jellies.length > 0) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.staticJellyTex);
        gl.uniform1i(this.program.uTex, 0);
        gl.uniform1f(this.program.uTexMode, this.staticJellyTexReady ? 2.0 : 0.0);
        gl.bindVertexArray(this.staticJellyMesh.vao);
        for (let i = 0; i < jellies.length; i++) {
          const j = jellies[i];
          let jy = j.y;
          let yaw = i * 1.1;
          let alpha = 0.98;
          if (j.falling) {
            const elapsedSec = Math.max(0, (serverNowMs - (j.fallenAtMs || serverNowMs)) / 1000);
            jy = j.y - 0.5 * 34.0 * elapsedSec * elapsedSec;
            yaw += elapsedSec * 5.0;
            alpha = Math.max(0.15, 1.0 - elapsedSec * 0.55);
          } else {
            jy = j.y + Math.sin(nowSec * 3.0 + i) * 0.12;
          }
          const model = mat4Mul(
            makeTransform({ x: j.x, y: jy, z: j.z }, quatFromYaw(yaw), { x: 1.05, y: 1.05, z: 1.05 }),
            this.staticJellyNorm
          );
          gl.frontFace(mat3Det(model) < 0 ? gl.CW : gl.CCW);
          gl.uniformMatrix4fv(this.program.uModel, false, model);
          gl.uniform3f(this.program.uColor, (j.r ?? 255) / 255, (j.g ?? 200) / 255, (j.b ?? 180) / 255);
          gl.uniform1f(this.program.uAlpha, alpha);
          gl.uniform1f(this.program.uShield, 0.0);
          gl.drawElements(gl.TRIANGLES, this.staticJellyMesh.indexCount, gl.UNSIGNED_INT, 0);
        }
      }

      // Helper to render one animated bear
      const drawBear = (x, y, z, yaw, scale, r, g, b, anim, animOffset, shield) => {
        const clipKey = anim === 'move' ? 'walk' : anim === 'jump' ? 'jump' : 'idle';
        const frames = this.clips[clipKey];
        let mesh = this.restMesh;
        if (frames && frames.length > 0) {
          const meta = this.clipMeta[clipKey];
          const phase = ((nowSec + animOffset) % meta.seconds) / meta.seconds;
          mesh = frames[Math.min(frames.length - 1, Math.floor(phase * frames.length))];
        }
        if (!mesh) return;
        const rot = quatFromYaw(yaw);
        const s = Math.max(0.5, scale);
        // Lift bear by bearBottomLift * s so feet rest flush on top of biscuit tiles (never sunken)
        const liftY = y + this.bearBottomLift * s;
        const model = mat4Mul(makeTransform({ x, y: liftY, z }, rot, { x: s, y: s, z: s }), this.childModel);
        gl.frontFace(mat3Det(model) < 0 ? gl.CW : gl.CCW);
        gl.uniformMatrix4fv(this.program.uModel, false, model);
        gl.uniform3f(this.program.uColor, r / 255, g / 255, b / 255);
        gl.uniform1f(this.program.uAlpha, 0.98);
        gl.uniform1f(this.program.uShield, shield ? 1.0 : 0.0);
        gl.bindVertexArray(mesh.vao);
        gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_INT, 0);
      };

      // 4) Local & remote player bears (using original Heart Bear gummy texture)
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.bearTex);
      gl.uniform1i(this.program.uTex, 0);
      gl.uniform1f(this.program.uTexMode, this.bearTexReady ? 1.0 : 0.0);

      if (localPlayer && localPlayer.alive) {
        drawBear(
          localPlayer.x, localPlayer.y, localPlayer.z,
          localPlayer.yaw, localPlayer.scale,
          localPlayer.r, localPlayer.g, localPlayer.b,
          localPlayer.anim, 0,
          localPlayer.respawnFlashUntilMs > serverNowMs
        );
      }

      // 5) Remote surviving player bears
      for (const av of avatars.values()) {
        if (av.alive === false) continue;
        drawBear(
          av.cx, av.cy, av.cz,
          av.cyaw, av.cscale,
          av.cr, av.cg, av.cb,
          av.anim, av.animOffset,
          false
        );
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
    { id: 'survival', index: 3, name: '모드 3 · 비스킷 서바이벌', shortName: '서바이벌', description: '사라지는 비스킷 발판 위에서 끝까지 살아남으세요! Lv.1 낙하 시 즉시 탈락, Lv.2+는 Lv.1 감소 후 부활!', icon: '🍪', accentColor: '#f59e0b' },
    { id: 'color_paint', index: 4, name: '모드 4 · 젤리 색채우기', shortName: '색채우기', description: '흰색 곰돌이 젤리에 닿아 내 고유 색으로 칠하세요! 시간 종료 시 가장 많은 젤리를 칠한 플레이어가 우승!', icon: '🎨', accentColor: '#a855f7' },
  ];

  const FALLBACK_SERVERS = [
    { id: 'server-1', label: '1서버 · 초원 무대', gamePlayers: 0, chatUsers: 0, phase: 'waiting', joinable: true, isDefault: true },
    { id: 'server-2', label: '2서버 · 디저트 무대', gamePlayers: 0, chatUsers: 0, phase: 'waiting', joinable: true, isDefault: true },
    { id: 'server-3', label: '3서버 · 별빛 무대', gamePlayers: 0, chatUsers: 0, phase: 'waiting', joinable: true, isDefault: true },
  ];

  // Why the C++ game server refused a connection. It closes the connection after sending one of these.
  const REFUSAL_TEXTS = {
    unsupported_client: '이 화면의 버전이 서버와 맞지 않습니다. 페이지를 새로고침해 주세요.',
    invalid_nickname: '사용할 수 없는 닉네임입니다. 1~14자로 입력해 주세요.',
    room_not_found: '방이 사라졌습니다. 다른 방을 선택해 주세요.',
    room_full: '방이 가득 찼습니다. 다른 방을 선택해 주세요.',
    match_in_progress: '이미 게임이 시작된 방입니다. 다른 방을 선택해 주세요.',
    replaced: '다른 창에서 이 플레이어로 접속하여 연결을 종료했습니다.',
  };

  // Names of players and rooms come from other people.
  function escapeHtml(text) {
    return String(text ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  }

  function bootBridge() {
    const gameCanvas = document.getElementById('gl-canvas');
    if (!gameCanvas) return;

    const glOverlay = document.createElement('canvas');
    glOverlay.id = 'mp-gl-overlay';
    const hudOverlay = document.createElement('canvas');
    hudOverlay.id = 'mp-2d-overlay';
    gameCanvas.insertAdjacentElement('afterend', glOverlay);
    glOverlay.insertAdjacentElement('afterend', hudOverlay);

    glOverlay.style.display = 'none';
    hudOverlay.style.display = 'none';
    let glOverlayVisible = false;
    let hudOverlayVisible = false;

    const bearRenderer = new RemoteBearRenderer(glOverlay);
    const ctx2d = hudOverlay.getContext('2d');

    const EMOTE_DEFS = [
      { id: 'happy', label: '기쁨', src: '/mp/emotes/01_happy.png' },
      { id: 'love', label: '하트', src: '/mp/emotes/02_love.png' },
      { id: 'laugh', label: '웃음', src: '/mp/emotes/03_laugh.png' },
      { id: 'thumbs_up', label: '엄지척', src: '/mp/emotes/04_thumbs_up.png' },
      { id: 'angry', label: '화남', src: '/mp/emotes/05_angry.png' },
      { id: 'sad', label: '슬픔', src: '/mp/emotes/06_sad.png' },
      { id: 'shocked', label: '놀람', src: '/mp/emotes/07_shocked.png' },
      { id: 'confused', label: '어리둥절', src: '/mp/emotes/08_confused.png' },
    ];
    const EMOTE_DURATION_MS = 3200;
    const emoteImages = new Map();
    for (const def of EMOTE_DEFS) {
      const img = new Image();
      img.decoding = 'async';
      img.src = def.src;
      emoteImages.set(def.id, img);
    }

    const emoteButtonsHtml = EMOTE_DEFS.map((def) =>
      `<button type="button" class="mp-emote-btn" data-emote-id="${def.id}" title="${def.label}" aria-label="${def.label}"><img src="${def.src}" alt="${def.label}" draggable="false" /></button>`
    ).join('');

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

      <div id="mp-emote-box" class="mp-emote-box hidden" role="toolbar" aria-label="이모티콘">
        <div class="mp-emote-body">
          <div class="mp-emote-grid">${emoteButtonsHtml}</div>
        </div>
        <button id="mp-emote-toggle" class="mp-emote-toggle" type="button" title="이모티콘 접기" aria-label="이모티콘 접기" aria-expanded="true">
          <img class="mp-emote-toggle-icon" src="/mp/emotes/01_happy.png" alt="" draggable="false" />
          <span class="mp-emote-toggle-arrow">◀</span>
        </button>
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
          <!-- [CHAT DISABLED] <span>🎪 무대 방 선택 (게임 · 채팅 통합)</span> -->
          <span>🎪 무대 방 선택</span>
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
          <!-- [CHAT DISABLED] <a class="mp-chat-link" href="/chat.html" target="_blank" rel="noopener">통합 채팅창 ↗</a> -->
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

      <!-- [CHAT DISABLED]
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
      -->

      <div id="mp-toasts" class="mp-toasts"></div>
    `;
    document.body.appendChild(root);

    const elMatchHud = document.getElementById('mp-match-hud');
    const elMode2Quest = document.getElementById('mp-mode2-quest');
    const elEmoteBox = document.getElementById('mp-emote-box');
    const elEmoteToggle = document.getElementById('mp-emote-toggle');
    const elEmoteToggleArrow = elEmoteToggle ? elEmoteToggle.querySelector('.mp-emote-toggle-arrow') : null;
    const elTopbar = root.querySelector('.mp-topbar');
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
    // [CHAT DISABLED]
    // const elChatPanel = document.getElementById('mp-chat-panel');
    // const elChatTitle = document.getElementById('mp-chat-title');
    // const elChatUsersCount = document.getElementById('mp-chat-users-count');
    // const elChatLog = document.getElementById('mp-chat-log');
    // const elChatForm = document.getElementById('mp-chat-form');
    // const elChatInput = document.getElementById('mp-chat-input');
    const elToasts = document.getElementById('mp-toasts');

    elNickInput.value = savedNick;

    ['pointerdown', 'mousedown', 'touchstart', 'click'].forEach((evtName) => {
      root.addEventListener(evtName, (e) => {
        if (e.target !== root) e.stopPropagation();
      });
    });

    // Other tabs read this to see that the session is in use.
    function isSessionAlive(token) {
      return Date.now() - Number(localStorage.getItem(`jelly_mp_tab_alive_${token}`) || '0') <= 2200;
    }

    function getOrCreateSessionToken() {
      try {
        let t = sessionStorage.getItem('jelly_mp_session_token');
        if (t && t.length >= 8) {
          if (!isSessionAlive(t)) return t;
          // A duplicated tab starts with a copy of the other tab's storage. It is a different player.
          sessionStorage.removeItem('jelly_mp_rejoin_room');
        }
        // If a previous tab in a match was closed (>2.2s ago), inherit its token so closing & reopening the tab can rejoin!
        const lastRaw = localStorage.getItem('jelly_mp_last_match_session');
        if (lastRaw) {
          try {
            const last = JSON.parse(lastRaw);
            if (last && last.token && last.room && (Date.now() - (last.atMs || 0)) < 300000) {
              if (!isSessionAlive(last.token)) {
                t = last.token;
                sessionStorage.setItem('jelly_mp_session_token', t);
                sessionStorage.setItem('jelly_mp_rejoin_room', last.room);
                return t;
              }
            }
          } catch (_) { /* ignore */ }
        }
        t = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
          ? crypto.randomUUID().replace(/-/g, '')
          : `tok_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
        sessionStorage.setItem('jelly_mp_session_token', t);
        return t;
      } catch (_) {
        return `tok_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
      }
    }

    function getStoredRejoinRoom() {
      try { return sessionStorage.getItem('jelly_mp_rejoin_room') || null; } catch (_) { return null; }
    }

    function setStoredRejoinRoom(roomId) {
      try {
        if (roomId) {
          sessionStorage.setItem('jelly_mp_rejoin_room', roomId);
          localStorage.setItem('jelly_mp_last_match_session', JSON.stringify({
            token: state.sessionToken,
            room: roomId,
            atMs: Date.now(),
          }));
        } else {
          sessionStorage.removeItem('jelly_mp_rejoin_room');
          const lastRaw = localStorage.getItem('jelly_mp_last_match_session');
          if (lastRaw) {
            const last = JSON.parse(lastRaw);
            if (last && last.token === state.sessionToken) {
              localStorage.removeItem('jelly_mp_last_match_session');
            }
          }
        }
      } catch (_) { /* ignore */ }
    }

    const sessionToken = getOrCreateSessionToken();
    const storedRejoinRoom = getStoredRejoinRoom();

    const state = {
      ws: null,
      connected: false,
      // The connection to a room of the C++ server was lost. Cleared once its match or lobby is back.
      reconnecting: false,
      // The world at this moment in a match that the C++ server judges, or null.
      serverFrame: null,
      standings: [],
      refusalText: '',
      awaitingReplySinceMs: 0,
      lastAliveMarkMs: 0,
      inStageFlow: false,
      joinBlockedByLock: false,
      myId: null,
      sessionToken,
      rejoinableRoom: storedRejoinRoom,
      awaitingRejoinWelcome: false,
      pendingRejoinRestore: null,
      hostId: null,
      isHost: false,
      roomPeers: [],
      nickname: savedNick || '',
      selectedServer: storedRejoinRoom || savedServer || 'server-1',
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
      loadingToken: 0,
      loadedCount: 0,
      loadedPlayerIds: [],
      loadingReadySentToken: -1,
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

      // Mode 3 (survival) local & synced state
      survival: null,
      survivalKeys: new Set(),
      survivalLocal: {
        x: 0, y: 0.5, z: 0,
        vy: 0, yaw: 0,
        grounded: true,
        level: 1, scale: 2.0,
        progress: 0,
        r: 255, g: 245, b: 235,
        anim: 'idle',
        alive: true,
        fallSentAtMs: 0,
        respawnFlashUntilMs: 0,
        camX: 0, camY: 36, camZ: 36,
        camTargetX: 0, camTargetZ: 0,
        initialized: false,
      },
      survivalVp: new Float32Array(16),
      survivalCamPos: [0, 36, 36],

      // Mode 4 (color_paint) local & synced state
      colorPaint: null,
      paintJellyVisuals: new Map(), // id -> { cx, cy, cz, cyaw, r, g, b, walking }
      myAssignedColor: null, // { r, g, b }
      myPaintCount: 0,
      winnerName: null,

      targetColor: null,
      targetScaleLevel: null,
      worldMatchId: null,
      worldSeed: null,
      rosterOpen: true,
      lobbyOpen: true,
      lastRosterRenderMs: 0,
      worldRenderSuspended: false,
      pingTimer: null,
      reconnectTimer: null,
      reconnectAttempts: 0,
      lastPingSentAt: 0,
      rttMs: null,
      players: [],
      roomUsers: [],
      avatars: new Map(),
      eatRings: [],
      activeEmotes: new Map(),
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

    let bridgeMenuLocked = false;

    function isEngineMenuOpen(screenOverride) {
      const dbg = window.__jellyDebug;
      if (dbg && typeof dbg.isMenuOpen === 'function') {
        try { return !!dbg.isMenuOpen(); } catch (_) { /* fallback */ }
      }
      const s = typeof screenOverride === 'number'
        ? screenOverride
        : (dbg && typeof dbg.getScreen === 'function' ? dbg.getScreen() : 0);
      return s === 3 || s === 4 || s === 5 || s === 9 || s === 10 || s === 11 || s === 13;
    }

    function syncEngineMenuLock(screen) {
      const locked = isEngineMenuOpen(screen);
      if (locked === bridgeMenuLocked) return;
      bridgeMenuLocked = locked;
      root.classList.toggle('mp-menu-locked', locked);
      if (locked) {
        root.setAttribute('inert', '');
        const active = document.activeElement;
        if (active && root.contains(active) && typeof active.blur === 'function') {
          active.blur();
        }
      } else {
        root.removeAttribute('inert');
      }
    }

    let bgTickHookRegistered = false;

    function ensureBackgroundTickHook() {
      if (bgTickHookRegistered) return;
      const dbg = window.__jellyDebug;
      if (!dbg || typeof dbg.setBackgroundTickHook !== 'function') return;
      bgTickHookRegistered = true;
      dbg.setBackgroundTickHook((dt) => {
        markSessionAlive();
        if (!state.connected) return;
        if (serverClient.active) {
          keepServerConnection();
          if (!state.connected) return;
          applyServerFrame(performance.now());
          checkAndReportClientLoaded();
          syncMultiplayerToEngine();
          return;
        }
        const lerp = 1 - Math.exp(-18 * dt);
        for (const av of state.avatars.values()) {
          av.cx += (av.tx - av.cx) * lerp;
          av.cy += (av.ty - av.cy) * lerp;
          av.cz += (av.tz - av.cz) * lerp;
          av.cscale += (av.tscale - av.cscale) * lerp;
        }
        syncMultiplayerToEngine();
        sendCurrentStateNow(true);
      });
    }

    function syncMultiplayerToEngine() {
      if (!hasSceneManagerApi()) return;
      ensureBackgroundTickHook();
      try {
        window.__jellyDebug.syncMultiplayer({
          connected: state.connected,
          reconnecting: state.reconnecting,
          serverJudged: serverClient.active,
          serverFrame: state.serverFrame,
          onServerInput: sendServerInput,
          isHost: state.isHost,
          myId: state.myId,
          phase: state.phase,
          selectedModeId: state.selectedModeId,
          matchEndsAtMs: state.matchEndsAtMs,
          serverNowMs: serverNow(),
          worldMatchId: state.worldMatchId,
          worldSeed: state.worldSeed,
          targetColor: state.targetColor,
          targetScaleLevel: state.targetScaleLevel,
          myAssignedColor: state.myAssignedColor,
          myEatenUntilMs: state.myEatenUntilMs,
          myShieldUntilMs: state.myShieldUntilMs,
          pendingRejoinRestore: state.pendingRejoinRestore,
          onRejoinRestoreApplied: () => {
            state.pendingRejoinRestore = null;
            sendCurrentStateNow();
          },
          baseMoveSpeed: state.baseMoveSpeed,
          survival: state.survival,
          survivalLocal: state.survivalLocal,
          avatars: Array.from(state.avatars.values()).map((av) => ({
            id: av.id,
            cx: av.cx,
            cy: av.cy,
            cz: av.cz,
            cyaw: av.cyaw,
            cscale: av.cscale,
            scaleLevel: av.scaleLevel || 1,
            cr: av.cr,
            cg: av.cg,
            cb: av.cb,
            anim: av.anim || 'idle',
            animOffset: av.animOffset || 0,
            alive: av.alive !== false,
            cleared: !!av.cleared,
            eatenUntilMs: av.eatenUntilMs || 0,
            shieldUntilMs: av.shieldUntilMs || 0,
          })),
          onSurvivalFall: () => sendGameToHost({ type: 'survival_fall' }),
          onSurvivalEatJelly: (jellyId) => sendGameToHost({ type: 'survival_eat_jelly', jellyId }),
          onMode2SpeedPct: (pct) => { state.currentSpeedPct = pct; },
          onWorldJellyEatRequest: (jellyId) => sendGameToHost({ type: 'world_jelly_eat', jellyId }),
          onHostWorldJellyConsumed: (jellyId, type, pos) => {
            if (state.isHost && hostEngine && hostEngine.active) {
              hostEngine.notifyHostJellyConsumed(jellyId, type, pos);
            }
          },
          onBumpContact: (targetId, myX, myY, myZ, targetX, targetY, targetZ) =>
            sendGameToHost({
              type: 'bump_contact',
              targetId,
              x: myX,
              y: myY,
              z: myZ,
              tx: targetX,
              ty: targetY,
              tz: targetZ,
            }),
        });
      } catch (_) { /* ignore */ }
    }

    function isGameplayInputLocked() {
      if (!state.connected) return false;
      const now = serverNow();
      if (state.phase !== 'playing') return true;
      if (state.myEatenUntilMs > now) return true;
      return false;
    }

    // Reset local JellyGameWeb bear to Lv.1 white on respawn or match start without KeyR cameraSize=6.1 side effect
    function triggerLocalBearReset() {
      if (hasDirectResetBearApi()) {
        try {
          window.__jellyDebug.resetBearForMatch();
          return;
        } catch (_) { /* fall back to KeyR */ }
      }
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

      if (isEngineMenuOpen()) {
        // While the engine Esc/Tab menu is open, disable bridge shortcuts (such as Enter-to-chat)
        // while allowing Escape/Tab to reach the engine so the menu can close normally.
        return;
      }

      // [CHAT DISABLED]
      // if (e.code === 'Enter' && state.connected && !e.repeat) {
      //   const dbg = window.__jellyDebug;
      //   const screen = dbg && typeof dbg.getScreen === 'function' ? dbg.getScreen() : 0;
      //   if (screen >= 8) {
      //     e.preventDefault();
      //     e.stopImmediatePropagation();
      //     elChatPanel.classList.remove('hidden');
      //     elChatInput.focus();
      //     return;
      //   }
      // }

      // Mode 3 (Survival): capture WASD / Arrow / Space only when SceneManager API is unavailable
      if (!hasSceneManagerApi()) {
        const isSurvivalPlaying = state.connected && state.phase === 'playing' && state.selectedModeId === 'survival';
        if (isSurvivalPlaying && (e.code === 'KeyW' || e.code === 'KeyA' || e.code === 'KeyS' || e.code === 'KeyD' || e.code === 'Space' || e.code.startsWith('Arrow'))) {
          state.survivalKeys.add(e.code);
          e.preventDefault();
          e.stopImmediatePropagation();
          return;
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
      }
    }, true);

    window.addEventListener('keyup', (e) => {
      state.survivalKeys.delete(e.code);
      const active = document.activeElement;
      if (active && root.contains(active) && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
        e.stopImmediatePropagation();
      }
    }, true);

    window.addEventListener('blur', () => {
      state.survivalKeys.clear();
    });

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
      // [CHAT DISABLED]
      // const line = document.createElement('div');
      // line.className = 'mp-chat-line' + (isSystem ? ' system' : '');
      // if (isSystem) {
      //   line.textContent = content;
      // } else {
      //   const spanSender = document.createElement('span');
      //   spanSender.className = 'mp-chat-sender' + (clientType === 'chat' ? ' chat-role' : '');
      //   const badge = clientType === 'chat' ? '[채팅] ' : '';
      //   spanSender.textContent = `${badge}${sender}:`;
      //   const spanText = document.createElement('span');
      //   spanText.textContent = content;
      //   line.appendChild(spanSender);
      //   line.appendChild(spanText);
      // }
      // elChatLog.appendChild(line);
      // while (elChatLog.children.length > 50) elChatLog.removeChild(elChatLog.firstChild);
      // elChatLog.scrollTop = elChatLog.scrollHeight;
    }

    function phaseKorean(phase, modeName) {
      switch (phase) {
        case 'waiting': return '대기 중';
        case 'voting': return '투표 중';
        case 'roulette': return '룰렛 추첨';
        case 'loading': return '월드 준비 중';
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
        const canRejoinThis = srv.joinable === false && !isActive && !!state.rejoinableRoom && srv.id.toLowerCase() === state.rejoinableRoom.toLowerCase();
        const isLocked = srv.joinable === false && !isActive && !canRejoinThis;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mp-server-card' + (isSelected ? ' selected' : '') + (isLocked ? ' locked' : '');
        btn.dataset.serverId = srv.id;

        const info = document.createElement('div');
        info.className = 'mp-server-info';

        const name = document.createElement('div');
        name.className = 'mp-server-name';
        name.textContent = isActive ? `● ${srv.label}` : (canRejoinThis ? `🔄 ${srv.label}` : (isLocked ? `🔒 ${srv.label}` : srv.label));

        const sub = document.createElement('div');
        sub.className = 'mp-server-id';
        sub.textContent = `#${srv.id}` + (isActive ? ' · 현재 방' : canRejoinThis ? ' · 재접속 가능' : isSelected ? ' · 선택됨' : '');

        info.appendChild(name);
        info.appendChild(sub);

        const right = document.createElement('div');
        right.className = 'mp-server-right';

        const counts = document.createElement('div');
        counts.className = 'mp-server-counts';
        // [CHAT DISABLED] counts.textContent = `🎮 ${srv.gamePlayers ?? 0} · 💬 ${srv.chatUsers ?? 0}`;
        counts.textContent = `🎮 ${srv.gamePlayers ?? 0}`;

        const tag = document.createElement('span');
        tag.className = 'mp-phase-tag' + (isLocked ? ' locked' : '');
        tag.textContent = canRejoinThis
          ? `🔄 재접속 (${phaseKorean(srv.phase, srv.selectedModeName)})`
          : (isLocked ? `🔒 ${phaseKorean(srv.phase, srv.selectedModeName)}` : '입장 가능');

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
        // [CHAT DISABLED] elChatPanel.classList.remove('hidden');
        // [CHAT DISABLED] elChatTitle.textContent = `💬 ${label} 채팅`;
        elStartHint.className = 'mp-start-hint online';
        elStartHint.innerHTML = `✅ <b>${escapeHtml(label)}</b> 접속 중 (${phaseKorean(state.phase, state.selectedMode?.shortName)}). 대기 중인 다른 방을 누르면 이동합니다.`;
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
        // [CHAT DISABLED] elChatPanel.classList.add('hidden');
        elStartHint.className = 'mp-start-hint';
        elStartHint.innerHTML = state.joinBlockedByLock
          ? `🔒 ${state.refusalText || '선택한 방은 이미 시작되었습니다.'} <b>대기 중인 방</b>을 선택하거나 <b>+ 방 만들기</b>를 눌러주세요!`
          : `▶ <b>${escapeHtml(selectedLabel)}</b> 선택됨 — 게임의 <b>START</b>를 누르면 대기실에 입장합니다.`;
        elStageModeLabel.textContent = '대기 중 (START 시 입장)';
      }

      const dbgUi = window.__jellyDebug;
      const curScreen = dbgUi && typeof dbgUi.getScreen === 'function' ? dbgUi.getScreen() : 0;
      const hideForMenu = isEngineMenuOpen(curScreen);
      elLobbyPanel.classList.toggle('hidden', !state.lobbyOpen || hideForMenu);
      const showRoster = state.connected && state.rosterOpen && !state.lobbyOpen && !hideForMenu;
      elPlayersCard.classList.toggle('hidden', !showRoster);
      renderServerList();
    }

    function setStyleIfChanged(el, prop, value) {
      if (el && el.style[prop] !== value) {
        el.style[prop] = value;
      }
    }

    function syncResponsiveOverlayLayout(metrics, hudActive) {
      if (!hudActive || !metrics) {
        setStyleIfChanged(elTopbar, 'right', '');
        setStyleIfChanged(elTopbar, 'top', '');
        setStyleIfChanged(elPlayersCard, 'right', '');
        setStyleIfChanged(elPlayersCard, 'top', '');
        setStyleIfChanged(elLobbyPanel, 'right', '');
        setStyleIfChanged(elLobbyPanel, 'top', '');
        return;
      }

      const topbarW = Math.max(180, elTopbar ? (elTopbar.offsetWidth || 240) : 240);
      const topbarH = Math.max(32, elTopbar ? (elTopbar.offsetHeight || 34) : 34);
      const availBetween = metrics.hudButtons.left - metrics.hudTimer.right - 20;

      let rightPx = 12;
      let topPx = 12;
      if (availBetween >= topbarW) {
        rightPx = Math.max(12, Math.round((metrics.cssW - metrics.hudButtons.left) + 12));
        topPx = 12;
      } else {
        rightPx = 12;
        topPx = Math.round(metrics.hudButtons.bottom + 8);
      }

      const panelTopPx = topPx + topbarH + 8;
      setStyleIfChanged(elTopbar, 'right', `${rightPx}px`);
      setStyleIfChanged(elTopbar, 'top', `${topPx}px`);
      setStyleIfChanged(elPlayersCard, 'right', `${rightPx}px`);
      setStyleIfChanged(elPlayersCard, 'top', `${panelTopPx}px`);
      setStyleIfChanged(elLobbyPanel, 'right', `${rightPx}px`);
      setStyleIfChanged(elLobbyPanel, 'top', `${panelTopPx}px`);
    }

    function triggerLocalEmote(emoteId) {
      if (!emoteImages.has(emoteId)) return;
      state.activeEmotes.set('__local__', {
        emoteId,
        bornMs: performance.now(),
        durationMs: EMOTE_DURATION_MS,
      });
      if (serverClient.active) {
        sendJson({ type: 'emote', emoteId });
      } else if (state.connected) {
        sendJson({
          type: 'relay',
          target: 'others',
          dropIfBusy: true,
          payload: { type: 'player_emote', emoteId },
        });
      }
    }

    const EMOTE_COLLAPSED_KEY = 'jelly_mp_emote_collapsed';
    let emoteCollapsed = false;
    try {
      emoteCollapsed = localStorage.getItem(EMOTE_COLLAPSED_KEY) === '1';
    } catch (_) { /* ignore */ }

    function applyEmoteCollapsed(collapsed) {
      emoteCollapsed = !!collapsed;
      if (elEmoteBox) elEmoteBox.classList.toggle('collapsed', emoteCollapsed);
      if (elEmoteToggleArrow) elEmoteToggleArrow.textContent = emoteCollapsed ? '▶' : '◀';
      if (elEmoteToggle) {
        const label = emoteCollapsed ? '이모티콘 펼치기' : '이모티콘 접기';
        elEmoteToggle.title = label;
        elEmoteToggle.setAttribute('aria-label', label);
        elEmoteToggle.setAttribute('aria-expanded', String(!emoteCollapsed));
      }
      try {
        localStorage.setItem(EMOTE_COLLAPSED_KEY, emoteCollapsed ? '1' : '0');
      } catch (_) { /* ignore */ }
    }

    applyEmoteCollapsed(emoteCollapsed);

    if (elEmoteToggle) {
      elEmoteToggle.addEventListener('click', (e) => {
        e.stopPropagation();
        elEmoteToggle.blur();
        applyEmoteCollapsed(!emoteCollapsed);
      });
    }

    if (elEmoteBox) {
      elEmoteBox.addEventListener('click', (e) => {
        const btn = e.target.closest('.mp-emote-btn');
        if (!btn) return;
        e.stopPropagation();
        const emoteId = btn.dataset.emoteId;
        btn.blur();
        if (emoteId) triggerLocalEmote(emoteId);
      });
    }

    function syncEmoteBoxLayout(metrics, isPlayingSurvival) {
      if (!elEmoteBox) return;
      const show = Boolean(metrics && metrics.inGameHudVisible);
      elEmoteBox.classList.toggle('hidden', !show);
      if (!show) return;

      let topPx = 220;
      if (!isPlayingSurvival && metrics.hudCurrent) {
        topPx = Math.round(metrics.hudCurrent.bottom + 8);
      } else if (metrics.goal) {
        topPx = Math.round(metrics.goal.bottom + 10);
      }
      setStyleIfChanged(elEmoteBox, 'top', `${topPx}px`);
    }

    function updateMatchHudBar() {
      const dbg = window.__jellyDebug;
      const screen = dbg && typeof dbg.getScreen === 'function' ? dbg.getScreen() : 0;
      const isPlaying = state.connected && screen >= 8 && state.phase === 'playing';
      const isPlayingClassic = isPlaying && state.selectedModeId === 'classic';
      const isPlayingBattle = isPlaying && state.selectedModeId === 'eat_battle';
      const isPlayingSurvival = isPlaying && state.selectedModeId === 'survival';
      const isPlayingPaint = isPlaying && state.selectedModeId === 'color_paint';

      const metrics = dbg && typeof dbg.getHudLayoutMetrics === 'function' ? dbg.getHudLayoutMetrics() : null;
      const hudActive = Boolean(metrics && metrics.inGameHudVisible && !isPlayingSurvival);
      syncResponsiveOverlayLayout(metrics, hudActive);
      syncEmoteBoxLayout(metrics, isPlayingSurvival);

      // Position custom mode quest speech bubble over Mode 1 quest bubble for Modes 2, 3, 4
      if (isPlayingBattle || isPlayingSurvival || isPlayingPaint) {
        const cssW = window.innerWidth || 1280;
        const cssH = window.innerHeight || 720;
        const refAspect = 1280 / 720;
        const fitW = Math.max(1, Math.min(cssW, cssH * refAspect));
        const fitH = fitW / refAspect;

        const useW = metrics ? metrics.fitW : fitW;
        const useH = metrics ? metrics.fitH : fitH;
        const left = metrics ? (metrics.goal.left - 0.002 * metrics.fitW) : (0.007 * fitW);
        const top = metrics ? (metrics.goal.top - 2) : ((1 - 0.805556 - 0.165278) * fitH - 2);
        const width = 0.226 * useW;
        const height = 0.172 * useH;

        setStyleIfChanged(elMode2Quest, 'left', `${Math.round(left)}px`);
        setStyleIfChanged(elMode2Quest, 'top', `${Math.round(top)}px`);
        setStyleIfChanged(elMode2Quest, 'width', `${Math.round(Math.max(150, width))}px`);
        setStyleIfChanged(elMode2Quest, 'height', `${Math.round(Math.max(58, height))}px`);

        const qTitle = elMode2Quest.querySelector('.mp-mode2-quest-title');
        const qSub = elMode2Quest.querySelector('.mp-mode2-quest-sub');
        if (isPlayingBattle) {
          if (qTitle) qTitle.textContent = '⚔️ 젤리들을 먹어치우세요!';
          if (qSub) qSub.textContent = '작은 젤리곰을 잡아먹어 1등이 되세요!';
        } else if (isPlayingSurvival) {
          if (qTitle) qTitle.textContent = state.survivalLocal.alive ? '🍪 비스킷 위에서 살아남으세요!' : '💀 탈락 · 관전 중';
          if (qSub) qSub.textContent = state.survivalLocal.alive
            ? `Lv.${state.survivalLocal.level} (Lv.1 낙하 시 탈락 / Lv.2+ 부활)`
            : '최후의 1인이 결정될 때까지 관전합니다!';
        } else if (isPlayingPaint) {
          if (qTitle) qTitle.textContent = '🎨 흰색 곰돌이를 내 색으로!';
          if (qSub) qSub.textContent = `내 색칠: ${state.myPaintCount}개 (크기 증가 없음)`;
        }
        elMode2Quest.classList.remove('hidden');
      } else {
        elMode2Quest.classList.add('hidden');
      }

      // Classic mode already renders its own WebGL2 UI (timer/goal/score), so keep only the web UI on screen.
      if (!isPlaying || isPlayingClassic) {
        setStyleIfChanged(elMatchHud, 'top', '');
        elMatchHud.classList.add('hidden');
        return;
      }

      if (hudActive && metrics && (isPlayingBattle || isPlayingPaint)) {
        setStyleIfChanged(elMatchHud, 'top', `${Math.round(metrics.hudTimer.bottom + 6)}px`);
      } else {
        setStyleIfChanged(elMatchHud, 'top', '');
      }

      elMatchHud.classList.remove('hidden');
      const mode = state.selectedMode || findMode(state.selectedModeId) || state.modes[0];
      const isBattle = mode && mode.id === 'eat_battle';
      const isSurvival = mode && mode.id === 'survival';
      const isPaint = mode && mode.id === 'color_paint';
      elModeChip.className = 'mp-mode-chip' + (isBattle ? ' battle' : isSurvival ? ' survival' : isPaint ? ' paint' : '');
      elModeChip.textContent = mode ? `${mode.icon} ${mode.shortName}` : '🧸 클래식';

      // Show the overlay server clock only in Mode 3 (survival), where #mp-gl-overlay hides the WebGL2 hud-timer.
      if (isSurvival) {
        const remMs = state.matchEndsAtMs ? Math.max(0, state.matchEndsAtMs - serverNow()) : 0;
        elServerClock.textContent = `⏱ ${formatClock(remMs)}`;
        elServerClock.style.display = '';
      } else {
        elServerClock.style.display = 'none';
      }

      if (isBattle) {
        const shieldRem = state.myShieldUntilMs > serverNow()
          ? ` · 🛡️ ${Math.ceil((state.myShieldUntilMs - serverNow()) / 1000)}s`
          : '';
        elHudExtra.textContent = `젤리들을 먹어치우세요! · ⚔️ ${state.myKills}킬 · 🏃 이속 ${state.currentSpeedPct}%${shieldRem}`;
      } else if (isSurvival) {
        const sv = state.survival;
        const aliveCount = sv ? sv.aliveCount : state.players.filter((p) => p.alive !== false).length;
        const speedTier = sv ? (sv.speedTier + 1) : 1;
        const lvTxt = state.survivalLocal.alive
          ? `Lv.${state.survivalLocal.level} (${state.survivalLocal.progress}/2)`
          : '💀 탈락(관전)';
        elHudExtra.textContent = `생존 ${aliveCount}명 · ${lvTxt} · ⚡속도 ${speedTier}단계`;
      } else if (isPaint) {
        const cp = state.colorPaint;
        const total = cp ? cp.totalJellies : 0;
        const topScore = cp && cp.scores && cp.scores[0] ? ` · 1위 ${cp.scores[0].playerName}(${cp.scores[0].count})` : '';
        elHudExtra.textContent = `내 색칠 ${state.myPaintCount}/${total}개${topScore}`;
      } else if (state.targetColor && state.targetScaleLevel) {
        const cinfo = COLOR_MAP[state.targetColor] || { label: state.targetColor };
        elHudExtra.textContent = `목표 ${cinfo.label} Lv.${state.targetScaleLevel}`;
      } else {
        elHudExtra.textContent = '';
      }
    }

    function syncMyPlayerStateFromPlayers() {
      const isSurvival = state.selectedModeId === 'survival';
      for (const p of state.players) {
        if (p.id !== state.myId) continue;
        state.myKills = p.kills || 0;
        state.myEatenUntilMs = p.eatenUntilMs || 0;
        state.myShieldUntilMs = p.shieldUntilMs || 0;
        state.myPaintCount = p.paintCount || 0;
        if (typeof p.assignedR === 'number' && typeof p.assignedG === 'number' && typeof p.assignedB === 'number') {
          state.myAssignedColor = { r: p.assignedR, g: p.assignedG, b: p.assignedB };
        }
        if (isSurvival && state.phase === 'playing') {
          state.survivalLocal.level = p.scaleLevel || 1;
          state.survivalLocal.scale = p.scale || 2;
          state.survivalLocal.progress = p.survivalProgress || 0;
          if (p.alive === false) state.survivalLocal.alive = false;
        }
        break;
      }
    }

    function renderPlayersList(force = false) {
      const countStr = String(state.players.length);
      if (elPlayerCount.textContent !== countStr) {
        elPlayerCount.textContent = countStr;
      }

      const rosterVisible = state.connected && state.rosterOpen && !state.lobbyOpen && !elPlayersCard.classList.contains('hidden');
      if (!rosterVisible) return;

      const nowMs = performance.now();
      if (!force && (nowMs - state.lastRosterRenderMs) < 200) return;
      state.lastRosterRenderMs = nowMs;

      const label = state.activeServerLabel || getServerLabel(state.activeServer);
      elRoomBadge.textContent = `${label} (${state.players.length}명)`;
      // [CHAT DISABLED] elChatUsersCount.textContent = state.roomUsers.length > 0 ? `전체 ${state.roomUsers.length}명` : '';

      const isBattle = state.selectedModeId === 'eat_battle';
      const isSurvival = state.selectedModeId === 'survival';
      const isPaint = state.selectedModeId === 'color_paint';
      if (isBattle) {
        elGoalMini.textContent = '⚔️ 젤리들을 먹어치우세요!';
      } else if (isSurvival) {
        const aliveCnt = state.survival ? state.survival.aliveCount : state.players.filter((p) => p.alive !== false).length;
        elGoalMini.textContent = `🍪 생존자 ${aliveCnt}명 · 최후의 1인 우승`;
      } else if (isPaint) {
        const total = state.colorPaint ? state.colorPaint.totalJellies : 0;
        elGoalMini.textContent = `🎨 곰돌이 색채우기 (총 ${total}마리)`;
      } else if (state.targetColor && state.targetScaleLevel) {
        const info = COLOR_MAP[state.targetColor] || { label: state.targetColor };
        elGoalMini.textContent = `목표 ${info.label} Lv.${state.targetScaleLevel}`;
      } else {
        elGoalMini.textContent = phaseKorean(state.phase, state.selectedMode?.shortName);
      }

      elPlayersList.innerHTML = '';
      for (const p of state.players) {
        const isMe = p.id === state.myId;
        const row = document.createElement('div');
        row.className = 'mp-player-row' + (isMe ? ' me' : '');

        const left = document.createElement('div');
        left.className = 'mp-player-left';

        const dot = document.createElement('span');
        dot.className = 'mp-player-color';
        const dotR = typeof p.assignedR === 'number' ? p.assignedR : p.r;
        const dotG = typeof p.assignedG === 'number' ? p.assignedG : p.g;
        const dotB = typeof p.assignedB === 'number' ? p.assignedB : p.b;
        dot.style.background = `rgb(${dotR},${dotG},${dotB})`;

        const name = document.createElement('span');
        name.className = 'mp-player-name';
        const hostCrown = p.id === state.hostId ? '👑 ' : '';
        const dcBadge = p.disconnected ? '🔌 ' : '';
        name.textContent = isMe ? `${hostCrown}${p.name} (나)` : `${hostCrown}${dcBadge}${p.name}`;

        left.appendChild(dot);
        left.appendChild(name);

        const meta = document.createElement('span');
        meta.className = 'mp-player-meta';
        let distText = '';
        const inWorld = !serverClient.active || state.phase === 'playing';
        if (!isMe && !isSurvival && inWorld && window.__jellyDebug && typeof window.__jellyDebug.getPlayerPos === 'function') {
          try {
            const myPos = window.__jellyDebug.getPlayerPos();
            distText = ` · ${Math.round(Math.hypot(p.x - myPos.x, p.z - myPos.z))}m`;
          } catch (_) { /* ignore */ }
        }
        if (isBattle) {
          meta.textContent = `⚔️${p.kills || 0} · Lv.${p.scaleLevel}${distText}`;
        } else if (isSurvival) {
          meta.textContent = p.alive === false ? '💀 탈락' : `🍪 생존 · Lv.${p.scaleLevel}`;
        } else if (isPaint) {
          meta.textContent = `🎨 ${p.paintCount || 0}개${distText}`;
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
          <div class="mp-roulette-tile-mode">${escapeHtml(tile.modeName || tile.modeId)}</div>
          <div class="mp-roulette-tile-voter">🗳️ ${escapeHtml(tile.playerName)}</div>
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

      if (state.reconnecting && screen >= 7) {
        if (state.renderedOverlayPhase !== 'reconnecting') {
          state.renderedOverlayPhase = 'reconnecting';
          elMatchOverlay.className = 'mp-match-overlay';
          elMatchOverlay.innerHTML = `
            <div class="mp-stage-card">
              <span class="mp-stage-badge">🔌 연결이 끊겼습니다</span>
              <h2 class="mp-stage-title">다시 접속하는 중...</h2>
              <p class="mp-stage-sub">경기 중이었다면 60초 안에 연결될 때 같은 자리에서 이어집니다.</p>
            </div>
          `;
        }
        return;
      }

      // Only show match lifecycle overlays once player has pressed START and reached game screen (or GameLoading)
      // A room is known once the server has answered.
      if (!state.connected || !state.activeServer || screen < 7) {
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
                <div class="mp-respawn-title">😵 ${escapeHtml(state.myEatenBy || '상대방')} 님에게 잡아먹혔습니다!</div>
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
              <span class="mp-stage-badge" id="mp-wait-badge"></span>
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
              sendGameToHost({ type: 'ready_vote', ready: !state.myReady });
            });
          }
        }

        // The card stays when the player moves on to another room.
        document.getElementById('mp-wait-badge').textContent = `🎪 ${state.activeServerLabel || state.activeServer} 대기실`;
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
          // The C++ server keeps the five seconds even when everyone is ready.
          const allReadyNow = !serverClient.active && readyCount >= playerCount;
          if (titleEl) {
            titleEl.textContent = allReadyNow
              ? '⚡ 전원 준비 완료! 곧 모드 투표가 시작됩니다!'
              : `🔥 ${sec}초 후 모드 투표가 시작됩니다!`;
          }
          if (subEl) {
            subEl.textContent = allReadyNow
              ? '모든 플레이어가 준비를 마쳤습니다!'
              : serverClient.active
                ? '과반수가 투표 시작에 동의했습니다.'
                : '과반수가 투표 시작에 동의했습니다. 전원이 동의하면 즉시 시작됩니다!';
          }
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
          if (subEl) {
            subEl.textContent = serverClient.active
              ? `현재 ${playerCount}명 중 과반수(${required}명)가 동의하면 5초 후 투표가 시작됩니다.`
              : `현재 ${playerCount}명 중 과반수(${required}명) 동의 시 5초 후, 전원 동의 시 즉시 투표가 시작됩니다.`;
          }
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
              const crown = p.id === state.hostId ? '👑 ' : '';
              return `<span class="mp-waiting-chip${isR ? ' ready' : ''}">${isR ? '✅' : '⏳'} ${crown}${escapeHtml(p.name)}${p.id === state.myId ? ' (나)' : ''}</span>`;
            })
            .join('');
        }
        return;
      }

      // 3) Voting phase
      if (state.phase === 'voting') {
        const remMs = state.phaseEndsAtMs ? Math.max(0, state.phaseEndsAtMs - now) : 0;
        const sec = (remMs / 1000).toFixed(1);
        const pct = Math.max(0, Math.min(100, (remMs / 10000) * 100));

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
              sendGameToHost({ type: 'vote_mode', modeId: mode.id });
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

      // 4.5) All-players-loaded barrier before 3 · 2 · 1 · START!
      if (state.phase === 'loading') {
        const activePlayers = state.players.filter((p) => !p.disconnected);
        const totalCnt = Math.max(1, activePlayers.length);
        const loadedSet = new Set(state.loadedPlayerIds || []);
        let loadedCnt = 0;
        for (const p of activePlayers) {
          if (loadedSet.has(p.id) || p.isLoaded) loadedCnt++;
        }
        // The C++ server does not tell who has finished loading, so its rooms only show our own progress.
        const loadedMyself = serverClient.active && !serverClient.needsLoadedReport();
        const pct = serverClient.active
          ? (loadedMyself ? 100 : 40)
          : Math.max(8, Math.min(100, Math.round((loadedCnt / totalCnt) * 100)));
        const remSec = state.phaseEndsAtMs ? Math.max(1, Math.ceil((state.phaseEndsAtMs - now) / 1000)) : 8;
        const mode = state.selectedMode || findMode(state.selectedModeId);

        if (state.renderedOverlayPhase !== 'loading') {
          state.renderedOverlayPhase = 'loading';
          elMatchOverlay.className = 'mp-match-overlay';
          elMatchOverlay.innerHTML = `
            <div class="mp-stage-card">
              <span class="mp-stage-badge" id="mp-load-badge">⏳ 월드 동기화 중</span>
              <h2 class="mp-stage-title" id="mp-load-title">모든 플레이어의 로딩 완료를 기다리는 중...</h2>
              <p class="mp-stage-sub" id="mp-load-sub"></p>
              <div class="mp-timer-bar-wrap"><div class="mp-timer-bar-fill" id="mp-load-bar" style="width:${pct}%"></div></div>
              <div class="mp-ready-status" id="mp-load-status"></div>
              <div class="mp-waiting-players" id="mp-load-players"></div>
            </div>
          `;
        }

        const badgeEl = document.getElementById('mp-load-badge');
        const subEl = document.getElementById('mp-load-sub');
        const barEl = document.getElementById('mp-load-bar');
        const statusEl = document.getElementById('mp-load-status');
        const lpEl = document.getElementById('mp-load-players');

        if (badgeEl) badgeEl.textContent = mode ? `${mode.icon} ${mode.name} · 월드 준비` : '⏳ 월드 동기화 중';
        if (subEl) subEl.textContent = `전원 로딩이 완료되면 동시에 카운트다운이 시작됩니다. (최대 ${remSec}초 대기)`;
        if (barEl) barEl.style.width = `${pct}%`;
        if (statusEl) {
          statusEl.textContent = !serverClient.active
            ? `월드 준비 완료: ${loadedCnt} / ${totalCnt}명`
            : loadedMyself ? '✅ 내 준비 완료 · 다른 플레이어를 기다리는 중' : '⏳ 내 월드를 준비하는 중';
        }
        if (lpEl) {
          lpEl.innerHTML = activePlayers
            .map((p) => {
              if (serverClient.active) {
                return `<span class="mp-waiting-chip">${escapeHtml(p.name)}${p.id === state.myId ? ' (나)' : ''}</span>`;
              }
              const isL = loadedSet.has(p.id) || p.isLoaded;
              const crown = p.id === state.hostId ? '👑 ' : '';
              return `<span class="mp-waiting-chip${isL ? ' ready' : ''}">${isL ? '✅ 준비됨' : '⏳ 로딩 중'} · ${crown}${escapeHtml(p.name)}${p.id === state.myId ? ' (나)' : ''}</span>`;
            })
            .join('');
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
          // The C++ server names the winner itself. A survival match can end without one.
          const winName = state.winnerName || (!serverClient.active && top ? top.name : null);
          let detail = '';
          if (serverClient.active) {
            const mine = state.standings.find((s) => s.mine);
            if (mine) detail = `내 순위 ${mine.rank}등 · ${mine.score}점 · ${mine.metric}`;
          } else if (state.selectedModeId === 'color_paint' && top) {
            detail = `🎨 ${top.paintCount || 0}마리 색칠 달성!`;
          } else if (state.selectedModeId === 'survival' && winName) {
            detail = '🍪 최후의 1인 생존 우승!';
          } else if (state.selectedModeId === 'eat_battle' && top) {
            detail = `⚔️ ${top.kills || 0}킬 달성!`;
          }
          elMatchOverlay.className = 'mp-match-overlay';
          elMatchOverlay.innerHTML = `
            <div class="mp-stage-card">
              <span class="mp-stage-badge">🏁 라운드 종료</span>
              <h2 class="mp-stage-title">${winName ? `🏆 우승: ${escapeHtml(winName)}` : (state.standings.length > 0 ? '우승자 없이 끝났습니다' : '라운드 종료!')}</h2>
              ${detail ? `<p class="mp-stage-sub" style="margin-bottom:4px;color:#fde68a;font-weight:700">${detail}</p>` : ''}
              ${standingsHtml()}
              <p class="mp-stage-sub" id="mp-end-sub">${remSec}초 후 다음 라운드 대기실로 이동합니다...</p>
            </div>
          `;
        } else {
          const subEl = document.getElementById('mp-end-sub');
          if (subEl) subEl.textContent = `${remSec}초 후 다음 라운드 대기실로 이동합니다...`;
        }
      }
    }

    function standingsHtml() {
      if (state.standings.length === 0) return '';
      const rows = state.standings.map((s) => `
        <li class="mp-standing${s.mine ? ' me' : ''}">
          <span class="mp-standing-rank">${s.rank}등</span>
          <span class="mp-standing-name">${escapeHtml(s.name)}${s.mine ? ' (나)' : ''}</span>
          <span>${s.metric}</span>
          <span class="mp-standing-score">${s.score}점</span>
        </li>`);
      return `<ol class="mp-standings">${rows.join('')}</ol>`;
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
    // REST API Integration (/api/time, /api/rooms) + Pure Echo/Relay Host Engine
    // ============================================================================
    function normalizeServerList(rawList) {
      if (!Array.isArray(rawList)) return [];
      return rawList.map((s) => ({
        ...s,
        // The C++ server sends the phase itself, the relay server what the room's host reported.
        phase: typeof s.phase === 'string' ? s.phase
          : (s.meta && s.meta.phase) ? s.meta.phase : (s.locked ? 'playing' : 'waiting'),
        selectedModeName: (s.meta && s.meta.selectedModeName) ? s.meta.selectedModeName : null,
        joinable: typeof s.joinable === 'boolean' ? s.joinable : !s.locked,
      }));
    }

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
          state.servers = normalizeServerList(data.rooms);
          // Rooms of the C++ server disappear when they are empty, so the remembered one may be gone.
          const listsAllRooms = data.rooms.every((room) => typeof room.phase === 'string');
          if (listsAllRooms && !state.connected && !state.inStageFlow) selectExistingRoom();
          renderServerList();
          if (!state.connected) updateUiChrome();
        }
      } catch (_) { /* ignore */ }
    }

    function selectExistingRoom() {
      const exists = (id) => state.servers.some((s) => s.id.toLowerCase() === id.toLowerCase());
      if (state.rejoinableRoom && !exists(state.rejoinableRoom)) {
        state.rejoinableRoom = null;
        setStoredRejoinRoom(null);
      }
      if (exists(state.selectedServer)) return;
      const open = state.servers.find((s) => s.joinable) || state.servers[0];
      state.selectedServer = open.id;
    }

    async function createRoomViaApi(customName) {
      try {
        const knownIds = new Set(state.servers.map((s) => s.id));
        const res = await fetch('/api/rooms', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // The relay server makes an ID from roomId, the C++ server shows name as it is.
          body: JSON.stringify({ roomId: customName || undefined, name: customName || undefined }),
        });
        if (!res.ok) {
          if (res.status === 400) showToast('⚠️ 사용할 수 없는 방 이름입니다.');
          else if (res.status === 503) showToast('⚠️ 방이 너무 많아 더 만들 수 없습니다. 기존 방을 이용해 주세요.');
          return;
        }
        const data = await res.json();
        if (data.room && data.room.id) {
          const { id, label, joinable } = data.room;
          await refreshRoomsFromApi();
          if (joinable === false) {
            showToast(`🔒 "${label}" 방은 이미 있고 지금은 입장할 수 없습니다.`);
            return;
          }
          selectOrSwitchServer(id);
          showToast(knownIds.has(id) ? `🎪 이미 있는 "${label || id}" 방을 선택했습니다.` : `✨ 새 방 "${label || id}" 생성 완료!`);
        }
      } catch (_) { /* ignore */ }
    }

    function sendJson(obj) {
      if (state.ws && state.ws.readyState === WebSocket.OPEN) {
        state.ws.send(JSON.stringify(obj));
      }
    }

    const CLIENT_TO_HOST_TYPES = new Set([
      'request_sync',
      'state',
      'ready_vote',
      'vote_mode',
      'client_loaded',
      'jelly_eat',
      'world_jelly_eat',
      'bump_contact',
      'cleared',
      'restart',
      'survival_fall',
      'survival_eat_jelly',
    ]);

    const hostEngine = typeof window.JellyHostEngine === 'function'
      ? new window.JellyHostEngine({
          now: () => serverNow(),
          sendRelay: (target, payload, opts) => {
            sendJson({
              type: 'relay',
              target,
              includeChat: !!(opts && opts.includeChat),
              dropIfBusy: !!(opts && opts.dropIfBusy),
              payload,
            });
          },
          onLocalMessage: (payload) => handleGameMessage(payload),
          sendRoomMeta: (locked, meta) => {
            sendJson({ type: 'room_meta', locked: !!locked, meta });
          },
          sendQaLog: (eventName, data) => {
            sendJson({ type: 'qa_log', event: eventName, data });
          },
          exportWorldJellies: (expectedMatchId) => {
            const dbg = window.__jellyDebug;
            if (dbg && typeof dbg.exportWorldJellies === 'function') {
              return dbg.exportWorldJellies(expectedMatchId);
            }
            return null;
          },
          consumeWorldJelly: (jellyId) => {
            const dbg = window.__jellyDebug;
            if (dbg && typeof dbg.tryConsumeWorldJelly === 'function') {
              return dbg.tryConsumeWorldJelly(jellyId);
            }
            return null;
          },
        })
      : null;

    // Rooms of the C++ server. It judges the match or lets one player's app or browser do it with the C++ core,
    // so nothing below decides anything about the game.
    const serverClient = new window.JellyServerClient({
      send: sendJson,
      serverNow,
      findMode,
      onMessage: (payload) => handleGameMessage(payload),
      onSound: (kind) => {
        const dbg = window.__jellyDebug;
        if (dbg && typeof dbg.playServerEvent === 'function') dbg.playServerEvent(kind);
      },
      createJudge: () => new Worker('/mp/jelly-judge-worker.mjs', { type: 'module' }),
    });

    function sendServerInput(moveX, moveY, jump) {
      serverClient.sampleInput(moveX, moveY, jump, performance.now());
    }

    // Shows the received world at this moment. Its positions are already smooth.
    function applyServerFrame(nowMs) {
      const frame = state.phase === 'playing' ? serverClient.frame(nowMs) : null;
      state.serverFrame = frame;
      if (!frame) return;
      state.reconnecting = false;
      const rows = serverClient.rows(frame);
      syncSnapshot(rows);
      for (const av of state.avatars.values()) {
        av.cx = av.tx; av.cy = av.ty; av.cz = av.tz;
        av.cyaw = av.tyaw;
        av.cscale = av.tscale;
        av.cr = av.tr; av.cg = av.tg; av.cb = av.tb;
      }
      if (frame.mode === 'survival') {
        const me = rows.find((p) => p.id === state.myId);
        const sl = state.survivalLocal;
        sl.x = me.x; sl.y = me.y; sl.z = me.z;
        sl.yaw = me.yaw;
        sl.r = me.r; sl.g = me.g; sl.b = me.b;
        sl.anim = me.anim;
        sl.alive = me.alive;
        state.survival = serverClient.survival(frame);
      } else if (frame.mode === 'color_paint') {
        state.colorPaint = serverClient.colorPaint(frame);
      } else if (frame.mode === 'eat_battle') {
        state.currentSpeedPct = Math.round((frame.me.moveSpeed / state.baseMoveSpeed) * 100);
      }
    }

    function handleRefusal(code) {
      if (code === 'replaced') {
        // The other tab goes on with this session. This one is a new player from now on.
        try {
          sessionStorage.removeItem('jelly_mp_session_token');
          sessionStorage.removeItem('jelly_mp_rejoin_room');
        } catch (_) { /* ignore */ }
        state.rejoinableRoom = null;
        state.sessionToken = getOrCreateSessionToken();
      } else if (
        (code === 'match_in_progress' || code === 'room_not_found') &&
        state.rejoinableRoom && state.rejoinableRoom.toLowerCase() === state.selectedServer.toLowerCase()
      ) {
        state.rejoinableRoom = null;
        setStoredRejoinRoom(null);
      }
      state.joinBlockedByLock = true;
      state.refusalText = REFUSAL_TEXTS[code] || '서버가 연결을 거절했습니다.';
      state.reconnecting = false;
      cleanupSocket();
      clearStageEntities();
      state.lobbyOpen = true;
      void refreshRoomsFromApi();
      updateUiChrome();
      showToast(`⚠️ ${state.refusalText}`);
    }

    function markSessionAlive() {
      if (Date.now() - state.lastAliveMarkMs < 1000) return;
      state.lastAliveMarkMs = Date.now();
      try { localStorage.setItem(`jelly_mp_tab_alive_${state.sessionToken}`, String(Date.now())); } catch (_) { /* ignore */ }
    }

    function sendPing() {
      state.lastPingSentAt = performance.now();
      if (!state.awaitingReplySinceMs) state.awaitingReplySinceMs = state.lastPingSentAt;
      sendJson({ type: 'ping', clientTimeMs: Date.now() });
    }

    // The C++ server drops a client that is silent for 10 seconds. The browser may not notice a dead
    // connection for minutes, but the player can only return to the match for one minute.
    function keepServerConnection() {
      const nowMs = performance.now();
      if (state.awaitingReplySinceMs && nowMs - state.awaitingReplySinceMs > 8000) {
        handleConnectionLost();
      } else if (nowMs - state.lastPingSentAt >= 4000) {
        sendPing();
      }
    }

    function sendGameToHost(payload, opts) {
      if (!state.connected || !payload) return;
      if (serverClient.active) {
        serverClient.act(payload);
        return;
      }
      if (state.isHost && hostEngine && hostEngine.active) {
        hostEngine.handleClientMessage(state.myId, state.nickname, payload);
        return;
      }
      sendJson({
        type: 'relay',
        target: 'host',
        dropIfBusy: !!(opts && opts.dropIfBusy),
        payload,
      });
    }

    function buildHostMigrationSnapshot() {
      return {
        phase: state.phase,
        phaseEndsAtMs: state.phaseEndsAtMs,
        matchStartedAtMs: state.matchStartedAtMs,
        matchEndsAtMs: state.matchEndsAtMs,
        selectedModeId: state.selectedModeId,
        targetColor: state.targetColor,
        targetScaleLevel: state.targetScaleLevel,
        worldMatchId: state.worldMatchId,
        worldSeed: state.worldSeed,
        loadingToken: state.loadingToken,
        rouletteTickets: state.rouletteTickets,
        winningTicketIndex: state.winningTicketIndex,
        winnerName: state.winnerName,
        survival: state.survival,
        colorPaint: state.colorPaint,
        players: state.players,
      };
    }

    function clearStageEntities() {
      state.avatars.clear();
      state.eatRings.length = 0;
      state.activeEmotes.clear();
      state.players = [];
      state.roomUsers = [];
      if (glOverlayVisible) {
        bearRenderer.clear();
        glOverlay.style.display = 'none';
        glOverlayVisible = false;
      }
      if (hudOverlayVisible) {
        if (ctx2d) ctx2d.clearRect(0, 0, hudOverlay.width, hudOverlay.height);
        hudOverlay.style.display = 'none';
        hudOverlayVisible = false;
      }
    }

    function applyPhaseData(msg) {
      // Do NOT sync clock from Host-relayed messages (only true Relay Server messages sync clock)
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
      if (typeof msg.loadingToken === 'number') state.loadingToken = msg.loadingToken;
      if (typeof msg.loadedCount === 'number') state.loadedCount = msg.loadedCount;
      if (Array.isArray(msg.loadedPlayerIds)) {
        state.loadedPlayerIds = msg.loadedPlayerIds;
      } else if (state.phase !== 'loading') {
        state.loadedPlayerIds = [];
        state.loadedCount = 0;
      }
      if (Array.isArray(msg.rouletteTickets)) state.rouletteTickets = msg.rouletteTickets;
      if (typeof msg.winningTicketIndex === 'number') state.winningTicketIndex = msg.winningTicketIndex;
      if (msg.winnerName !== undefined) state.winnerName = msg.winnerName;
      if (msg.targetColor) state.targetColor = msg.targetColor;
      if (typeof msg.targetScaleLevel === 'number') state.targetScaleLevel = msg.targetScaleLevel;
      if (msg.worldMatchId !== undefined) state.worldMatchId = msg.worldMatchId;
      if (msg.worldSeed !== undefined) state.worldSeed = msg.worldSeed;
      if (msg.survival !== undefined) state.survival = msg.survival;
      if (msg.colorPaint !== undefined) state.colorPaint = msg.colorPaint;

      // Reset bear to Lv.1 white when new match transitions into playing
      if (prevPhase !== 'playing' && state.phase === 'playing') {
        state.myKills = 0;
        state.myEatenUntilMs = 0;
        state.myPaintCount = 0;
        state.winnerName = null;
        state.standings = [];
        state.clearSent = false;
        state.survivalKeys.clear();
        state.survivalLocal.alive = true;
        state.survivalLocal.x = 0;
        state.survivalLocal.y = 0.5;
        state.survivalLocal.z = 0;
        state.survivalLocal.yaw = Math.PI * 0.25;
        state.survivalLocal.level = 1;
        state.survivalLocal.scale = 2.0;
        state.survivalLocal.progress = 0;
        state.survivalLocal.vy = 0;
        state.survivalLocal.grounded = true;
        state.survivalLocal.fallSentAtMs = performance.now();
        state.survivalLocal.initialized = false;
        if (!hasSceneManagerApi()) triggerLocalBearReset();
      }
      if (state.phase === 'waiting') {
        state.survival = null;
        state.colorPaint = null;
        state.paintJellyVisuals.clear();
        state.myAssignedColor = null;
        state.myPaintCount = 0;
        state.winnerName = null;
        state.standings = [];
        state.worldMatchId = null;
        state.worldSeed = null;
        state.loadingToken = 0;
        state.loadedCount = 0;
        state.loadedPlayerIds = [];
        state.loadingReadySentToken = -1;
        state.survivalKeys.clear();
        bridgeFlags.hideOriginalJellies = false;
        if (!hasSceneManagerApi()) {
          if (hasDirectHideJelliesApi()) window.__jellyDebug.setHideOriginalJellies(false);
          if (hasDirectSuspendWorldApi()) window.__jellyDebug.setSuspendWorldRender(false);
          state.worldRenderSuspended = false;
        }
        bridgeFlags.forcePlayerColor = null;
        bridgeFlags.paintJellies = null;
      }
      if (state.phase !== 'playing') {
        state.serverFrame = null;
        // A lost match is only back with its first frame, any other phase with its first message.
        state.reconnecting = false;
      }
      // Remember active match room in sessionStorage so refresh/leave can rejoin
      if (state.phase === 'playing' && state.activeServer) {
        state.rejoinableRoom = state.activeServer;
        setStoredRejoinRoom(state.activeServer);
      } else if (state.phase === 'waiting' || state.phase === 'ended') {
        state.rejoinableRoom = null;
        setStoredRejoinRoom(null);
      }
      syncMultiplayerToEngine();
      if (state.phase === 'loading') {
        checkAndReportClientLoaded();
      }
    }

    function syncSnapshot(players) {
      if (!state.myId) return;
      state.players = players;
      const seen = new Set();
      for (const p of players) {
        if (p.id === state.myId) {
          // Initialize survival spawn position from server on match start
          if (state.phase === 'playing' && state.selectedModeId === 'survival' && !state.survivalLocal.initialized) {
            state.survivalLocal.x = p.x || 0;
            state.survivalLocal.y = typeof p.y === 'number' ? p.y : 0.5;
            state.survivalLocal.z = p.z || 0;
            state.survivalLocal.vy = 0;
            state.survivalLocal.yaw = Math.PI * 0.25; // face toward isometric camera initially
            state.survivalLocal.level = p.scaleLevel || 1;
            state.survivalLocal.scale = p.scale || 2.0;
            state.survivalLocal.alive = p.alive !== false;
            state.survivalLocal.camTargetX = state.survivalLocal.x;
            state.survivalLocal.camTargetZ = state.survivalLocal.z;
            state.survivalLocal.initialized = true;
          }
          continue;
        }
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
            alive: p.alive !== false,
            disconnected: !!p.disconnected,
            paintCount: p.paintCount || 0,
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
          av.alive = p.alive !== false;
          av.disconnected = !!p.disconnected;
          av.paintCount = p.paintCount || 0;
        }
      }
      for (const id of Array.from(state.avatars.keys())) {
        if (!seen.has(id)) state.avatars.delete(id);
      }
      syncMyPlayerStateFromPlayers();
      renderPlayersList(false);
    }

    function cleanupSocket() {
      if (hostEngine) hostEngine.stop();
      if (state.pingTimer) { clearInterval(state.pingTimer); state.pingTimer = null; }
      if (state.reconnectTimer) { clearTimeout(state.reconnectTimer); state.reconnectTimer = null; }
      if (state.ws) {
        const old = state.ws;
        state.ws = null;
        try { old.close(); } catch (_) { /* ignore */ }
      }
      state.connected = false;
      serverClient.reset();
      state.serverFrame = null;
      state.awaitingReplySinceMs = 0;
      state.awaitingRejoinWelcome = false;
      state.pendingRejoinRestore = null;
      state.hostId = null;
      state.isHost = false;
      state.roomPeers = [];
      state.activeServer = null;
      state.activeServerLabel = '';
      state.rttMs = null;
      state.phase = 'waiting';
      state.phaseEndsAtMs = null;
      state.loadingToken = 0;
      state.loadedCount = 0;
      state.loadedPlayerIds = [];
      state.loadingReadySentToken = -1;
      state.selectedModeId = null;
      state.selectedMode = null;
      state.myEatenUntilMs = 0;
      state.myShieldUntilMs = 0;
      state.survival = null;
      state.colorPaint = null;
      state.myAssignedColor = null;
      state.myPaintCount = 0;
      state.winnerName = null;
      state.worldMatchId = null;
      state.worldSeed = null;
      state.survivalKeys.clear();
      bridgeFlags.hideOriginalJellies = false;
      if (!hasSceneManagerApi()) {
        if (hasDirectHideJelliesApi()) window.__jellyDebug.setHideOriginalJellies(false);
        if (hasDirectSuspendWorldApi()) window.__jellyDebug.setSuspendWorldRender(false);
        state.worldRenderSuspended = false;
      }
      bridgeFlags.forcePlayerColor = null;
      syncMultiplayerToEngine();
      if (state.phase === 'loading') {
        checkAndReportClientLoaded();
      }
    }

    function handleGameMessage(msg) {
      if (!msg || typeof msg.type !== 'string') return;
      switch (msg.type) {
        case 'welcome': {
          const alreadySyncedThisRoom = state.lastWelcomedRoom === msg.room && state.players.length > 0;
          state.myId = msg.playerId || state.myId;
          state.activeServer = msg.room || state.activeServer || state.selectedServer;
          state.selectedServer = state.activeServer;
          state.activeServerLabel = msg.serverLabel || state.activeServerLabel || getServerLabel(state.activeServer);
          state.targetColor = msg.targetColor || null;
          state.targetScaleLevel = msg.targetScaleLevel || null;

          applyPhaseData(msg);
          {
            const dbg = window.__jellyDebug;
            const curScreen = dbg && typeof dbg.getScreen === 'function' ? dbg.getScreen() : 0;
            const isRestarting = !!(dbg && typeof dbg.isRestarting === 'function' && dbg.isRestarting());
            if (
              !state.isHost &&
              state.phase === 'playing' &&
              curScreen >= 8 &&
              !isRestarting &&
              (state.selectedModeId === 'classic' || state.selectedModeId === 'eat_battle') &&
              Array.isArray(msg.worldJellies) &&
              dbg && typeof dbg.applyWorldJellies === 'function'
            ) {
              try { dbg.applyWorldJellies(msg.worldJellies, state.worldMatchId, state.worldSeed); } catch (_) { /* ignore */ }
            }
          }
          if (Array.isArray(msg.players)) syncSnapshot(msg.players);

          // Restore local bear state on mid-match rejoin (Classic / EatBattle / ColorPaint / Survival)
          state.awaitingRejoinWelcome = false;
          if (!serverClient.active && msg.rejoined && state.phase === 'playing' && Array.isArray(msg.players)) {
            const me = msg.players.find((pl) => pl.id === state.myId);
            if (me) {
              if (state.selectedModeId === 'survival') {
                state.pendingRejoinRestore = null;
                state.survivalLocal.x = typeof me.x === 'number' ? me.x : 0;
                state.survivalLocal.y = typeof me.y === 'number' ? me.y : 2.0;
                state.survivalLocal.z = typeof me.z === 'number' ? me.z : 0;
                state.survivalLocal.vy = 0;
                state.survivalLocal.level = me.scaleLevel || 1;
                state.survivalLocal.scale = me.scale || 2.0;
                state.survivalLocal.alive = me.alive !== false;
                state.survivalLocal.camTargetX = state.survivalLocal.x;
                state.survivalLocal.camTargetZ = state.survivalLocal.z;
                state.survivalLocal.initialized = true;
              } else {
                state.pendingRejoinRestore = {
                  x: typeof me.x === 'number' ? me.x : 0,
                  y: typeof me.y === 'number' ? me.y : 0,
                  z: typeof me.z === 'number' ? me.z : 0,
                  scale: typeof me.scale === 'number' ? me.scale : 2.0,
                  scaleLevel: typeof me.scaleLevel === 'number' ? me.scaleLevel : 1,
                  r: typeof me.r === 'number' ? me.r : 255,
                  g: typeof me.g === 'number' ? me.g : 255,
                  b: typeof me.b === 'number' ? me.b : 255,
                  score: me.score || 0,
                };
                syncMultiplayerToEngine();
                const dbg = window.__jellyDebug;
                const curScreen = dbg && typeof dbg.getScreen === 'function' ? dbg.getScreen() : 0;
                const isRestarting = !!(dbg && typeof dbg.isRestarting === 'function' && dbg.isRestarting());
                // Only apply immediately if already in Screen.Game and not mid-restart;
                // otherwise main.ts applies pendingRejoinRestore right after game.restart() completes!
                if (curScreen >= 8 && !isRestarting && dbg && typeof dbg.restoreBearForRejoin === 'function') {
                  try {
                    dbg.restoreBearForRejoin(me);
                    state.pendingRejoinRestore = null;
                    syncMultiplayerToEngine();
                  } catch (_) { /* ignore */ }
                }
              }
            }
          }

          updateUiChrome();
          renderPlayersList(true);
          if (!state.pendingRejoinRestore) {
            sendCurrentStateNow();
          }
          if (!alreadySyncedThisRoom) {
            state.lastWelcomedRoom = state.activeServer;
            const roleSuffix = state.isHost ? ' (👑 방장)' : '';
            const notice = msg.rejoined
              ? `🔄 ${state.activeServerLabel}(#${state.activeServer}) 경기에 재접속했습니다! (상태 복구됨)${roleSuffix}`
              : `🎪 ${state.activeServerLabel}(#${state.activeServer})에 입장했습니다!${roleSuffix}`;
            appendChat('', notice, true);
            showToast(notice);
          }
          break;
        }

        case 'phase_update':
        case 'ready_update':
          applyPhaseData(msg);
          if (serverClient.active) syncSnapshot(msg.players);
          if (msg.content) {
            appendChat('', msg.content, true);
            showToast(msg.content);
          }
          updateUiChrome();
          renderPlayersList(true);
          break;

        // The next six only come from rooms of the C++ server.
        case 'match_assigned':
          state.selectedModeId = msg.selectedModeId;
          state.selectedMode = msg.selectedMode;
          state.targetColor = msg.targetColor;
          state.targetScaleLevel = msg.targetScaleLevel;
          checkAndReportClientLoaded();
          break;

        case 'match_start':
          state.matchStartedAtMs = msg.matchStartedAtMs;
          state.matchEndsAtMs = msg.matchEndsAtMs;
          break;

        case 'match_result':
          state.winnerName = msg.winnerName;
          state.standings = msg.standings;
          break;

        case 'player_emote':
          // Our own emote is on screen since the button was pressed.
          if (msg.playerId !== state.myId && emoteImages.has(msg.emoteId)) {
            state.activeEmotes.set(msg.playerId, {
              emoteId: msg.emoteId,
              bornMs: performance.now(),
              durationMs: EMOTE_DURATION_MS,
            });
          }
          break;

        case 'survival_flash':
          state.survivalLocal.respawnFlashUntilMs = serverNow() + 1800;
          break;

        case 'player_eaten_by':
          state.myEatenBy = msg.killerName;
          break;

        case 'vote_update':
          applyPhaseData(msg);
          if (serverClient.active) syncSnapshot(msg.players);
          if (msg.content) appendChat('', msg.content, true);
          updateVoteCardsDom();
          break;

        case 'player_eaten':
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

        case 'room_goal':
          state.targetColor = msg.targetColor || state.targetColor;
          state.targetScaleLevel = msg.targetScaleLevel || state.targetScaleLevel;
          renderPlayersList(true);
          break;

        case 'players_snapshot':
          if (msg.room && state.activeServer && msg.room.toLowerCase() !== state.activeServer.toLowerCase()) return;
          if (msg.phase && msg.phase !== state.phase) applyPhaseData(msg);
          else {
            if (typeof msg.readyCount === 'number') state.readyCount = msg.readyCount;
            if (typeof msg.requiredMajority === 'number') state.requiredMajority = msg.requiredMajority;
            if (Array.isArray(msg.readyPlayerIds)) {
              state.readyPlayerIds = msg.readyPlayerIds;
              state.myReady = !!(state.myId && msg.readyPlayerIds.includes(state.myId));
            }
            if (typeof msg.loadingToken === 'number') state.loadingToken = msg.loadingToken;
            if (typeof msg.loadedCount === 'number') state.loadedCount = msg.loadedCount;
            if (Array.isArray(msg.loadedPlayerIds)) state.loadedPlayerIds = msg.loadedPlayerIds;
            if (msg.phaseEndsAtMs !== undefined) state.phaseEndsAtMs = msg.phaseEndsAtMs;
            if (msg.matchStartedAtMs !== undefined) state.matchStartedAtMs = msg.matchStartedAtMs;
            if (msg.matchEndsAtMs !== undefined) state.matchEndsAtMs = msg.matchEndsAtMs;
            if (msg.winnerName !== undefined) state.winnerName = msg.winnerName;
            if (msg.targetColor) state.targetColor = msg.targetColor;
            if (typeof msg.targetScaleLevel === 'number') state.targetScaleLevel = msg.targetScaleLevel;
            if (msg.worldMatchId !== undefined) state.worldMatchId = msg.worldMatchId;
            if (msg.worldSeed !== undefined) state.worldSeed = msg.worldSeed;
            if (msg.survival !== undefined) state.survival = msg.survival;
            if (msg.colorPaint !== undefined) state.colorPaint = msg.colorPaint;
          }
          if (
            !state.isHost &&
            state.phase === 'playing' &&
            (state.selectedModeId === 'classic' || state.selectedModeId === 'eat_battle') &&
            Array.isArray(msg.worldJellies)
          ) {
            const dbg = window.__jellyDebug;
            const curScreen = dbg && typeof dbg.getScreen === 'function' ? dbg.getScreen() : 0;
            const isRestarting = !!(dbg && typeof dbg.isRestarting === 'function' && dbg.isRestarting());
            if (curScreen >= 8 && !isRestarting && dbg && typeof dbg.applyWorldJellies === 'function') {
              try {
                dbg.applyWorldJellies(msg.worldJellies, state.worldMatchId, state.worldSeed);
              } catch (_) { /* ignore */ }
            }
          }
          if (Array.isArray(msg.players)) syncSnapshot(msg.players);
          break;

        case 'player_bump': {
          if (typeof msg.x === 'number' && typeof msg.y === 'number' && typeof msg.z === 'number') {
            state.eatRings.push({
              x: msg.x,
              y: msg.y,
              z: msg.z,
              born: performance.now(),
              color: 'rgba(255, 195, 230, 0.96)',
            });
          }
          let myVx = null;
          let myVz = null;
          let myStun = 0;
          let myHop = 0;
          if (msg.aId === state.myId) {
            myVx = msg.aVx;
            myVz = msg.aVz;
            myStun = msg.aStunMs || 200;
            myHop = msg.aHop || 0;
          } else if (msg.bId === state.myId) {
            myVx = msg.bVx;
            myVz = msg.bVz;
            myStun = msg.bStunMs || 200;
            myHop = msg.bHop || 0;
          }
          if (myVx !== null && myVz !== null) {
            const dbg = window.__jellyDebug;
            if (dbg && typeof dbg.applyPlayerBump === 'function') {
              try {
                dbg.applyPlayerBump(myVx, myVz, myStun, myHop, msg.decay || 7.2);
              } catch (_) { /* ignore */ }
            }
          }
          break;
        }

        case 'survival_respawn':
          if (msg.content) {
            appendChat('', msg.content, true);
            showToast(msg.content);
          }
          if (msg.playerId === state.myId) {
            const dbg = window.__jellyDebug;
            if (dbg && typeof dbg.clearPlayerBump === 'function') {
              try { dbg.clearPlayerBump(); } catch (_) { /* ignore */ }
            }
            state.survivalLocal.x = typeof msg.x === 'number' ? msg.x : 0;
            state.survivalLocal.y = typeof msg.y === 'number' ? msg.y : 2.0;
            state.survivalLocal.z = typeof msg.z === 'number' ? msg.z : 0;
            state.survivalLocal.vy = 0;
            state.survivalLocal.grounded = false;
            state.survivalLocal.level = msg.scaleLevel || 1;
            state.survivalLocal.scale = msg.scale || 2.0;
            state.survivalLocal.respawnFlashUntilMs = serverNow() + 1800;
          }
          break;

        case 'survival_eliminated':
          if (msg.content) {
            appendChat('', msg.content, true);
            showToast(msg.content);
          }
          if (msg.playerId === state.myId) {
            state.survivalLocal.alive = false;
            state.survivalKeys.clear();
          }
          break;

        case 'survival_jelly_eaten':
          if (typeof msg.x === 'number' && typeof msg.y === 'number' && typeof msg.z === 'number') {
            state.eatRings.push({ x: msg.x, y: msg.y, z: msg.z, born: performance.now(), color: 'rgba(251, 191, 36, 0.9)' });
          }
          if (msg.playerId === state.myId && typeof msg.scaleLevel === 'number') {
            state.survivalLocal.level = msg.scaleLevel;
            if (typeof msg.scale === 'number') state.survivalLocal.scale = msg.scale;
          }
          if (msg.content) {
            appendChat('', msg.content, true);
            showToast(msg.content);
          }
          break;

        case 'jelly_painted':
          if (typeof msg.x === 'number' && typeof msg.y === 'number' && typeof msg.z === 'number') {
            const col = (typeof msg.r === 'number' && typeof msg.g === 'number' && typeof msg.b === 'number')
              ? `rgba(${msg.r}, ${msg.g}, ${msg.b}, 0.92)`
              : 'rgba(168, 85, 247, 0.9)';
            state.eatRings.push({ x: msg.x, y: msg.y, z: msg.z, born: performance.now(), color: col });
          }
          break;

        case 'jelly_eaten':
          if (typeof msg.x === 'number' && typeof msg.y === 'number' && typeof msg.z === 'number') {
            state.eatRings.push({ x: msg.x, y: msg.y, z: msg.z, born: performance.now() });
          }
          break;

        case 'world_jelly_consumed': {
          const dbg = window.__jellyDebug;
          if (dbg && typeof dbg.applyRemoteJellyConsumed === 'function') {
            try {
              const absorbType = msg.eaterId === state.myId ? msg.jellyType : -1;
              dbg.applyRemoteJellyConsumed(msg.jellyId, absorbType);
            } catch (_) { /* ignore */ }
          }
          if (msg.eaterId !== state.myId && typeof msg.x === 'number' && typeof msg.y === 'number' && typeof msg.z === 'number') {
            state.eatRings.push({ x: msg.x, y: msg.y, z: msg.z, born: performance.now() });
          }
          break;
        }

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

        case 'system':
          if (msg.content) {
            appendChat('', msg.content, true);
            showToast(msg.content);
          }
          break;

        case 'error':
          if (msg.content) showToast(`⚠️ ${msg.content}`);
          break;
      }
    }

    function connectToSelectedServer() {
      cleanupSocket();
      state.joinBlockedByLock = false;
      state.refusalText = '';
      state.lastWelcomedRoom = null;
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
        sendJson({
          type: 'join',
          nickname: state.nickname,
          room: state.selectedServer,
          clientType: 'game',
          sessionToken: state.sessionToken,
          ...window.JellyServerClient.joinFields(),
        });
        state.lastPingSentAt = performance.now();
        state.pingTimer = setInterval(() => {
          if (serverClient.active) keepServerConnection();
          else if (performance.now() - state.lastPingSentAt >= 4000) sendPing();
        }, 1000);
        updateUiChrome();
      });

      ws.addEventListener('message', (event) => {
        if (state.ws !== ws) return;
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }
        if (!msg || typeof msg.type !== 'string') return;
        state.awaitingReplySinceMs = 0;
        if (serverClient.active || window.JellyServerClient.isWelcome(msg)) {
          if (msg.type !== 'pong') syncClockFromServer(msg.serverTimeMs, state.rttMs || 10);
          if (serverClient.handle(msg)) return;
        }

        switch (msg.type) {
          case 'join_rejected': {
            state.joinBlockedByLock = true;
            if (state.rejoinableRoom && msg.room && state.rejoinableRoom.toLowerCase() === msg.room.toLowerCase()) {
              state.rejoinableRoom = null;
              setStoredRejoinRoom(null);
            }
            if (Array.isArray(msg.servers || msg.rooms)) state.servers = normalizeServerList(msg.servers || msg.rooms);
            cleanupSocket();
            clearStageEntities();
            state.lobbyOpen = true;
            updateUiChrome();
            showToast(msg.content || '🔒 이미 게임이 시작된 방입니다. 다른 방을 선택해 주세요.');
            break;
          }

          case 'relay_welcome': {
            if (hostEngine) hostEngine.stop();
            clearStageEntities();
            // [CHAT DISABLED] elChatLog.innerHTML = '';
            state.lastWelcomedRoom = null;

            state.myId = msg.clientId || msg.senderId || null;
            state.hostId = msg.hostId || null;
            state.isHost = !!(msg.isHost || (state.myId && msg.hostId === state.myId));
            state.roomPeers = Array.isArray(msg.peers) ? msg.peers : [];
            state.activeServer = msg.room || state.selectedServer;
            state.selectedServer = state.activeServer;
            state.activeServerLabel = msg.roomLabel || getServerLabel(state.activeServer);
            if (Array.isArray(msg.servers || msg.rooms)) state.servers = normalizeServerList(msg.servers || msg.rooms);
            if (Array.isArray(msg.users)) state.roomUsers = msg.users;
            if (typeof msg.serverTimeMs === 'number') syncClockFromServer(msg.serverTimeMs, state.rttMs || 10);

            if (state.isHost && hostEngine) {
              hostEngine.startFresh({
                roomId: state.activeServer,
                roomLabel: state.activeServerLabel,
                myId: state.myId,
                peers: state.roomPeers,
              });
            } else {
              state.awaitingRejoinWelcome = !!msg.rejoined;
              updateUiChrome();
              sendJson({
                type: 'relay',
                target: 'host',
                payload: { type: 'request_sync', sessionToken: state.sessionToken },
              });
            }
            break;
          }

          case 'peer_joined': {
            if (msg.hostId !== undefined) state.hostId = msg.hostId;
            if (Array.isArray(msg.peers)) state.roomPeers = msg.peers;
            if (Array.isArray(msg.users)) state.roomUsers = msg.users;
            if (state.isHost && hostEngine && msg.peer) {
              hostEngine.onPeerJoined(msg.peer);
            }
            // [CHAT DISABLED]
            // if (msg.clientType === 'chat' && msg.content) {
            //   appendChat('', msg.content, true);
            // }
            renderPlayersList(true);
            break;
          }

          case 'peer_left': {
            if (msg.hostId !== undefined) state.hostId = msg.hostId;
            if (Array.isArray(msg.peers)) state.roomPeers = msg.peers;
            if (Array.isArray(msg.users)) state.roomUsers = msg.users;
            const leftId = msg.clientId || msg.senderId;
            if (state.isHost && hostEngine && leftId) {
              hostEngine.onPeerLeft(leftId, msg.sender, msg.clientType);
            } else if (msg.clientType === 'game' && leftId && state.phase !== 'playing') {
              state.avatars.delete(leftId);
            }
            // [CHAT DISABLED]
            // if (msg.clientType === 'chat' && msg.content) {
            //   appendChat('', msg.content, true);
            // }
            renderPlayersList(true);
            break;
          }

          case 'host_changed': {
            const wasHost = state.isHost;
            state.hostId = msg.hostId || null;
            state.isHost = !!(state.myId && msg.hostId === state.myId);
            if (Array.isArray(msg.peers)) state.roomPeers = msg.peers;
            if (Array.isArray(msg.users)) state.roomUsers = msg.users;

            if (!wasHost && state.isHost && hostEngine) {
              hostEngine.takeOver({
                roomId: state.activeServer,
                roomLabel: state.activeServerLabel,
                myId: state.myId,
                peers: state.roomPeers,
                cachedState: buildHostMigrationSnapshot(),
                departedHostId: msg.previousHostId || null,
              });
              showToast('👑 방장 권한을 이어받았습니다!');
              appendChat('', '👑 방장이 퇴장하여 방장 권한을 이어받았습니다.', true);
            } else if (wasHost && !state.isHost && hostEngine) {
              hostEngine.stop();
            }
            renderPlayersList(true);
            break;
          }

          case 'relay': {
            const inner = msg.payload;
            if (!inner || typeof inner.type !== 'string') break;
            if (inner.type === 'player_emote' && typeof inner.emoteId === 'string' && emoteImages.has(inner.emoteId)) {
              if (msg.senderId && msg.senderId !== state.myId) {
                state.activeEmotes.set(msg.senderId, {
                  emoteId: inner.emoteId,
                  bornMs: performance.now(),
                  durationMs: EMOTE_DURATION_MS,
                });
              }
              break;
            }
            if (state.isHost && hostEngine && hostEngine.active && CLIENT_TO_HOST_TYPES.has(inner.type)) {
              hostEngine.handleClientMessage(msg.senderId, msg.sender, inner);
            } else if (!state.hostId || !msg.senderId || msg.senderId === state.hostId) {
              handleGameMessage(inner);
            }
            break;
          }

          case 'room_list':
            if (Array.isArray(msg.servers || msg.rooms)) {
              state.servers = normalizeServerList(msg.servers || msg.rooms);
              renderServerList();
            }
            break;

          case 'user_list':
            if (Array.isArray(msg.users)) {
              state.roomUsers = msg.users;
              renderPlayersList(true);
            }
            if (Array.isArray(msg.peers)) state.roomPeers = msg.peers;
            break;

          case 'chat':
            // [CHAT DISABLED] appendChat(msg.sender || '익명', msg.content || '', false, msg.clientType);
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
            if (msg.code) handleRefusal(msg.code);
            else if (msg.content) showToast(`⚠️ ${msg.content}`);
            break;

          default:
            handleGameMessage(msg);
            break;
        }
      });

      ws.addEventListener('close', () => {
        if (state.ws === ws) handleConnectionLost();
      });
    }

    function handleConnectionLost() {
      // Shows that the game is coming back instead of an empty stage, also while further attempts fail.
      state.reconnecting = state.inStageFlow && (state.reconnecting || serverClient.active);
      cleanupSocket();
      clearStageEntities();
      renderPlayersList(true);
      updateUiChrome();

      if (state.inStageFlow && !state.joinBlockedByLock) {
        const delay = Math.min(10000, 1000 * Math.pow(2, state.reconnectAttempts));
        state.reconnectAttempts++;
        state.reconnectTimer = setTimeout(() => {
          if (state.inStageFlow && !state.joinBlockedByLock) connectToSelectedServer();
        }, delay);
      }
    }

    // Tells the C++ server that this player does not come back, so it does not keep the place.
    function leaveServerRoom() {
      serverClient.leave();
      state.rejoinableRoom = null;
      setStoredRejoinRoom(null);
    }

    function leaveStage() {
      if (serverClient.active) leaveServerRoom();
      state.inStageFlow = false;
      state.reconnecting = false;
      state.joinBlockedByLock = false;
      cleanupSocket();
      clearStageEntities();
      elMatchOverlay.classList.add('hidden');
      elMatchHud.classList.add('hidden');
      if (!hasSceneManagerApi()) {
        if (hasDirectSuspendWorldApi()) window.__jellyDebug.setSuspendWorldRender(false);
        state.worldRenderSuspended = false;
      }
      state.lobbyOpen = true;
      void refreshRoomsFromApi();
      updateUiChrome();
      syncMultiplayerToEngine();
      if (state.phase === 'loading') {
        checkAndReportClientLoaded();
      }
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
        if (serverClient.active) {
          leaveServerRoom();
          connectToSelectedServer();
          return;
        }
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
      if (state.rosterOpen) renderPlayersList(true);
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

    // [CHAT DISABLED]
    // elChatForm.addEventListener('submit', (e) => {
    //   e.preventDefault();
    //   const text = elChatInput.value.trim();
    //   if (text && state.connected) sendJson({ type: 'chat', content: text });
    //   elChatInput.value = '';
    //   elChatInput.blur();
    // });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden && state.connected) {
        serverClient.pageHidden();
        sendCurrentStateNow();
      } else if (!document.hidden) {
        if (state.inStageFlow && !state.connected && !state.joinBlockedByLock) {
          state.reconnectAttempts = 0;
          connectToSelectedServer();
        } else if (state.connected && !serverClient.active) {
          // If Host simulated a mid-air fall while our tab was backgrounded, adopt the Host's lower Y
          if (state.phase === 'playing' && state.selectedModeId === 'survival' && state.myId) {
            const me = state.players.find((pl) => pl.id === state.myId);
            if (me && me.alive !== false && typeof me.y === 'number' && me.y < state.survivalLocal.y - 0.5) {
              state.survivalLocal.y = me.y;
              state.survivalLocal.grounded = false;
            }
          }
          sendCurrentStateNow();
        }
      }
    });

    window.addEventListener('blur', () => {
      if (state.connected) sendCurrentStateNow();
    });

    markSessionAlive();
    setInterval(markSessionAlive, 1000);
    const releaseSession = () => {
      try { localStorage.removeItem(`jelly_mp_tab_alive_${state.sessionToken}`); } catch (_) { /* ignore */ }
    };
    // Phones close and reload pages without beforeunload.
    window.addEventListener('pagehide', releaseSession);
    window.addEventListener('beforeunload', () => {
      releaseSession();
      if (state.connected && !serverClient.active && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        try {
          let pos = null;
          let scale = 2;
          let scaleLevel = 1;
          let score = 0;
          if (state.phase === 'playing' && state.selectedModeId === 'survival') {
            const sl = state.survivalLocal;
            pos = { x: Math.round(sl.x * 100) / 100, y: Math.round(sl.y * 100) / 100, z: Math.round(sl.z * 100) / 100 };
            scale = sl.scale || 2;
            scaleLevel = sl.level || 1;
          } else if (window.__jellyDebug && typeof window.__jellyDebug.getPlayerPos === 'function') {
            const p = window.__jellyDebug.getPlayerPos();
            const st = typeof window.__jellyDebug.getStatus === 'function' ? window.__jellyDebug.getStatus() : null;
            pos = { x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100, z: Math.round(p.z * 100) / 100 };
            scale = st ? Math.round((st.modelScale || 2) * 100) / 100 : 2;
            scaleLevel = st ? (st.level || 1) : 1;
            score = st ? (st.score || 0) : 0;
          }
          const payload = JSON.stringify({
            event: 'client_unload',
            room: state.activeServer,
            senderId: state.myId,
            sender: state.nickname,
            data: {
              phase: state.phase,
              mode: state.selectedModeId,
              isHost: state.isHost,
              pos,
              scale,
              scaleLevel,
              score,
            },
          });
          navigator.sendBeacon('/api/qa-log', new Blob([payload], { type: 'application/json' }));
        } catch (_) { /* ignore */ }
      }
    });

    setInterval(() => {
      if (state.connected) {
        checkAndReportClientLoaded();
        sendCurrentStateNow();
      }
    }, 150);

    setInterval(() => {
      if (!state.connected || state.lobbyOpen) void refreshRoomsFromApi();
    }, 3500);

    void syncServerTimeViaApi();
    void refreshRoomsFromApi();
    updateUiChrome();

    // ============================================================================
    // 5. Screen Transition Watcher + 20Hz Sync + 3D/2D Render Loop
    // ============================================================================
    let prevLoopMs = performance.now();

    function reportLoadedToServer() {
      const dbg = window.__jellyDebug;
      if (!serverClient.needsLoadedReport() || !dbg || typeof dbg.getScreen !== 'function') return;
      if (dbg.getScreen() < 8 || dbg.isRestarting()) return;
      // These modes draw everything or all bears with the bridge's own renderer.
      if (state.selectedModeId === 'survival' || state.selectedModeId === 'color_paint') {
        if (bearRenderer.gl && bearRenderer.program && !bearRenderer.ready) {
          if (!bearRenderer.loading) void bearRenderer.ensureAssetsLoaded();
          return;
        }
      }
      serverClient.reportLoaded();
    }

    function checkAndReportClientLoaded() {
      if (serverClient.active) {
        reportLoadedToServer();
        return;
      }
      if (!state.connected || state.phase !== 'loading') return;
      const token = state.loadingToken || state.phaseEndsAtMs || 1;
      if (state.loadingReadySentToken === token) return;

      const dbg = window.__jellyDebug;
      if (!dbg || typeof dbg.getScreen !== 'function') return;
      const curScreen = dbg.getScreen();
      const isRestarting = !!(typeof dbg.isRestarting === 'function' && dbg.isRestarting());
      // Wait until Prologue & initial GameLoading PhysicsWorld creation have finished
      if (curScreen < 8 || isRestarting) return;

      // Pre-initialize mode-specific world / meshes before reporting loaded
      if (state.selectedModeId === 'classic' || state.selectedModeId === 'eat_battle') {
        if (typeof dbg.prepareMatchWorld === 'function' && state.worldMatchId !== null) {
          if (!dbg.prepareMatchWorld(state.worldMatchId, state.worldSeed)) return;
        }
      } else if (state.selectedModeId === 'survival' || state.selectedModeId === 'color_paint') {
        if (bearRenderer.gl && bearRenderer.program && !bearRenderer.ready) {
          if (!bearRenderer.loading) void bearRenderer.ensureAssetsLoaded();
          return;
        }
      }

      state.loadingReadySentToken = token;
      sendGameToHost({
        type: 'client_loaded',
        loadingToken: state.loadingToken,
      });
    }

    function sendCurrentStateNow(fromBgPhysics = false) {
      if (!state.connected || serverClient.active) return;
      if (state.awaitingRejoinWelcome || state.pendingRejoinRestore) return;
      const dbgCheck = window.__jellyDebug;
      const curScreen = dbgCheck && typeof dbgCheck.getScreen === 'function' ? dbgCheck.getScreen() : 0;
      const isRestarting = !!(dbgCheck && typeof dbgCheck.isRestarting === 'function' && dbgCheck.isRestarting());
      // Never overwrite Host's saved/bumped position with pre-game default spawn while in Prologue/GameLoading
      if (state.phase === 'playing' && (curScreen < 8 || isRestarting)) return;
      // Mode 3 (Survival) sends local survival arena character state
      if (state.phase === 'playing' && state.selectedModeId === 'survival') {
        const sl = state.survivalLocal;
        state.lastSendAt = performance.now();
        sendGameToHost({
          type: 'state',
          x: sl.x, y: sl.y, z: sl.z,
          yaw: sl.yaw,
          scale: sl.scale || 2,
          scaleLevel: sl.level || 1,
          r: sl.r, g: sl.g, b: sl.b,
          anim: sl.anim || 'idle',
          score: 0,
          cleared: false,
          bg: !!document.hidden,
          bgPhysics: fromBgPhysics === true,
        }, { dropIfBusy: true });
        return;
      }

      const dbg = window.__jellyDebug;
      if (!dbg || typeof dbg.getStatus !== 'function' || typeof dbg.getPlayerPos !== 'function') return;
      const status = dbg.getStatus();
      const pos = dbg.getPlayerPos();
      const vis = typeof dbg.getPlayerVisual === 'function' ? dbg.getPlayerVisual() : { mode: 0 };
      const anim = status.outcome === 1 || status.outcome === 3 ? 'fail' : vis.mode === 2 ? 'jump' : vis.mode === 1 ? 'move' : 'idle';
      const isPaint = state.phase === 'playing' && state.selectedModeId === 'color_paint';
      const rc = (isPaint && state.myAssignedColor) ? state.myAssignedColor : (status.renderedColor || { r: 255, g: 255, b: 255 });
      state.lastSendAt = performance.now();
      sendGameToHost({
        type: 'state',
        x: pos.x, y: pos.y, z: pos.z,
        yaw: cameraCapture.hasPlayerYaw ? cameraCapture.playerYaw : state.fallbackYaw,
        scale: isPaint ? 2 : (status.modelScale || 2),
        scaleLevel: isPaint ? 1 : (status.level || 1),
        r: Math.round(rc.r), g: Math.round(rc.g), b: Math.round(rc.b),
        anim,
        score: isPaint ? (state.myPaintCount * 100) : (status.score || 0),
        cleared: status.outcome === 2,
        bg: !!document.hidden,
        bgPhysics: fromBgPhysics === true,
      }, { dropIfBusy: true });
    }

    function getModeDurationSec(modeId) {
      if (modeId === 'color_paint') return 90;
      if (modeId === 'survival') return 240;
      return 150;
    }

    function applyMode4PaintLocks(status) {
      const inMode4Playing = state.connected && state.phase === 'playing' && state.selectedModeId === 'color_paint';
      bridgeFlags.hideOriginalJellies = inMode4Playing;

      // When SceneManager is active, ColorPaintScene handles color lock, growth lock, hiding original jellies, and server clock natively.
      // Keep bridgeFlags.hideOriginalJellies active so drawMode4JelliesInMainContext renders depth-tested painted jellies into #gl-canvas.
      if (hasSceneManagerApi()) {
        bridgeFlags.forcePlayerColor = null;
        return;
      }

      if (hasDirectHideJelliesApi()) window.__jellyDebug.setHideOriginalJellies(inMode4Playing);

      // Single source of truth: drive WebGL2's own status.remaining from the server clock in ALL modes & phases.
      // Clamp >= 0.25s so Math.floor() displays 00:00 at timeout without triggering solo Outcome.Failing/Failure.
      if (state.connected && status) {
        if (typeof status.remaining === 'number') {
          if (state.phase === 'playing' && typeof state.matchEndsAtMs === 'number') {
            status.remaining = Math.max(0.25, (state.matchEndsAtMs - serverNow()) / 1000);
          } else if (state.phase === 'ended') {
            status.remaining = 0.25;
          } else {
            status.remaining = getModeDurationSec(state.selectedModeId);
          }
        }
        // Prevent stale or premature local time-over failure (preserve Outcome.Success === 2 for classic clear).
        if (status.outcome === 1 || status.outcome === 3) {
          status.outcome = 0;
          status.failAnimationTime = 0;
        }
      }

      if (inMode4Playing && state.myAssignedColor) {
        const c = state.myAssignedColor;
        bridgeFlags.forcePlayerColor = [c.r / 255, c.g / 255, c.b / 255];
        if (status) {
          // 곰돌이에게 닿아도 몸집이 커지지 않도록 고정 & 고유 색 유지
          status.absorbedSinceGrowth = 0;
          status.level = 1;
          status.modelScale = 2;
          status.cameraSize = 9;
          status.renderedColor = { r: c.r, g: c.g, b: c.b };
          status.systemColor = { r: c.r, g: c.g, b: c.b };
          status.judgedColor = { r: c.r, g: c.g, b: c.b };
        }
      } else {
        bridgeFlags.forcePlayerColor = null;
      }
    }

    function stepSurvivalPhysics(dt, nowMs, sNow) {
      const sv = state.survival;
      const sl = state.survivalLocal;
      if (!sv) return;

      const tiles = Array.isArray(sv.tiles) ? sv.tiles : [];
      const jellies = Array.isArray(sv.jellies) ? sv.jellies : [];
      const tileSize = sv.tileSize || 10.0;
      const halfTile = tileSize * 0.5 + 0.55; // forgiving foot radius
      const floorY = sv.floorY || 0;

      // Match original game's exact isometric camera direction: offset (-48.72, 60, -48.72) in WebGL space
      // Forward on XZ plane from eye (-1, -1) toward target (0, 0) is (+0.707, +0.707)
      // Right on XZ plane is (-0.707, +0.707)
      if (sl.alive) {
        let ax = 0, az = 0;
        if (state.survivalKeys.has('KeyW') || state.survivalKeys.has('ArrowUp')) az += 1;
        if (state.survivalKeys.has('KeyS') || state.survivalKeys.has('ArrowDown')) az -= 1;
        if (state.survivalKeys.has('KeyA') || state.survivalKeys.has('ArrowLeft')) ax -= 1;
        if (state.survivalKeys.has('KeyD') || state.survivalKeys.has('ArrowRight')) ax += 1;

        const len = Math.hypot(ax, az);
        const speed = 15.0;
        if (len > 0.01) {
          ax /= len; az /= len;
          const cos45 = 0.70710678;
          const wx = az * cos45 - ax * cos45;
          const wz = az * cos45 + ax * cos45;
          sl.x += wx * speed * dt;
          sl.z += wz * speed * dt;
          sl.yaw = Math.atan2(wx, wz) + Math.PI; // Heart Bear front faces -Z in local space
        }

        // Jump
        if (state.survivalKeys.has('Space') && sl.grounded) {
          sl.vy = 13.0;
          sl.grounded = false;
        }

        const prevY = sl.y;
        sl.vy = Math.max(-48, sl.vy - 28.0 * dt);
        sl.y += sl.vy * dt;

        // Check if standing over any non-gone biscuit tile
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

        sl.anim = !sl.grounded ? 'jump' : (len > 0.01 ? 'move' : 'idle');

        // Fall check -> only triggers when player plunges into the milk sea death zone below (y <= -12.5)
        if (sl.y <= floorY - 12.5 && nowMs - sl.fallSentAtMs > 1500) {
          sl.fallSentAtMs = nowMs;
          sendGameToHost({ type: 'survival_fall' });
        }

        // Static jelly eat check (cannot eat falling jellies or jellies on gone tiles)
        const eatR = 1.65 + (sl.scale || 2) * 0.42;
        const eatRSq = eatR * eatR;
        for (let i = 0; i < jellies.length; i++) {
          const j = jellies[i];
          if (j.falling) continue;
          const dx = sl.x - j.x;
          const dz = sl.z - j.z;
          const dy = Math.abs(sl.y - j.y);
          if (dy <= 3.5 && (dx * dx + dz * dz) <= eatRSq) {
            sendGameToHost({ type: 'survival_eat_jelly', jellyId: j.id });
          }
        }
      }

      // Smooth orthographic follow camera matching original game's exact isometric angle & scale
      let targetX = sl.x;
      let targetZ = sl.z;
      if (!sl.alive) {
        for (const av of state.avatars.values()) {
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

      const eye = [sl.camTargetX - 48.72, 60.0, sl.camTargetZ - 48.72];
      const look = [sl.camTargetX, floorY, sl.camTargetZ];
      const aspect = Math.max(0.5, (gameCanvas.width || 1280) / Math.max(1, gameCanvas.height || 720));
      const orthoSize = 11.5 + Math.max(0, (sl.level || 1) - 1) * 1.1;
      const proj = mat4Ortho(-orthoSize * aspect, orthoSize * aspect, -orthoSize, orthoSize, 1.0, 260.0);
      const view = mat4LookAt(eye, look, [0, 1, 0]);
      state.survivalVp.set(mat4Mul(proj, view));
      state.survivalCamPos[0] = eye[0];
      state.survivalCamPos[1] = eye[1];
      state.survivalCamPos[2] = eye[2];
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

      syncEngineMenuLock(screen);

      if (!hasSceneManagerApi()) {
        applyMode2InverseSpeed(status);
      }
      applyMode4PaintLocks(status);

      const isRestarting = !!(dbg.isRestarting && dbg.isRestarting());
      if (screen >= 8 && !isRestarting && !state.inStageFlow) {
        state.inStageFlow = true;
        state.clearSent = false;
        connectToSelectedServer();
      }

      if (state.inStageFlow && screen <= 2) {
        leaveStage();
      }

      if (state.prevScreen !== 2 && screen === 2 && !state.connected) {
        state.lobbyOpen = true;
        void refreshRoomsFromApi();
        updateUiChrome();
      } else if (isEngineMenuOpen(state.prevScreen) !== isEngineMenuOpen(screen)) {
        updateUiChrome();
      }

      // Respawn reset after eaten cooldown ends in Mode 2
      if (state.pendingRespawnReset && state.myEatenUntilMs > 0 && serverNow() >= state.myEatenUntilMs) {
        state.pendingRespawnReset = false;
        if (!hasSceneManagerApi()) triggerLocalBearReset();
        showToast('🛡️ 부활 완료! 3.5초 보호막이 적용되었습니다.');
      }

      if (state.connected) {
        if (
          state.phase !== 'playing' &&
          !state.awaitingRejoinWelcome &&
          !state.pendingRejoinRestore &&
          ((state.prevScreen >= 8 && screen === 7) || (state.prevScore > 0 && status.score === 0))
        ) {
          state.clearSent = false;
          sendGameToHost({ type: 'restart' });
        }

        if (
          !hasSceneManagerApi() &&
          state.prevScore >= 0 &&
          status.score > state.prevScore &&
          screen >= 8
        ) {
          sendGameToHost({ type: 'jelly_eat', x: pos.x, y: pos.y, z: pos.z });
        }
        state.prevScore = status.score;

        if (status.outcome === 2 && !state.clearSent && state.phase === 'playing' && state.selectedModeId === 'classic') {
          state.clearSent = true;
          const clearSec = state.matchStartedAtMs ? Math.max(1, (serverNow() - state.matchStartedAtMs) / 1000) : 1;
          sendGameToHost({ type: 'cleared', stars: status.stars || 2, clearTime: clearSec });
        }

        if (state.prevPos) {
          const dx = pos.x - state.prevPos.x, dz = pos.z - state.prevPos.z;
          if (dx * dx + dz * dz > 1e-4) state.fallbackYaw = Math.atan2(dx, dz);
        }
        state.prevPos = { x: pos.x, y: pos.y, z: pos.z };

        if (state.phase === 'loading' || serverClient.active) {
          checkAndReportClientLoaded();
        }
        if (nowMs - state.lastSendAt >= 50) {
          sendCurrentStateNow();
        }
      }

      state.prevScreen = screen;
    }

    function drawEmoteSpeechBubble(anchorX, anchorY, emoteId, bornMs, durationMs, nowMs, dpr, w, h) {
      const elapsed = nowMs - bornMs;
      if (elapsed < 0 || elapsed >= durationMs) return false;
      const img = emoteImages.get(emoteId);
      if (!img || !img.complete || img.naturalWidth === 0) return true;

      let scale = 1;
      if (elapsed < 220) {
        const t = Math.max(0, Math.min(1, elapsed / 220)) - 1;
        scale = Math.max(0.1, 1 + t * t * (2.70158 * t + 1.70158));
      }
      let alpha = 1;
      if (elapsed > durationMs - 500) {
        alpha = Math.max(0, (durationMs - elapsed) / 500);
      }

      const bob = Math.sin(elapsed * 0.0055) * 2.5 * dpr;
      const bw = 68 * dpr;
      const bh = 66 * dpr;
      const tailH = 10 * dpr;
      const tailHalfW = 7 * dpr;
      const radius = 15 * dpr;
      const margin = 10 * dpr;

      const cx = Math.max(bw * 0.5 + margin, Math.min(w - bw * 0.5 - margin, anchorX));
      const tipY = Math.max(bh + tailH + margin, Math.min(h - margin, anchorY + bob));
      const tailOffset = Math.max(-bw * 0.25, Math.min(bw * 0.25, anchorX - cx));

      ctx2d.save();
      ctx2d.globalAlpha = alpha;
      ctx2d.translate(cx, tipY);
      ctx2d.scale(scale, scale);

      const left = -bw * 0.5;
      const top = -bh - tailH;
      const right = bw * 0.5;
      const bottom = -tailH;

      // Speech bubble path with bottom pointer tail
      ctx2d.beginPath();
      ctx2d.moveTo(left + radius, top);
      ctx2d.lineTo(right - radius, top);
      ctx2d.quadraticCurveTo(right, top, right, top + radius);
      ctx2d.lineTo(right, bottom - radius);
      ctx2d.quadraticCurveTo(right, bottom, right - radius, bottom);
      ctx2d.lineTo(tailOffset + tailHalfW, bottom);
      ctx2d.lineTo(tailOffset, 0);
      ctx2d.lineTo(tailOffset - tailHalfW, bottom);
      ctx2d.lineTo(left + radius, bottom);
      ctx2d.quadraticCurveTo(left, bottom, left, bottom - radius);
      ctx2d.lineTo(left, top + radius);
      ctx2d.quadraticCurveTo(left, top, left + radius, top);
      ctx2d.closePath();

      ctx2d.shadowColor = 'rgba(0, 0, 0, 0.28)';
      ctx2d.shadowBlur = 10 * dpr;
      ctx2d.shadowOffsetY = 3 * dpr;
      ctx2d.fillStyle = 'rgba(255, 252, 246, 0.96)';
      ctx2d.fill();

      ctx2d.shadowColor = 'transparent';
      ctx2d.shadowBlur = 0;
      ctx2d.shadowOffsetY = 0;
      ctx2d.lineWidth = 2.2 * dpr;
      ctx2d.strokeStyle = 'rgba(68, 46, 40, 0.85)';
      ctx2d.stroke();

      const imgSize = 54 * dpr;
      ctx2d.drawImage(img, -imgSize * 0.5, top + (bh - imgSize) * 0.5, imgSize, imgSize);
      ctx2d.restore();
      return true;
    }

    function draw2DOverlay(nowMs, showWorld, sNow, activeVp, isSurvivalView) {
      if (!ctx2d) return;
      const w = gameCanvas.width || 1, h = gameCanvas.height || 1;
      if (hudOverlay.width !== w || hudOverlay.height !== h) {
        hudOverlay.width = w;
        hudOverlay.height = h;
      }
      ctx2d.clearRect(0, 0, w, h);
      if (!showWorld || !activeVp) return;

      const cssW = gameCanvas.clientWidth || window.innerWidth || 1;
      const dpr = Math.max(0.5, Math.min(2, w / cssW));

      for (let i = state.eatRings.length - 1; i >= 0; i--) {
        const ring = state.eatRings[i];
        const age = (nowMs - ring.born) / 650;
        if (age >= 1) { state.eatRings.splice(i, 1); continue; }
        const pt = projectWorldToScreen(activeVp, ring.x, ring.y + 0.6, ring.z, w, h);
        if (!pt) continue;
        ctx2d.save();
        ctx2d.beginPath();
        ctx2d.arc(pt.x, pt.y, (10 + age * 28) * dpr, 0, Math.PI * 2);
        ctx2d.strokeStyle = ring.color || `rgba(255, 226, 130, ${(1 - age) * 0.85})`;
        ctx2d.globalAlpha = Math.max(0, 1 - age);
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
      const myPos = isSurvivalView
        ? state.survivalLocal
        : (dbg && typeof dbg.getPlayerPos === 'function' ? dbg.getPlayerPos() : null);
      const myStatus = dbg && typeof dbg.getStatus === 'function' ? dbg.getStatus() : null;
      const isBattle = state.phase === 'playing' && state.selectedModeId === 'eat_battle';
      const isPaint = state.phase === 'playing' && state.selectedModeId === 'color_paint';

      for (const av of state.avatars.values()) {
        if (av.eatenUntilMs > sNow) continue;
        if (isSurvivalView && av.alive === false) continue;
        const headY = av.cy + Math.max(1.5, av.cscale * 1.15);
        const pt = projectWorldToScreen(activeVp, av.cx, headY, av.cz, w, h);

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

        const dcPrefix = av.disconnected ? '🔌 ' : '';
        const label = av.cleared && av.clearRank > 0
          ? `🏆 ${av.clearRank}등 ${dcPrefix}${av.name}`
          : isPaint
            ? `${dcPrefix}${av.name} 🎨${av.paintCount || 0}`
            : `${dcPrefix}${av.name} Lv.${av.scaleLevel}${battleTag}`;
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

        const remoteEmote = state.activeEmotes.get(av.id);
        if (remoteEmote) {
          const alive = drawEmoteSpeechBubble(
            pt.x,
            by - 6 * dpr,
            remoteEmote.emoteId,
            remoteEmote.bornMs,
            remoteEmote.durationMs,
            nowMs,
            dpr,
            w,
            h
          );
          if (!alive) state.activeEmotes.delete(av.id);
        }
      }

      // Prune expired emote entries
      for (const [key, em] of state.activeEmotes.entries()) {
        if (nowMs - em.bornMs >= em.durationMs) {
          state.activeEmotes.delete(key);
        }
      }

      // Draw local player's emote speech bubble above their bear
      const localEmote = state.activeEmotes.get('__local__');
      if (localEmote && myPos) {
        const localEaten = isBattle && state.myEatenUntilMs > sNow;
        const localAlive = !isSurvivalView || state.survivalLocal.alive;
        if (!localEaten && localAlive) {
          const myScale = isSurvivalView
            ? Math.max(1.5, state.survivalLocal.scale || 2)
            : Math.max(1.5, (myStatus && myStatus.modelScale) || 2);
          const myHeadY = myPos.y + Math.max(1.8, myScale * 1.18);
          const myPt = projectWorldToScreen(activeVp, myPos.x, myHeadY, myPos.z, w, h);
          if (myPt) {
            drawEmoteSpeechBubble(
              myPt.x,
              myPt.y - 6 * dpr,
              localEmote.emoteId,
              localEmote.bornMs,
              localEmote.durationMs,
              nowMs,
              dpr,
              w,
              h
            );
          }
        }
      }
      ctx2d.restore();
    }

    let postRenderHookRegistered = false;
    function renderSynced2DOverlay() {
      const dbg = window.__jellyDebug;
      const screen = dbg && typeof dbg.getScreen === 'function' ? dbg.getScreen() : 0;
      const sNow = serverNow();
      syncCameraFromDebug();
      const isSurvivalView = state.connected && screen === 8 && state.phase === 'playing' && state.selectedModeId === 'survival' && !!state.survival;
      const showWorld = screen >= 8 && cameraCapture.valid && (!state.connected || state.phase === 'playing');
      const hasActiveEmotes = state.activeEmotes.size > 0;
      const needHudOverlay = (isSurvivalView || showWorld) && (state.avatars.size > 0 || state.eatRings.length > 0 || hasActiveEmotes);
      if (needHudOverlay) {
        if (!hudOverlayVisible) {
          hudOverlay.style.display = '';
          hudOverlayVisible = true;
        }
        draw2DOverlay(performance.now(), true, sNow, isSurvivalView ? state.survivalVp : cameraCapture.vp, isSurvivalView);
      } else if (hudOverlayVisible) {
        if (ctx2d) ctx2d.clearRect(0, 0, hudOverlay.width, hudOverlay.height);
        hudOverlay.style.display = 'none';
        hudOverlayVisible = false;
      }
    }

    function tick(nowMs) {
      const dt = Math.min(0.1, Math.max(0.001, (nowMs - prevLoopMs) / 1000));
      prevLoopMs = nowMs;

      if (!postRenderHookRegistered && hasPostRenderHookApi()) {
        try {
          window.__jellyDebug.setPostRenderHook(renderSynced2DOverlay);
          postRenderHookRegistered = true;
        } catch (_) { /* ignore */ }
      }

      syncCameraFromDebug();
      handleScreenAndNetwork(nowMs);
      syncEngineMenuLock();
      if (serverClient.active) applyServerFrame(nowMs);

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

      syncMultiplayerToEngine();
      updateMatchOverlay();
      updateMatchHudBar();

      const dbg = window.__jellyDebug;
      const screen = dbg && typeof dbg.getScreen === 'function' ? dbg.getScreen() : 0;
      const sNow = serverNow();
      const useSceneMgr = hasSceneManagerApi();
      const nativeRemoteBears = hasNativeRemoteBearsApi();
      const isSurvivalView = state.connected && screen === 8 && state.phase === 'playing' && state.selectedModeId === 'survival' && !!state.survival;
      const isPaintView = state.connected && screen >= 8 && state.phase === 'playing' && state.selectedModeId === 'color_paint';

      // Smoothly interpolate Mode 4 (Color Paint) wandering jellies & pass them to #gl-canvas depth-tested renderer
      if (isPaintView && state.colorPaint && Array.isArray(state.colorPaint.jellies)) {
        const pLerp = serverClient.active ? 1 : 1 - Math.exp(-14 * dt);
        const seenIds = new Set();
        const renderList = [];
        for (const pj of state.colorPaint.jellies) {
          seenIds.add(pj.id);
          let v = state.paintJellyVisuals.get(pj.id);
          if (!v) {
            v = { cx: pj.x, cy: pj.y, cz: pj.z, cyaw: pj.yaw || 0, r: pj.r, g: pj.g, b: pj.b, walking: !!pj.walking };
            state.paintJellyVisuals.set(pj.id, v);
          } else {
            v.cx += (pj.x - v.cx) * pLerp;
            v.cy += (pj.y - v.cy) * pLerp;
            v.cz += (pj.z - v.cz) * pLerp;
            let dy = (pj.yaw || 0) - v.cyaw;
            while (dy > Math.PI) dy -= Math.PI * 2;
            while (dy < -Math.PI) dy += Math.PI * 2;
            v.cyaw += dy * pLerp;
            v.r = pj.r; v.g = pj.g; v.b = pj.b;
            v.walking = !!pj.walking;
          }
          renderList.push(v);
        }
        for (const id of Array.from(state.paintJellyVisuals.keys())) {
          if (!seenIds.has(id)) state.paintJellyVisuals.delete(id);
        }
        bridgeFlags.paintJellies = renderList;
      } else {
        bridgeFlags.paintJellies = null;
      }

      if (!useSceneMgr && isSurvivalView !== state.worldRenderSuspended) {
        state.worldRenderSuspended = isSurvivalView;
        if (hasDirectSuspendWorldApi()) window.__jellyDebug.setSuspendWorldRender(isSurvivalView);
      }

      const showWorld = screen >= 8 && cameraCapture.valid && (!state.connected || state.phase === 'playing');
      const hasActiveEmotes = state.activeEmotes.size > 0;
      const needGlOverlay = isSurvivalView || (!nativeRemoteBears && state.connected && showWorld && state.avatars.size > 0);
      const needHudOverlay = (isSurvivalView || showWorld) && (state.avatars.size > 0 || state.eatRings.length > 0 || hasActiveEmotes);

      if (needGlOverlay) {
        if (!glOverlayVisible) {
          glOverlay.style.display = '';
          glOverlayVisible = true;
        }
        bearRenderer.syncSize(gameCanvas, cameraCapture.renderWidth, cameraCapture.renderHeight);
        if (isSurvivalView) {
          if (useSceneMgr && typeof dbg.getSurvivalCamera === 'function') {
            const sc = dbg.getSurvivalCamera();
            if (sc && sc.valid) {
              if (sc.vp && sc.vp.length >= 16) state.survivalVp.set(sc.vp);
              if (sc.camPos && sc.camPos.length >= 3) {
                state.survivalCamPos[0] = sc.camPos[0];
                state.survivalCamPos[1] = sc.camPos[1];
                state.survivalCamPos[2] = sc.camPos[2];
              }
            }
          } else {
            stepSurvivalPhysics(dt, nowMs, sNow);
          }
          bearRenderer.renderSurvivalArena(state.survival, state.survivalLocal, state.avatars, state.survivalVp, state.survivalCamPos, nowMs / 1000, sNow);
        } else {
          // Fallback only for engines without native remote bear support
          bearRenderer.render(state.avatars, cameraCapture.vp, cameraCapture.pos, nowMs / 1000, sNow, null);
        }
      } else if (glOverlayVisible) {
        bearRenderer.clear();
        glOverlay.style.display = 'none';
        glOverlayVisible = false;
      }

      if (!postRenderHookRegistered) {
        if (needHudOverlay) {
          if (!hudOverlayVisible) {
            hudOverlay.style.display = '';
            hudOverlayVisible = true;
          }
          draw2DOverlay(nowMs, true, sNow, isSurvivalView ? state.survivalVp : cameraCapture.vp, isSurvivalView);
        } else if (hudOverlayVisible) {
          if (ctx2d) ctx2d.clearRect(0, 0, hudOverlay.width, hudOverlay.height);
          hudOverlay.style.display = 'none';
          hudOverlayVisible = false;
        }
      }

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
