'use strict';
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(file, 'utf8').trim().split(/\r?\n/);
const round = n => Number(n.toFixed(6));
const sum = values => values.reduce((a, b) => a + b, 0);

function stats(intervals, fps) {
    const sorted = [...intervals].sort((a,b) => a-b);
    const percentile = p => sorted[Math.ceil(sorted.length * p) - 1];
    const seconds = sum(intervals) / 1000;
    let streak = 0, longest = 0;
    for (const ms of intervals) {
        streak = ms > 1500 / fps ? streak + 1 : 0;
        longest = Math.max(streak, longest);
    }
    return { seconds: round(seconds), intervals: intervals.length, actualFps: round(intervals.length / seconds),
        p95: round(percentile(.95)), p99: round(percentile(.99)), max: round(sorted.at(-1)), longest };
}

// Legacy threadtime logs have no year or timezone. Epoch logs use the device clock.
function timeline(lines, origin, zone = '+09:00') {
    if (!Number.isFinite(origin)) throw Error('Missing clock reference');
    const changes = [];
    for (const line of lines) {
        const date = /^(\d\d-\d\d) (\d\d:\d\d:\d\d\.\d+)/.exec(line);
        const epoch = /^\s*(\d{10}\.\d+)/.exec(line);
        if (!date && !epoch) continue;
        const year = new Date(origin * 1000).getUTCFullYear();
        const time = epoch ? Number(epoch[1]) : Math.min(...[year-1,year,year+1]
            .map(y => Date.parse(y + '-' + date[1] + 'T' + date[2] + zone) / 1000)
            .filter(t => Math.abs(t-origin) < 86400));
        if (!Number.isFinite(time)) throw Error('Check device date and timezone');
        const seconds = round(time-origin);
        const emit = fields => changes.push({seconds, ...fields});
        let match;
        if ((match = /graphics settings scale=(\d+) fps=(\d+) preferred=(\d+) thermal=(-?\d+)(?: automatic=([01]))?/.exec(line))) {
            emit({scale:+match[1], fps:+match[2], preferred:+match[3], automatic:match[5] ?? 'legacy'});
        } else if ((match = /STAGE10 world target=(\d+x\d+) output=(\d+x\d+)/.exec(line))) {
            emit({target:match[1],output:match[2]});
        } else if ((match = /STAGE10 profiler enabled=([01])/.exec(line))) {
            emit({perf:+match[1]});
        } else if ((match = /STAGE10 lifecycle active=(\d)/.exec(line))) {
            emit({active:+match[1]});
        } else if (/STAGE10 presentation surface restored/.test(line)) {
            emit({restored:seconds});
        } else if ((match = /STAGE10 frame screen=(\d+)/.exec(line))) {
            emit({scene:match[1] === '8' ? 'game' : 'screen-' + match[1]});
        } else if ((match = /STAGE10 event SessionStarted value=(\d+)/.exec(line))) {
            emit({seed:+match[1], session:seconds, phase:'Lv1', scene:'loading'});
        } else if ((match = /STAGE10 event ((?:Growth|Shrink)(?:Started|Finished)) value=(\d+)/.exec(line))) {
            emit({phase:match[1].endsWith('Started') ? match[1] : 'Lv' + match[2]});
        } else if (/STAGE10 event (FailureResult|SuccessResult|FailureAnimationStarted) /.test(line)) {
            emit({scene:'result'});
        } else if ((match = /JELLY_BENCH scene=(\w+).*target=(\d+) renderScale=([\d.,]+) api=(\w+)/.exec(line))) {
            emit({scene:match[1] === 'Game' ? 'game' : match[1], fps:+match[2],
                scale:Math.round(100*Number(match[3].replace(',','.'))), api:match[4], automatic:'unity', session:seconds});
        }
    }
    return changes;
}

function analyze(rows, events, duration, guard = .05) {
    if (!rows.length || !Number.isFinite(duration) || duration <= 0) throw Error('Missing samples or duration');
    // Each poll assigns its receipt time to many displayed frames. Estimate a single offset
    // from the least delayed batch end. Never stretch a batch to fill a polling gap.
    let offset = Infinity;
    rows.forEach((row,i) => {
        if (!Number.isFinite(row.poll) || row.ns <= 0n || row.ns >= 9223372036854775807n) throw Error('Bad timestamp');
        if (rows[i+1]?.poll !== row.poll || rows[i+1]?.id !== row.id) {
            offset = Math.min(offset, row.poll - Number(row.ns)/1e9);
        }
    });
    const states = [];
    let current = {};
    for (const {seconds, ...fields} of [...events].sort((a,b)=>a.seconds-b.seconds)) {
        if (!Number.isFinite(seconds)) throw Error('Invalid event time');
        if (Object.keys(fields).every(key => fields[key] === current[key])) continue;
        current = {...current, ...fields};
        states.push({seconds, state:current});
    }
    const coverage = {}, windows = [], tails = [], excluded = [];
    const key = s => [s.scale,s.fps,s.automatic,s.target ?? 'unknown',s.perf ?? 0].join('/');
    for (let i=0; i<states.length; ++i) {
        const {seconds,state} = states[i];
        const span = Math.min(duration, states[i+1]?.seconds ?? duration) - Math.max(0, seconds);
        if (span <= 0 || state.active === 0 || state.scene !== 'game' || !(state.fps > 0 && state.scale > 0)) continue;
        const item = coverage[key(state)] ??= {total:0, observed:0, valid:0};
        item.total += span;
    }
    let previous, index = -1, intervals = [], start;
    function flush() {
        if (!intervals.length) return;
        const state = states[index].state;
        const summary = stats(intervals, state.fps);
        const full = summary.seconds >= 10;
        (full ? windows : tails).push({id:previous.id, start:round(start), ...state, ...summary});
        if (full) coverage[key(state)].valid += summary.seconds;
        intervals = [];
    }
    for (const row of rows) {
        const t = Number(row.ns)/1e9 + offset;
        if (previous && row.ns <= previous.ns) {
            flush();
            excluded.push({id:row.id, at:round(t), reason:row.ns === previous.ns ? 'duplicate' : 'reverse'});
            continue;
        }
        const before = index;
        if (states[index+1]?.seconds <= t) flush();
        while (states[index+1]?.seconds <= t) ++index;
        const state = states[index]?.state;
        if (previous) {
            const ms = Number(row.ns-previous.ns)/1e6;
            let reason;
            if (previous.id !== row.id) reason = 'window-or-surface';
            else if (row.gap) reason = row.gap;
            else if (previous.t < 0 || t > duration) reason = 'outside';
            else if (before !== index || previous.t < states[index]?.seconds + guard ||
                t >= states[index+1]?.seconds - guard) reason = 'transition';
            else if (!state || !(state.fps > 0 && state.scale > 0)) reason = 'unknown-settings';
            else if (state.active === 0 || state.scene !== 'game') reason = 'non-game';
            else if (state.phase === 'growth-uncertain' || /Started$/.test(state.phase)) reason = 'growth';
            if (reason) {
                flush();
                excluded.push({id:row.id, at:round(t), ms:round(ms), reason});
            } else {
                if (!intervals.length) start = previous.t;
                intervals.push(ms);
                coverage[key(state)].observed += ms/1000;
                if (t - start >= 10 - 1e-9) flush();
            }
        }
        previous = {...row,t};
    }
    flush();
    for (const c of Object.values(coverage)) {
        c.missingFraction = round(Math.max(0,1-c.observed/c.total));
        for (const k of ['total','observed','valid']) c[k] = round(c[k]);
    }
    return {duration, offset, guard, states, coverage, windows, tails, excluded};
}

function csv(lines) {
    if (lines[0] !== 'window,seconds,desired_ns,presented_ns,ready_ns') throw Error('Unexpected display CSV header');
    const batches = [];
    for (const line of lines.slice(1)) {
        const [id, seconds,, present] = line.split(',');
        if (!id || !seconds || !present) throw Error('Invalid CSV row');
        const poll = Number(seconds);
        if (batches.at(-1)?.poll !== poll || batches.at(-1).id !== id) batches.push({id,poll,frames:[]});
        batches.at(-1).frames.push(BigInt(present));
    }
    // Old CSV stored only new frames. A full SurfaceFlinger ring cannot prove overlap.
    return batches.flatMap(({id,poll,frames}) => frames.map((ns,i) =>
        ({id,poll,ns,gap:i === 0 && frames.length >= 126 ? 'possible-overwrite' : null})));
}

function legacy(dir, prefix = 'run', zone = '+09:00') {
    const file = suffix => path.join(dir, prefix + '-' + suffix);
    const marker = read(file('operator.log')).find(line => /measurement started/i.test(line));
    const origin = Date.parse(marker?.split(' ')[0])/1000;
    const events = timeline(read(file('app.log')),origin,zone);
    if (fs.existsSync(file('growth.jsonl'))) {
        // Snapshot polling bounds a transition; it does not identify its exact frame.
        let last, started = false;
        for (const line of read(file('growth.jsonl'))) {
            const sample = JSON.parse(line);
            const session = sample.events.find(e=>e.includes(',SessionStarted,'));
            if (session !== last?.session) started = false;
            if (!started && sample.events.some(e=>e.includes(',GrowthStarted,'))) {
                const start = last?.session === session ? last.seconds : sample.seconds;
                events.push({seconds:start,phase:'growth-uncertain'});
                started = true;
            }
            if (sample.events.some(e=>e.includes(',GrowthFinished,2'))) {
                events.push({seconds:sample.seconds,phase:'Lv2'});
            }
            last = {session,seconds:sample.seconds};
        }
    }
    const rows = csv(read(file('display.csv')));
    const duration = JSON.parse(fs.readFileSync(file('result.json'))).durationSeconds;
    if (!events.some(e=>e.scene==='game' && e.seconds < duration && e.seconds > -5)) {
        throw Error('No gameplay event near the run. Check operator log and time zone.');
    }
    return analyze(rows,events,duration);
}

if (require.main === module) {
    const [dir, prefix, zone] = process.argv.slice(2);
    const report = prefix ? legacy(dir,prefix,zone) : require('./capture.cjs').report(dir);
    console.log(JSON.stringify(report,null,2));
}
module.exports = {analyze, timeline, csv, legacy, stats};
