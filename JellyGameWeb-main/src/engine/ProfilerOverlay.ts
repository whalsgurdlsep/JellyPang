import type { RendererDebugFlags, WebGLRenderer } from './WebGLRenderer.ts';

export interface ProfilerSample {
  frameMs: number;
  cpuGameMs: number;
  cpuClothMs: number;
  cpuSubmitMs: number;
  dpr: number;
  nowMs?: number;
}

export interface ProfilerSummary {
  sampleCount: number;
  fps: number;
  low1Fps: number;
  avgFrameMs: number;
  p99FrameMs: number;
  avgCpuMs: number;
  avgGameMs: number;
  avgClothMs: number;
  avgSubmitMs: number;
  avgGpuMs: number | null;
  spikesOver33ms: number;
  jsHeapMB: number | null;
  diagnosis: { level: 'ok' | 'warn' | 'danger'; label: string };
}

const HISTORY_LEN = 120;

export class ProfilerOverlay {
  private readonly renderer: Pick<WebGLRenderer, 'getStats' | 'getUploadStats' | 'getDebugFlags' | 'setDebugFlags'>;
  private readonly container: HTMLElement | null;

  private readonly histFrame = new Float32Array(HISTORY_LEN);
  private readonly histGame = new Float32Array(HISTORY_LEN);
  private readonly histCloth = new Float32Array(HISTORY_LEN);
  private readonly histSubmit = new Float32Array(HISTORY_LEN);
  private readonly histGpu = new Float32Array(HISTORY_LEN);
  private readonly sortScratch = new Float32Array(HISTORY_LEN);

  private cursor = 0;
  private filled = 0;
  private lastDpr = 1;
  private collapsed = false;
  private lastDomAt = 0;
  private lastDrawAt = 0;

  private elFps: HTMLElement | null = null;
  private elLow1: HTMLElement | null = null;
  private elFrameMs: HTMLElement | null = null;
  private elBadge: HTMLElement | null = null;
  private elBody: HTMLElement | null = null;
  private elCollapseBtn: HTMLButtonElement | null = null;
  private elCopyBtn: HTMLButtonElement | null = null;
  private elCanvas: HTMLCanvasElement | null = null;
  private ctx2d: CanvasRenderingContext2D | null = null;

  private elMetricFrame: HTMLElement | null = null;
  private elMetricCpu: HTMLElement | null = null;
  private elMetricGpu: HTMLElement | null = null;
  private elMetricDraws: HTMLElement | null = null;
  private elMetricVram: HTMLElement | null = null;
  private elMetricRes: HTMLElement | null = null;
  private elAdapter: HTMLElement | null = null;
  private toggleBtns = new Map<keyof RendererDebugFlags, HTMLButtonElement>();

  constructor(
    container: HTMLElement | null,
    renderer: Pick<WebGLRenderer, 'getStats' | 'getUploadStats' | 'getDebugFlags' | 'setDebugFlags'>
  ) {
    this.container = container;
    this.renderer = renderer;
    this.histGpu.fill(-1);
    if (container && typeof document !== 'undefined') {
      this.mount(container);
    }
  }

  private mount(root: HTMLElement): void {
    const stop = (e: Event) => e.stopPropagation();
    root.addEventListener('pointerdown', stop);
    root.addEventListener('mousedown', stop);
    root.addEventListener('click', stop);

    root.innerHTML = `
      <div class="prof-head">
        <div class="prof-title-wrap">
          <span class="prof-title">PROFILER <kbd>F3</kbd></span>
          <span class="prof-badge ok" data-role="badge">대기 중</span>
        </div>
        <div class="prof-actions">
          <button type="button" class="prof-btn" data-role="copy" title="현재 지표를 Markdown으로 복사">복사</button>
          <button type="button" class="prof-btn" data-role="collapse" title="패널 접기/펼치기">▾</button>
        </div>
      </div>
      <div class="prof-headline">
        <span>FPS <strong data-role="fps">60</strong></span>
        <span>1% Low <strong data-role="low1">60</strong></span>
        <span>Frame <strong data-role="frame-ms">16.7ms</strong></span>
      </div>
      <div class="prof-body" data-role="body">
        <canvas class="prof-chart" data-role="chart" width="296" height="58"></canvas>
        <div class="prof-legend">
          <span><i style="background:#58a6ff"></i>Game</span>
          <span><i style="background:#39d0d8"></i>Cloth</span>
          <span><i style="background:#f29e4c"></i>Submit</span>
          <span><i style="background:#3fb950"></i>GPU</span>
          <span><i style="background:#6e7681"></i>Total</span>
        </div>
        <div class="prof-grid">
          <div class="prof-cell"><span>Frame Avg / P99</span><strong data-role="m-frame">-</strong></div>
          <div class="prof-cell"><span>CPU (G / C / S)</span><strong data-role="m-cpu">-</strong></div>
          <div class="prof-cell"><span>GPU / 출력 해상도</span><strong data-role="m-gpu">-</strong></div>
          <div class="prof-cell"><span>Draws / Cull / Tris</span><strong data-role="m-draws">-</strong></div>
          <div class="prof-cell"><span>VRAM (Tex / RT / Geo)</span><strong data-role="m-vram">-</strong></div>
          <div class="prof-cell"><span>GPU 캐시 · JS Heap</span><strong data-role="m-res">-</strong></div>
        </div>
        <div class="prof-adapter" data-role="adapter">GPU: -</div>
        <div class="prof-toggles">
          <button type="button" class="prof-toggle on" data-flag="shadowsEnabled">Shadow ON</button>
          <button type="button" class="prof-toggle on" data-flag="bloomEnabled">Bloom ON</button>
          <button type="button" class="prof-toggle on" data-flag="minimapEnabled">Map ON</button>
        </div>
      </div>
    `;

    this.elFps = root.querySelector('[data-role="fps"]');
    this.elLow1 = root.querySelector('[data-role="low1"]');
    this.elFrameMs = root.querySelector('[data-role="frame-ms"]');
    this.elBadge = root.querySelector('[data-role="badge"]');
    this.elBody = root.querySelector('[data-role="body"]');
    this.elCollapseBtn = root.querySelector('[data-role="collapse"]');
    this.elCopyBtn = root.querySelector('[data-role="copy"]');
    this.elCanvas = root.querySelector('[data-role="chart"]');
    this.ctx2d = this.elCanvas?.getContext('2d') ?? null;
    this.elMetricFrame = root.querySelector('[data-role="m-frame"]');
    this.elMetricCpu = root.querySelector('[data-role="m-cpu"]');
    this.elMetricGpu = root.querySelector('[data-role="m-gpu"]');
    this.elMetricDraws = root.querySelector('[data-role="m-draws"]');
    this.elMetricVram = root.querySelector('[data-role="m-vram"]');
    this.elMetricRes = root.querySelector('[data-role="m-res"]');
    this.elAdapter = root.querySelector('[data-role="adapter"]');

    this.elCollapseBtn?.addEventListener('click', () => {
      this.collapsed = !this.collapsed;
      root.classList.toggle('collapsed', this.collapsed);
      if (this.elBody) this.elBody.classList.toggle('hidden', this.collapsed);
      if (this.elCollapseBtn) this.elCollapseBtn.textContent = this.collapsed ? '▸' : '▾';
    });

    this.elCopyBtn?.addEventListener('click', () => {
      const md = this.getSnapshot();
      const setLabel = (label: string) => {
        if (!this.elCopyBtn) return;
        this.elCopyBtn.textContent = label;
        setTimeout(() => {
          if (this.elCopyBtn) this.elCopyBtn.textContent = '복사';
        }, 1200);
      };
      const fallbackCopy = (): boolean => {
        if (typeof document === 'undefined') return false;
        const ta = document.createElement('textarea');
        ta.value = md;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        ta.style.top = '0';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        let ok = false;
        try {
          ok = document.execCommand('copy');
        } catch {
          ok = false;
        }
        document.body.removeChild(ta);
        return ok;
      };
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        navigator.clipboard
          .writeText(md)
          .then(() => setLabel('복사됨'))
          .catch(() => setLabel(fallbackCopy() ? '복사됨' : '복사 실패'));
      } else {
        setLabel(fallbackCopy() ? '복사됨' : '복사 실패');
      }
    });

    const flagButtons = root.querySelectorAll<HTMLButtonElement>('[data-flag]');
    flagButtons.forEach((btn) => {
      const flag = btn.dataset.flag as keyof RendererDebugFlags;
      this.toggleBtns.set(flag, btn);
      btn.addEventListener('click', () => {
        const cur = this.renderer.getDebugFlags();
        this.renderer.setDebugFlags({ [flag]: !cur[flag] });
        this.syncToggleButtons();
      });
    });
    this.syncToggleButtons();
  }

  private syncToggleButtons(): void {
    const flags = this.renderer.getDebugFlags();
    const labels: Record<keyof RendererDebugFlags, string> = {
      shadowsEnabled: 'Shadow',
      bloomEnabled: 'Bloom',
      minimapEnabled: 'Map',
    };
    for (const [key, btn] of this.toggleBtns) {
      const on = flags[key];
      btn.classList.toggle('on', on);
      btn.classList.toggle('off', !on);
      btn.textContent = `${labels[key]} ${on ? 'ON' : 'OFF'}`;
    }
  }

  recordFrame(sample: ProfilerSample): void {
    const stats = this.renderer.getStats();
    const idx = this.cursor;
    this.histFrame[idx] = Math.max(0.1, sample.frameMs);
    this.histGame[idx] = Math.max(0, sample.cpuGameMs);
    this.histCloth[idx] = Math.max(0, sample.cpuClothMs);
    this.histSubmit[idx] = Math.max(0, sample.cpuSubmitMs);
    this.histGpu[idx] = stats.gpuTimeMs !== null ? Math.max(0, stats.gpuTimeMs) : -1;
    this.cursor = (idx + 1) % HISTORY_LEN;
    if (this.filled < HISTORY_LEN) this.filled++;
    this.lastDpr = sample.dpr;

    if (!this.container || this.container.classList.contains('hidden')) return;

    const now = sample.nowMs ?? performance.now();
    if (!this.collapsed && now - this.lastDrawAt >= 100) {
      this.lastDrawAt = now;
      this.drawChart();
    }
    if (now - this.lastDomAt >= 250) {
      this.lastDomAt = now;
      this.renderDom();
    }
  }

  getSummary(): ProfilerSummary {
    const count = this.filled;
    if (count === 0) {
      return {
        sampleCount: 0,
        fps: 60,
        low1Fps: 60,
        avgFrameMs: 16.67,
        p99FrameMs: 16.67,
        avgCpuMs: 0,
        avgGameMs: 0,
        avgClothMs: 0,
        avgSubmitMs: 0,
        avgGpuMs: null,
        spikesOver33ms: 0,
        jsHeapMB: this.readJsHeapMB(),
        diagnosis: { level: 'ok', label: '측정 시작 전' },
      };
    }

    let sumF = 0;
    let sumG = 0;
    let sumC = 0;
    let sumS = 0;
    let sumGpu = 0;
    let gpuCount = 0;
    let spikes = 0;

    for (let i = 0; i < count; i++) {
      const f = this.histFrame[i];
      sumF += f;
      sumG += this.histGame[i];
      sumC += this.histCloth[i];
      sumS += this.histSubmit[i];
      if (f > 33.33) spikes++;
      if (this.histGpu[i] >= 0) {
        sumGpu += this.histGpu[i];
        gpuCount++;
      }
      this.sortScratch[i] = f;
    }

    const slice = this.sortScratch.subarray(0, count);
    slice.sort();
    const p99Index = Math.min(count - 1, Math.floor(count * 0.99));
    const avgFrameMs = sumF / count;
    const p99FrameMs = slice[p99Index];
    const fps = Math.round(1000 / Math.max(0.1, avgFrameMs));
    const low1Fps = Math.round(1000 / Math.max(0.1, p99FrameMs));
    const avgGameMs = sumG / count;
    const avgClothMs = sumC / count;
    const avgSubmitMs = sumS / count;
    const avgCpuMs = avgGameMs + avgClothMs + avgSubmitMs;
    const avgGpuMs = gpuCount > 0 ? sumGpu / gpuCount : null;

    const diagnosis = this.diagnose(avgFrameMs, p99FrameMs, avgCpuMs, avgGpuMs);

    return {
      sampleCount: count,
      fps,
      low1Fps,
      avgFrameMs,
      p99FrameMs,
      avgCpuMs,
      avgGameMs,
      avgClothMs,
      avgSubmitMs,
      avgGpuMs,
      spikesOver33ms: spikes,
      jsHeapMB: this.readJsHeapMB(),
      diagnosis,
    };
  }

  private diagnose(
    avgFrameMs: number,
    p99FrameMs: number,
    avgCpuMs: number,
    avgGpuMs: number | null
  ): { level: 'ok' | 'warn' | 'danger'; label: string } {
    if (avgFrameMs <= 18.5 && p99FrameMs <= 26) {
      return { level: 'ok', label: '정상 (60fps 예산 내)' };
    }
    if (p99FrameMs >= 35 && avgFrameMs < 24) {
      return { level: 'warn', label: '프레임 스파이크 감지' };
    }
    if (avgGpuMs !== null && avgGpuMs >= 14) {
      return { level: 'danger', label: 'GPU 병목 의심' };
    }
    if (avgCpuMs >= 10) {
      return { level: 'danger', label: 'CPU 병목 의심' };
    }
    if (avgFrameMs > 22 && avgCpuMs < 10 && (avgGpuMs === null || avgGpuMs < 14)) {
      return { level: 'warn', label: 'GPU / 컴포지터 대기' };
    }
    return { level: 'warn', label: '프레임 여유 부족' };
  }

  private readJsHeapMB(): number | null {
    const perf = typeof performance !== 'undefined' ? (performance as unknown as { memory?: { usedJSHeapSize: number } }) : null;
    if (!perf?.memory?.usedJSHeapSize) return null;
    return perf.memory.usedJSHeapSize / (1024 * 1024);
  }

  private renderDom(): void {
    const s = this.getSummary();
    const st = this.renderer.getStats();
    const up = this.renderer.getUploadStats();

    if (this.elFps) {
      this.elFps.textContent = String(s.fps);
      this.elFps.className = s.fps >= 52 ? 'c-ok' : s.fps >= 30 ? 'c-warn' : 'c-danger';
    }
    if (this.elLow1) {
      this.elLow1.textContent = String(s.low1Fps);
      this.elLow1.className = s.low1Fps >= 45 ? 'c-ok' : s.low1Fps >= 24 ? 'c-warn' : 'c-danger';
    }
    if (this.elFrameMs) {
      this.elFrameMs.textContent = `${s.avgFrameMs.toFixed(1)}ms`;
    }
    if (this.elBadge) {
      this.elBadge.textContent = s.diagnosis.label;
      this.elBadge.className = `prof-badge ${s.diagnosis.level}`;
    }

    if (this.collapsed) return;

    if (this.elMetricFrame) {
      this.elMetricFrame.textContent = `${s.avgFrameMs.toFixed(1)} / ${s.p99FrameMs.toFixed(1)}ms (${s.spikesOver33ms})`;
    }
    if (this.elMetricCpu) {
      this.elMetricCpu.textContent = `${s.avgCpuMs.toFixed(2)}ms (${s.avgGameMs.toFixed(1)}/${s.avgClothMs.toFixed(1)}/${s.avgSubmitMs.toFixed(1)})`;
    }
    if (this.elMetricGpu) {
      const gpuTxt = st.gpuTimerSupported && s.avgGpuMs !== null ? `${s.avgGpuMs.toFixed(2)}ms` : '미지원';
      const fmt = st.hdrFormat === 'R11F_G11F_B10F' ? 'HDR 11F' : st.hdrFormat === 'RGBA16F' ? 'HDR 16F' : 'LDR';
      this.elMetricGpu.textContent = `${gpuTxt} · ${fmt} · ${st.renderWidth}×${st.renderHeight}`;
    }
    if (this.elMetricDraws) {
      const cullPct = st.totalCalls > 0 ? Math.round((st.culledCalls / st.totalCalls) * 100) : 0;
      const triK = (st.triangles / 1000).toFixed(1);
      this.elMetricDraws.textContent = `M:${st.drawCalls} Sh:${st.shadowCalls} Map:${st.minimapCalls} (${cullPct}%/${triK}k)`;
    }
    if (this.elMetricVram) {
      const totalVram = st.vramTexMB + st.vramRtMB + st.vramGeoMB;
      this.elMetricVram.textContent = `${totalVram.toFixed(1)}MB (${st.vramTexMB.toFixed(1)}/${st.vramRtMB.toFixed(1)}/${st.vramGeoMB.toFixed(1)})`;
    }
    if (this.elMetricRes) {
      const heapTxt = s.jsHeapMB !== null ? `${s.jsHeapMB.toFixed(0)}MB` : 'N/A';
      this.elMetricRes.textContent = `${up.gpuSurfacesCreated}/${up.gpuTexturesCreated}/${up.gpuMeshesCreated} · ${heapTxt}`;
    }
    if (this.elAdapter) {
      const shortName = st.rendererName.length > 44 ? `${st.rendererName.slice(0, 42)}…` : st.rendererName;
      this.elAdapter.textContent = `GPU: ${shortName}`;
      this.elAdapter.title = st.rendererName;
    }
  }

  private drawChart(): void {
    const ctx = this.ctx2d;
    const canvas = this.elCanvas;
    if (!ctx || !canvas) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#0a0f1a';
    ctx.fillRect(0, 0, w, h);

    const maxMs = 40;
    const barW = w / HISTORY_LEN;
    const start = this.filled < HISTORY_LEN ? 0 : this.cursor;

    for (let i = 0; i < this.filled; i++) {
      const slot = (start + i) % HISTORY_LEN;
      const x = Math.floor(i * barW);
      const bw = Math.max(1, Math.ceil(barW) - 0.5);

      const frameMs = this.histFrame[slot];
      const gMs = this.histGame[slot];
      const cMs = this.histCloth[slot];
      const sMs = this.histSubmit[slot];
      const gpuMs = this.histGpu[slot];

      const totalH = Math.min(h, (frameMs / maxMs) * h);
      ctx.fillStyle = frameMs > 33.33 ? 'rgba(248, 81, 73, 0.35)' : 'rgba(110, 118, 129, 0.28)';
      ctx.fillRect(x, h - totalH, bw, totalH);

      let yBottom = h;
      const drawSeg = (ms: number, color: string) => {
        if (ms <= 0) return;
        const sh = Math.min(yBottom, (ms / maxMs) * h);
        ctx.fillStyle = color;
        ctx.fillRect(x, yBottom - sh, bw, sh);
        yBottom -= sh;
      };
      drawSeg(gMs, '#58a6ff');
      drawSeg(cMs, '#39d0d8');
      drawSeg(sMs, '#f29e4c');

      if (gpuMs >= 0) {
        const gy = Math.max(1, h - Math.min(h - 1, (gpuMs / maxMs) * h));
        ctx.fillStyle = '#3fb950';
        ctx.fillRect(x, gy - 1, bw, 2);
      }
    }

    const drawGuide = (ms: number, color: string) => {
      const y = Math.round(h - (ms / maxMs) * h) + 0.5;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    };
    drawGuide(16.67, 'rgba(63, 185, 80, 0.65)');
    drawGuide(33.33, 'rgba(248, 81, 73, 0.65)');
  }

  getSnapshot(): string {
    const s = this.getSummary();
    const st = this.renderer.getStats();
    const up = this.renderer.getUploadStats();
    const fl = this.renderer.getDebugFlags();
    const cullPct = st.totalCalls > 0 ? ((st.culledCalls / st.totalCalls) * 100).toFixed(1) : '0.0';
    const totalVram = st.vramTexMB + st.vramRtMB + st.vramGeoMB;

    return [
      `## JellyGameWeb In-Game Profiler Snapshot`,
      `- Diagnosis: **${s.diagnosis.label}**`,
      `- FPS: **${s.fps}** (1% Low: ${s.low1Fps} FPS) | Frame: Avg ${s.avgFrameMs.toFixed(2)}ms / P99 ${s.p99FrameMs.toFixed(2)}ms / Spikes(>33ms): ${s.spikesOver33ms}`,
      `- CPU: ${s.avgCpuMs.toFixed(2)}ms (Game ${s.avgGameMs.toFixed(2)}ms + Cloth ${s.avgClothMs.toFixed(2)}ms + Submit ${s.avgSubmitMs.toFixed(2)}ms)`,
      `- GPU: ${s.avgGpuMs !== null ? `${s.avgGpuMs.toFixed(2)}ms` : 'Timer unsupported'} | Format: ${st.hdrEnabled ? `HDR ${st.hdrFormat}` : 'LDR RGBA8'} | Resolution: ${st.renderWidth}x${st.renderHeight} (${this.lastDpr.toFixed(2)}x)`,
      `- Adapter: ${st.rendererName}`,
      `- Draw Calls: Main ${st.drawCalls} / Shadow ${st.shadowCalls} / Minimap ${st.minimapCalls} | Culled: ${st.culledCalls}/${st.totalCalls} (${cullPct}%) | Tris: ${st.triangles}`,
      `- Est. VRAM: ${totalVram.toFixed(2)}MB (Tex ${st.vramTexMB.toFixed(2)} / RT ${st.vramRtMB.toFixed(2)} / Geo ${st.vramGeoMB.toFixed(2)})`,
      `- GPU Cache Counts: Surfaces ${up.gpuSurfacesCreated} / Textures ${up.gpuTexturesCreated} / UI ${up.gpuUiTexturesCreated} / Meshes ${up.gpuMeshesCreated}${s.jsHeapMB !== null ? ` | JS Heap: ${s.jsHeapMB.toFixed(1)}MB` : ''}`,
      `- Flags: Shadow=${fl.shadowsEnabled ? 'ON' : 'OFF'}, Bloom=${fl.bloomEnabled ? 'ON' : 'OFF'}, Minimap=${fl.minimapEnabled ? 'ON' : 'OFF'}`,
    ].join('\n');
  }
}
