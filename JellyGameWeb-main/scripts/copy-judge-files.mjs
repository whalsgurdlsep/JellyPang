// C++ 판정 코어(WASM)와 판정용 맵 데이터를 JellyGame-OpenGL에서 public/mp/wasm으로 복사합니다.
// 코어나 맵이 바뀌면 WASM을 다시 빌드한 뒤 실행합니다: node scripts/copy-judge-files.mjs [WASM 빌드 폴더]
import fs from 'node:fs';
import path from 'node:path';

const core = path.resolve(import.meta.dirname, '../../JellyGame-OpenGL');
const build = path.resolve(process.argv[2] ?? path.join(core, 'build/wasm'));
const content = path.join(core, 'hosts/server/content');
const target = path.resolve(import.meta.dirname, '../public/mp/wasm');

const modules = ['JellyCore.mjs', 'JellyGameWasm.mjs', 'JellyGameWasm.wasm'].map((name) => [path.join(build, name), name]);
const manifest = fs.readFileSync(path.join(core, 'tests/fixtures/core/content-manifest.txt'), 'utf8').trim().split(/\r?\n/);
// Vite의 정적 파일 서버는 이름에 #이 있는 파일을 찾지 못합니다. jelly-judge-worker.mjs도 같은 규칙으로 읽습니다.
const assets = manifest.map((name) => [path.join(content, name), `content/${name.replaceAll('#', '_')}`]);

const files = [...modules, ...assets];
const missing = files.filter(([source]) => !fs.existsSync(source));
if (missing.length > 0) throw new Error(`파일이 없습니다:\n${missing.map(([source]) => source).join('\n')}`);
fs.rmSync(target, { recursive: true, force: true });
for (const [source, name] of files) {
  fs.mkdirSync(path.dirname(path.join(target, name)), { recursive: true });
  fs.copyFileSync(source, path.join(target, name));
}
fs.writeFileSync(path.join(target, 'content-manifest.txt'), manifest.join('\n') + '\n');
console.log(`${files.length}개 파일을 ${target}에 복사했습니다.`);
