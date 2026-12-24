'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {timeline, analyze} = require('./analyze.cjs');
const root = path.resolve(__dirname, '../../..');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const load = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const quote = name => "'" + name.replaceAll("'", "'\\''") + "'";

function frames(text) {
    const result = [];
    for (const line of text.split(/\r?\n/)) {
        const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s*$/.exec(line);
        if (match && match[2] !== '0' && match[2] !== '9223372036854775807') result.push(match[2]);
    }
    return result;
}

function unpack(polls) {
    const rows = [], issues = [];
    let last, id;
    for (const sample of polls) {
        const times = frames(sample.raw).map(BigInt);
        if (!times.length) {
            issues.push({poll:sample.poll,reason:'empty'});
            continue;
        }
        if (sample.id !== id) {
            id = sample.id;
            last = null;
        }
        // The last frame from the previous poll must still be in the ring.
        const overlap = times.indexOf(last);
        const gap = last !== null && overlap < 0;
        const batch = times.slice(overlap+1);
        if (gap) issues.push({poll:sample.poll,reason:'no-overlap'});
        for (const [i,ns] of batch.entries()) {
            rows.push({id,ns,poll:sample.poll,gap:i === 0 && gap ? 'no-overlap' : null});
        }
        last = times.at(-1);
    }
    return {rows,issues};
}

function report(dir) {
    const meta = load(path.join(dir,'run.json'));
    const lines = file => fs.readFileSync(path.join(dir,file),'utf8').trim().split(/\r?\n/);
    const events = timeline(lines('app.log'),meta.origin);
    const polls = lines('display.jsonl').map(line=>JSON.parse(line));
    const {rows,issues} = unpack(polls);
    const result = analyze(rows,events,meta.duration);
    const samples = lines('thermal.jsonl').map(line=>JSON.parse(line));
    const summary = {};
    for (const field of ['battery','skin','ap','status']) {
        const values = samples.map(s=>s[field]).filter(Number.isFinite);
        summary[field] = values.length ? {first:values[0],last:values.at(-1),max:Math.max(...values)} : null;
    }
    summary.firstSevere = samples.find(s=>s.status >= 3)?.seconds ?? null;
    summary.charging = [...new Set(samples.map(s=>s.charging))];
    return {meta,issues,thermal:summary,...result};
}

function device(serial) {
    if (!serial) throw Error('Set ANDROID_SERIAL');
    const binary = process.env.ADB || 'adb';
    const adb = (...args) => execFileSync(binary,['-s',serial,...args],
        {encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:16*1024*1024}).trim();
    return command => adb('shell',command);
}

function settings(shell) {
    const [brightness,mode,rotation] = shell('settings get system screen_brightness; ' +
        'settings get system screen_brightness_mode; ' +
        'case "$(getprop ro.build.version.sdk)" in 2[0-8]) ' +
        'echo "legacy $(settings get system accelerometer_rotation) $(settings get system user_rotation)";; ' +
        '*) wm user-rotation;; esac').split(/\r?\n/);
    return {brightness,mode,rotation};
}

function layerFor(shell,pkg) {
    const candidates = shell('dumpsys SurfaceFlinger --list').split(/\r?\n/)
        .map(line=>line.trim().replace(/^RequestedLayerState\{/,'').split(/ parentId=| relativeParentId=|\}/)[0])
        .filter(layer=>layer.includes(pkg) && layer.includes('SurfaceView'));
    const active = candidates.filter(name=>frames(shell('dumpsys SurfaceFlinger --latency '+quote(name))).length);
    return active.length === 1 ? active[0] : null;
}

function thermal(text) {
    const field = regex => {
        const value = regex.exec(text);
        return value ? Number(value[1]) : null;
    };
    const battery = field(/^\s*temperature:\s*(-?\d+)/m);
    return {status:field(/Thermal Status:\s*(\d+)/),battery:battery === null ? null : battery/10,
        level:field(/^\s*level:\s*(\d+)/m), skin:field(/mValue=([\d.]+), mType=\d+, mName=SKIN,/),
        ap:field(/mValue=([\d.]+), mType=\d+, mName=AP,/),
        charging:/powered:\s*true/i.test(text) ? true : /powered:\s*false/i.test(text) ? false : null};
}

function sampleClock(readEpoch, now = process.hrtime.bigint) {
    let best;
    for (let attempt = 0; attempt < 3; ++attempt) {
        const before = now();
        const epoch = readEpoch();
        const after = now();
        const roundTrip = after - before;
        if (!best || roundTrip < best.roundTrip) {
            best = {epoch,tick:before + roundTrip / 2n,roundTrip};
        }
    }
    return best;
}

async function capture(config, runId, shell = device(process.env.ANDROID_SERIAL), drive = false, control) {
    const {pkg,seconds,engine,scenario,apk,content} = config;
    if (!/^[\w-]+$/.test(runId || '') || !/^[a-zA-Z][\w]*(\.[\w]+)+$/.test(pkg || '') ||
        !Array.isArray(content) || !content.length ||
        !['cpp','unity'].includes(engine) || !Number.isFinite(seconds) || seconds < 10 ||
        !scenario || !config.build || !config.api || !config.profiler) throw Error('Invalid run configuration');
    const parent = path.join(root,'build/profiling');
    fs.mkdirSync(parent,{recursive:true});
    const dir = path.join(parent,runId);
    fs.mkdirSync(dir);
    const write = (file,value) => fs.writeFileSync(path.join(dir,file),JSON.stringify(value,null,2));
    const append = (file,value) => fs.appendFileSync(path.join(dir,file),JSON.stringify(value)+'\n');
    if (drive && (engine !== 'cpp' || scenario !== 'growth')) throw Error('Use a cpp growth configuration');
    const recordInput = event => append('inputs.jsonl',event);
    const advance = drive ? require('./growth.cjs').controller(process.env.ANDROID_SERIAL,pkg,shell,recordInput) : null;
    const git = (...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
    const installed = shell('pm path '+pkg).split(/\r?\n/);
    if (installed.length !== 1 || !installed[0].startsWith('package:')) throw Error('Expected a single installed APK');
    const hash = digest(process.env.PROFILE_APK || apk);
    if (shell('sha256sum '+quote(installed[0].slice(8))).split(/\s+/)[0].toLowerCase() !== hash) {
        throw Error('Installed APK differs from config');
    }
    const pid = shell('pidof -s '+pkg);
    if (!/^\d+$/.test(pid)) throw Error('Start the game first');
    const logs = () => shell('logcat -d --pid='+pid+' -v epoch SDL/APP:V SDL:V Unity:V "*:S"');
    const info = shell('getprop ro.product.model; getprop ro.build.version.release; getprop ro.build.version.sdk; '+
        'getprop ro.hardware; getprop ro.product.cpu.abilist; grep MemTotal /proc/meminfo; wm size; '+
        'dumpsys SurfaceFlinger | grep "GLES:"; dumpsys display | grep "DisplayDeviceInfo"');
    const meta = {runId,engine,pkg,scenario,config:{...config,apk:path.basename(process.env.PROFILE_APK || apk),content:undefined},
        hash,contentHashes:content.map(file=>[path.basename(file),digest(path.resolve(process.env.PROFILE_CONTENT || '.',file))]),device:info,drive,
        commit:git('rev-parse','HEAD'),changes:git('status','--short'),settings:settings(shell),complete:false};
    const logSet = new Set();
    function updateLogs() {
        const lines = logs().split(/\r?\n/).filter(line=>/STAGE\d+ |JELLY_BENCH /.test(line));
        for (const line of lines) {
            if (logSet.has(line)) continue;
            logSet.add(line);
            fs.appendFileSync(path.join(dir,'app.log'),line+'\n');
        }
    }
    updateLogs();
    const initial = [...logSet];
    const driver = initial.findLast(line=>/graphics driver=|JELLY_BENCH .*api=/.test(line));
    meta.driver = driver;
    const api = /(?:driver|api)=(\S+)/.exec(driver)?.[1];
    if (api?.toLowerCase() !== config.api.toLowerCase()) throw Error('Check actual API and startup log');
    if (engine === 'cpp' && config.profiler === 'off' &&
        !initial.findLast(line=>line.includes('graphics settings'))?.includes('automatic=0')) {
        throw Error('Automatic adjustment OFF not confirmed');
    }
    let layer = layerFor(shell,pkg);
    if (!layer) throw Error('Could not identify one active game surface at the start of capture');
    let id = 1, stopped = false;
    const stop = () => { stopped = true; };
    process.on('SIGINT',stop);
    process.on('SIGTERM',stop);
    const epoch = () => {
        const value = Number(shell('date +%s.%N'));
        if (!Number.isFinite(value) || value < 1e9) throw Error('Invalid device clock');
        return value;
    };
    try {
        const startClock = sampleClock(epoch);
        meta.origin = startClock.epoch;
        const first = startClock.tick;
        const elapsed = () => Number(process.hrtime.bigint()-first)/1e9;
        write('run.json',meta);
        const start = timeline(initial,meta.origin).at(-1);
        if (!start || start.seconds > 1) throw Error('No aligned application events');
        let nextThermal = 0, nextCheck = 0, nextSurfaceCheck = 0, missingSince = null;
        do {
            if (elapsed() >= nextCheck) {
                if (shell('pidof -s '+pkg) !== pid) throw Error('Process changed. Start a new run ID.');
                updateLogs();
                const recent = [...logSet];
                const session = recent.findLastIndex(line=>line.includes('event SessionStarted '));
                const navigating = drive && session>=0 &&
                    !recent.slice(session).some(line=>/GrowthStarted|GrowthFinished|FailureResult|SuccessResult/.test(line));
                nextCheck = elapsed()+(navigating ? .4 : 4);
            }
            const before = elapsed();
            const raw = shell('dumpsys SurfaceFlinger --latency '+quote(layer));
            const poll = elapsed();
            append('display.jsonl',{id,layer,before,poll,raw});
            if (control && !stopped) control([...logSet],poll,recordInput);
            if (advance && !stopped && seconds-poll > 3) advance([...logSet],poll);
            if (!frames(raw).length && poll >= nextSurfaceCheck) {
                const next = layerFor(shell,pkg);
                if (next) {
                    if (next !== layer) { layer = next; ++id; }
                    missingSince = null;
                } else {
                    missingSince ??= poll;
                    if (poll-missingSince >= 10) throw Error('Game surface unavailable for 10 seconds');
                }
                nextSurfaceCheck = poll+.8;
            } else if (frames(raw).length) {
                missingSince = null;
            }
            if (poll >= nextThermal) {
                const t = thermal(shell('dumpsys battery; dumpsys thermalservice'));
                append('thermal.jsonl',{seconds:elapsed(),...t});
                if (t.status >= 4) throw Error('CRITICAL thermal status');
                if (config.unplugged && t.charging !== false) throw Error('Unplugged condition not verified');
                nextThermal = poll+15;
            }
            meta.duration = elapsed();
            await wait(400);
        } while (!stopped && elapsed() < seconds);
        meta.duration = elapsed();
        const endClock = sampleClock(epoch);
        meta.clockDrift = endClock.epoch - meta.origin - Number(endClock.tick-first)/1e9;
        meta.clockRoundTripMs = [startClock,endClock].map(sample=>Number(sample.roundTrip)/1e6);
        updateLogs();
        meta.complete = !stopped && Math.abs(meta.clockDrift)<.25;
    } finally {
        process.off('SIGINT',stop);
        process.off('SIGTERM',stop);
        write('run.json',meta);
        meta.endSettings = settings(shell);
        write('run.json',meta);
    }
    const summary = report(dir);
    write('report.json',summary);
    console.log({dir,complete:meta.complete,coverage:summary.coverage,windows:summary.windows.length});
    if (!meta.complete || !summary.windows.length) throw Error('Incomplete run or no complete gameplay windows');
    return summary;
}
if (require.main === module) {
    capture(load(process.argv[2]),process.argv[3],device(process.env.ANDROID_SERIAL),process.argv[4] === '--drive')
        .catch(e=>{console.error(e.message); process.exitCode=1;});
}
module.exports = {frames,unpack,thermal,report,capture,device,sampleClock};
