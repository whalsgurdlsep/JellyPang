import { parseJgm, type Geometry } from './JgmLoader.ts';

const JGP1_MAGIC = 0x3150474a;

export function normalizeContentKey(relPath: string): string {
  return relPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/#/g, '__hash__');
}

export function contentUrl(relPath: string): string {
  const clean = normalizeContentKey(relPath);
  return '/content/' + clean.split('/').map(encodeURIComponent).join('/');
}

export async function gunzipBuffer(buf: ArrayBuffer | Uint8Array): Promise<ArrayBuffer> {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const stream = new Blob([bytes as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return await new Response(stream).arrayBuffer();
}

export class ContentLoader {
  private readonly jsonCache = new Map<string, Promise<unknown>>();
  private readonly binCache = new Map<string, Promise<ArrayBuffer>>();
  private readonly geomCache = new Map<string, Promise<Geometry>>();
  private readonly imageCache = new Map<string, Promise<HTMLImageElement>>();
  private meshPackPromise: Promise<Map<string, Uint8Array> | null> | null = null;

  private loadMeshPack(): Promise<Map<string, Uint8Array> | null> {
    if (this.meshPackPromise) return this.meshPackPromise;
    this.meshPackPromise = (async () => {
      try {
        const res = await fetch(contentUrl('meshes.jgmpak'));
        if (!res.ok) return null;
        const buf = await res.arrayBuffer();
        if (buf.byteLength < 8) return null;
        const magic = new DataView(buf).getUint32(0, true);
        if (magic !== JGP1_MAGIC) {
          throw new Error(`Invalid meshes.jgmpak header: 0x${magic.toString(16)}`);
        }
        const raw = await gunzipBuffer(new Uint8Array(buf, 4));
        const view = new DataView(raw);
        const manifestLen = view.getUint32(0, true);
        const dataStart = 4 + manifestLen;
        const manifestJson = new TextDecoder().decode(new Uint8Array(raw, 4, manifestLen));
        const manifest = JSON.parse(manifestJson) as Record<string, [number, number]>;
        const map = new Map<string, Uint8Array>();
        for (const [key, [offset, length]] of Object.entries(manifest)) {
          map.set(key, new Uint8Array(raw, dataStart + offset, length));
        }
        return map;
      } catch {
        return null;
      }
    })();
    return this.meshPackPromise;
  }

  releaseMeshPack(): void {
    this.meshPackPromise = null;
  }

  loadJson<T = unknown>(relPath: string): Promise<T> {
    const existing = this.jsonCache.get(relPath);
    if (existing) return existing as Promise<T>;
    const promise = (async () => {
      const res = await fetch(contentUrl(relPath));
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} loading JSON: ${relPath}`);
      }
      return (await res.json()) as T;
    })();
    this.jsonCache.set(relPath, promise);
    return promise;
  }

  loadBinary(relPath: string): Promise<ArrayBuffer> {
    const existing = this.binCache.get(relPath);
    if (existing) return existing;
    const promise = (async () => {
      const res = await fetch(contentUrl(relPath));
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} loading binary: ${relPath}`);
      }
      return await res.arrayBuffer();
    })();
    this.binCache.set(relPath, promise);
    return promise;
  }

  loadGeometry(relPath: string): Promise<Geometry> {
    const existing = this.geomCache.get(relPath);
    if (existing) return existing;
    const promise = (async () => {
      const pack = await this.loadMeshPack();
      const packed = pack?.get(normalizeContentKey(relPath));
      if (packed) {
        return parseJgm(packed, relPath);
      }
      const buf = await this.loadBinary(relPath);
      return parseJgm(buf, relPath);
    })();
    this.geomCache.set(relPath, promise);
    return promise;
  }

  loadImage(relPath: string): Promise<HTMLImageElement> {
    const existing = this.imageCache.get(relPath);
    if (existing) return existing;
    const promise = new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Failed to load image: ${relPath}`));
      img.src = contentUrl(relPath);
    });
    this.imageCache.set(relPath, promise);
    return promise;
  }

  async preloadBatch(
    tasks: Array<{ kind: 'json' | 'geom' | 'bin' | 'image'; path: string }>,
    onProgress?: (done: number, total: number, label: string) => void
  ): Promise<void> {
    const seen = new Set<string>();
    const unique: typeof tasks = [];
    for (const t of tasks) {
      const key = `${t.kind}:${t.path}`;
      if (!seen.has(key) && t.path) {
        seen.add(key);
        unique.push(t);
      }
    }
    const total = unique.length;
    let done = 0;
    const concurrency = 16;
    let cursor = 0;

    const worker = async () => {
      while (cursor < unique.length) {
        const idx = cursor++;
        const item = unique[idx];
        if (item.kind === 'json') await this.loadJson(item.path);
        else if (item.kind === 'geom') await this.loadGeometry(item.path);
        else if (item.kind === 'bin') await this.loadBinary(item.path);
        else await this.loadImage(item.path);
        done++;
        if (onProgress) onProgress(done, total, item.path);
      }
    };

    const workers = Array.from({ length: Math.min(concurrency, total || 1) }, () => worker());
    await Promise.all(workers);
  }
}
