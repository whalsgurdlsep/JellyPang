'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {stats} = require('./analyze.cjs');

// The app only writes identifiers and decimal numbers, with no quoted fields.
function rows(text, header) {
    const lines = text.trim().split(/\r?\n/);
    if (lines.shift() !== header) throw Error('Expected header ' + header);
    const names = header.split(',');
    return lines.map(line => {
        const fields = line.split(',');
        if (fields.length !== names.length) throw Error('Incomplete profile row ' + line);
        return Object.fromEntries(names.map((name, i) => [name, fields[i]]));
    });
}

function number(value) {
    if (!value || !Number.isFinite(+value) || +value < 0) throw Error('Invalid profile value ' + value);
    return +value;
}

function p95(values) {
    if (!values.length) return null;
    values.sort((a,b) => a-b);
    return +values[Math.ceil(values.length * .95) - 1].toFixed(3);
}

function routeChange(prev, row) {
    if (!prev || row.role !== 'guest' || prev.role !== row.role || prev.mode !== row.mode ||
        prev.segment !== row.segment || +row.frame !== +prev.frame + 1 ||
        !prev.route || !row.route || prev.route === row.route || !prev.count || row.count <= prev.count) {
        return null;
    }
    // The receipt records only the last complete snapshot applied in a frame.
    const count = row.count - prev.count;
    const gap = number(row.arrival_ms) - number(prev.arrival_ms);
    return {from:prev.route, to:row.route, frame:+row.frame, snapshots:count,
        arrivalGapMs:count === 1 && gap >= 0 ? +gap.toFixed(3) : null};
}

function report(group, previous) {
    const {segment, mode, role, route, scale} = group[0];
    const intervals = group.map(row => row.duration);
    const arrivals = [], queued = [];
    let repeated = 0, batched = 0;
    for (const [i, row] of group.entries()) {
        const prev = group[i-1];
        if (prev && prev.tick === row.tick) repeated++;
        if (role !== 'guest' || !row.count || row.count === prev?.count) continue;
        queued.push(number(row.queue_ms));
        // A frame may apply multiple snapshots. Only the last arrival time survives.
        if (!prev?.count) continue;
        if (row.count > prev.count + 1) batched++;
        else if (row.count === prev.count + 1) {
            const gap = number(row.arrival_ms) - number(prev.arrival_ms);
            if (gap >= 0) arrivals.push(gap);
        }
    }
    const {seconds, actualFps, p95:frameP95, p99, max} = stats(intervals, 60);
    return {
        segment, mode, role, route, scale,
        loop: {seconds, intervals:intervals.length, actualFps, p95:frameP95, p99, max},
        over33ms: intervals.filter(ms => ms > 1000/30).length,
        gameP95: p95(group.map(row => row.game)),
        renderCpuP95: p95(group.map(row => row.render)),
        swapWaitP95: p95(group.map(row => row.wait)),
        onlineUpdateP95: p95(group.flatMap(row => row.update ?? [])),
        repeatedTickPairs: repeated, adjacentPairs: group.length - 1,
        arrivalIntervals: arrivals.length, arrivalP95: p95(arrivals), queueP95: p95(queued), batched,
        routeChange: routeChange(previous, group[0])
    };
}

function analyzeOnline(frames, online, details) {
    const timings = new Map();
    for (const row of rows(frames, 'kind,stage,frame,duration_ms,game_ms,render_cpu_ms,swap_wait_ms,fixed_steps')) {
        if (row.kind !== 'frame') continue;
        if (timings.has(row.frame)) throw Error('Duplicate frame ' + row.frame);
        timings.set(row.frame, {duration:number(row.duration_ms), game:number(row.game_ms),
            render:number(row.render_cpu_ms), wait:number(row.swap_wait_ms)});
    }
    if (details) {
        for (const row of rows(details, 'scenario,frame,phase,calls,duration_ms')) {
            if (row.phase !== 'online_update') continue;
            const timing = timings.get(row.frame);
            if (!timing || timing.update != null) throw Error('Unmatched detail ' + row.frame);
            timing.update = number(row.duration_ms);
            timing.scale = row.scenario;
        }
    }
    const groups = [];
    let prev;
    for (const row of rows(online, 'frame,segment,mode,role,route,tick,snapshots,arrival_ms,queue_ms')) {
        const timing = timings.get(row.frame);
        if (!timing || (prev && +row.frame <= +prev.frame)) throw Error('Unmatched online frame ' + row.frame);
        const sample = {...row, ...timing, count:number(row.snapshots)};
        if (timing.duration <= 0 || !['guest','host'].includes(row.role) ||
            !['','direct','relay'].includes(row.route) || (row.role === 'host' && sample.count) ||
            (details && timing.update == null)) throw Error('Invalid online frame ' + row.frame);
        if (!prev || +row.frame !== +prev.frame + 1 || ['segment','mode','role','route','scale']
            .some(field => sample[field] !== prev[field])) groups.push([]);
        groups.at(-1).push(sample);
        prev = sample;
    }
    if (!groups.length) throw Error('No online frames. Enable PERF during multiplayer gameplay.');
    return groups.map((group, i) => report(group, groups[i-1]?.at(-1)));
}

if (require.main === module) {
    const dir = process.argv[2] || '.';
    const read = file => fs.readFileSync(path.join(dir, file), 'utf8');
    const details = fs.existsSync(path.join(dir, 'profile-details.csv')) ? read('profile-details.csv') : null;
    console.log(JSON.stringify(analyzeOnline(read('frame-profile.csv'), read('online-profile.csv'), details), null, 2));
}
module.exports = {analyzeOnline};
