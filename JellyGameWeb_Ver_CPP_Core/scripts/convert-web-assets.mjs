import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import ffmpegPath from 'ffmpeg-static';

const WORKSPACE = path.resolve(import.meta.dirname, '..');
const CONTENT_DIR = path.join(WORKSPACE, 'public', 'content');

const JGM1_MAGIC = 0x314d474a;
const JGM2_MAGIC = 0x324d474a;
const JGP1_MAGIC = 0x3150474a;
const JGZ1_MAGIC = 0x315a474a;

function normalizeKey(relPath) {
  return relPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/#/g, '__hash__');
}

function walkFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

function removeEmptyDirs(dir, keepRoot = true) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      removeEmptyDirs(path.join(dir, entry.name), false);
    }
  }
  if (!keepRoot && fs.readdirSync(dir).length === 0) {
    fs.rmdirSync(dir);
  }
}

const _f32Tmp = new Float32Array(1);
const _u32Tmp = new Uint32Array(_f32Tmp.buffer);
function floatToHalf(val) {
  _f32Tmp[0] = val;
  const x = _u32Tmp[0];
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

function findBumpMapFiles() {
  const normalKeys = new Set();
  const catPath = path.join(CONTENT_DIR, 'map-assets.json');
  if (!fs.existsSync(catPath)) return normalKeys;
  const cat = JSON.parse(fs.readFileSync(catPath, 'utf8'));
  const byId = new Map(cat.assets.map((a) => [a.id, a]));
  for (const a of cat.assets) {
    if (a.type !== 'Material' || !a.dataFile) continue;
    const matPath = path.join(CONTENT_DIR, normalizeKey(a.dataFile));
    if (!fs.existsSync(matPath)) continue;
    const mat = JSON.parse(fs.readFileSync(matPath, 'utf8'));
    for (const p of mat.properties || []) {
      if (p.name === '_BumpMap' && p.textureId) {
        const ta = byId.get(p.textureId);
        if (ta?.originalFile) normalKeys.add(normalizeKey(ta.originalFile));
        if (ta?.dataFile) {
          const texPath = path.join(CONTENT_DIR, normalizeKey(ta.dataFile));
          if (fs.existsSync(texPath)) {
            const td = JSON.parse(fs.readFileSync(texPath, 'utf8'));
            if (td.decodedFile) normalKeys.add(normalizeKey(td.decodedFile));
          }
        }
      }
    }
  }
  return normalKeys;
}

async function convertImagesToWebp() {
  const pngFiles = walkFiles(CONTENT_DIR).filter((f) => f.toLowerCase().endsWith('.png'));
  const bumpKeys = findBumpMapFiles();
  let beforeBytes = 0;
  let afterBytes = 0;
  const convertedMap = new Map();

  for (const srcPath of pngFiles) {
    const rel = path.relative(CONTENT_DIR, srcPath).replace(/\\/g, '/');
    const dstPath = srcPath.replace(/\.png$/i, '.webp');
    const srcBytes = fs.statSync(srcPath).size;
    beforeBytes += srcBytes;

    const isNormal = /normal|_n\.png$/i.test(rel) || bumpKeys.has(normalizeKey(rel));
    const isUi = rel.startsWith('ui/') || rel.endsWith('/ui_.png') || rel.endsWith('/2.png');

    if (isNormal) {
      await sharp(srcPath).webp({ lossless: true, effort: 6 }).toFile(dstPath);
    } else if (isUi) {
      await sharp(srcPath).webp({ quality: 90, alphaQuality: 100, effort: 6 }).toFile(dstPath);
    } else {
      await sharp(srcPath).webp({ quality: 85, alphaQuality: 100, effort: 6 }).toFile(dstPath);
    }

    const head = fs.readFileSync(dstPath).subarray(0, 12);
    if (head.subarray(0, 4).toString('ascii') !== 'RIFF' || head.subarray(8, 12).toString('ascii') !== 'WEBP') {
      throw new Error(`Invalid WebP output for ${rel}`);
    }

    afterBytes += fs.statSync(dstPath).size;
    convertedMap.set(normalizeKey(rel), normalizeKey(rel.replace(/\.png$/i, '.webp')));
  }

  // Delete original PNGs only after every WebP succeeded & verified
  for (const srcPath of pngFiles) {
    fs.unlinkSync(srcPath);
  }

  return { count: pngFiles.length, beforeBytes, afterBytes, convertedMap };
}

function convertCubemap() {
  const srcPath = path.join(CONTENT_DIR, 'visual', 'cubemap.rgba32f');
  const dstPath = path.join(CONTENT_DIR, 'visual', 'cubemap.rgba16fz');
  if (!fs.existsSync(srcPath)) {
    throw new Error(`Missing cubemap.rgba32f at ${srcPath}`);
  }
  const srcBuf = fs.readFileSync(srcPath);
  const f32 = new Float32Array(srcBuf.buffer, srcBuf.byteOffset, srcBuf.byteLength / 4);
  const h16 = new Uint16Array(f32.length);
  for (let i = 0; i < f32.length; i++) {
    h16[i] = floatToHalf(f32[i]);
  }
  const rawHalfBuf = Buffer.from(h16.buffer, h16.byteOffset, h16.byteLength);
  const gz = zlib.gzipSync(rawHalfBuf, { level: 9 });
  const header = Buffer.alloc(4);
  header.writeUInt32LE(JGZ1_MAGIC, 0);
  const packed = Buffer.concat([header, gz]);
  fs.writeFileSync(dstPath, packed);

  // Verify round-trip gunzip matches expected byte length
  const check = fs.readFileSync(dstPath);
  if (check.readUInt32LE(0) !== JGZ1_MAGIC) {
    throw new Error('Cubemap JGZ1 magic check failed');
  }
  const restored = zlib.gunzipSync(check.subarray(4));
  if (restored.length !== rawHalfBuf.length) {
    throw new Error(`Cubemap gunzip size mismatch: ${restored.length} !== ${rawHalfBuf.length}`);
  }

  fs.unlinkSync(srcPath);
  return {
    beforeBytes: srcBuf.length,
    afterBytes: packed.length,
    rawHalfBytes: rawHalfBuf.length,
    skyFile: 'visual/cubemap.rgba16fz',
  };
}

function encodeJgm1ToJgm2(buf, rel) {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let o = 0;
  const u32 = () => {
    const x = v.getUint32(o, true);
    o += 4;
    return x;
  };
  const f32 = () => {
    const x = v.getFloat32(o, true);
    o += 4;
    return x;
  };

  const magic = u32();
  if (magic !== JGM1_MAGIC) {
    throw new Error(`Expected JGM1 in ${rel}, got 0x${magic.toString(16)}`);
  }

  const vc = u32();
  const pos = new Float32Array(vc * 3);
  for (let i = 0; i < vc * 3; i++) pos[i] = f32();

  const nc = u32();
  const norm = new Int16Array(nc * 3);
  for (let i = 0; i < nc * 3; i++) {
    norm[i] = Math.max(-32767, Math.min(32767, Math.round(f32() * 32767)));
  }

  const tc = u32();
  const tan = new Int16Array(tc * 4);
  for (let i = 0; i < tc * 4; i++) {
    tan[i] = Math.max(-32767, Math.min(32767, Math.round(f32() * 32767)));
  }

  let uv0 = new Float32Array(0);
  for (let ch = 0; ch < 8; ch++) {
    const sz = u32();
    if (ch === 0) {
      uv0 = new Float32Array(sz * 2);
      for (let i = 0; i < sz; i++) {
        uv0[i * 2] = f32();
        uv0[i * 2 + 1] = f32();
        o += 8; // skip unused z, w components of Unity UV channel 0
      }
    } else {
      o += sz * 16;
    }
  }

  const cc = u32();
  o += cc * 16;

  const smc = u32();
  const smCounts = [];
  const idxParts = [];
  const useU16 = vc <= 65535;
  let totalIdx = 0;
  for (let s = 0; s < smc; s++) {
    const topo = u32();
    if (topo !== 0) {
      throw new Error(`Expected triangle topology 0 in ${rel}, got ${topo}`);
    }
    const cnt = u32();
    smCounts.push(cnt);
    totalIdx += cnt;
    const arr = useU16 ? new Uint16Array(cnt) : new Uint32Array(cnt);
    for (let k = 0; k < cnt; k++) {
      const idx = u32();
      if (idx >= vc) throw new Error(`Index ${idx} >= vc ${vc} in ${rel}`);
      arr[k] = idx;
    }
    idxParts.push(arr);
  }

  const uv0Count = uv0.length / 2;
  const idxBytes = totalIdx * (useU16 ? 2 : 4);
  const outSize = 24 + pos.byteLength + norm.byteLength + tan.byteLength + uv0.byteLength + smc * 4 + idxBytes;
  const out = Buffer.allocUnsafe(outSize);
  const ov = new DataView(out.buffer, out.byteOffset, out.byteLength);
  let p = 0;
  ov.setUint32(p, JGM2_MAGIC, true); p += 4;
  ov.setUint32(p, vc, true); p += 4;
  ov.setUint32(p, nc, true); p += 4;
  ov.setUint32(p, tc, true); p += 4;
  ov.setUint32(p, uv0Count, true); p += 4;
  ov.setUint32(p, smc, true); p += 4;

  Buffer.from(pos.buffer, pos.byteOffset, pos.byteLength).copy(out, p); p += pos.byteLength;
  Buffer.from(norm.buffer, norm.byteOffset, norm.byteLength).copy(out, p); p += norm.byteLength;
  Buffer.from(tan.buffer, tan.byteOffset, tan.byteLength).copy(out, p); p += tan.byteLength;
  Buffer.from(uv0.buffer, uv0.byteOffset, uv0.byteLength).copy(out, p); p += uv0.byteLength;
  for (const c of smCounts) {
    ov.setUint32(p, c, true); p += 4;
  }
  for (const arr of idxParts) {
    Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).copy(out, p);
    p += arr.byteLength;
  }
  if (p !== outSize) {
    throw new Error(`JGM2 size mismatch in ${rel}: ${p} !== ${outSize}`);
  }
  return out;
}

function packAllJgms() {
  const jgmFiles = walkFiles(CONTENT_DIR).filter((f) => f.toLowerCase().endsWith('.jgm')).sort();
  let beforeBytes = 0;
  let jgm2RawBytes = 0;
  const blobs = [];
  const manifest = {};
  let cursor = 0;

  for (const srcPath of jgmFiles) {
    const rel = path.relative(CONTENT_DIR, srcPath).replace(/\\/g, '/');
    const key = normalizeKey(rel);
    const buf = fs.readFileSync(srcPath);
    beforeBytes += buf.length;
    const jgm2 = encodeJgm1ToJgm2(buf, rel);
    jgm2RawBytes += jgm2.length;
    manifest[key] = [cursor, jgm2.length];
    cursor += jgm2.length;
    blobs.push(jgm2);
  }

  const manBuf = Buffer.from(JSON.stringify(manifest), 'utf8');
  const manLenHdr = Buffer.alloc(4);
  manLenHdr.writeUInt32LE(manBuf.length, 0);
  const rawPack = Buffer.concat([manLenHdr, manBuf, ...blobs]);
  const gzPack = zlib.gzipSync(rawPack, { level: 9 });
  const magicHdr = Buffer.alloc(4);
  magicHdr.writeUInt32LE(JGP1_MAGIC, 0);
  const finalPack = Buffer.concat([magicHdr, gzPack]);
  const pakPath = path.join(CONTENT_DIR, 'meshes.jgmpak');
  fs.writeFileSync(pakPath, finalPack);

  // Round-trip verify packed file before unlinking originals
  const diskBuf = fs.readFileSync(pakPath);
  if (diskBuf.readUInt32LE(0) !== JGP1_MAGIC) throw new Error('JGP1 magic verification failed');
  const ungz = zlib.gunzipSync(diskBuf.subarray(4));
  const checkManLen = ungz.readUInt32LE(0);
  const checkMan = JSON.parse(ungz.subarray(4, 4 + checkManLen).toString('utf8'));
  const dataStart = 4 + checkManLen;
  if (Object.keys(checkMan).length !== jgmFiles.length) {
    throw new Error(`Manifest count mismatch: ${Object.keys(checkMan).length} !== ${jgmFiles.length}`);
  }
  for (const [k, [off, len]] of Object.entries(checkMan)) {
    const slice = ungz.subarray(dataStart + off, dataStart + off + len);
    if (slice.readUInt32LE(0) !== JGM2_MAGIC) {
      throw new Error(`Corrupt JGM2 entry in pak: ${k}`);
    }
  }

  for (const srcPath of jgmFiles) {
    fs.unlinkSync(srcPath);
  }
  removeEmptyDirs(CONTENT_DIR, true);

  return {
    count: jgmFiles.length,
    beforeBytes,
    jgm2RawBytes,
    afterBytes: finalPack.length,
  };
}

function convertAudio() {
  if (!ffmpegPath || !fs.existsSync(ffmpegPath)) {
    throw new Error(`ffmpeg-static binary missing: ${ffmpegPath}`);
  }
  const targets = [
    {
      rel: 'source/Assets/Footsteps - Essentials/Footsteps_Water/Footsteps_Water_Walk/Footsteps_WaterV1_Walk_02.wav',
      outRel: 'source/Assets/Footsteps - Essentials/Footsteps_Water/Footsteps_Water_Walk/Footsteps_WaterV1_Walk_02.m4a',
    },
    {
      rel: 'source/Assets/Resources/Audio/BGM_1.mp3',
      outRel: 'source/Assets/Resources/Audio/BGM_1.m4a',
    },
  ];

  let beforeBytes = 0;
  let afterBytes = 0;
  const converted = new Map();

  for (const t of targets) {
    const srcPath = path.join(CONTENT_DIR, t.rel);
    const dstPath = path.join(CONTENT_DIR, t.outRel);
    if (!fs.existsSync(srcPath)) {
      throw new Error(`Missing audio source: ${srcPath}`);
    }
    const srcSize = fs.statSync(srcPath).size;
    beforeBytes += srcSize;

    execFileSync(
      ffmpegPath,
      ['-y', '-i', srcPath, '-vn', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', dstPath],
      { stdio: 'pipe' }
    );

    const outBuf = fs.readFileSync(dstPath);
    if (outBuf.length < 1024 || outBuf.subarray(4, 8).toString('ascii') !== 'ftyp') {
      throw new Error(`Invalid M4A generated at ${dstPath}`);
    }
    afterBytes += outBuf.length;
    converted.set(t.rel, t.outRel);
  }

  for (const t of targets) {
    fs.unlinkSync(path.join(CONTENT_DIR, t.rel));
  }

  return { count: targets.length, beforeBytes, afterBytes, converted };
}

function updateAndMinifyJsons(imageMap, skyFile, audioMap) {
  const jsonFiles = [
    path.join(CONTENT_DIR, 'play.json'),
    path.join(CONTENT_DIR, 'presentation.json'),
    path.join(CONTENT_DIR, 'map-assets.json'),
    ...walkFiles(path.join(CONTENT_DIR, 'data')).filter((f) => f.toLowerCase().endsWith('.json')),
  ];

  let beforeBytes = 0;
  let afterBytes = 0;

  const rewriteVal = (v) => {
    if (typeof v === 'string') {
      const audioHit = audioMap.get(v.replace(/\\/g, '/'));
      if (audioHit) return audioHit;
      if (/\.png$/i.test(v)) {
        const key = normalizeKey(v);
        if (imageMap.has(key)) {
          return v.replace(/\.png$/i, '.webp');
        }
      }
      return v;
    }
    if (Array.isArray(v)) return v.map(rewriteVal);
    if (v && typeof v === 'object') {
      const out = {};
      for (const [k, val] of Object.entries(v)) {
        out[k] = rewriteVal(val);
      }
      return out;
    }
    return v;
  };

  for (const fp of jsonFiles) {
    const raw = fs.readFileSync(fp, 'utf8');
    beforeBytes += Buffer.byteLength(raw, 'utf8');
    let obj = rewriteVal(JSON.parse(raw));
    if (path.basename(fp) === 'play.json' && obj.visual?.sky) {
      obj.visual.sky.file = skyFile;
    }
    const compact = JSON.stringify(obj);
    fs.writeFileSync(fp, compact, 'utf8');
    afterBytes += Buffer.byteLength(compact, 'utf8');
  }

  return { count: jsonFiles.length, beforeBytes, afterBytes };
}

async function main() {
  const imgRes = await convertImagesToWebp();
  const skyRes = convertCubemap();
  const jgmRes = packAllJgms();
  const audioRes = convertAudio();
  const jsonRes = updateAndMinifyJsons(imgRes.convertedMap, skyRes.skyFile, audioRes.converted);

  const summary = {
    images: {
      count: imgRes.count,
      beforeMB: +(imgRes.beforeBytes / 1e6).toFixed(2),
      afterMB: +(imgRes.afterBytes / 1e6).toFixed(2),
      savedPct: +((1 - imgRes.afterBytes / imgRes.beforeBytes) * 100).toFixed(1),
    },
    meshes: {
      countBefore: jgmRes.count,
      countAfter: 1,
      beforeMB: +(jgmRes.beforeBytes / 1e6).toFixed(2),
      jgm2RawMB: +(jgmRes.jgm2RawBytes / 1e6).toFixed(2),
      afterMB: +(jgmRes.afterBytes / 1e6).toFixed(2),
      savedPct: +((1 - jgmRes.afterBytes / jgmRes.beforeBytes) * 100).toFixed(1),
    },
    skybox: {
      beforeMB: +(skyRes.beforeBytes / 1e6).toFixed(2),
      rawHalfMB: +(skyRes.rawHalfBytes / 1e6).toFixed(2),
      afterMB: +(skyRes.afterBytes / 1e6).toFixed(2),
      savedPct: +((1 - skyRes.afterBytes / skyRes.beforeBytes) * 100).toFixed(1),
    },
    audioConverted: {
      count: audioRes.count,
      beforeMB: +(audioRes.beforeBytes / 1e6).toFixed(2),
      afterMB: +(audioRes.afterBytes / 1e6).toFixed(2),
      savedPct: +((1 - audioRes.afterBytes / audioRes.beforeBytes) * 100).toFixed(1),
    },
    jsonMinified: {
      count: jsonRes.count,
      beforeMB: +(jsonRes.beforeBytes / 1e6).toFixed(2),
      afterMB: +(jsonRes.afterBytes / 1e6).toFixed(2),
    },
  };
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
