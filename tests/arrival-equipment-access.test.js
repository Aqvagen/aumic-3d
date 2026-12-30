import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {loadModule} from '../src/world/loader.js';
import {PROPS} from '../src/data.js';
import {interactionAnchor} from '../src/world/npc-routines.js';
import arrival from '../assets/data/world/arrival.json' with {type:'json'};
import world from '../assets/data/lang/ru/world.json' with {type:'json'};
const room=arrival.rooms.find(r=>r.id==='loc_main');
const source=readFileSync(new URL('../src/engine/interaction.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
const i=source.indexOf('function interact(tag)');
const interact=source.slice(i,source.indexOf('\n}',i)+2);
await loadModule('arrival');

test('staff-only Arrival consoles respond consistently at either reachable distance without fake actions or save',()=>{
 for(const [tag,message,prompt] of [['library_5','prop.arrival_med_console.denied','prop.arrival_med_console.prompt'],['mycofarms_shelf_k2_1','prop.arrival_admin_console.denied','prop.arrival_admin_console.prompt']]){
  const def=room.objects.find(o=>o.id===tag),prop=PROPS[tag];
  assert.equal(def.interactive,true);assert.equal(prop.interactive,true);
  assert.ok(!prop.event&&!prop.dialogue&&!prop.item&&!prop.fact,tag+' is intentionally a staff prop, not a playable action');
  for(const d of [1.4,2.2]){
   const calls=[],state={player:{location:'loc_main',access:1},flags:{registered:true,f_arrival_mask_issued:true}},obj={visible:true,position:def.position,userData:{interactionAnchor:interactionAnchor(def)}};
   const ctx={tag,seatSession:null,State:state,PROPS,CHARACTERS:{},World:{interactives:{[tag]:obj}},deps:{player:{root:{position:{x:def.position.x+d,z:def.position.z}},act:name=>calls.push(['act',name]),gesture:name=>calls.push(['gesture',name])}},
    inReach:()=>true,stopMoving(){calls.push(['stop']);},localArrivalTalk:()=>true,faceObject(){calls.push(['face']);},triggerTransition:()=>null,isCheckTerminal:()=>false,toast:(key,kind)=>calls.push(['toast',key,kind]),t:k=>k,Audio:{play:n=>calls.push(['audio',n])},Save:{auto:()=>calls.push(['save'])}};
   const prior=JSON.stringify(state);runInNewContext(interact+'\ninteract(tag)',ctx);
   assert.deepEqual(calls.filter(x=>x[0]==='toast'),[['toast',message,'warn']],`${tag} at ${d}m must explain staff-only access`);
   assert.ok(!calls.some(c=>['act','gesture','save'].includes(c[0])),`${tag} at ${d}m must not fake a use or save`);
   assert.equal(JSON.stringify(state),prior);
  }
  assert.equal(def.prompt,prompt);assert.match(world[prompt],/Служебн/i);assert.ok(world[message]);
 }
});