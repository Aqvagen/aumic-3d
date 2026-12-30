import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const src=readFileSync(new URL('../src/engine/camera.js',import.meta.url),'utf8').replace(/\r\n/g,'\n');
const fn=n=>{const a=src.indexOf('function '+n+'('),b=src.indexOf('\n}',a);assert.ok(a>=0&&b>a);return src.slice(a,b+2);};
function harness(){
 const events=[];let restores=0,finish=0;
 const ctx={crit:null,CRIT_STAGES:['enter','flight','impact','return'],critCfg:{enterMs:10,flightMs:10,impactMs:10,returnMs:10},clamp:(v,a,b)=>Math.min(b,Math.max(a,v)),critRestore(){restores++;ctx.crit=null;}};
 function makeShot(onPhase=()=>{}){
  return {elapsed:0,stageStartDone:{},stageEndDone:{},onPhase(p,v){events.push([p,v]);onPhase(p,v);},onFinish(){finish++;}};
 }
 const funcs=['critPhaseSpan','critPhaseAt','critPhaseProgress','critCallPhase','critEmitStageEvents','critFinish','skipCritShot','cancelCritShot','updateCrit'];
 runInNewContext(funcs.map(fn).join('\n'),ctx);
 return {ctx,events,makeShot,restores:()=>restores,finish:()=>finish};
}
test('normal skip emits each boundary once and restores once before action completion',()=>{
 const h=harness();h.ctx.crit=h.makeShot();
 h.ctx.skipCritShot();h.ctx.skipCritShot();h.ctx.cancelCritShot();
 assert.deepEqual(h.events,[['enter',0],['enter',1],['flight',0],['flight',1],['impact',0],['impact',1],['return',0],['return',1]]);
 assert.equal(h.restores(),1);assert.equal(h.finish(),1);assert.equal(h.ctx.crit,null);
});
test('actual camera update aborts immediately when impact boundary synchronously cancels shot',()=>{
 const h=harness();h.ctx.crit=h.makeShot((p,v)=>{if(p==='impact'&&v===0)h.ctx.cancelCritShot();});
 h.ctx.updateCrit(.021);
 assert.equal(h.ctx.crit,null);assert.equal(h.restores(),1);assert.equal(h.finish(),0);
 assert.deepEqual(h.events.at(-1),['impact',0]);
});
test('skip cancellation during impact restores immediately and prevents stale return/finish',()=>{
 const h=harness();h.ctx.crit=h.makeShot((p,v)=>{if(p==='impact'&&v===0)h.ctx.cancelCritShot();});
 h.ctx.skipCritShot();
 assert.equal(h.ctx.crit,null);assert.equal(h.restores(),1);assert.equal(h.finish(),0);
 assert.deepEqual(h.events.at(-1),['impact',0]);
});
test('replacement from callback is not advanced, restored or finalized by stale shot',()=>{
 const h=harness(),replacement=h.makeShot();
 h.ctx.crit=h.makeShot((p,v)=>{if(p==='impact'&&v===0){h.ctx.cancelCritShot();h.ctx.crit=replacement;}});
 h.ctx.skipCritShot();assert.equal(h.ctx.crit,replacement);assert.equal(h.restores(),1);assert.equal(h.finish(),0);assert.deepEqual(replacement.stageStartDone,{});
 h.ctx.cancelCritShot();assert.equal(h.restores(),2);
});
test('interior progress callback can cancel without stale frame write',()=>{
 const h=harness();h.ctx.crit=h.makeShot((p,v)=>{if(p==='enter'&&v>0&&v<1)h.ctx.cancelCritShot();});
 h.ctx.updateCrit(.005);
 assert.equal(h.ctx.crit,null);assert.equal(h.restores(),1);assert.equal(h.finish(),0);
 assert.deepEqual(h.events,[['enter',0],['enter',.5]]);
});
