import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createBattle } from '../src/combat/core.js';
import { isCivilian } from '../src/combat/relations.js';

const source=readFileSync(new URL('../src/engine.js',import.meta.url),'utf8');
const data=JSON.parse(readFileSync(new URL('../assets/data/combat.json',import.meta.url),'utf8'));
const hero={id:'noa',hp:1,maxHp:5,initiative:0,x:.5,z:.5,attrs:{body:2,reflex:3},weapons:{handR:'cfsting'},armor:'cfvest'};
const battle=()=>createBattle({rect:{x:0,z:0,w:10,d:10},party:[hero],enemies:[{id:'renn1',enemy:'renn',x:5.5,z:.5}],combat:data,rng:()=>.999});
function engineFunction(name){
 const start=source.indexOf('function '+name+'(');
 assert.ok(start>=0,name);
 const end=source.indexOf('\n}',start);
 assert.ok(end>start,name);
 return source.slice(start,end+2);
}
const funcs=['persistArrivalCivilians','finishImmediateDefeat','finishBattle','scheduleEnemyStep','enemyStep','startBattleCritCine','syncBattleCineState'];
function harness({canLoad=true}={}){
 const shown=[],queued=[],cleared=[],reactions=[],writeBack=[],cancelled=[];
 let id=0;
 const ctx={
  battle:battle(),battleResult:null,battleBusy:false,battleCine:null,battleTimer:0,
  isCivilian,battleRoomId:'loc_arena_ares',State:{world:{}},
  battleFlashTimer:99,battleFlashCells:[1],battleEnemyStepHeroesBefore:null,enemyAttackCrit:false,
  setTimeout(cb){queued.push(cb);return ++id;},clearTimeout(n){cleared.push(n);},
  battleCineActive(){return !!ctx.battleCine?.active;},
  BC:{enemyStepMs:400},bcNum:(v,d)=>v??d,COMBAT_DATA:data,
  Battle:{screen:{showResult(kind,summary){shown.push({kind,summary});}}},
  Save:{has:()=>canLoad},params:{critCam:true},
  battleView:{enemyRate:()=>1,syncNodes(){},endCritFx(){cancelled.push('fx');},
   startCritFx(){throw Error('lethal shot should not start a cinematic');}},
  heroStatesOf:()=>({noa:{hp:ctx.battle.unit('noa').hp}}),
  heroReactions:(before)=>reactions.push(before),
  refreshBattle(){},writeBackHeroHp:force=>writeBack.push(force),sfx(){},
  setCritCineUi(on){cancelled.push(on);},controls:{enabled:false},
  camApi:{cancelCritShot(){cancelled.push('camera');}},
 };
 runInNewContext(funcs.map(engineFunction).join('\n'),ctx);
 ctx.enemyAct=unit=>{
   const shot=ctx.battle.attack(unit.id,'noa');
   assert.equal(shot.ok,true);
   assert.equal(shot.crit,true);
   assert.equal(ctx.startBattleCritCine({}),false);
   return true;
 };
 return {ctx,shown,queued,cleared,reactions,writeBack,cancelled};
}

test('engine enemy step ends defeat in the lethal action, not another timer',()=>{
 const {ctx,shown,queued,reactions,writeBack}=harness();
 ctx.scheduleEnemyStep();
 assert.equal(queued.length,1);
 queued[0]();
 assert.equal(ctx.battle.status(),'defeat');
 assert.equal(ctx.battleResult,'defeat');
 assert.equal(shown.length,1);
 assert.equal(shown[0].kind,'defeat');
 assert.equal(shown[0].summary.canLoad,true);
 assert.equal(shown[0].summary.xp,0);
 assert.equal(queued.length,1);
 assert.equal(reactions.length,1);
 assert.deepEqual(writeBack,[true]);
 assert.equal(ctx.battleTimer,0);
 assert.equal(ctx.battleFlashTimer,0);
 ctx.enemyStep();ctx.scheduleEnemyStep();queued[0]();
 assert.equal(queued.length,1);
 assert.equal(shown.length,1,'only one result menu');
});

test('engine discards enemy step callback from a previous battle after restart',()=>{
 const {ctx,shown,queued}=harness({canLoad:false});
 ctx.scheduleEnemyStep();
 const old=ctx.battle;
 ctx.battle=battle();
 queued[0]();
 assert.equal(ctx.battle.unit('noa').hp,1);
 assert.notEqual(old,ctx.battle);
 assert.equal(shown.length,0);
 ctx.scheduleEnemyStep();
 queued[1]();
 assert.equal(shown.length,1);
 assert.equal(shown[0].summary.canLoad,false,'no save means existing load choice stays disabled');
});

test('pending critical cinematic is cancelled immediately on terminal defeat',()=>{
 const {ctx,shown,queued,cancelled}=harness();
 const cine={active:true,finalized:false,camStarted:true,controlsWasEnabled:true};
 ctx.battleCine=cine;
 assert.equal(ctx.battle.attack('renn1','noa').ok,true);
 ctx.syncBattleCineState();
 assert.equal(shown.length,1);
 assert.equal(ctx.battleCine,null);
 assert.equal(cine.finalized,true);
 assert.equal(cine.active,false);
 assert.equal(ctx.controls.enabled,true);
 assert.deepEqual(cancelled,['camera','fx',false]);
 assert.equal(queued.length,0);
 ctx.syncBattleCineState();
 assert.equal(shown.length,1);
});
