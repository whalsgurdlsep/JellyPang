'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {analyze,legacy,timeline,csv} = require('./analyze.cjs');
const {unpack,thermal,sampleClock} = require('./capture.cjs');
const {compare} = require('./compare.cjs');
const {layout} = require('./growth.cjs');
const {analyzeOnline} = require('./online.cjs');

const frameLog = ['kind,stage,frame,duration_ms,game_ms,render_cpu_ms,swap_wait_ms,fixed_steps',
    'load,first_title,,100,,,,', ...[1,2,3,4,5,6].map(n => 'frame,game,' + n + ',16,1,8,2,0')].join('\n');
const onlineHeader = 'frame,segment,mode,role,route,tick,snapshots,arrival_ms,queue_ms\n';
test('multiplayer joins by frame and counts each accepted snapshot only once', () => {
    const online = onlineHeader + [
        '2,1,survival,guest,direct,2,1,100,3',
        '3,1,survival,guest,direct,2,1,100,3',
        '4,1,survival,guest,direct,4,2,150,7',
        '5,1,survival,guest,direct,9,4,250,4',
        '6,1,survival,guest,relay,11,5,350,1'
    ].join('\n');
    const [direct, relay] = analyzeOnline(frameLog, online);
    assert.equal(direct.loop.intervals, 4);
    assert.equal(direct.repeatedTickPairs, 1);
    assert.equal(direct.arrivalIntervals, 1);
    assert.equal(direct.arrivalP95, 50);
    assert.equal(direct.queueP95, 7);
    assert.equal(direct.batched, 1);
    assert.equal(relay.arrivalP95, null);
    assert.equal(relay.queueP95, 1);
    assert.equal(direct.routeChange, null);
    assert.deepEqual(relay.routeChange, {from:'direct', to:'relay', frame:6, snapshots:1, arrivalGapMs:100});
});
test('route changes require a continuous guest log and adjacent receipts to measure a gap', () => {
    const last = '2,1,classic,guest,direct,9,4,250,3\n';
    const first = '3,1,classic,guest,relay,12,5,350.453,2';
    const change = row => analyzeOnline(frameLog, onlineHeader + last + row).at(-1).routeChange;
    assert.equal(change(first).arrivalGapMs, 100.453);
    assert.equal(change(first.replace('3,1,', '4,1,')), null);
    assert.equal(change(first.replace('3,1,', '3,2,')), null);
    assert.equal(change(first.replace('classic', 'survival')), null);
    assert.equal(change(first.replace(',5,', ',1,')), null);
    assert.equal(change(first.replace('350.453', '240')).arrivalGapMs, null);
    assert.deepEqual(change(first.replace(',5,', ',7,')),
        {from:'direct', to:'relay', frame:3, snapshots:3, arrivalGapMs:null});
});
test('online analysis separates sessions, render scales and missing frames', () => {
    const online = onlineHeader + [1,2,3,5].map(n =>
        n + ',' + (n === 1 ? 1 : 2) + ',classic,host,,1,0,,').join('\n');
    const details = ['scenario,frame,phase,calls,duration_ms', 'renderer_init,0,graphics_device,1,22',
        ...[1,2,3,5].map(n => (n <= 2 ? 'play_80' : 'play_60') + ',' + n + ',online_update,1,' + n)].join('\n');
    const groups = analyzeOnline(frameLog, online, details);
    assert.deepEqual(groups.map(r => r.onlineUpdateP95), [1,2,3,5]);
    assert.ok(groups.every(r => r.arrivalP95 === null && r.queueP95 === null && !r.adjacentPairs));
    assert.throws(() => analyzeOnline(frameLog, online.replace('5,2,classic', '7,2,classic')), /Unmatched/);
    assert.throws(() => analyzeOnline(frameLog, onlineHeader), /No online frames/);
});

const base = {seconds:-1,scene:'game',fps:60,scale:80,preferred:80060,automatic:'0',phase:'Lv1',target:'1872x864'};
test('clock check uses the midpoint of the fastest ADB sample',()=>{
    const ticks=[0n,340n,400n,440n,500n,620n];
    const epochs=[100,101,102];
    assert.deepEqual(sampleClock(()=>epochs.shift(),()=>ticks.shift()),{epoch:101,tick:420n,roundTrip:40n});
});
function series(n) {
    return Array.from({length:n+1},(_,i)=>({id:'19',ns:1000000000n+BigInt(i)*20000000n,poll:i*.02}));
}
test('19: transition into 60%/30 splits both complete windows and the tail',()=>{
    const events = timeline([
        '12-10 14:25:04.107 STAGE10 frame screen=8 world=1',
        '12-10 14:24:52.675 STAGE10 graphics settings scale=80 fps=60 preferred=80060 thermal=0',
        '12-10 14:40:35.137 STAGE10 graphics settings scale=60 fps=30 preferred=80060 thermal=3'
    ],Date.parse('2026-12-10T05:25:04.675Z')/1000);
    assert.equal(events[2].seconds,930.462);
    const rows = series(2000).map(r=>({...r,poll:r.poll+928}));
    const result = analyze(rows,events,970);
    assert.deepEqual(result.windows.map(w=>w.fps),[30,30,30]);
    assert.equal(result.tails[0].scale,80);
    assert(result.windows[0].start>930.462);
    assert(result.excluded.some(e=>e.reason==='transition'));
});
test('only continuous 10s count, retain long frame and count consecutive delays',()=>{
    const rows=series(510);
    for (const row of rows.slice(10)) {row.ns+=300000000n;row.poll+=.3;}
    const result=analyze(rows,[base],11);
    assert.equal(result.windows[0].max,320);
    assert.equal(result.windows[0].longest,1);
    assert.equal(result.windows[0].actualFps,48.5);
    assert.equal(result.tails.length,1);
});
test('scene, setting toggle, surface, session and reversed time never join',()=>{
    const rows=series(1200);
    for (const row of rows.slice(300)) row.id='new';
    rows[700].ns=rows[699].ns;
    rows[701].ns=rows[698].ns;
    const result=analyze(rows,[base,{seconds:8,scene:'menu'},{seconds:9,scene:'game'},
        {seconds:12,automatic:'1'},{seconds:17,session:2}],24);
    assert.equal(result.windows.length,0);
    for (const reason of ['duplicate','reverse','window-or-surface','non-game','transition']) {
        assert(result.excluded.some(e=>e.reason===reason));
    }
});
test('ring continuity uses overlap, not delay',()=>{
    const poll=(i,times)=>({id:1,poll:i,raw:times.map(t=>'1 '+t+' 1').join('\n')});
    const {rows,issues}=unpack([poll(1,[1,2]),poll(2,[2,3]),poll(3,[5,6])]);
    assert.deepEqual(rows.map(r=>r.ns),[1n,2n,3n,5n,6n]);
    assert.equal(issues.length,1);
    assert.equal(rows[3].gap,'no-overlap');
    assert.throws(()=>csv(['bad header']));
});
test('API 28 missing thermal status is not NONE',()=>{
    assert.deepEqual(thermal('temperature: 321\nUSB powered: true'),
        {battery:32.1,status:null,charging:true,level:null,ap:null,skin:null});
});
test('compare rejects incompatible settings and profiled capture',()=>{
    const run={meta:{complete:true,engine:'cpp',scenario:'spawn',config:{profiler:'off'}},
        ...analyze(series(600),[base],12)};
    assert.equal(compare(run,run).pairs[0].left.actualFps,50);
    assert.throws(()=>compare(run,{...run,windows:[{...run.windows[0],automatic:'1'}]}));
    assert.throws(()=>compare(run,{...run,windows:[{...run.windows[0],target:'1404x648'}]}));
    assert.throws(()=>compare(run,{...run,meta:{...run.meta,config:{profiler:'on'}}}));
});
test('stick location scales with game layout',()=>{
    const p=layout('canvas=2340x1080:306.5,144.0,1664.0,936.0 player=-104.8,-18.4,-52.7 safe=81.0,0.0,2259.0,1080.0');
    assert.deepEqual([p.cx,p.cy,p.radius],[347,846,65]);
});
if (process.env.GROWTH_DIR) test('original Dec 10 log and display CSV',()=>{
    const result=legacy(process.env.GROWTH_DIR);
    const after=result.windows.filter(w=>w.id==='19');
    assert.equal(after.length,2);
    assert(after.every(w=>w.start>930.462 && w.fps===30 && w.scale===60));
    assert(result.tails.some(w=>w.id==='19' && w.fps===60));
    assert(!result.windows.some(w=>w.start<930.462 && w.start+w.seconds>930.462));
});
