import { verify } from './Lifecycle.mjs';
import { loadJellyCore } from './JellyCore.mjs';

async function read(path) {
    // Exported Unity mesh names can contain literal '#' characters.
    const response = await fetch(path.split('/').map(encodeURIComponent).join('/'));
    if (!response.ok) throw new Error(path + ' HTTP ' + response.status);
    return new Uint8Array(await response.arrayBuffer());
}

try {
    const progress = (phase, index) => postMessage({ phase, index });
    const report = await verify(loadJellyCore, read, progress, self.location.search === '?host-reads');
    postMessage({ report });
} catch (error) {
    postMessage({ error: String(error), stack: error.stack });
}
