// One worker owns one round. No game clock or input queue survives stop().
export class SingleClient {
    #worker;
    #ready;
    #onFrame;
    #onError;
    #fixed = 0;
    #busy = false;
    #pending = 0;
    #jump = false;
    #ended = false;

    constructor(onFrame, onError) {
        this.#onFrame = onFrame;
        this.#onError = onError;
    }

    start(seed) {
        this.stop();
        const worker = new Worker(new URL('./SingleWorker.mjs', import.meta.url), { type: 'module' });
        this.#worker = worker;
        return new Promise((resolve, reject) => {
            this.#ready = resolve;
            const fail = error => {
                if (worker !== this.#worker) return;
                const starting = !!this.#ready;
                this.#ready = undefined;
                this.stop();
                if (starting) reject(error);
                else this.#onError(error);
            };
            worker.onerror = event => fail(new Error(event.message || 'Single worker failed'));
            worker.onmessageerror = () => fail(new Error('Unreadable single-player frame'));
            worker.onmessage = ({ data }) => {
                if (worker !== this.#worker) return;
                if (data.error) return fail(new Error(data.error));
                if (this.#ready) this.#fixed = data.fixedSeconds;
                this.#busy = false;
                this.#ended = !!data.ended;
                try {
                    this.#onFrame(data);
                } catch (error) {
                    fail(error);
                    return;
                }
                if (worker === this.#worker && this.#ready) {
                    this.#ready = undefined;
                    resolve(true);
                }
            };
            worker.postMessage({ type: 'start', seed });
        });
    }

    advance(seconds, { x = 0, y = 0, jump = false, help = false } = {}) {
        if (!this.#worker || this.#ready || this.#ended) return;
        if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError('Invalid frame duration');
        this.#pending = Math.min(this.#pending + seconds, this.#fixed * 5);
        this.#jump ||= jump;
        const ticks = Math.floor(this.#pending / this.#fixed);
        if (this.#busy || !ticks) return;
        this.#busy = true;
        this.#pending -= ticks * this.#fixed;
        this.#worker.postMessage({ type: 'step', ticks, input: { x, y, jump: this.#jump, help } });
        this.#jump = false;
    }

    pause() {
        this.#pending = 0;
        this.#jump = false;
    }

    stop() {
        this.#worker?.terminate();
        this.#worker = undefined;
        this.#ready?.(false);
        this.#ready = undefined;
        this.#busy = this.#ended = false;
        this.#fixed = 0;
        this.pause();
    }
}
