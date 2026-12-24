import { loadJellyCore } from './JellyCore.mjs';

let game;

async function fetchFile(path) {
    // Mesh names can contain '#' which would otherwise start a URL fragment.
    const url = new URL(path.split('/').map(encodeURIComponent).join('/'), import.meta.url);
    const response = await fetch(url);
    if (!response.ok) throw new Error(path + ' HTTP ' + response.status);
    return response;
}

async function start(seed) {
    const core = await loadJellyCore();
    game = core.create();
    const manifest = await (await fetchFile('content-manifest.txt')).text();
    const paths = manifest.trim().split(/\r?\n/);
    for (let i = 0; i < paths.length; i += 6) {
        await Promise.all(paths.slice(i, i + 6).map(async path => {
            if (!path || path.includes('..') || path.startsWith('/')) throw new Error('Invalid asset path');
            game.putAsset(path, await (await fetchFile('content/' + path)).arrayBuffer());
        }));
    }
    const fixedSeconds = game.startSingle(seed);
    self.postMessage({ ...game.readFrame(), fixedSeconds, memory: core.memory() });
}

self.onmessage = async ({ data }) => {
    try {
        if (data.type === 'start' && !game) {
            await start(data.seed);
        } else if (data.type === 'step' && game) {
            game.stepSingle(data.input, data.ticks);
            self.postMessage({ ...game.readFrame(), ended: game.isEnded() });
        } else {
            throw new Error('Invalid single-player command');
        }
    } catch (error) {
        game?.dispose();
        self.postMessage({ error: String(error) });
        self.close();
    }
};
