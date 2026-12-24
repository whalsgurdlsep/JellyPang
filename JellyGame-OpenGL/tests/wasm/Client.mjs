// Each iframe is a separate web participant with one room WebSocket.
import { encodeWorldState, WorldReceiver } from './WorldDelta.mjs'

import { supportsWorldCompression, compressWorldState, decompressWorldState } from './WorldCompression.mjs'

const supportsDelta = !location.search.includes('legacy')
const supportsCompression = supportsDelta && !location.search.includes('plain') && supportsWorldCompression()
let useCompression = false
const codec = {count:0, ms:0, maxMs:0, errors:0}
function measure(begin) {
    const elapsed = performance.now() - begin
    codec.count++
    codec.ms += elapsed
    codec.maxMs = Math.max(codec.maxMs, elapsed)
}

// Await a frame before processing the next one, including events and the final result.
function inOrder(handler) {
    let tail = Promise.resolve()
    return event => {
        tail = tail.then(() => handler(event)).catch(fail)
    }
}
let useDelta = false, previous, receiver
let states = 0, deltas = 0
const ws = new WebSocket('ws://' + location.host + '/ws/jelly')
const send = message => ws.send(JSON.stringify(message))
let playerId, identity, worker, timer, started, lastState, routeVersion
let sequence = 0
let events = 0

function fail(error) {
    clearInterval(timer)
    worker?.terminate()
    if (ws.readyState === WebSocket.OPEN) send({type:'failure', message:String(error)})
}

function sample() {
    sequence++
    const input = {version:1, type:'player_input', ...identity, sequence,
        moveX:playerId === 'p1' ? 1 : -1, moveY:0, jumpPressed:sequence === 1, jumpId:1}
    if (worker) worker.postMessage({...input, senderId:playerId, receivedAtMs:performance.timeOrigin+performance.now()})
    else send({...input, routeVersion})
}

function accept(message) {
    if (message.type === 'game_event') {
        if (message.eventId !== events + 1) return fail('Event discontinuity')
        events++
    }
    if (message.type !== 'world_snapshot') return
    if (lastState && (lastState.tick > message.tick || (lastState.tick === message.tick && (!message.result || lastState.result)))) return fail('Out of order state')
    states++
    lastState = message
    if (!started) {
        started = true
        sample()
        timer = setInterval(sample, 20)
    }
    if (message.result) clearInterval(timer)
}

function ready() {
    send({type:'world_ready', ...identity, mapVersion:'stage9', rulesVersion:'classic-1',
        assetsReady:true, routesReady:true})
}

async function fromWorker({data}) {
    if (data.type === 'failure') return fail(data.message)
    if (data.type === 'loaded') return ready()
    if (data.type !== 'frame') return
    for (const event of data.events) {
        accept(event)
        send({...event, ...identity})
    }
    if (data.snapshot) {
        const state = {...data.snapshot, ...identity}
        accept(state)
        if (useDelta) {
            let text = encodeWorldState(previous, state)
            const pack = useCompression && previous && !state.result
            // A snapshot_request during compression must still clear the next base.
            previous = state
            if (pack) {
                const begin = performance.now()
                text = await compressWorldState(text)
                measure(begin)
            }
            ws.send(text)
        } else send(state)
    }
    if (data.snapshot?.result) send({...data.snapshot.result, ...identity})
}

ws.onopen = () => send({type:'join', room:'lab', clientType:'game', platform:'web',
    hostProtocol:1, mapVersion:'stage9', canHost:false, canHostWasm:true, wasmApiVersion:1,
    ...(supportsDelta && {worldDeltaVersion:1}),
    ...(supportsCompression && {worldCompressionVersion:1})})
ws.onmessage = inOrder(async ({data}) => {
    let m = JSON.parse(data)
    if (m.type === 'welcome') {
        playerId = m.playerId
        document.body.textContent = playerId
        return
    }
    if (m.type === 'host_assigned') {
        identity = {matchId:m.matchId, hostGeneration:m.hostGeneration}
        useDelta = supportsDelta && m.worldDeltaVersion === 1
        useCompression = useDelta && supportsCompression && m.worldCompressionVersion === 1
        previous = receiver = undefined
        if (m.hostKind === 'web_wasm' && playerId === m.hostId) {
            worker = new Worker('./HostWorker.mjs', {type:'module'})
            worker.onmessage = inOrder(fromWorker)
            worker.onerror = event => fail(event.message)
            worker.postMessage(m)
        }
        return
    }
    if (!identity || m.matchId !== identity.matchId || m.hostGeneration !== identity.hostGeneration) return
    if (m.type === 'world_compressed') {
        if (!useCompression || worker || !receiver || m.routeVersion !== routeVersion ||
            m.tick <= (lastState?.tick ?? -1)) return
        const begin = performance.now()
        try {
            m = await decompressWorldState(m)
            measure(begin)
        } catch {
            codec.errors++
            receiver.requestSnapshot()
            return
        }
    }
    if (m.type === 'route_commit' && m.playerId === playerId && !worker) {
        routeVersion = m.routeVersion
        receiver = new WorldReceiver({...identity, routeVersion}, send)
        ready()
    } else if (m.type === 'match_start' && worker) {
        setTimeout(() => worker.postMessage({type:'start'}), Math.max(0, m.startAtMs - m.serverTimeMs))
    } else if (m.type === 'player_input' && worker) {
        // Stamp locally, never trust the sender's clock.
        worker.postMessage({...m, receivedAtMs:performance.timeOrigin+performance.now()})
    } else if (m.type === 'snapshot_request' && worker) {
        // Publish one full state on the next deadline to reset all guests together.
        previous = undefined
    } else if (m.type === 'player_left') {
        if (m.playerId === playerId) {
            clearInterval(timer)
            ws.close()
        } else if (worker) {
            previous = undefined
            worker.postMessage(m)
        }
    } else if (m.type === 'game_event' && !worker && m.routeVersion === routeVersion) {
        accept(m)
    } else if (!worker && receiver && (m.type === 'world_snapshot' || (useDelta && m.type === 'world_delta'))) {
        const state = receiver.receive(m)
        if (state) {
            if (m.type === 'world_delta') deltas++
            accept(state)
        }
    } else if (m.type === 'match_result') {
        if (!lastState?.result || JSON.stringify(m.standings) !== JSON.stringify(lastState.result.standings)) {
            return fail('Unexpected standings')
        }
        send({type:'report', ...identity, worker:!!worker, tick:lastState.tick, states, deltas, codec,
            standings:m.standings, events, players:lastState.players.map(p=>[p.id,p.lastSequence,p.lastJumpId])})
        worker?.terminate()
    }
})
