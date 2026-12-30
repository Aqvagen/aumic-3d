import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkProgressionQaContext,milestone,current,roundTrip} from '../tools/qa-progression-live.js';

const url='http://127.0.0.1:8000/?play=1&demo=1&room=loc_main';
test('developer fixture rejects normal/public/other room/battle/foreign module state and unregistered player',()=>{
 const state={started:true,flags:{registered:true},player:{location:'loc_main',hp:30}};
 const base={href:url,state,save:{isDemo:()=>true,demoRoom:()=> 'loc_main'},items:{activeMemberId:()=> 'noa',count:()=>1},battle:{active:false},rules:{state}};
 assert.equal(checkProgressionQaContext(base),null);
 for(const tweak of [
  {href:'http://127.0.0.1:8000/'},{href:'https://public.example/?demo=1&room=loc_main'},
  {href:'http://127.0.0.1:8000/?demo=1&room=loc_arena_ares'},{save:{isDemo:()=>false}},
  {rules:{state:{}}},{battle:null},{battle:{active:true}},
  {items:{activeMemberId:()=> 'other',count:()=>1}},
  {items:{activeMemberId:()=> 'noa',count:()=>0}}
 ])assert.ok(checkProgressionQaContext({...base,...tweak}),JSON.stringify(tweak));
 assert.ok(checkProgressionQaContext({...base,state:{...state,flags:{registered:false}},rules:{state:{}}}));
 const release=readFileSync(new URL('../tools/demo-stage-release.py',import.meta.url),'utf8');
 assert.ok(release.includes('index.html')&&release.includes('src')&&release.includes('vendor')&&release.includes('assets'));
});

test('existing isolated Arrival demo uses exact XP thresholds and normal progression intents, no real slots',async()=>{
 globalThis.window=globalThis;globalThis.location={href:url,search:new URL(url).search};
 const storage=new Map([['sentinel-campaign','untouched']]);
 globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)};
 const {Game,State,Save,Items,Facts,Dialogue,host}=await import('../src/core.js');
 globalThis.__BATTLE__={active:false};
 assert.equal(Save.isDemo(),true);assert.equal(Game.newGame(1,{intro:false}),true);
 await assert.rejects(milestone(2),/Register/);
 // Registration itself is the ordinary production dialogue; set already-completed
 // queue state only as the lightweight fixture, no user/browser save.
 Facts.set('f_arrival_queue_first_done',true);Facts.set('f_arrival_queue_done',true);
 assert.equal(Dialogue.start('cross.hub'),true);
 assert.equal(Dialogue.choose('reg_start'),true);assert.equal(Dialogue.choose('verify_help'),true);assert.equal(Dialogue.advance(),true);
 assert.equal(Items.count('masklink'),1);assert.equal(State.flags.registered,true);Dialogue.end();
 const initial=await current();assert.equal(initial.level,1);
 await assert.rejects(milestone(8),/next milestone/);
 const advance=(name,payload)=>host().dispatch({name,payload});
 const id=Items.activeMemberId();
 const spend=attr=>advance('spendProgress',{attr,memberId:id});
 const talent=talentId=>advance('chooseTalent',{talentId,memberId:id});
 const klass=(classId,skillId)=>advance('chooseClassSkill',{classId,skillId,memberId:id});
 assert.equal((await milestone(2)).after.points,3);
 assert.equal(spend('reflex').ok,true);assert.equal(talent('signal').ok,true);
 assert.equal((await milestone(3)).after.points,3);assert.equal(klass('tank','tank_taunt').ok,true);
 assert.equal((await milestone(5)).after.points,5);assert.equal(spend('perception').ok,true);assert.equal(spend('perception').ok,true);assert.equal(talent('waiting').ok,true);
 assert.equal((await milestone(6)).after.points,4);assert.equal(klass('engineer','engineer_hack').ok,true);
 assert.equal((await milestone(8)).after.points,6);assert.equal(spend('perception').ok,true);assert.equal(talent('vulnerability').ok,true);
 assert.equal(Save.save(true),false);assert.equal(Save.has(),false);
 const restored=await roundTrip();assert.deepEqual(restored.after,restored.before);
 assert.deepEqual(restored.after.progression.classChoices.map(x=>x.skillId),['tank_taunt','engineer_hack']);
 assert.deepEqual(restored.after.progression.talentChoices.map(x=>x.id),['signal','waiting','vulnerability']);
 assert.deepEqual([...storage],[['sentinel-campaign','untouched']]);
 globalThis.location={href:'http://127.0.0.1:8000/',search:''};
 await assert.rejects(milestone(8),/isolated/);
});
