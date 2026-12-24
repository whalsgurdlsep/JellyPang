// One worker owns the only simulation for this test match.
import { loadJellyCore } from './JellyCore.mjs'

let game, setup, timer, nextStep, tick, nextPublish
const tickMs = () => setup.config.fixedSeconds * 1000

function closeGame() {
    clearTimeout(timer)
    game?.dispose()
    game = undefined
}

function fail(error) {
    closeGame()
    postMessage({type: 'failure', message: String(error)})
}

async function get(url) {
    const reply = await fetch(url)
    if (!reply.ok) throw new Error(url + ' HTTP ' + reply.status)
    return reply
}

async function prepare(assignment) {
    setup = assignment
    const core = await loadJellyCore()
    if (!core.supportsHostControls || !core.supportsSplitRead) throw new Error('Expected WASM host 9-5')
    game = core.createHost()
    const list = await (await get('content-manifest.txt')).text()
    const paths = list.trim().split(/\r?\n/)
    if (paths.length !== 35) throw new Error('Invalid stage9 manifest')
    const assets = await Promise.all(paths.map(async path => {
        const url = 'content/' + path.split('/').map(encodeURIComponent).join('/')
        return [path, await (await get(url)).arrayBuffer()]
    }))
    for (const [path, data] of assets) game.putAsset(path, data)
    game.initialize({config: setup.config, participants: setup.players})
    postMessage({type: 'loaded'})
}

function publish() {
    // Keep the 50 ms deadlines anchored at tick zero, even when a step crosses one.
    const elapsed = Math.round(tick * tickMs())
    const snapshot = elapsed >= nextPublish || game.isEnded() ? game.readSnapshot() : null
    const events = game.readEvents()
    if (events.length || snapshot) {
        postMessage({type: 'frame', events, snapshot})
    }
    if (snapshot) nextPublish = elapsed + 50 - elapsed % 50
    if (snapshot?.result) closeGame()
}

function update() {
    try {
        let count = 0
        while (game && performance.now() >= nextStep && count < 5) {
            if (game.step(1) !== 1) throw new Error('Tick failed')
            tick++
            nextStep += tickMs()
            count++
            publish()
        }
        if (!game) return
        if (performance.now() - nextStep > 500) throw new Error('Host stalled')
        timer = setTimeout(update, Math.max(0, nextStep - performance.now()))
    } catch (error) {
        fail(error)
    }
}

self.onmessage = async ({data}) => {
    try {
        if (data.type === 'host_assigned') await prepare(data)
        if (data.type === 'start') {
            game.start()
            nextStep = performance.now() + tickMs()
            tick = 0
            nextPublish = 0
            publish()
            if (game) update()
        }
        if (data.type === 'player_input' || data.type === 'player_left') {
            if (!game || data.matchId !== setup.matchId || data.hostGeneration !== setup.hostGeneration) return
            if (data.type === 'player_left') {
                // Removal can end survival immediately, before the next scheduled tick.
                if (data.playerId !== setup.hostId && game.removePlayer(data.playerId)) publish()
            } else {
                // Convert the host page's local receipt time to this worker's time origin.
                const received = Math.min(performance.now(), data.receivedAtMs - performance.timeOrigin)
                game.submit(data.senderId, data, received)
            }
        }
        if (data.type === 'stop') closeGame()
    } catch (error) {
        fail(error)
    }
}
