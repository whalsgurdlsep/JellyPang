export type ResolutionPreset = 'auto' | '540p' | '720p' | '900p' | '1080p' | 'native';

export interface ResolutionPresetOption {
  id: ResolutionPreset;
  label: string;
  desc: string;
}

export const RESOLUTION_PRESETS: readonly ResolutionPresetOption[] = [
  { id: 'auto', label: '자동 (권장)', desc: 'GPU 맞춤 60 FPS' },
  { id: '540p', label: '540p · 초저사양', desc: '960×540 상한 (내장GPU)' },
  { id: '720p', label: '720p · 최고 프레임', desc: '1280×720 상한' },
  { id: '900p', label: '900p · 균형', desc: '1600×900 상한' },
  { id: '1080p', label: '1080p · 고화질', desc: '1920×1080 상한' },
  { id: 'native', label: '원본 · 최대 화질', desc: '창 해상도 100%' },
] as const;

const STORAGE_KEY = 'jelly_resolution_preset';
const VALID_PRESETS = new Set<string>(RESOLUTION_PRESETS.map((p) => p.id));

const INTEGRATED_OR_SOFTWARE_RE = /intel|uhd|hd graphics|iris|radeon\(tm\)\s+graphics|amd\s+radeon\s+graphics|vega\s+\d+|swiftshader|llvmpipe|software|microsoft basic|warp|mesa/i;
const DISCRETE_GPU_RE = /nvidia|geforce|rtx|gtx|radeon rx|arc\b/i;

const PIXEL_BUDGETS: Record<Exclude<ResolutionPreset, 'auto' | 'native'>, number> = {
  '540p': 960 * 540,
  '720p': 1280 * 720,
  '900p': 1600 * 900,
  '1080p': 1920 * 1080,
};

export interface ComputedRenderDimensions {
  canvasWidth: number;
  canvasHeight: number;
  renderWidth: number;
  renderHeight: number;
  effectiveDpr: number;
  effectiveTier: Exclude<ResolutionPreset, 'auto'>;
  resolvedAutoLabel: string;
}

export function isIntegratedOrSoftwareGpu(rendererName: string): boolean {
  if (!rendererName) return false;
  if (DISCRETE_GPU_RE.test(rendererName)) return false;
  return INTEGRATED_OR_SOFTWARE_RE.test(rendererName);
}

export function computeRenderDimensions(
  cssW: number,
  cssH: number,
  rawDpr: number,
  preset: ResolutionPreset,
  rendererName: string
): ComputedRenderDimensions {
  const safeCssW = Math.max(1, cssW);
  const safeCssH = Math.max(1, cssH);
  const safeDpr = Number.isFinite(rawDpr) && rawDpr > 0 ? rawDpr : 1;
  const isIntegrated = isIntegratedOrSoftwareGpu(rendererName);

  let effectiveTier: Exclude<ResolutionPreset, 'auto'>;
  let resolvedAutoLabel: string;
  if (preset === 'auto') {
    if (isIntegrated) {
      effectiveTier = '720p';
      resolvedAutoLabel = '자동→720p';
    } else {
      effectiveTier = '1080p';
      resolvedAutoLabel = '자동→1080p';
    }
  } else {
    effectiveTier = preset;
    resolvedAutoLabel = preset === 'native' ? '원본' : preset;
  }

  const dprCap = effectiveTier === '540p' || effectiveTier === '720p' || effectiveTier === '900p' ? 1.0 : 1.5;
  const effectiveDpr = Math.min(safeDpr, dprCap);
  const rawCanvasWidth = Math.max(1, Math.floor(safeCssW * effectiveDpr));
  const rawCanvasHeight = Math.max(1, Math.floor(safeCssH * effectiveDpr));

  if (effectiveTier === 'native') {
    return {
      canvasWidth: rawCanvasWidth,
      canvasHeight: rawCanvasHeight,
      renderWidth: rawCanvasWidth,
      renderHeight: rawCanvasHeight,
      effectiveDpr,
      effectiveTier,
      resolvedAutoLabel,
    };
  }

  const maxPixels = PIXEL_BUDGETS[effectiveTier];
  const area = Math.max(1, rawCanvasWidth * rawCanvasHeight);
  const scale = Math.min(1, Math.sqrt(maxPixels / area));
  const renderWidth = Math.max(320, Math.min(rawCanvasWidth, Math.round(rawCanvasWidth * scale)));
  const renderHeight = Math.max(180, Math.min(rawCanvasHeight, Math.round(rawCanvasHeight * scale)));
  const canvasWidth = isIntegrated ? renderWidth : rawCanvasWidth;
  const canvasHeight = isIntegrated ? renderHeight : rawCanvasHeight;

  return {
    canvasWidth,
    canvasHeight,
    renderWidth,
    renderHeight,
    effectiveDpr,
    effectiveTier,
    resolvedAutoLabel,
  };
}

export function loadSavedResolutionPreset(): ResolutionPreset {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw && VALID_PRESETS.has(raw)) {
      return raw as ResolutionPreset;
    }
  } catch {
    // Ignore storage access errors (private browsing / restricted contexts)
  }
  return 'auto';
}

export function saveResolutionPreset(preset: ResolutionPreset): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, preset);
  } catch {
    // Ignore storage access errors
  }
}
