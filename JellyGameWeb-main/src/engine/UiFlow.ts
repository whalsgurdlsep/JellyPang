import type { AudioClipJson, AudioEngine } from './AudioEngine.ts';
import { clamp, mat4TransformVec4, mix, type Mat4, type Vec2, type Vec3, type Vec4 } from './Math3D.ts';
import { Mt19937, type EventSink, type Status } from './Rules.ts';
import { convertVector, type JsonVec2, type JsonVec3 } from './UnitySpace.ts';
import type { SpriteQuad } from './WebGLRenderer.ts';

export const Screen = {
  Title: 0,
  FirstLoading: 1,
  Menu: 2,
  TitleHelp: 3,
  TitleAudio: 4,
  TitleExit: 5,
  Prologue: 6,
  GameLoading: 7,
  Game: 8,
  Settings: 9,
  GameAudio: 10,
  Help: 11,
  Result: 12,
  GameMenu: 13,
} as const;
export type Screen = (typeof Screen)[keyof typeof Screen];

export const Command = {
  None: 0,
  Restart: 1,
  Exit: 2,
  Title: 3,
} as const;
export type Command = (typeof Command)[keyof typeof Command];

export interface ScreenInput {
  point: Vec2;
  anyPressed: boolean;
  backPressed: boolean;
  menuPressed: boolean;
  pointerDown: boolean;
  focused: boolean;
}

export interface RectJson {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PresentationLayerJson {
  name: string;
  file: string;
  rect: RectJson;
  seconds: number;
  order: number;
  poolSize: number;
  slide: JsonVec2;
  worldOffset?: JsonVec3;
  alpha?: number[];
  scale?: number[];
  hits: Array<{ name: string; rect: RectJson }>;
}

export interface PresentationJson {
  showScore: boolean;
  layers: PresentationLayerJson[];
  clips: AudioClipJson[];
}

const CARD_NAMES = ['StartBtn', 'HelpBtn', 'OptionBtn', 'ExitBtn'] as const;
const EFFECT_NAMES = ['effect-absorb', 'effect-growth', 'effect-milk'] as const;
const SCREEN_NAMES = [
  'title',
  'first-loading',
  'menu',
  'title-help',
  'title-audio',
  'title-exit',
  'prologue',
  'game-loading',
  'game',
  'settings',
  'audio',
  'help',
  'result',
  'game-menu',
] as const;

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function rectContains(r: Rect, p: Vec2): boolean {
  return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
}

function rectCenter(r: Rect): Vec2 {
  return { x: r.x + r.w * 0.5, y: r.y + r.h * 0.5 };
}

function outCubic(time: number): number {
  const rem = 1 - clamp(time, 0, 1);
  return 1 - rem * rem * rem;
}

function outBack(time: number): number {
  const rem = clamp(time, 0, 1) - 1;
  return 1 + rem * rem * (2.70158 * rem + 1.70158);
}

function outBounce(time: number): number {
  const v = clamp(time, 0, 1);
  const seg = (d: number, b: number) => 7.5625 * d * d + b;
  if (v < 1 / 2.75) return seg(v, 0);
  if (v < 2 / 2.75) return seg(v - 1.5 / 2.75, 0.75);
  if (v < 2.5 / 2.75) return seg(v - 2.25 / 2.75, 0.9375);
  return seg(v - 2.625 / 2.75, 0.984375);
}

function curveSample(samples: number[], progress: number): number {
  if (samples.length === 0) return 1;
  const time = clamp(progress, 0, 1) * (samples.length - 1);
  const first = Math.floor(time);
  const second = Math.min(first + 1, samples.length - 1);
  return mix(samples[first], samples[second], time - first);
}

interface Layer {
  rect: Rect;
  file: string;
  hits: Map<string, Rect>;
  slide: Vec2;
  worldOffset: Vec3;
  seconds: number;
  order: number;
  poolSize: number;
  alpha: number[];
  scale: number[];
}

const VOLUME_STORAGE_KEY = 'jellygame_volumes_v1';
const MENU_DIM_ALPHA = 0.62;

class Flow {
  screen: Screen = Screen.Title;
  menuParent: Screen = Screen.Game;
  elapsed = 0;
  page = 0;
  stars = 0;
  firstLoadingSeconds = 3.2;
  gameLoadingSeconds = 0.15;
  resultSeconds = 1.0;
  readonly slides: [number, number, number] = [0.5, 0.5, 0.5];

  set(next: Screen): void {
    this.screen = next;
    this.elapsed = 0;
  }

  update(seconds: number, any: boolean, back: boolean, menu: boolean, button: string): Command {
    this.elapsed += seconds;
    switch (this.screen) {
      case Screen.Title:
        if (any) this.set(Screen.FirstLoading);
        break;
      case Screen.FirstLoading:
        if (this.elapsed >= this.firstLoadingSeconds) this.set(Screen.Menu);
        break;
      case Screen.Menu:
        if (button === 'StartBtn') {
          this.page = 0;
          this.set(Screen.Prologue);
        } else if (button === 'HelpBtn') {
          this.set(Screen.TitleHelp);
        } else if (button === 'OptionBtn') {
          this.set(Screen.TitleAudio);
        } else if (button === 'ExitBtn' || back) {
          this.set(Screen.TitleExit);
        }
        break;
      case Screen.TitleHelp:
      case Screen.TitleAudio:
      case Screen.TitleExit:
        if (button === 'exit') return Command.Exit;
        if (back || button === 'close') this.set(Screen.Menu);
        break;
      case Screen.Prologue:
        if (this.elapsed >= this.slides[this.page] && any) {
          if (this.page + 1 < this.slides.length) {
            this.page++;
            this.elapsed = 0;
          } else {
            this.set(Screen.GameLoading);
          }
        }
        break;
      case Screen.GameLoading:
        if (this.elapsed >= this.gameLoadingSeconds) {
          this.set(Screen.Game);
          return Command.Restart;
        }
        break;
      case Screen.Game:
        if (back || button === 'settings') {
          this.set(Screen.Settings);
        } else if (button === 'help') {
          this.set(Screen.Help);
        } else if (menu) {
          this.menuParent = this.screen;
          this.set(Screen.GameMenu);
        }
        break;
      case Screen.Settings:
        if (back || button === 'close' || button === 'continue') {
          this.set(Screen.Game);
        } else if (button === 'audio') {
          this.set(Screen.GameAudio);
        } else if (button === 'retry') {
          this.set(Screen.GameLoading);
        } else if (button === 'exit') {
          return Command.Exit;
        } else if (menu) {
          this.menuParent = this.screen;
          this.set(Screen.GameMenu);
        }
        break;
      case Screen.GameAudio:
        if (back || button === 'close') this.set(Screen.Settings);
        break;
      case Screen.Help:
        if (back || button === 'close') this.set(Screen.Game);
        break;
      case Screen.Result:
        if (button === 'retry' && this.elapsed >= this.resultSeconds) {
          this.set(Screen.GameLoading);
        } else if (button === 'exit' && this.elapsed >= this.resultSeconds) {
          return Command.Exit;
        } else if (menu) {
          this.menuParent = this.screen;
          this.set(Screen.GameMenu);
        }
        break;
      case Screen.GameMenu:
        if (button === 'title') {
          this.set(Screen.Title);
          return Command.Title;
        }
        if (button === 'exit') return Command.Exit;
        if (back || menu || button === 'close') this.set(this.menuParent);
        break;
    }
    return Command.None;
  }
}

export class UiFlow {
  private readonly audio: AudioEngine;
  private readonly report?: EventSink;
  private readonly showScore: boolean;
  private readonly flow = new Flow();
  private entryFade = 0;
  private readonly soundRandom = new Mt19937((Date.now() & 0xffffffff) >>> 0);
  private readonly volumes: [number, number] = [0.5, 0.5];
  private volumesDirty = false;
  private readonly hoverProgress: [number, number, number, number] = [0, 0, 0, 0];
  private readonly layers = new Map<string, Layer>();
  private readonly loadingItems: string[] = [];
  private mouse = false;
  private slider = '';
  private pressed = '';
  private lobbyBackdropActive = false;
  private hudCanvasScale: Vec2 = { x: 1, y: 1 };
  private readonly effects: number[][] = [[], [], []];

  constructor(manifest: PresentationJson, audio: AudioEngine, report?: EventSink) {
    this.audio = audio;
    this.report = report;
    this.showScore = manifest.showScore;

    for (const src of manifest.layers) {
      const hits = new Map<string, Rect>();
      for (const h of src.hits) {
        hits.set(h.name, { x: h.rect.x, y: h.rect.y, w: h.rect.width, h: h.rect.height });
      }
      this.layers.set(src.name, {
        rect: { x: src.rect.x, y: src.rect.y, w: src.rect.width, h: src.rect.height },
        file: src.file,
        hits,
        slide: { x: src.slide.x, y: src.slide.y },
        worldOffset: src.worldOffset ? convertVector(src.worldOffset) : { x: 0, y: 0, z: 0 },
        seconds: src.seconds,
        order: src.order,
        poolSize: src.poolSize,
        alpha: src.alpha ? [...src.alpha] : [],
        scale: src.scale ? [...src.scale] : [],
      });
    }

    for (let p = 0; p < 3; p++) {
      this.flow.slides[p] = this.get(`prologue-${p}`).seconds;
    }
    this.flow.firstLoadingSeconds = this.get('loading').seconds;
    this.flow.resultSeconds = this.get('result-0').seconds;

    for (let i = 0; i < EFFECT_NAMES.length; i++) {
      this.effects[i] = new Array<number>(this.get(EFFECT_NAMES[i]).poolSize).fill(-1);
    }

    for (const name of this.layers.keys()) {
      if (name.startsWith('loading-item-')) {
        this.loadingItems.push(name);
      }
    }
    this.loadingItems.sort((a, b) => this.get(a).order - this.get(b).order);

    this.readVolumes();
    this.audio.setVolume(true, this.volumes[0]);
    this.audio.setVolume(false, this.volumes[1]);
    this.audio.restartMusic();
    this.emitScreen('title');
  }

  private readVolumes(): void {
    try {
      const raw = localStorage.getItem(VOLUME_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed) && parsed.length === 2) {
          this.volumes[0] = clamp(Number(parsed[0]), 0, 1);
          this.volumes[1] = clamp(Number(parsed[1]), 0, 1);
        }
      }
    } catch {
      // ignore storage failure
    }
  }

  private saveVolumes(): void {
    if (!this.volumesDirty) return;
    try {
      localStorage.setItem(VOLUME_STORAGE_KEY, JSON.stringify(this.volumes));
      this.volumesDirty = false;
    } catch {
      // ignore storage failure
    }
  }

  private get(name: string): Layer {
    const l = this.layers.get(name);
    if (!l) {
      throw new Error(`presentation.json: missing Stage 5 UI layer: ${name}`);
    }
    return l;
  }

  private emitScreen(screenName: string): void {
    if (this.report) {
      this.report(`Ui.${screenName}`, 0);
    }
  }

  allLayerFiles(): string[] {
    const files = new Set<string>();
    for (const l of this.layers.values()) {
      if (l.file) files.add(l.file);
    }
    return [...files];
  }

  getScreen(): Screen {
    return this.flow.screen;
  }

  hasWorld(): boolean {
    return this.flow.screen >= Screen.Game;
  }

  playsGame(): boolean {
    return this.flow.screen === Screen.Game;
  }

  acceptsGameInput(): boolean {
    return this.playsGame() && this.entryFade <= 0;
  }

  setLobbyBackdrop(active: boolean): void {
    this.lobbyBackdropActive = active;
  }

  isLobbyBackdropActive(): boolean {
    return this.lobbyBackdropActive;
  }

  setViewportScale(canvasScale: Vec2): void {
    this.hudCanvasScale = { x: canvasScale.x, y: canvasScale.y };
  }

  private hudEdgeShift(canvasScale: Vec2): Vec2 {
    return {
      x: Math.max(0, (1 / Math.max(1e-4, canvasScale.x) - 1) * 0.5),
      y: Math.max(0, (1 / Math.max(1e-4, canvasScale.y) - 1) * 0.5),
    };
  }

  private hudTopLeftOffset(canvasScale: Vec2): Vec2 {
    const shift = this.hudEdgeShift(canvasScale);
    return { x: -shift.x, y: shift.y };
  }

  private hudTopCenterOffset(canvasScale: Vec2): Vec2 {
    const shift = this.hudEdgeShift(canvasScale);
    return { x: 0, y: shift.y };
  }

  private hudTopRightOffset(canvasScale: Vec2): Vec2 {
    const shift = this.hudEdgeShift(canvasScale);
    return { x: shift.x + 0.012, y: shift.y };
  }

  getHudLayoutMetrics(
    cssW: number,
    cssH: number
  ): {
    cssW: number;
    cssH: number;
    fitW: number;
    fitH: number;
    inGameHudVisible: boolean;
    goal: { left: number; top: number; right: number; bottom: number; width: number; height: number };
    hudCurrent: { left: number; top: number; right: number; bottom: number; width: number; height: number };
    hudTimer: { left: number; top: number; right: number; bottom: number; width: number; height: number };
    hudButtons: { left: number; top: number; right: number; bottom: number; width: number; height: number };
  } {
    const refAspect = 1280 / 720;
    const fitW = Math.max(1, Math.min(cssW, cssH * refAspect));
    const fitH = fitW / refAspect;
    const originX = (cssW - fitW) * 0.5;
    const originY = (cssH - fitH) * 0.5;
    const scale: Vec2 = { x: fitW / Math.max(1, cssW), y: fitH / Math.max(1, cssH) };

    const toCssRect = (layerName: string, offset: Vec2) => {
      const r = this.get(layerName).rect;
      const left = originX + (r.x + offset.x) * fitW;
      const width = r.w * fitW;
      const bottom = cssH - (originY + (r.y + offset.y) * fitH);
      const height = r.h * fitH;
      return {
        left,
        top: bottom - height,
        right: left + width,
        bottom,
        width,
        height,
      };
    };

    return {
      cssW,
      cssH,
      fitW,
      fitH,
      inGameHudVisible: this.flow.screen === Screen.Game && !this.lobbyBackdropActive,
      goal: toCssRect('goal-0-4', this.hudTopLeftOffset(scale)),
      hudCurrent: toCssRect('hud-current', this.hudTopLeftOffset(scale)),
      hudTimer: toCssRect('hud-timer', this.hudTopCenterOffset(scale)),
      hudButtons: toCssRect('hud-buttons', this.hudTopRightOffset(scale)),
    };
  }

  showsMinimap(): boolean {
    return this.flow.screen === Screen.Game;
  }

  private hit(point: Vec2): string {
    if (this.flow.screen === Screen.Menu) {
      for (const name of CARD_NAMES) {
        if (rectContains(this.get(name).rect, point)) return name;
      }
      return '';
    }
    if (this.flow.screen === Screen.Game && this.lobbyBackdropActive) return '';
    let layerName: string = SCREEN_NAMES[this.flow.screen];
    if (this.flow.screen === Screen.Game) layerName = 'hud-buttons';
    if (this.flow.screen === Screen.Result) {
      if (this.flow.elapsed < this.flow.resultSeconds) return '';
      layerName = `result-${this.flow.stars}`;
    }
    const layer = this.layers.get(layerName);
    if (layer) {
      let testPoint = point;
      if (this.flow.screen === Screen.Game) {
        const off = this.hudTopRightOffset(this.hudCanvasScale);
        testPoint = { x: point.x - off.x, y: point.y - off.y };
      }
      for (const [btn, box] of layer.hits) {
        if (rectContains(box, testPoint)) return btn;
      }
    }
    return '';
  }

  private applyVolume(isMusic: boolean, value: number): void {
    const idx = isMusic ? 0 : 1;
    if (this.volumes[idx] !== value) this.volumesDirty = true;
    this.volumes[idx] = value;
    this.audio.setVolume(isMusic, value);
  }

  private spawnEffect(index: number): void {
    const pool = this.effects[index];
    const free = pool.indexOf(-1);
    if (free >= 0) pool[free] = 0;
    else pool.push(0);
  }

  private advanceEffects(seconds: number): void {
    for (let i = 0; i < this.effects.length; i++) {
      const duration = this.get(EFFECT_NAMES[i]).seconds;
      const pool = this.effects[i];
      for (let j = 0; j < pool.length; j++) {
        if (pool[j] >= 0) {
          pool[j] = pool[j] + seconds >= duration ? -1 : pool[j] + seconds;
        }
      }
    }
  }

  update(input: ScreenInput, seconds: number, blockGameActions: boolean): Command {
    const before = this.getScreen();
    const click = input.pointerDown;
    const point = input.point;
    const hit = this.hit(point);

    if (before === Screen.Menu) {
      const hovered = click || input.focused ? hit : '';
      const delta = seconds / 0.2;
      for (let i = 0; i < CARD_NAMES.length; i++) {
        this.hoverProgress[i] = clamp(this.hoverProgress[i] + (hovered === CARD_NAMES[i] ? delta : -delta), 0, 1);
      }
    }

    if (click && !this.mouse) {
      this.pressed = hit;
      if (hit === 'bgm' || hit === 'sfx') {
        this.slider = hit;
      }
    }
    if (click && this.slider) {
      const layer = this.get(SCREEN_NAMES[before]);
      const bar = layer.hits.get(this.slider);
      if (bar) {
        this.applyVolume(this.slider === 'bgm', clamp((point.x - bar.x) / bar.w, 0, 1));
      }
    }

    const button = !click && this.mouse && hit === this.pressed && !this.slider && input.focused ? hit : '';
    if (!click) {
      if (this.slider) this.saveVolumes();
      this.slider = '';
      this.pressed = '';
    }
    this.mouse = click;
    this.entryFade = Math.max(0, this.entryFade - seconds);

    const command =
      before === Screen.Game && (blockGameActions || this.entryFade > 0)
        ? Command.None
        : this.flow.update(seconds, input.anyPressed, input.backPressed, input.menuPressed, button);

    if (before !== this.getScreen()) {
      if (this.slider) this.saveVolumes();
      this.pressed = '';
      this.slider = '';
      this.emitScreen(SCREEN_NAMES[this.getScreen()]);
      if (before !== Screen.FirstLoading && before !== Screen.GameLoading) {
        this.audio.play(button === '' ? 'button' : 'click');
      }
    }

    if (command === Command.Exit) {
      // In browser, exit cleanly returns to Title screen
      this.flow.set(Screen.Title);
      this.hoverProgress.fill(0);
      this.audio.restartMusic();
      return Command.Title;
    }

    if (command === Command.Restart || command === Command.Title) {
      for (const pool of this.effects) pool.fill(-1);
      this.audio.restartMusic();
    }
    if (command === Command.Title) {
      this.hoverProgress.fill(0);
    }
    if (command === Command.Restart) {
      this.entryFade = 1;
    }
    if (this.playsGame() || this.getScreen() === Screen.Help) {
      this.advanceEffects(Math.min(seconds, 1 / 3));
    }
    return command;
  }

  resetInput(): void {
    if (this.slider) this.saveVolumes();
    this.mouse = false;
    this.pressed = '';
    this.slider = '';
  }

  showResult(stars: number): void {
    this.flow.stars = stars;
    this.flow.set(Screen.Result);
    this.emitScreen('result');
  }

  clearResultScreen(): void {
    if (this.flow.screen === Screen.Result) {
      this.flow.set(Screen.Game);
      this.emitScreen('game');
    }
  }

  handleEvent(event: string): void {
    if (event === 'JellyAbsorbed') {
      this.spawnEffect(0);
      this.audio.play(this.soundRandom.below(2) === 0 ? 'mix' : 'mix2');
    } else if (event === 'GrowthStarted') {
      this.spawnEffect(1);
      this.audio.play('growth');
    } else if (event === 'ShrinkStarted') {
      this.spawnEffect(2);
    } else if (event === 'Jump') {
      this.audio.play('jump');
    } else if (event === 'SuccessResult') {
      this.audio.play('clear');
    } else if (event === 'FailureAnimationStarted') {
      this.audio.play('fail');
    }
  }

  isHoveringClickable(point: Vec2): boolean {
    const h = this.hit(point);
    return h !== '';
  }

  private drawQuad(sprites: SpriteQuad[], name: string, rect: Rect, tint: Vec4 = { x: 1, y: 1, z: 1, w: 1 }): void {
    sprites.push({
      file: name ? this.get(name).file : '',
      origin: { x: rect.x, y: rect.y },
      size: { x: rect.w, y: rect.h },
      tint,
    });
  }

  private drawLayer(
    sprites: SpriteQuad[],
    name: string,
    offset: Vec2 = { x: 0, y: 0 },
    scale = 1,
    tint: Vec4 = { x: 1, y: 1, z: 1, w: 1 }
  ): void {
    const r = this.get(name).rect;
    this.drawQuad(
      sprites,
      name,
      {
        x: r.x + offset.x + r.w * (1 - scale) * 0.5,
        y: r.y + offset.y + r.h * (1 - scale) * 0.5,
        w: r.w * scale,
        h: r.h * scale,
      },
      tint
    );
  }

  private drawNumbers(sprites: SpriteQuad[], numbers: string, pos: Vec2, scale: number): void {
    const digitAdvance = (22 / 1280) * scale;
    const colonAdvance = (12 / 1280) * scale;
    const adv = (ch: string) => (ch === ':' ? colonAdvance : digitAdvance);
    let x = pos.x;
    for (const ch of numbers) x -= adv(ch) * 0.5;
    for (const ch of numbers) {
      const name = `clock-${ch.charCodeAt(0)}`;
      const orig = this.get(name).rect;
      const sw = orig.w * scale;
      const sh = orig.h * scale;
      const baselineOffset = (orig.y - 0.943) * scale;
      this.drawQuad(sprites, name, {
        x: x + (adv(ch) - sw) * 0.5,
        y: pos.y + baselineOffset,
        w: sw,
        h: sh,
      });
      x += adv(ch);
    }
  }

  private drawVolumes(sprites: SpriteQuad[], name: string): void {
    const panel = this.get(name);
    const fillName = `${name}-fill`;
    const handleName = `${name}-handle`;
    for (let i = 0; i < 2; i++) {
      const key = i === 0 ? 'bgm' : 'sfx';
      const bar = panel.hits.get(key);
      if (!bar) continue;
      const barCenter = rectCenter(bar);
      const fillRect = { ...this.get(fillName).rect };
      const handleRect = { ...this.get(handleName).rect };
      const left = bar.x + (bar.w - fillRect.w) * 0.5;
      const x = left + fillRect.w * this.volumes[i];
      fillRect.x = left;
      fillRect.y = barCenter.y - fillRect.h * 0.5;
      fillRect.w *= this.volumes[i];
      if (fillRect.w > 0) this.drawQuad(sprites, fillName, fillRect);
      handleRect.x = x - handleRect.w * 0.5;
      handleRect.y = barCenter.y - handleRect.h * 0.5;
      this.drawQuad(sprites, handleName, handleRect);
    }
  }

  private drawMenu(sprites: SpriteQuad[]): void {
    this.drawLayer(sprites, 'menu');
    for (let i = 0; i < CARD_NAMES.length; i++) {
      const p = this.hoverProgress[i];
      this.drawLayer(sprites, CARD_NAMES[i], { x: 0, y: 0 }, 1 + 0.2 * outBack(p), {
        x: 1 + 0.12 * p,
        y: 1 + 0.12 * p,
        z: 1 + 0.12 * p,
        w: 1,
      });
    }
  }

  private drawLoading(sprites: SpriteQuad[], elapsed: number): void {
    this.drawMenu(sprites);
    const bg = this.get('loading');
    const inS = bg.scale[0], holdS = bg.scale[1], outS = bg.scale[2];
    const exit = clamp((elapsed - inS - holdS) / outS, 0, 1);
    const offset = bg.slide.x * (1 - outCubic(elapsed / inS)) + bg.slide.y * exit * exit * exit;
    this.drawLayer(sprites, 'loading', { x: offset, y: 0 });
    for (const name of this.loadingItems) {
      const item = this.get(name);
      const time = Math.max(0, elapsed - item.seconds);
      const inD = item.scale[3], holdD = item.scale[4], outD = item.scale[5];
      const enter = outCubic(time / inD);
      const leave = clamp((time - inD - holdD) / outD, 0, 1);
      const shake = clamp((time - inD) / holdD, 0, 1);
      const wobble = item.scale[6] * (1 - shake) * Math.sin(shake * item.scale[7] * Math.PI * 2);
      const scale = mix(mix(item.scale[0], item.scale[1], enter), item.scale[2], leave * leave * leave) + wobble;
      this.drawLayer(sprites, name, { x: 0, y: 0 }, scale, { x: 1, y: 1, z: 1, w: enter * (1 - leave * leave * leave) });
    }
  }

  private drawHud(sprites: SpriteQuad[], status: Status, goalReached: boolean, canvasScale: Vec2): void {
    const rem = Math.floor(Math.max(0, status.remaining));
    const min = String(Math.floor(rem / 60)).padStart(2, '0');
    const sec = String(rem % 60).padStart(2, '0');
    const topLeft = this.hudTopLeftOffset(canvasScale);
    const topCenter = this.hudTopCenterOffset(canvasScale);
    const topRight = this.hudTopRightOffset(canvasScale);

    this.drawLayer(sprites, 'hud-timer', topCenter);
    this.drawNumbers(sprites, `${min}:${sec}`, { x: 0.5 + topCenter.x, y: 0.943 + topCenter.y }, 1);
    if (this.showScore) {
      this.drawNumbers(sprites, String(status.score), { x: 0.5 + topCenter.x, y: 0.899 + topCenter.y }, 0.6);
    }
    this.drawLayer(sprites, `goal-${status.targetType}-${status.targetLevel}`, topLeft);
    const linR = Math.pow(status.systemColor.r / 255, 2.2);
    const linG = Math.pow(status.systemColor.g / 255, 2.2);
    const linB = Math.pow(status.systemColor.b / 255, 2.2);
    this.drawLayer(sprites, 'hud-current', topLeft, 1, { x: linR, y: linG, z: linB, w: 1 });
    this.drawLayer(sprites, `current-level-${status.level}`, topLeft);
    if (goalReached) {
      this.drawLayer(sprites, 'hud-check', topLeft);
    }
    this.drawLayer(sprites, 'hud-buttons', topRight);
  }

  draw(status: Status, goalReached: boolean, viewProjection: Mat4, player: Vec3, canvasScale: Vec2): SpriteQuad[] {
    const sprites: SpriteQuad[] = [];
    const screen = this.getScreen();
    const elapsed = this.flow.elapsed;
    this.hudCanvasScale = { x: canvasScale.x, y: canvasScale.y };
    const edgeShift = this.hudEdgeShift(canvasScale);
    const fullViewportRect: Rect = {
      x: -edgeShift.x,
      y: -edgeShift.y,
      w: 1 + edgeShift.x * 2,
      h: 1 + edgeShift.y * 2,
    };

    switch (screen) {
      case Screen.Title:
        this.drawLayer(sprites, 'title');
        this.drawLayer(sprites, 'title-prompt', { x: 0, y: 0 }, 1, {
          x: 1,
          y: 1,
          z: 1,
          w: 0.75 + 0.25 * Math.cos(elapsed * 4),
        });
        break;
      case Screen.FirstLoading:
        this.drawLoading(sprites, elapsed);
        break;
      case Screen.GameLoading:
        break;
      case Screen.Menu:
      case Screen.TitleHelp:
      case Screen.TitleAudio:
      case Screen.TitleExit:
        this.drawMenu(sprites);
        if (screen !== Screen.Menu) {
          this.drawQuad(sprites, '', { x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 0, z: 0, w: MENU_DIM_ALPHA });
          const name = SCREEN_NAMES[screen];
          this.drawLayer(sprites, name);
          if (screen === Screen.TitleAudio) {
            this.drawVolumes(sprites, name);
          }
        }
        break;
      case Screen.Prologue: {
        if (this.flow.page === 0) {
          this.drawMenu(sprites);
        } else {
          this.drawLayer(sprites, `prologue-${this.flow.page - 1}`);
        }
        const pageName = `prologue-${this.flow.page}`;
        const layer = this.get(pageName);
        const f = 1 - outCubic(elapsed / layer.seconds);
        this.drawLayer(sprites, pageName, { x: layer.slide.x * f, y: layer.slide.y * f });
        break;
      }
      case Screen.Game: {
        this.drawHud(sprites, status, goalReached, canvasScale);
        for (let i = 0; i < this.effects.length; i++) {
          const name = EFFECT_NAMES[i];
          const layer = this.get(name);
          const clip = mat4TransformVec4(viewProjection, {
            x: player.x + layer.worldOffset.x,
            y: player.y + layer.worldOffset.y,
            z: player.z + layer.worldOffset.z,
            w: 1,
          });
          if (clip.w > 0) {
            const posX = (clip.x / clip.w / canvasScale.x + 1) * 0.5;
            const posY = (clip.y / clip.w / canvasScale.y + 1) * 0.5;
            const center = rectCenter(layer.rect);
            for (const effectTime of this.effects[i]) {
              if (effectTime >= 0) {
                const progress = effectTime / layer.seconds;
                this.drawLayer(
                  sprites,
                  name,
                  { x: posX - center.x, y: posY - center.y },
                  curveSample(layer.scale, progress),
                  { x: 1, y: 1, z: 1, w: curveSample(layer.alpha, progress) }
                );
              }
            }
          }
        }
        if (this.entryFade > 0) {
          this.drawQuad(sprites, '', fullViewportRect, { x: 0, y: 0, z: 0, w: this.entryFade });
        }
        break;
      }
      case Screen.Settings:
      case Screen.Help:
      case Screen.GameMenu:
        this.drawQuad(sprites, '', fullViewportRect, { x: 0, y: 0, z: 0, w: MENU_DIM_ALPHA });
        this.drawLayer(sprites, SCREEN_NAMES[screen]);
        break;
      case Screen.GameAudio:
        this.drawQuad(sprites, '', fullViewportRect, { x: 0, y: 0, z: 0, w: MENU_DIM_ALPHA });
        this.drawLayer(sprites, 'settings');
        this.drawLayer(sprites, 'audio');
        this.drawVolumes(sprites, 'audio');
        break;
      case Screen.Result: {
        const panel = `result-${this.flow.stars}`;
        const layer = this.get(panel);
        const f = 1 - outBounce(elapsed / layer.seconds);
        const offset: Vec2 = { x: layer.slide.x * f, y: layer.slide.y * f };
        this.drawLayer(sprites, panel, offset);
        this.drawLayer(sprites, `result-color-${status.targetType}`, offset);
        this.drawLayer(sprites, `result-level-${status.targetLevel}`, offset);
        this.drawLayer(sprites, 'result-time', offset);
        for (let i = 0; i < this.flow.stars; i++) {
          const time = (elapsed - 0.08 * i) / 0.35;
          if (time >= 0) {
            this.drawLayer(
              sprites,
              `result-star-${i}`,
              { x: offset.x, y: offset.y + (220 / 1080) * (1 - outCubic(time)) },
              mix(0.35, 1.0, outBack(time))
            );
          }
        }
        break;
      }
    }

    return sprites;
  }

  drawLobbyBackdrop(): SpriteQuad[] {
    const sprites: SpriteQuad[] = [];
    this.drawLayer(sprites, 'menu');
    const screen = this.getScreen();
    if (screen === Screen.Settings || screen === Screen.Help || screen === Screen.GameMenu) {
      this.drawQuad(sprites, '', { x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 0, z: 0, w: MENU_DIM_ALPHA });
      this.drawLayer(sprites, SCREEN_NAMES[screen]);
    } else if (screen === Screen.GameAudio) {
      this.drawQuad(sprites, '', { x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 0, z: 0, w: MENU_DIM_ALPHA });
      this.drawLayer(sprites, 'settings');
      this.drawLayer(sprites, 'audio');
      this.drawVolumes(sprites, 'audio');
    }
    return sprites;
  }
}
