import test from 'node:test';
import assert from 'node:assert/strict';
import { createMapTravelFrameGate } from '../src/engine/map-travel-frame.js';

function fixture(){
 const doc=new EventTarget(),win=new EventTarget(),timers=new Map();doc.hidden=false;let seq=0;
 const gate=createMapTravelFrameGate({doc,win,delay:fn=>{const id=++seq;timers.set(id,fn);return id;},clear:id=>timers.delete(id)});
 return {doc,win,timers,gate};
}
test('only first actual destination submission settles pending frame, wrong rooms and old submissions ignored',async()=>{
 const {gate,timers}=fixture();assert.equal(gate.submit('arrival'),false);
 const ready=gate.wait('medbay');let settled=false;ready.then(()=>settled=true);
 assert.equal(gate.pending,true);assert.equal(await gate.wait('other'),'busy');
 assert.equal(gate.submit('arrival'),false);await Promise.resolve();assert.equal(settled,false);
 assert.equal(gate.submit('medbay'),true);assert.equal(await ready,'rendered');
 assert.equal(gate.pending,false);assert.equal(timers.size,0);assert.equal(gate.submit('medbay'),false);
 const next=gate.wait('arrival');assert.equal(gate.submit('medbay'),false);
 assert.equal(gate.submit('arrival'),true);assert.equal(await next,'rendered');
});
test('frame timeout, hidden tab, page teardown and explicit cancel all release one-shot resources without claiming render',async()=>{
 const {gate,doc,win,timers}=fixture();
 const timeout=gate.wait('medbay');[...timers.values()][0]();assert.equal(await timeout,'timeout');assert.equal(timers.size,0);
 const hidden=gate.wait('medbay');doc.hidden=true;doc.dispatchEvent(new Event('visibilitychange'));
 assert.equal(await hidden,'hidden');assert.equal(timers.size,0);assert.equal(await gate.wait('medbay'),'hidden');
 doc.hidden=false;const leaving=gate.wait('medbay');win.dispatchEvent(new Event('pagehide'));
 assert.equal(await leaving,'pagehide');assert.equal(timers.size,0);
 const cancelled=gate.wait('medbay');assert.equal(gate.cancel(),true);assert.equal(await cancelled,'cancelled');
 assert.equal(gate.pending,false);assert.equal(timers.size,0);assert.equal(gate.cancel(),false);
});
