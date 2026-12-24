'use strict';
const {report} = require('./capture.cjs');


function group(run) {
    const {meta} = run;
    if (!meta.complete || meta.config.profiler !== 'off' ||
        JSON.stringify(meta.settings) !== JSON.stringify(meta.endSettings)) {
        throw Error('Incomplete, profiled or changed device settings: '+meta.runId);
    }
    const groups = new Map();
    for (const w of run.windows) {
        if (w.perf || w.phase === 'growth-uncertain' || /Started$/.test(w.phase)) continue;
        if (meta.engine === 'cpp' && (w.automatic !== '0' || w.preferred !== w.scale*1000+w.fps)) continue;
        const target = w.target ?? meta.config.target;
        const phase = w.phase ?? meta.config.phase;
        if (!target || !phase) continue;
        if (meta.engine === 'cpp' && w.output) {
            const dimensions = w.output.split('x').map(Number);
            if (target.split('x').some((n,i)=>Math.abs(Number(n)-dimensions[i]*w.scale/100)>1)) continue;
        }
        const key = JSON.stringify([meta.scenario,phase,w.scale,w.fps,target]);
        if (!groups.has(key)) groups.set(key,[]);
        groups.get(key).push(w);
    }
    return groups;
}

function summarize(windows) {
    const total = k => windows.reduce((s,w)=>s+w[k],0);
    const range = k => {
        const values = windows.map(w=>w[k]).sort((a,b)=>a-b);
        const mid = Math.floor(values.length/2);
        return {min:values[0],median:(values[mid]+values[values.length-1-mid])/2,max:values.at(-1)};
    };
    return {count:windows.length,seconds:total('seconds'),actualFps:total('intervals')/total('seconds'),
        windowP95:range('p95'),windowP99:range('p99'),max:range('max').max,longest:range('longest').max};
}

function compare(left,right) {
    const a = group(left), b = group(right);
    const pairs = [];
    for (const [key,values] of a) {
        if (!b.has(key)) continue;
        const [scenario,phase,scale,fps,target] = JSON.parse(key);
        pairs.push({scenario,phase,scale,fps,target,left:summarize(values),right:summarize(b.get(key))});
    }
    if (!pairs.length) throw Error('No matching fixed-setting gameplay windows');
    const describe = run => ({id:run.meta.runId,engine:run.meta.engine,driver:run.meta.driver,
        device:run.meta.device,settings:run.meta.settings,hash:run.meta.hash,
        coverage:run.coverage,thermal:run.thermal});
    return {left:describe(left),right:describe(right),pairs};
}
if (require.main === module) {
    console.log(JSON.stringify(compare(report(process.argv[2]),report(process.argv[3])),null,2));
}
module.exports = {compare};
