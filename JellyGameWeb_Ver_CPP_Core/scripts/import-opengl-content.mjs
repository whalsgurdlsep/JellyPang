import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const WORKSPACE = path.resolve(import.meta.dirname, '..');
const OUT_ROOT = path.join(WORKSPACE, 'public', 'content');
const SIM_CONTENT =
  'C:\\Users\\wan75\\.gemini\\antigravity\\brain\\a4af95cd-3ce7-43cb-abd8-32566010ee28\\scratch\\opengl_ref\\sim_content\\content';
const SIM_ZIP =
  'C:\\Users\\wan75\\.gemini\\antigravity\\brain\\a4af95cd-3ce7-43cb-abd8-32566010ee28\\scratch\\opengl_ref\\JellyGame-OpenGL-main\\Simulation.zip';

function collectRefs() {
  const refs = new Set(['play.json', 'presentation.json', 'map-assets.json']);
  const scannedJson = new Set();

  function walk(val) {
    if (typeof val === 'string') {
      const normalized = val.replace(/\\/g, '/');
      if (/^(data|play|ui|visual|source)\//.test(normalized)) {
        refs.add(normalized);
      }
    } else if (Array.isArray(val)) {
      for (const item of val) walk(item);
    } else if (val && typeof val === 'object') {
      for (const v of Object.values(val)) walk(v);
    }
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const rel of [...refs]) {
      if (rel.endsWith('.json') && !scannedJson.has(rel)) {
        scannedJson.add(rel);
        const full = path.join(SIM_CONTENT, rel);
        if (fs.existsSync(full)) {
          walk(JSON.parse(fs.readFileSync(full, 'utf8')));
          changed = true;
        }
      }
    }
  }
  return [...refs].sort();
}

function main() {
  if (!fs.existsSync(SIM_CONTENT)) {
    throw new Error(`Missing sim_content directory: ${SIM_CONTENT}`);
  }
  if (!fs.existsSync(SIM_ZIP)) {
    throw new Error(`Missing Simulation.zip: ${SIM_ZIP}`);
  }

  const refs = collectRefs();
  fs.mkdirSync(OUT_ROOT, { recursive: true });
  const toSafeRel = (rel) => rel.replace(/#/g, '__hash__');

  // Remove any stale files containing '#' from previous imports
  const dataDir = path.join(OUT_ROOT, 'data');
  if (fs.existsSync(dataDir)) {
    for (const f of fs.readdirSync(dataDir)) {
      if (f.includes('#')) fs.unlinkSync(path.join(dataDir, f));
    }
  }

  const sourceRefs = [];
  let copiedCount = 0;

  for (const rel of refs) {
    if (rel.startsWith('source/')) {
      sourceRefs.push(`content/${rel}`);
      continue;
    }
    const src = path.join(SIM_CONTENT, rel);
    const dst = path.join(OUT_ROOT, toSafeRel(rel));
    if (!fs.existsSync(src)) {
      throw new Error(`Missing non-source asset: ${src}`);
    }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    copiedCount++;
  }

  // Extract ONLY the referenced content/source/* entries from Simulation.zip
  // via .NET ZipFile (UTF-8 safe, avoids long unused .asset.meta paths).
  const listFile = path.join(OUT_ROOT, '_source_manifest.json');
  fs.writeFileSync(listFile, JSON.stringify(sourceRefs), 'utf8');

  const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$targets = Get-Content -Raw -Encoding UTF8 '${listFile.replace(/'/g, "''")}' | ConvertFrom-Json
$wanted = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::Ordinal)
foreach ($t in $targets) { [void]$wanted.Add($t) }
$zip = [System.IO.Compression.ZipFile]::OpenRead('${SIM_ZIP.replace(/'/g, "''")}')
$extracted = 0
try {
  foreach ($entry in $zip.Entries) {
    if ($wanted.Contains($entry.FullName)) {
      $rel = $entry.FullName.Substring('content/'.Length).Replace('#', '__hash__')
      $dest = Join-Path '${OUT_ROOT.replace(/'/g, "''")}' ($rel -replace '/', '\\')
      $dir = Split-Path -Parent $dest
      if (!(Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
      [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $dest, $true)
      $extracted++
    }
  }
} finally {
  $zip.Dispose()
}
Write-Output "EXTRACTED_SOURCE=$extracted"
`;

  const psOut = execFileSync(
    'powershell',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
    { encoding: 'utf8' }
  );
  fs.unlinkSync(listFile);

  const missing = [];
  for (const rel of refs) {
    const dst = path.join(OUT_ROOT, toSafeRel(rel));
    if (!fs.existsSync(dst)) {
      missing.push(rel);
    }
  }

  console.log(`Total referenced runtime files: ${refs.length}`);
  console.log(`Copied non-source files: ${copiedCount}`);
  console.log(psOut.trim());
  console.log(`Missing files: ${missing.length}`);
  if (missing.length > 0) {
    console.error('Missing list:\n' + missing.join('\n'));
    process.exit(1);
  }
}

main();
