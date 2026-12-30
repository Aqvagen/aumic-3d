import test from 'node:test';
import assert from 'node:assert/strict';
import combat from '../assets/data/combat.json' with {type:'json'};
import { isPeaceAreaConsumable,selectPeaceArea,previewPeaceArea } from '../src/core/peace-area-action.js';
const grid={x0:0,z0:0,w:5,h:5,cell:1,blocked:new Uint8Array(25)};
const opts={grid,hero:{x:.5,z:.5},point:{x:2.2,z:2.1},range:5,radius:1.5,candidates:[{kind:'enemy',id:'a',x:2.5,z:2.5}]};
test('only existing seven area consumables are eligible in peace; other pickCell abilities remain blocked',()=>{
  assert.deepEqual(Object.keys(combat.abilities).filter(id=>isPeaceAreaConsumable(id,combat)).sort(),
    ['grenade_acid','grenade_emp','grenade_flash','grenade_frag','grenade_paralytic','grenade_smoke','grenade_thermal']);
  assert.equal(isPeaceAreaConsumable('shove',combat),false);
  assert.equal(isPeaceAreaConsumable('grenade_thermal',{abilities:{grenade_thermal:{target:'self',effect:{pickCell:true,requiresItem:'grenade_thermal'}}}}),false);
});
test('cell selection rejects blocked, out-of-grid, out-of-range, empty or dead-only targets without state mutation',()=>{
  const pick=(partial)=>selectPeaceArea({...opts,...partial});
  assert.equal(pick({point:{x:6,z:6}}).error,'bad-target');
  const blocked=new Uint8Array(25);blocked[12]=1;
  assert.equal(pick({grid:{...grid,blocked}}).error,'bad-target');
  assert.equal(pick({range:1}).error,'range');
  assert.equal(pick({candidates:[]}).error,'no-target');
  assert.equal(pick({candidates:[{...opts.candidates[0],dead:true}]}).error,'no-target');
  assert.equal(pick({point:null}).error,'bad-target');
  const result=pick({});
  assert.deepEqual(result,{ok:true,centre:{x:2.5,z:2.5},target:opts.candidates[0]});
  assert.deepEqual(opts.hero,{x:.5,z:.5});assert.equal(grid.blocked[12],0);
});

import { createBattle } from '../src/combat/core.js';
const hero={id:'noa',name:'noa',attrs:{body:2,reflex:2,tech:2,perception:2,charisma:2,will:2},
 hp:40,maxHp:40,weapons:{handR:'pulserifle'},abilities:['grenade_frag','grenade_smoke','grenade_thermal'],
 items:{grenade_frag:1,grenade_smoke:1,grenade_thermal:1},x:-2.5,z:-2.5,initiative:0};
const create=(openingArea,extra={})=>createBattle({combat,rect:{x:0,z:0,w:10,d:10},party:[hero],
 enemies:[{id:'test-enemy',enemy:'guard',x:.5,z:-.5,overrides:{initiative:20}}],
 rng:()=>.5,openingArea,...extra});
const action={actorId:'noa',abilityId:'grenade_frag',destination:{x:.5,z:-.5},availableAp:10};
test('opening area effect is resolved before initiative and actual price is charged on first legitimate turn',()=>{
 const normal=create(), b=create(action);
 assert.equal(normal.current().id,'test-enemy');assert.equal(b.current().id,normal.current().id);
 assert.deepEqual(b.queue,normal.queue);
 assert.ok(b.openingAreaResult?.ok);assert.equal(b.openingAreaResult.consumableSpent,true);
 assert.ok(b.unit('test-enemy').hp<normal.unit('test-enemy').hp);
 assert.equal(b.openingAreaResult.spent,combat.abilities.grenade_frag.ap);
 assert.equal(b.useAbility('noa','grenade_frag','noa',{destination:action.destination}).error,'not-turn');
 const hpAfter=b.unit('test-enemy').hp;
 b.nextTurn();normal.nextTurn();
 assert.equal(b.current().id,'noa');assert.equal(b.unit('noa').ap,normal.unit('noa').ap-b.openingAreaResult.spent);
 assert.equal(b.unit('test-enemy').hp,hpAfter);
});
test('opening existing persistent effect resolves once; invalid/unknown/no-op actions cannot apply costs or effects',()=>{
 const normal=create();
 for(const invalid of [{...action,availableAp:0},{...action,destination:{x:4.5,z:4.5}},
   {...action,abilityId:'shove'},{...action,actorId:'test-enemy'}]){
   const b=create(invalid);assert.equal(b.openingAreaResult?.ok,false);
   assert.equal(b.unit('test-enemy').hp,normal.unit('test-enemy').hp);
   assert.equal(b.unit('noa').apDebt??0,0);
   assert.equal(b.hazardCells().length,0);assert.equal(b.smokeCells().length,0);
 }
 const b=create({...action,abilityId:'grenade_smoke'});
 assert.ok(b.openingAreaResult.ok);assert.ok(b.smokeCells().length>0);
 assert.equal(b.openingAreaResult.consumableSpent,true);
});

import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const engineSource=readFileSync(new URL('../src/engine.js',import.meta.url),'utf8').replace(/\r\n/g,'\n');
function extract(name){
 const start=engineSource.indexOf('function '+name+'('),end=engineSource.indexOf('\n}',start);
 assert.ok(start>=0&&end>start,name);return engineSource.slice(start,end+2);
}
test('actual peaceful slot, click, cancellation and commit path: no extra inventory or AP spend',async t=>{
 if(!globalThis.window){globalThis.window={};t.after(()=>{delete globalThis.window});}
 const {Items,State}=await import('../src/core.js');
 const savedInv=State.inv;
 t.after(()=>{State.inv=savedInv});
 State.inv={grenade_frag:2};
 const events=[],errors=[],spends=[],ctx={
  battle:null,battleSelected:null,peaceAreaGrid:null,currentRoom:{id:'room'},
  UI:{isModal:()=>false},player:{ready:true},hero,
  COMBAT_DATA:combat, COMBAT_RULES:combat.rules,World:{colliders:[]},
  isPeaceAreaConsumable,selectPeaceArea,peaceHeroUnit:()=>hero,
  peaceSlotsFor:()=>[{kind:'ability',id:'grenade_frag',picksCell:true,selected:ctx.battleSelected?.id==='grenade_frag'}],
  peaceSlotReason:()=>null,denyPeaceTarget:()=>errors.push('deny'),reportBattleError:e=>errors.push(e),
  battleRectOf:()=>({x:0,z:0,w:5,d:5}),battleGridOf:()=>grid,
  clearPeaceAreaTargeting:null,stopMoving(){},refreshPeacePanel(){},refreshBattle(){},updatePeaceAreaTargeting(){},
  battleView:{clearPeaceTargeting(){},grenadeFx(...args){events.push(['fx',...args])}},
  bcNum:(v,d)=>Number.isFinite(v)?v:d,peaceAreaContext:()=>({...opts,hero:{...opts.hero,id:'noa'},slot:{id:'grenade_frag'},def:combat.abilities.grenade_frag}),
  arrivalHudPending:()=>false,State:{flags:{}},peaceAreaPoint:()=>ctx.point,peaceAreaCandidates:()=>opts.candidates,
  Items:{count:Items.count,remove(...args){spends.push(args);return Items.remove(...args)}},peaceAp:8,peaceApStamp:0,performance:{now:()=>25},
  peaceOpeningCommitted:new WeakSet(),heroClip(...args){events.push(['clip',...args])},syncBattleItems(){events.push(['sync'])},
  startBattleAfterPeaceHit:(target,entry,notice,action)=>{events.push(['start',action]);return true;},
  point:{x:2.2,z:2.1},selectedAbilityTarget:()=>null,peaceTargetAtPointer:()=>null,
  t:()=>'',sfx(){},toast(){}
 };
 runInNewContext(['clearPeaceAreaTargeting','usePeaceSlot','cancelBattleSelection','confirmPeaceArea','peaceClick','commitPeaceOpeningArea'].map(extract).join('\n'),ctx);
 ctx.usePeaceSlot(0);assert.equal(ctx.battleSelected.cell,true);assert.equal(ctx.peaceAp,8);assert.equal(spends.length,0);
 assert.equal(ctx.cancelBattleSelection(),true);assert.equal(ctx.battleSelected,null);assert.equal(ctx.peaceAreaGrid,null);
 assert.equal(ctx.peaceClick(10,10),false);assert.equal(events.length,0);
 ctx.usePeaceSlot(0);ctx.point={x:100,z:100};assert.equal(ctx.peaceClick(10,10),true);assert.equal(errors.length,1);assert.equal(events.length,0);assert.equal(spends.length,0);
 ctx.point={x:2.2,z:2.1};assert.equal(ctx.peaceClick(10,10),true);assert.equal(ctx.battleSelected,null);assert.equal(events.length,1);
 const action=events[0][1],result={ok:true,spent:2,consumableSpent:true};
 assert.equal(ctx.peaceAp,8);assert.equal(spends.length,0);
 assert.equal(ctx.commitPeaceOpeningArea(action,{ok:false}),false);
 assert.equal(Items.count('grenade_frag'),2);assert.equal(ctx.peaceAp,8);
 assert.equal(ctx.commitPeaceOpeningArea(action,result),true);
 assert.equal(ctx.commitPeaceOpeningArea(action,result),false);
 assert.equal(Items.count('grenade_frag'),1);
 assert.equal(ctx.peaceAp,6);assert.deepEqual(spends,[['grenade_frag',1]]);assert.equal(events.filter(e=>e[0]==='fx').length,1);
});

test('cursor preview is a single local shape, independent of NPC positions; commit still rejects no target',()=>{
 const point={x:.1,z:.1};
 const noActors={...opts,point,get candidates(){throw Error('hover must not enumerate NPCs')}};
 const p=previewPeaceArea(noActors);
 assert.equal(p.ok,true);assert.deepEqual(p.cell,{i:0,j:0});
 assert.deepEqual(p.areaCells,[{i:0,j:0},{i:1,j:0},{i:0,j:1},{i:1,j:1}]);
 assert.equal(selectPeaceArea({...opts,point,candidates:[]}).error,'no-target');
 assert.equal(previewPeaceArea({...opts,point:{x:6,z:6}}).error,'bad-target');
 assert.equal(previewPeaceArea({...opts,range:1}).error,'range');
});
test('actual engine hover draws only the current cursor cell and area; invalid hover clears without cancel or scanning NPCs',()=>{
 const shown=[],clears=[],selection={kind:'ability',id:'grenade_frag',cell:true};
 const ctx={battleSelected:selection,peaceAreaAt:0,performance:{now:()=>100},
  bcNum:(v,d)=>Number.isFinite(v)?v:d,BC:{forecastMs:50},
  peaceAreaContext:()=>({...opts,get candidates(){throw Error('hover candidate scan')}}),
  peacePanelWanted:()=>true,clearPeaceAreaTargeting(){throw Error('valid selection should survive invalid hover')},
  peaceAreaPoint:(x,z)=>({x,z}),previewPeaceArea,
  currentRoom:{id:'fixture'},battleRectOf:()=>({x:2.5,z:2.5,w:5,d:5}),
  player:{root:{position:{y:1}}},battleView:{setPeaceTargeting:data=>shown.push(JSON.parse(JSON.stringify(data))),clearPeaceTargeting:()=>clears.push(true)}};
 // Context itself contains no candidate data; this assertion catches any new
 // enumeration before reaching the geometry helper.
 ctx.peaceAreaContext=()=>({grid,hero:opts.hero,range:5,radius:1.5});
 ctx.peaceAreaCandidates=()=>{throw Error('hover must never scan NPCs')};
 runInNewContext(extract('updatePeaceAreaTargeting'),ctx);
 ctx.updatePeaceAreaTargeting(.1,.1,true);
 assert.deepEqual(shown[0].validCells,[{i:0,j:0}]);assert.equal(shown[0].areaCells.length,4);
 ctx.updatePeaceAreaTargeting(2.2,2.1,true);
 assert.deepEqual(shown[1].validCells,[{i:2,j:2}]);assert.equal(shown[1].areaCells.length,9);
 ctx.updatePeaceAreaTargeting(10,10,true);assert.equal(clears.length,1);assert.equal(shown.length,2);
 ctx.updatePeaceAreaTargeting(null,null,true);assert.equal(clears.length,2);
 assert.equal(ctx.battleSelected,selection);
});
