
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createBattle} from '../src/combat/core.js';
const combat=JSON.parse(readFileSync(new URL('../assets/data/combat.json',import.meta.url),'utf8'));
test('actual fatal hit emits no living hurt bark for dead victim',()=>{
 const q=[],b=createBattle({rect:{x:0,z:0,w:20,d:20},party:[{id:'noa',name:'noa',cls:'marksman',attrs:{body:2,reflex:3,tech:2,perception:2,charisma:2,will:2},hp:40,maxHp:40,weapons:{handL:null,handR:'pulserifle'},armor:'cfvest',initiative:10,x:.5,z:.5}],enemies:[{id:'drone1',enemy:'drone',x:5.5,z:.5,overrides:{hp:4}}],combat,rng:()=>q.shift()??.5});
 q.push(.975,.92,.92);assert.equal(b.attack('noa','drone1').ok,true);assert.equal(b.unit('drone1').dead,true);
 const lines=b.log().filter(e=>e.text.startsWith('bark:')).map(e=>e.text);
 assert.ok(lines.includes('bark: noa kill'));assert.ok(!lines.includes('bark: drone1 hurt'));
});
test('actual deferred commit policy rejects lower/equal priority, cooldown and replaces restored equivalent row',()=>{
 const source=readFileSync(new URL('../src/combat/core.js',import.meta.url),'utf8');
 const start=source.indexOf('  function commitBark(unitId, priority, entry) {');
 const stop=source.indexOf('  function flushBarks()',start);
 assert.ok(start>=0&&stop>start);
 const body=source.slice(start,stop);
 const barkState=new Map(),logEntries=[],barksData={cooldownRounds:2},num=(x,fallback=0)=>Number.isFinite(x)?x:fallback;
 const commit=new Function('barkState','logEntries','barksData','num',body+';return commitBark')(barkState,logEntries,barksData,num);
 const e=(round,text)=>({round,text:'bark: npc '+text});
 commit('npc',5,e(1,'low'));commit('npc',1,e(1,'hurt'));commit('npc',5,e(1,'low'));
 assert.deepEqual(logEntries,[e(1,'low')]);
 // Saved barkState entry is cloned apart from the restored log array.
 barkState.get('npc').entry=structuredClone(logEntries[0]);
 commit('npc',8,e(1,'allyDown'));assert.deepEqual(logEntries,[e(1,'allyDown')]);
 commit('npc',8,e(2,'allyDown'));assert.equal(logEntries.length,1);
 commit('npc',1,e(3,'hurt'));assert.deepEqual(logEntries,[e(1,'allyDown'),e(3,'hurt')]);
});
