// Local test relay only. No physics engine or WebAssembly is loaded here.
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const {once} = require('node:events')
const {spawn} = require('node:child_process')
const assert = require('node:assert/strict')
const {WebSocketServer} = require('ws')

const count = Number(process.argv[2] || 2)
assert.ok([2,4].includes(count), 'Use node Relay.cjs 2 or node Relay.cjs 4')
const scenario = process.argv[3] || 'normal'
assert.ok(['normal','controls','gap','legacy','plain','corrupt','long'].includes(scenario), 'Unknown scenario')
const recovery = scenario === 'gap' || scenario === 'corrupt'
let validCompressedHeader, useCompression = false, compressed = 0, rawStateBytes = 0
const controls = scenario === 'controls'
let useDelta = false, deltas = 0, requests = 0, droppedTick, recoveryTick
if (controls) assert.equal(count, 4, 'Use node Relay.cjs 4 controls')
let left = false, silentSequence = 0, removalTick
const activeCount = () => count - Number(left)
const read = name => fs.readFileSync(path.join(__dirname, name))
const assets = read('content-manifest.txt').toString().trim().split(/\r?\n/)
const files = new Set(['WorldCompression.mjs','WorldDelta.mjs','Client.mjs','HostWorker.mjs','JellyCore.mjs','JellyGameWasm.mjs',
    'JellyGameWasm.wasm','content-manifest.txt',...assets.map(p => 'content/' + p)])
const {config} = JSON.parse(read('headless-replay.json'))
config.matchId = 'web-lab-1'
config.limitSeconds = scenario === 'long' ? 150 : 3
const finalTick = config.limitSeconds * 50
const identity = {matchId:config.matchId, hostGeneration:1}
const hostId = 'p1'
const clients = new Map(), ready = new Set(), reports = new Map()
let assigned = false, started = false, result, last, inputs = 0, outputs = 0
let stateBytes = 0, states = 0, eventCount = 0, maxBytes = 0, wasmRequests = 0
let succeed, reject
const done = new Promise((resolve, fail) => { succeed = resolve; reject = fail })

const httpServer = http.createServer((req, res) => {
    try {
        if (req.url === '/') {
            res.setHeader('Content-Type','text/html')
            res.end('<!doctype html><title>Jelly web host lab</title>' +
                '<iframe src="/player"></iframe>'.repeat(count-1) +
                (['legacy','plain'].includes(scenario) ? '<iframe src="/player?' + scenario + '"></iframe>' : '<iframe src="/player"></iframe>'))
        } else if (['/player','/player?legacy','/player?plain'].includes(req.url)) {
            res.setHeader('Content-Type','text/html')
            res.end('<!doctype html><title>Guest</title><body><script type="module" src="/Client.mjs"></script>')
        } else {
            const name = decodeURIComponent(req.url.slice(1))
            if (!files.has(name)) { res.writeHead(404); res.end(); return }
            if (name.endsWith('.wasm')) wasmRequests++
            res.setHeader('Content-Type',name.endsWith('.wasm') ? 'application/wasm' :
                name.endsWith('.mjs') ? 'text/javascript' : 'application/octet-stream')
            res.end(read(name))
        }
    } catch (error) { res.writeHead(500); res.end(); reject(error) }
})
const server = new WebSocketServer({server:httpServer, path:'/ws/jelly', maxPayload:65536, perMessageDeflate:false})
const send = (id,m) => clients.get(id).send(JSON.stringify(m))
const broadcast = m => { for (const id of clients.keys()) send(id,m) }

function receive(ws, m, bytes) {
    if (m.type === 'failure') throw new Error(m.message)
    if (m.type === 'join') {
        assert.ok(!assigned && !ws.player && m.canHost === false && m.canHostWasm && m.wasmApiVersion === 1 && m.platform === 'web')
        ws.player = 'p' + (clients.size + 1)
        ws.supportsDelta = m.worldDeltaVersion === 1
        ws.supportsCompression = m.worldCompressionVersion === 1
        clients.set(ws.player,ws)
        send(ws.player,{type:'welcome', playerId:ws.player, room:'lab', phase:'waiting'})
        if (clients.size === count) {
            assigned = true
            const players = [...clients.keys()].map(id=>({id,name:id}))
            useDelta = [...clients.values()].every(client => client.supportsDelta)
            useCompression = useDelta && [...clients.values()].every(client => client.supportsCompression)
            broadcast({type:'host_assigned', room:'lab', roomId:'lab', ...identity, hostKind:'web_wasm',
                hostId, config, players, ...(useDelta && {worldDeltaVersion:1}),
                ...(useCompression && {worldCompressionVersion:1})})
            for (const id of clients.keys()) {
                if (id === hostId) continue
                const route = {type:'route_commit', ...identity, playerId:id, route:'Relay', routeVersion:1}
                send(hostId,route)
                send(id,route)
            }
        }
        return
    }
    assert.equal(m.matchId,identity.matchId)
    assert.equal(m.hostGeneration,identity.hostGeneration)
    const id = ws.player
    if (left && id === 'p4') return
    assert.ok(id && clients.get(id) === ws)
    if (m.type === 'world_ready') {
        assert.ok(m.assetsReady && m.routesReady && m.rulesVersion === config.rulesVersion)
        ready.add(id)
        if (!started && ready.size === count) {
            started = true
            const now = Date.now()
            broadcast({type:'match_start', version:1, ...identity, serverTimeMs:now, startAtMs:now+200})
        }
        return
    }
    assert.ok(started)
    if (m.type === 'player_input') {
        assert.ok(id !== hostId && m.routeVersion === 1)
        if (controls && id === 'p3' && last?.tick >= 30) return
        if (controls && id === 'p3') silentSequence = m.sequence
        if (!result) { inputs++; send(hostId,{...m,senderId:id}) }
    } else if (m.type === 'snapshot_request') {
        assert.ok(useDelta && id !== hostId && m.routeVersion === 1)
        if (!result) {
            requests++
            send(hostId, {type:'snapshot_request', ...identity})
        }
    } else if (m.type === 'report') {
        assert.ok(result && m.worker === (id === hostId))
        assert.deepEqual(m.standings,result.standings)
        assert.deepEqual(m.players,last.players.map(p=>[p.id,p.lastSequence,p.lastJumpId]))
        assert.equal(m.events,eventCount)
        assert.equal(m.tick,finalTick)
        assert.equal(m.codec.errors, Number(scenario === 'corrupt' && id === 'p2'))
        if (recovery && id === 'p2') {
            assert.ok(m.states < states && m.deltas > 0 && m.deltas < deltas)
        } else {
            assert.equal(m.states, states)
            if (id !== hostId) assert.equal(m.deltas, deltas)
        }
        reports.set(id,m)
        if (reports.size === activeCount()) succeed()
    } else {
        assert.equal(id,hostId)
        assert.ok(!result)
        if (m.type === 'match_result') {
            assert.deepEqual(last.result.standings,m.standings)
            assert.ok(last.players.every(p=>p.lastSequence > 0 && p.lastJumpId === 1))
            assert.equal(m.tick,finalTick)
            assert.equal(m.standings.length,activeCount())
            if (controls) {
                const silent = last.players.find(p=>p.id === 'p3')
                assert.ok(silentSequence > 0 && silent.lastSequence === silentSequence)
                assert.equal(silent.motion,0)
                assert.ok(left && removalTick && !m.standings.some(p=>p.playerId === 'p4'))
            }
            result = m
            broadcast(m)
            return
        }
        const packed = m.type === 'world_compressed'
        if (packed) {
            assert.ok(useCompression && validCompressedHeader(m) && bytes < m.rawBytes && m.tick < finalTick)
            compressed++
        }
        const kind = packed ? m.stateType : m.type
        assert.ok(['world_snapshot','world_delta','game_event'].includes(kind))
        assert.equal(m.routeVersion, undefined)
        if (m.type !== 'game_event') {
            assert.equal(m.version, 1)
            assert.equal(m.tick, Math.ceil(states * 2.5))
            rawStateBytes += packed ? m.rawBytes : bytes
            if (kind === 'world_delta') {
                assert.ok(useDelta && last && m.tick % 50 && !m.result)
                assert.equal(m.baseTick, last.tick)
                deltas++
            } else if (!packed) {
                if (requests && !recoveryTick) recoveryTick = m.tick
                if (left && !m.players.some(p=>p.id === 'p4')) removalTick ??= m.tick
                assert.equal(m.players.length, count - Number(Boolean(removalTick)))
            }
            if (controls && !left && m.tick >= 80) {
                left = true
                const leave = {type:'player_left', ...identity, playerId:'p4'}
                broadcast(leave)
                send(hostId,leave) // duplicate departure
                clients.delete('p4')
            }
            if (last) assert.ok(m.tick > last.tick)
            last = m
            stateBytes += bytes
            maxBytes = Math.max(maxBytes,bytes)
            states++
        } else assert.equal(m.eventId, ++eventCount)
        outputs += bytes
        for (const target of clients.keys()) {
            if (target === hostId) continue
            const routed = {...m, routeVersion:1}
            if (recovery && target === 'p2' && !droppedTick && packed && kind === 'world_delta' && m.tick >= 10) {
                droppedTick = m.tick
                if (scenario === 'gap') continue
                routed.data = '!!!!' + routed.data.slice(4)
            }
            const frame = JSON.stringify(routed)
            assert.ok(Buffer.byteLength(frame) <= 65536)
            clients.get(target).send(frame)
        }
    }
}

server.on('connection',ws=>{
    ws.on('error',reject)
    ws.on('message',raw=>{
        try {receive(ws,JSON.parse(raw.toString()),raw.length)}
        catch (error) {reject(error)}
    })
})
async function main() {
    validCompressedHeader = (await import('./WorldCompression.mjs')).validCompressedHeader
    httpServer.listen(0,'127.0.0.1')
    await once(httpServer,'listening')
    const url = 'http://127.0.0.1:' + httpServer.address().port + '/'
    const profile = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'jelly-ff-test-'))
    const proc = spawn(process.env.FIREFOX || 'firefox',
        ['-headless','-no-remote','-profile',profile,url],{stdio:['ignore','ignore','inherit']})
    const exited = new Promise(resolve=>{
        proc.on('error',error=>{reject(error);resolve()})
        proc.on('exit',()=>{reject(new Error('Firefox closed'));resolve()})
    })
    const timeout = setTimeout(()=>reject(new Error('Browser timeout')),32000 + config.limitSeconds * 1000)
    try {
        await done
        assert.equal(states, config.limitSeconds * 20 + 1)
        assert.equal(wasmRequests,1)
        assert.equal(useDelta, scenario !== 'legacy')
        assert.equal(deltas > 0, useDelta)
        assert.equal(useCompression, !['plain','legacy'].includes(scenario))
        assert.equal(compressed > 0, useCompression)
        assert.equal(rawStateBytes > stateBytes, useCompression)
        if (recovery) {
            assert.ok(droppedTick && recoveryTick > droppedTick && recoveryTick < 50)
            assert.equal(requests, 1)
        } else assert.equal(requests, 0)
        console.log(JSON.stringify({clients:count, workers:[...reports.values()].filter(p=>p.worker).length,
            scenario, compressed, rawStateBytes,
            codec:Object.fromEntries([...reports].map(([id,r])=>[id,r.codec])),
            full:states-deltas, deltas, requests, droppedTick, recoveryTick,
            wasmRequests, guestInputs:inputs, states, eventCount, tick:result.tick,
            ...(controls && {silentSequence, removalTick, remaining:reports.size}),
            standings:result.standings, stateBytes, maxBytes, hostStateAndEventBytes:outputs,
            hostMbps:Number((outputs*8/(config.limitSeconds*1e6)).toFixed(3)), allReportsMatch:true},null,2))
    } finally {
        clearTimeout(timeout)
        for (const socket of server.clients) socket.terminate()
        server.close()
        httpServer.close()
        if (proc.exitCode === null) proc.kill('SIGTERM')
        const kill = setTimeout(()=>proc.kill('SIGKILL'),4000)
        await exited
        clearTimeout(kill)
        fs.rmSync(profile,{force:true,recursive:true})
    }
}
main().catch(error=>{console.error(error);process.exitCode=1})

