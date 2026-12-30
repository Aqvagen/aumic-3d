import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { pathToFileURL } from 'node:url';
import { rememberCorpse, corpseContents, takeCorpseLoot, projectCorpsePlacements, isDefeated } from '../src/core/corpse-loot.js';
import {settleCorpseNode} from '../src/world/corpse-scene.js';
const root=process.env.AUMIC_GAME_ROOT?pathToFileURL(process.env.AUMIC_GAME_ROOT+'/'):new URL('../',import.meta.url);
const THREE=await import(new URL('vendor/three/three.module.js',root));
const txt=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const combat=JSON.parse(readFileSync(new URL('assets/data/combat.json',root),'utf8'));
const arrival=JSON.parse(readFileSync(new URL('assets/data/world/arrival.json',root),'utf8'));
const raw=arrival.rooms.flatMap(x=>x.enemies||[]).find(x=>x.enemy==='guard');
const def=combat.enemies.guard;
const source=txt('../src/engine.js');
const begin=source.indexOf('function finishBattle(result) {'),end=source.indexOf('\n}',begin)+2;
assert.ok(begin>=0&&end>begin);
const world={},items={cf_vest:{combat:'cfvest'},medkit:{}};
test('exact finishBattle source victory preserves XP/credits and refunds, but enemy authored drop remains on body',()=>{
 const inv={cf_vest:0,medkit:0},xp=[],credits=[],renders=[],saves=[];
 const dead={id:raw.id,type:'guard',kind:'enemy',dead:true,name:'Guard',x:raw.x+.2,z:raw.z,facing:.66,drop:def.drop,xp:def.xp,credits:def.credits};
 const ctx={battle:{units:[dead,{...dead,id:'alive',dead:false}],loot(){throw Error('aggregate enemy drop must not run')},equipmentRefunds(){return [{id:'medkit',count:1}]}},
 battleResult:null,battleBusy:false,battleTimer:0,battleFlashTimer:0,battleFlashCells:[],battleEnemyStepHeroesBefore:null,battleCine:null,
 battleRoomId:'qa_existing_room',battleDying:new Map(),battleDefeated:new Set(),currentRoom:{id:'qa_existing_room'},State:{world,flags:{}},
 clearTimeout(){},writeBackHeroHp(){},persistArrivalCivilians(){},Save:{has:()=>true,auto(){saves.push(1)}},
 ITEMS:items,Items:{add(id,n){inv[id]+=n}},Progress:{xp(n){xp.push(n)},credits(n){credits.push(n)}},awardBattlePartyXp(b,n,cb){cb(n,'noa')},
 projectArrivalEnemies:()=>[raw],rememberCorpse,isDefeated,resolveKordaVictory(){},resolveWarehouseVictory(){},refreshBattle(){},Battle:{screen:{showResult(x,s){renders.push([x,s])}}},sfx(){}};
 runInNewContext(source.slice(begin,end)+'\nfinishBattle("victory");finishBattle("victory");',ctx);
 assert.deepEqual(inv,{cf_vest:0,medkit:1});assert.deepEqual(xp,[def.xp]);assert.deepEqual(credits,[def.credits]);
 assert.equal(renders.length,1);assert.equal(renders[0][1].corpseDrops,1);assert.equal(saves.length,1);
 assert.deepEqual(corpseContents(world,'qa_existing_room',raw.id,items),[{id:'cf_vest',count:1}]);
 assert.equal(isDefeated(world,'qa_existing_room','alive'),false);
 const saved=JSON.parse(JSON.stringify(world));assert.equal(projectCorpsePlacements(saved,'qa_existing_room',[raw])[0].x,dead.x);
 for(const row of takeCorpseLoot(saved,'qa_existing_room',raw.id,null,items))inv[row.id]+=row.count;
 assert.equal(inv.cf_vest,1);
 assert.deepEqual(takeCorpseLoot(JSON.parse(JSON.stringify(saved)),'qa_existing_room',raw.id,null,items),[]);
});
test('real Three node is the corpse interaction root and grounds exact static mesh without enemy tags or fake body',()=>{
 const node=new THREE.Group();node.userData={tag:'guard',isEnemy:true,npcId:'guard'};
 const mesh=new THREE.Mesh(new THREE.BoxGeometry(.4,1.6,.4));mesh.position.y=.8;node.add(mesh);
 const record={id:'guard',room:'room',name:'Guard',x:2,z:3,facing:0,groundY:0};
 assert.equal(settleCorpseNode(node,record,THREE),true);assert.equal(node.userData.tag,'corpse:guard');assert.equal(node.userData.isEnemy,false);
 assert.equal(node.userData.npcId,undefined);assert.equal(node.children[0],mesh);assert.equal(node.position.x,2);assert.equal(node.position.z,3);
 assert.ok(Math.abs(new THREE.Box3().setFromObject(node,true).min.y)<1e-6);
 const missing=new THREE.Group(),stub=new THREE.Mesh(new THREE.BoxGeometry(1,1,1));stub.name='enemy-stub';missing.add(stub);
 assert.equal(settleCorpseNode(missing,record,THREE),false);assert.equal(missing.visible,false);
});
test('restore samples exact held death animation, not standing idle, keeps same mesh',()=>{
 const node=new THREE.Group(),mesh=new THREE.Mesh(new THREE.BoxGeometry(.4,1.6,.4));node.add(mesh);
 const mixer=new THREE.AnimationMixer(mesh),clip=new THREE.AnimationClip('death',1,[new THREE.NumberKeyframeTrack('.rotation[z]',[0,1],[0,Math.PI/2])]);
 const a=mixer.clipAction(clip);node.userData.enemyModel={mixer,actions:{death:a},current:null};
 const record={id:'guard',room:'room',name:'Guard',x:2,z:3,facing:0,groundY:0,deathClip:'death'};
 assert.equal(settleCorpseNode(node,record,THREE),true);assert.ok(Math.abs(mesh.rotation.z-Math.PI/2)<1e-4);assert.equal(mixer.timeScale,0);
});
