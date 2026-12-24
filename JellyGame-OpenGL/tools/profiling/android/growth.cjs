'use strict';
const route = require('./scenarios/growth.json');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const swipe = promisify(execFile);

function layout(line) {
    const match = /canvas=(\d+)x(\d+):[\d.]+,[\d.]+,([\d.]+),([\d.]+).*player=([-\d.]+),[-\d.]+,([-\d.]+) safe=([\d.]+),([\d.]+),[\d.]+,([\d.]+)/.exec(line);
    if (!match) throw Error('Missing game layout');
    const [,width,height,w,h,x,z,left,top,safeHeight] = match.map(Number);
    return {width,height,x,z,cx:Math.round(left+w*.16),cy:Math.round(top+safeHeight-h*.25),radius:w*65/1664};
}

// Run at most one swipe at a time, without stopping the display sampler.
function controller(serial,pkg,shell,record) {
    let session, panel, position, points, busy = false, failure, ready = 0, tries;
    return (lines,seconds) => {
        if (failure) throw failure;
        if (busy || seconds < ready) return;
        const last = lines.findLastIndex(line=>line.includes('event SessionStarted '));
        if (last < 0) return;
        const events = lines.slice(last);
        const screen = events.findLast(line=>line.includes('frame screen='));
        if (!screen?.includes('frame screen=8 ') || events.some(line=>/GrowthStarted|GrowthFinished|FailureResult|SuccessResult/.test(line))) return;
        if (session !== lines[last]) {
            session = lines[last];
            panel = layout(screen);
            position = [panel.x,panel.z];
            points = [...route.points,...route.lastContact];
            tries = 0;
            ready = seconds+1.3;
            return;
        }
        if (!points.length) return;
        if (tries === 3 && points[0] === route.points[3] && !events.some(line=>/JellyAbsorbed value=15\b/.test(line))) {
            points.unshift(...route.thirdContact);
            tries++;
        }
        const point = points.shift();
        if (route.points.includes(point)) ++tries;
        if (route.thirdContact.includes(point) && events.some(line=>/JellyAbsorbed value=15\b/.test(line))) return;
        const dx = point[0]-position[0], dz = point[1]-position[1];
        const distance = Math.hypot(dx,dz);
        if (distance < .01) return;
        const {cx,cy,radius,width,height} = panel;
        const factor = radius / (Math.SQRT2*distance);
        const x = Math.round(cx+(-dx+dz)*factor), y = Math.round(cy-(dx+dz)*factor);
        const duration = Math.max(180,Math.min(2000,Math.round(100+distance/14*1000)));
        const focus = shell('dumpsys window | grep mCurrentFocus || true');
        if (!focus.includes(' '+pkg+'/') || Math.min(cx,cy,x,y)<0 || Math.max(cx,x)>=width || Math.max(cy,y)>=height) {
            throw Error('Unsafe input surface');
        }
        record({seconds,point,cx,cy,x,y,duration});
        busy = true;
        swipe(process.env.ADB || 'adb',['-s',serial,'shell','input','touchscreen','swipe',
            ...[cx,cy,x,y,duration].map(String)],{windowsHide:true,timeout:6000}).then(()=>{
            const line = shell('logcat -d --pid=$(pidof -s '+pkg+') -v brief SDL/APP:V "*:S" | grep "stick active=0" | tail -n 1');
            const measured = /player=([-\d.]+),[-\d.]+,([-\d.]+)/.exec(line);
            if (!measured) throw Error('No stick release position');
            position = [+measured[1]+1.7*dx/distance,+measured[2]+1.7*dz/distance];
            record({point,release:line});
            ready = seconds+duration/1000+.34;
        }).catch(error=>{failure=error;}).finally(()=>{busy=false;});
    };
}
module.exports = {layout,controller};
