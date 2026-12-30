import test from 'node:test';
import assert from 'node:assert/strict';
import {CONFIG} from '../src/data.js';
import {emptyProgression} from '../src/core/progression.js';
import {awardBattlePartyXp,swapPartyMember} from '../src/engine/party-equipment.js';
import {growthHtml} from '../src/ui2/growth.js';
globalThis.window=globalThis;
const {Game,State,Save,Items,Progress,Bus,host,canSpendProgress,setPartyActionGuard}=await import('../src/core.js');
const {inventoryTarget,tutorialProgressionAvailability}=await import('../src/ui2/panels.js');
const attr=()=>({...CONFIG.player.attrs});
const member=()=>({xp:0,level:1,points:0,attrs:attr(),hp:26,hpMax:26,maxHp:26,progression:emptyProgression()});
const send=(id,attribute='body')=>host().dispatch({name:'spendProgress',payload:{attr:attribute,memberId:id}});
const api=(id='noa',inBattle=false,canAct=true)=>({inventoryContext:()=>({id,inBattle,canAct})});
function setup(){Game.newGame(1,{intro:false});State.player.activeMember='noa';State.player.members={test_mate:member(),uni7:member()};State.player.gears={test_mate:{},uni7:{}};State.flags.uni7_joined=true;setPartyActionGuard(null);}
const snapshot=id=>{const p=Items.member(id);return {xp:p.xp,level:p.level,points:p.points,attrs:{...p.attrs},hp:p.hp,hpMax:p.hpMax};};
const buttons=target=>(growthHtml({player:target.p,canGrow:target.canGrow,canSpend:target.canSpend,canChooseClass:target.canGrow&&!target.inBattle}).match(/data-spend=/g)||[]).length;
test('real companion level award unlocks selected profile six + buttons without changing Noah or switching avatar',()=>{
 setup();const n=snapshot('noa');Progress.xp(CONFIG.player.levelXp(1),'test_mate');const m=Items.member('test_mate');assert.equal(m.level,2);assert.equal(m.points,1);assert.deepEqual(snapshot('noa'),n);const t=inventoryTarget(api(),'test_mate');assert.equal(t.canGrow,false);assert.equal(t.canSpend,true);assert.equal(t.p.points,1);assert.equal(buttons(t),6);assert.equal(Items.activeMemberId(),'noa');assert.equal(tutorialProgressionAvailability(t).growth,true);assert.equal(tutorialProgressionAvailability(t).class_choice,false);
});
test('spend selected companion exactly once, wound-preserving HP formula and event target, untouched Noah, save/load and switches',()=>{
 setup();Progress.xp(CONFIG.player.levelXp(1),'test_mate');const m=Items.member('test_mate');m.hp=7;const n=snapshot('noa'),events=[];const off=Bus.on('progress:attr',e=>events.push(e));try{assert.equal(send('test_mate').ok,true);assert.equal(m.points,0);assert.equal(m.attrs.body,3);assert.equal(m.hpMax,33);assert.equal(m.hp,13);assert.deepEqual(events,[{id:'test_mate',attr:'body',value:3}]);assert.deepEqual(snapshot('noa'),n);assert.equal(buttons(inventoryTarget(api(),'test_mate')),0);assert.equal(send('test_mate').ok,false);assert.equal(m.attrs.body,3);assert.equal(events.length,1);
 const before=snapshot('test_mate'),saved=JSON.parse(Save.serialize());Game.newGame(1,{intro:false});assert.equal(Save.apply(saved),true);assert.deepEqual(snapshot('test_mate'),before);assert.deepEqual(snapshot('noa'),n);swapPartyMember(State.player,'noa','test_mate',member,()=>({}));assert.equal(State.player.points,0);assert.equal(State.player.attrs.body,3);swapPartyMember(State.player,'test_mate','noa',member,()=>({}));assert.deepEqual(snapshot('noa'),n);assert.deepEqual(snapshot('test_mate'),before);
 }finally{off();}
});
test('combat XP independently levels each eligible member, points are additive and no dead reward',()=>{
 setup();const threshold=CONFIG.player.levelXp(1)+CONFIG.player.levelXp(2),n0=Items.member('noa').points;const ids=awardBattlePartyXp({units:[{id:'noa',kind:'hero'},{id:'test_mate',kind:'hero'},{id:'test_mate',kind:'hero'},{id:'uni7',kind:'hero',dead:true}]},threshold,(amount,id)=>Progress.xp(amount,id));assert.deepEqual(ids,['noa','test_mate']);assert.equal(Items.member('noa').level,3);assert.equal(Items.member('noa').points,n0+2);assert.equal(Items.member('test_mate').level,3);assert.equal(Items.member('test_mate').points,2);assert.equal(Items.member('uni7').level,1);assert.equal(Items.member('uni7').points,0);
});
test('actual party guard controls selected recipient in battle and peace, dead/unknown/invalid deny, class/talent still active-only',()=>{
 setup();Progress.xp(CONFIG.player.levelXp(1),'test_mate');const n0=snapshot('noa');setPartyActionGuard((id,action)=>action==='spend'&&id==='test_mate');try{
  assert.equal(inventoryTarget(api('test_mate',true),'noa').canSpend,false);assert.equal(inventoryTarget(api('test_mate',true),'test_mate').canSpend,true);assert.equal(inventoryTarget(api('test_mate',true,false),'test_mate').canSpend,false);assert.equal(send('noa').ok,false);assert.equal(send('missing').ok,false);assert.equal(send('test_mate','missing').ok,false);assert.equal(host().dispatch({name:'chooseClassSkill',payload:{memberId:'test_mate',classId:'tank',skillId:'tank_intercept'}}).ok,false);assert.equal(host().dispatch({name:'chooseTalent',payload:{memberId:'test_mate',talentId:'hardening'}}).ok,false);
  Items.member('test_mate').hp=0;assert.equal(canSpendProgress('test_mate'),false);assert.equal(buttons(inventoryTarget(api(),'test_mate')),0);assert.equal(send('test_mate').ok,false);assert.equal(Items.member('test_mate').points,1);assert.deepEqual(snapshot('noa'),n0);
 }finally{setPartyActionGuard(null);}
});
