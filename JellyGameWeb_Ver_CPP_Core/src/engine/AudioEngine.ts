import { contentUrl } from './ContentLoader.ts';

export interface AudioClipJson {
  name: string;
  file: string;
  seconds: number;
  gain: number;
  pitch: number;
  loop: boolean;
}

interface ActiveVoice {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

export function volumeGain(slider: number): number {
  const db = slider <= 0.001 ? -80 : -40 + 40 * slider;
  return Math.pow(10, db / 20);
}

export class AudioEngine {
  private readonly clips = new Map<string, AudioClipJson>();
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly loading = new Map<string, Promise<AudioBuffer | null>>();
  private ctx: AudioContext | null = null;
  private musicGainNode: GainNode | null = null;
  private sfxGainNode: GainNode | null = null;

  private musicVolSlider = 0.5;
  private sfxVolSlider = 0.5;
  private musicVoice: ActiveVoice | null = null;
  private footstepVoice: ActiveVoice | null = null;
  private readonly activeVoices: ActiveVoice[] = [];
  private onMilk = false;
  private footstepsMoving = false;
  private pendingMusicRestart = false;
  private suspended = false;

  constructor(clipList: AudioClipJson[]) {
    for (const c of clipList) {
      this.clips.set(c.name, c);
    }
  }

  private ensureContext(): boolean {
    if (this.ctx) return true;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;
    this.ctx = new AudioCtx();
    this.musicGainNode = this.ctx.createGain();
    this.sfxGainNode = this.ctx.createGain();
    this.musicGainNode.gain.value = volumeGain(this.musicVolSlider);
    this.sfxGainNode.gain.value = volumeGain(this.sfxVolSlider);
    this.musicGainNode.connect(this.ctx.destination);
    this.sfxGainNode.connect(this.ctx.destination);
    return true;
  }

  unlock(): void {
    if (!this.ensureContext() || !this.ctx) return;
    if (this.ctx.state === 'suspended' && !this.suspended) {
      void this.ctx.resume().then(() => {
        if (this.pendingMusicRestart) {
          this.pendingMusicRestart = false;
          this.restartMusic();
        }
      });
    } else if (this.pendingMusicRestart && this.ctx.state === 'running') {
      this.pendingMusicRestart = false;
      this.restartMusic();
    }
  }

  async preloadAll(): Promise<void> {
    this.ensureContext();
    await Promise.all([...this.clips.keys()].map((name) => this.loadBuffer(name)));
  }

  private loadBuffer(name: string): Promise<AudioBuffer | null> {
    const cached = this.buffers.get(name);
    if (cached) return Promise.resolve(cached);
    const inflight = this.loading.get(name);
    if (inflight) return inflight;
    const clip = this.clips.get(name);
    if (!clip || !this.ensureContext() || !this.ctx) return Promise.resolve(null);

    const p = (async () => {
      try {
        const res = await fetch(contentUrl(clip.file));
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        const decoded = await this.ctx!.decodeAudioData(arr);
        this.buffers.set(name, decoded);
        return decoded;
      } catch {
        return null;
      }
    })();
    this.loading.set(name, p);
    return p;
  }

  private startVoice(name: string, isBgm: boolean): ActiveVoice | null {
    const clip = this.clips.get(name);
    if (!clip || !this.ensureContext() || !this.ctx || !this.musicGainNode || !this.sfxGainNode) return null;
    if (this.ctx.state !== 'running') {
      void this.loadBuffer(name);
      return null;
    }
    const buffer = this.buffers.get(name);
    if (!buffer) {
      void this.loadBuffer(name).then((buf) => {
        if (buf && isBgm && !this.musicVoice) {
          this.restartMusic();
        }
      });
      return null;
    }

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = clip.loop;
    source.playbackRate.value = clip.pitch;

    const gain = this.ctx.createGain();
    gain.gain.value = clip.gain;

    source.connect(gain);
    gain.connect(isBgm ? this.musicGainNode : this.sfxGainNode);
    source.start();

    const voice: ActiveVoice = { source, gain };
    source.onended = () => {
      const idx = this.activeVoices.indexOf(voice);
      if (idx >= 0) this.activeVoices.splice(idx, 1);
      if (this.musicVoice === voice) this.musicVoice = null;
      if (this.footstepVoice === voice) this.footstepVoice = null;
    };
    return voice;
  }

  private stopVoice(voice: ActiveVoice | null): void {
    if (!voice) return;
    try {
      voice.source.onended = null;
      voice.source.stop();
      voice.source.disconnect();
      voice.gain.disconnect();
    } catch {
      // ignore already stopped
    }
  }

  restartMusic(): void {
    this.stopVoice(this.musicVoice);
    this.musicVoice = null;
    if (!this.ctx || this.ctx.state !== 'running') {
      this.pendingMusicRestart = true;
      void this.loadBuffer('bgm');
      return;
    }
    this.musicVoice = this.startVoice('bgm', true);
    if (!this.musicVoice) {
      this.pendingMusicRestart = true;
    }
  }

  play(name: string): void {
    const voice = this.startVoice(name, false);
    if (voice) {
      if (this.activeVoices.length >= 48) {
        const oldest = this.activeVoices.shift();
        this.stopVoice(oldest ?? null);
      }
      this.activeVoices.push(voice);
    }
  }

  setFootsteps(moving: boolean, milk: boolean): void {
    this.footstepsMoving = moving;
    if (!moving) {
      this.stopVoice(this.footstepVoice);
      this.footstepVoice = null;
      return;
    }
    if (this.footstepVoice && this.onMilk === milk) return;
    this.stopVoice(this.footstepVoice);
    this.footstepVoice = null;
    this.onMilk = milk;
    this.footstepVoice = this.startVoice(milk ? 'milk' : 'walk', false);
  }

  setVolume(isMusic: boolean, slider: number): void {
    if (isMusic) {
      this.musicVolSlider = slider;
      if (this.musicGainNode) this.musicGainNode.gain.value = volumeGain(slider);
    } else {
      this.sfxVolSlider = slider;
      if (this.sfxGainNode) this.sfxGainNode.gain.value = volumeGain(slider);
    }
  }

  setSuspended(suspended: boolean): void {
    this.suspended = suspended;
    if (!this.ctx) return;
    if (suspended) {
      this.stopVoice(this.footstepVoice);
      this.footstepVoice = null;
      if (this.ctx.state === 'running') {
        void this.ctx.suspend();
      }
    } else {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().then(() => {
          if (this.footstepsMoving && !this.footstepVoice) {
            this.footstepVoice = this.startVoice(this.onMilk ? 'milk' : 'walk', false);
          }
        });
      }
    }
  }
}
