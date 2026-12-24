import { readFile } from 'node:fs/promises';
import { loadJellyCore } from './JellyCore.mjs';
import { verify } from './Lifecycle.mjs';

const read = path => readFile(new URL(path.split('/').map(encodeURIComponent).join('/'), import.meta.url));
const report = await verify(loadJellyCore, read, undefined, process.argv.includes('--host-reads'));
console.log(JSON.stringify(report));
