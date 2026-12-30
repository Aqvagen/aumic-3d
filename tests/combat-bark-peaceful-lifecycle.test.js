import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const source=readFileSync(new URL('../src/engine.js',import.meta.url),'utf8');
function fn(name){
 const begin=source.indexOf('function '+name+'('),end=source.indexOf('\n}',begin);
 assert.ok(begin>=0&&end>begin,name);
 return source.slice(begin,end+2);
}
test('COM-BARK: engine battle exit releases peaceful ambient caption gate; ordinary dialogue still suppresses then reopens it',()=>{
 const appended=[],calls=[];
 const position={x:0,y:0,z:0,project(){this.y=0;return this;}};
 const nodes=()=>({node:{getWorldPosition(p){p.x=p.y=p.z=0}},text:'arrival.ambient.fresh'});
 const ctx={
  battle:null,battleTimer:0,battleFlashTimer:0,battleCine:null,battleView:{stop(){},resetHeroes(){}},
  Battle:{screen:{setForecast(){},close(){calls.push('combat closed')}}},
  battleDefeated:new Set(),battleEnemyPrev:new Map(),battleHeroFace:new Map(),battleEnemyTarget:new Map(),battleAIUses:new Map(),battleDying:new Map(),
  dropEnemyColliders(){},clearTimeout(){},setCritCineUi(){},intApi:{cancelSeatSession(){}},stopMoving(){},refreshPeacePanel(){calls.push('peace refreshed')},
  worldFrozen:false,pendingArrival:false,State:{dialogue:null,world:{}},UI:{isBlocked:()=>false},
  World:{ambientCaption:nodes,interactives:{}},ambientLabel:null,ambientText:null,ambientPos:position,camera:{},scene:{},currentRoom:{id:'loc_main'},
  document:{createElement:()=>({hidden:false,style:{},setAttribute(){}}),body:{appendChild:n=>appended.push(n)}},
  placeAmbientCaption:()=>true,t:s=>s,innerWidth:1152,innerHeight:768,
 };
 runInNewContext(fn('exitBattle')+'\n'+fn('updateAmbientCaption'),ctx);
 ctx.updateAmbientCaption();assert.equal(appended.length,1);assert.equal(ctx.ambientLabel.hidden,false);
 ctx.battle={units:[]};ctx.battleResult='defeat';ctx.battleBusy=true;ctx.updateAmbientCaption();assert.equal(ctx.ambientLabel.hidden,true);
 // Execute production cleanup function, not a synthetic game outcome or a fabricated browser receipt.
 ctx.exitBattle({capture:false});assert.equal(ctx.battle,null);assert.equal(ctx.battleResult,null);assert.equal(ctx.battleBusy,false);
 assert.deepEqual(calls,['combat closed','peace refreshed']);
 ctx.updateAmbientCaption();assert.equal(ctx.ambientLabel.hidden,false);assert.equal(ctx.ambientLabel.textContent,'arrival.ambient.fresh');assert.equal(appended.length,1);
 ctx.State.dialogue={id:'normal-dialogue'};ctx.updateAmbientCaption();assert.equal(ctx.ambientLabel.hidden,true);
 ctx.State.dialogue=null;ctx.updateAmbientCaption();assert.equal(ctx.ambientLabel.hidden,false);assert.equal(appended.length,1);
});
