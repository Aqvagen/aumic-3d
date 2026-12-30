import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {QA_ANCIENTS_LOOK,QA_ANCIENTS_MODEL_URL,QA_SHARED_CLIPS,qaAncientsLookId,qaAncientsDefinition,qaAncientsKeepsLocalPose} from '../src/world/qa-ancients-look.js';
import {header,profile} from '../tools/rig-structure-audit.mjs';
const {compareCharacterRigs,sharedHumanoidPoseMode}=await import('../src/world/player.js');
const {CHARACTERS,LOOKS}=await import('../src/data.js');
const route={search:'?play=1&demo=1&dev=1&room=loc_main&qaLook=ancients',hostname:'127.0.0.1',dev:true,demo:true,demoRoom:'loc_main',characterId:'noa'};
test('exact local isolated arrival developer route opts in, all ordinary routes are excluded',()=>{
 assert.equal(qaAncientsLookId(route),QA_ANCIENTS_LOOK);
 for(const patch of [
  {hostname:'example.com'},{dev:false},{demo:false},{demoRoom:'loc_arena_ares'},{characterId:'uni7'},
  {search:'?play=1&room=loc_main&qaLook=ancients'},
  {search:'?demo=1&dev=1&room=loc_main'},
  {search:'?demo=1&dev=1&room=loc_arena_ares&qaLook=ancients'},
  {search:'?demo=1&dev=0&room=loc_main&qaLook=ancients'},
  {search:'?demo=1&dev=1&room=loc_main&qaLook=other'}
 ])assert.equal(qaAncientsLookId({...route,...patch}),null,JSON.stringify(patch));
});
test('appearance overlay preserves canonical Noah and existing clip mapping, no new public NPC or Look',()=>{
 const base=CHARACTERS.noa,before=JSON.stringify(base);
 const next=qaAncientsDefinition(base,QA_ANCIENTS_LOOK);
 assert.equal(next.model.url,QA_ANCIENTS_MODEL_URL);
 assert.equal(next.model.height,1.8);
 assert.equal(next.clipLibrary,QA_SHARED_CLIPS);
 assert.equal(next.peacefulAnimations,true);
 assert.equal(next.anims,base.anims);
 for(const key of Object.keys(base))if(!['model','clipLibrary','peacefulAnimations'].includes(key))assert.equal(next[key],base[key]);
 assert.equal(JSON.stringify(base),before);
 assert.notEqual(base.model.url,QA_ANCIENTS_MODEL_URL);
 assert.equal(Object.hasOwn(CHARACTERS,'ancients'),false);
 assert.equal(Object.hasOwn(LOOKS,'ancients'),false);
 assert.equal(Object.hasOwn(LOOKS,QA_ANCIENTS_LOOK),false);
 assert.equal(qaAncientsDefinition({id:'uni7'},QA_ANCIENTS_LOOK),null);
 assert.equal(qaAncientsDefinition(base,'fractal'),null);
});
test('exact owner-approved runtime rig is geometry-fitted 41-joint shared-library compatible, not the preview GLB',()=>{
 const f=QA_ANCIENTS_MODEL_URL,d=header(f),s=profile(header(QA_SHARED_CLIPS)),t=profile(d);
 assert.equal(statSync(f).size,20210732);
 assert.equal(createHash('sha256').update(readFileSync(f)).digest('hex'),'3bd7c86481426892ecf954be74ed575d5abdfc16927b6341818867b28557608b');
 assert.equal(d.skins[0].joints.length,41);assert.equal(d.animations?.length||0,0);
 assert.deepEqual(compareCharacterRigs(s,t),{compatible:true,errors:[]});
 for(const k of ['idle','walk','run','talkStand','talkFemale']){
  assert.equal(qaAncientsKeepsLocalPose(f,k),true);
  assert.equal(sharedHumanoidPoseMode(f,QA_SHARED_CLIPS,k,s,t),null);
  assert.equal(qaAncientsKeepsLocalPose(CHARACTERS.noa.model.url,k),false);
 }
 assert.equal(qaAncientsKeepsLocalPose(f,'typing'),false);
 assert.equal(qaAncientsKeepsLocalPose(f,'sit'),false);
});
test('existing engine appearance lifecycle consults the isolated gate and never writes a persistent selection',()=>{
 const engine=readFileSync(new URL('../src/engine.js',import.meta.url),'utf8');
 assert.match(engine,/const qaLook = qaAncientsLookId\(\{search:location\.search,hostname:location\.hostname,dev:DEV,/);
 assert.match(engine,/demo:Save\.isDemo\?\.\(\),demoRoom:Save\.demoRoom\?\.\(\),characterId:player\.def\?\.id\}/);
 assert.match(engine,/const qaLook = qaAncientsDefinition\(base,lookId\)/);
 assert.match(engine,/player\.setLook\(heroLookDef\(look\), look\)/);
});

test('Noah late ready uses his current body slot after a member switch, never a pending look from another actor',async()=>{
 const {ITEMS}=await import('../src/data.js');
 const {runInNewContext}=await import('node:vm');
 const engine=readFileSync(new URL('../src/engine.js',import.meta.url),'utf8');
 const part=(start,end)=>engine.slice(engine.indexOf(start),engine.indexOf(end,engine.indexOf(start)));
 const controller=id=>({ready:true,lookId:null,def:CHARACTERS[id],changes:0,
   setLook(def,look){this.changes++;this.def=def;this.lookId=look;}});
 const noa=controller('noa'),mate=controller('test_mate');
 const gear={noa:{body:'bio_suit'},test_mate:{}};
 const ctx={CHARACTERS,LOOKS,ITEMS,qaAncientsLookId,qaAncientsDefinition,DEV:false,Save:{},location:{search:'',hostname:'localhost'},
   Items:{gearOf:id=>gear[id]},party:[{id:'noa',ctl:noa},{id:'test_mate',ctl:mate}],player:noa,memberIds:['noa','test_mate'],
   UI:{bootDone(){}},heroLoaded:null,playPending:false,t:id=>id};
 runInNewContext(part('function lookOfGear(', '/* облик по снаряжению')+'\n'+part('function applyPartyMemberLook(', 'function initMemberState(')+
   '\nconst ready='+part('onReady: fb => {','\n});').slice('onReady: '.length)+';globalThis.finish=ready;',ctx);
 noa.ready=false;ctx.applyPartyMemberLook('noa');
 ctx.player=mate;noa.ready=true;ctx.finish(false);
 assert.equal(noa.def.model.url,LOOKS.soltrans.model.url);assert.equal(mate.changes,0);
 ctx.player=noa;ctx.applyPartyMemberLook('noa');assert.equal(noa.changes,1);
 gear.noa={};ctx.applyPartyMemberLook('noa');ctx.applyPartyMemberLook('noa');
 assert.equal(noa.def.model.url,CHARACTERS.noa.model.url);assert.equal(noa.changes,2);
});
