import test from 'node:test';import assert from 'node:assert/strict';
import {partyBattleMember,swapPartyMember,writeBackPartyHp,awardBattlePartyXp,inventoryContextFor} from '../src/engine/party-equipment.js';
import {createBattle} from '../src/combat/core.js';
import {emptyProgression,progressionLoadout} from '../src/core/progression.js';
import {liveDroneHtml} from '../src/ui2/drone-loadout.js';
import {battleSlotsOf} from '../src/combat/scene.js';
globalThis.window=globalThis;
const {Game,State,Save,Items,Progress,host,Combat,setPartyActionGuard,setDroneMutationGuard}=await import('../src/core.js');
const attrs=body=>({body,reflex:5,tech:5,perception:5,charisma:5,will:5});
const defaults=id=>({level:8,xp:0,points:3,attrs:attrs(id==='noa'?5:id==='test_mate'?3:4),hp:id==='noa'?17:id==='test_mate'?11:25,hpMax:id==='noa'?51:id==='test_mate'?43:47,maxHp:id==='noa'?51:id==='test_mate'?43:47,progression:emptyProgression()});
const gearDefault=()=>({handR:'cf_sting',body:'cf_vest'});
const send=(name,payload)=>host().dispatch({name,payload});
const swap=id=>swapPartyMember(State.player,Items.activeMemberId(),id,defaults,gearDefault);
function setup(){Game.newGame(1,{intro:false});const p=State.player;Object.assign(p,defaults('noa'));p.activeMember='noa';p.members={test_mate:defaults('test_mate'),uni7:defaults('uni7')};p.gears={test_mate:{handR:'glasshot',body:'cf_vest'},uni7:gearDefault()};State.flags.uni7_joined=true;}
function choose(id,skills,talents){swap(id);for(const [classId,skillId] of skills)assert.equal(send('chooseClassSkill',{memberId:id,classId,skillId}).ok,true,id+skillId);for(const talentId of talents)assert.equal(send('chooseTalent',{memberId:id,talentId}).ok,true,id+talentId);}
function drone(id,chassis,ai,skills){const d=action=>assert.equal(send('droneAction',{memberId:id,action}).ok,true,JSON.stringify(action));d({kind:'equip_new',item:chassis});ai.forEach((item,i)=>d({kind:'install',slot:'ai'+(i+1),item}));skills.forEach((item,i)=>d({kind:'install',slot:'skill'+(i+1),item}));}
function member(id,i){const p=Items.member(id);return {...partyBattleMember({id,name:id,progress:p,loadout:Items.loadout(id),drone:Items.drone(id),combat:Combat.data,baseAbilities:['shove'],unique:id==='uni7'?['npc_uni7_fieldcare']:[],items:{medkit:2},position:{x:.5+i,z:.5}}),initiative:id==='test_mate'?30:id==='uni7'?20:10};}
function battleOf(){return createBattle({rect:{x:0,z:0,w:20,d:20},combat:Combat.data,rng:()=>.5,party:['noa','test_mate','uni7'].map(member),enemies:[{id:'drone1',enemy:'drone',x:5.5,z:.5}]});}
test('live party: separate classes, talents and gear across actual switches, battle loadout and save',()=>{
 setup();choose('noa',[['tank','tank_intercept'],['marksman','marksman_aim']],['hardening','anchor','emergency']);
 choose('test_mate',[['engineer','engineer_hack'],['officer','officer_order']],['service','drone1','drone2']);
 choose('uni7',[['medic','medic_heal'],['medic','medic_cleanse']],['sanitary','field_protocol','triage']);
 setPartyActionGuard((id,action)=>action!=='spend'||id==='uni7');try{assert.equal(send('spendProgress',{attr:'body',memberId:'noa'}).ok,false);assert.equal(send('spendProgress',{attr:'body',memberId:'uni7'}).ok,true);}finally{setPartyActionGuard(null);}assert.equal(Items.member('uni7').attrs.body,5);assert.equal(Items.member('noa').attrs.body,5);assert.equal(Items.member('test_mate').attrs.body,3);
 assert.equal(send('itemEquip',{id:'pulse_rifle',memberId:'test_mate'}).ok,true);assert.equal(send('itemEquip',{id:'riot_vest',memberId:'test_mate'}).ok,true);assert.equal(send('itemEquip',{id:'bio_suit',memberId:'uni7'}).ok,true);
 drone('test_mate','drone_advanced',['drone_ai_relay','drone_ai_surveyor'],['drone_adrenaline','drone_overload','drone_scout','drone_parallel']);
 drone('uni7','drone_base',['drone_ai_mika'],['drone_therapy','drone_stabilize']);swap('noa');
 const b=battleOf(),n=b.unit('noa'),m=b.unit('test_mate'),u=b.unit('uni7');
 assert.equal(n.targetClass,'organic');assert.equal(m.targetClass,'organic');assert.equal(u.targetClass,'mechanical');assert.deepEqual(n.classIds,['tank','marksman']);assert.deepEqual(m.classIds,['engineer','officer']);assert.deepEqual(u.classIds,['medic']);
 assert.deepEqual(n.talents,['hardening','anchor','emergency']);assert.deepEqual(m.talents,['service','drone1','drone2']);assert.deepEqual(u.talents,['sanitary','field_protocol','triage']);
 assert.deepEqual([n.hp,m.hp,u.hp],[17,11,29]);assert.deepEqual([n.maxHp,m.maxHp,u.maxHp],[51,43,51]);
 assert.equal(n.weapons.handR,'cfsting');assert.equal(m.weapons.handR,'pulserifle');assert.equal(m.armorId,'riotvest');assert.equal(u.armorId,'biosuit');
 assert.equal(n.drone.abilities.length,0);assert.deepEqual(m.drone.abilities,['drone_adrenaline','drone_overload','drone_scout']);assert.deepEqual(u.drone.abilities,['drone_therapy','drone_stabilize']);
 assert.ok(u.abilities.includes('npc_uni7_fieldcare'));assert.ok(!n.abilities.includes('npc_uni7_fieldcare'));assert.ok(!m.abilities.includes('medic_heal'));
 const ms=battleSlotsOf(m,{combatData:Combat.data,units:b.units});const us=battleSlotsOf(u,{combatData:Combat.data,units:b.units});assert.equal(ms.find(x=>x.id==='drone_overload').ap,1);assert.equal(ms.find(x=>x.id==='drone_adrenaline').ap,0);assert.equal(us.find(x=>x.id==='drone_therapy').ap,1);assert.ok(!us.some(x=>x.id==='drone_overload'));
 assert.equal(b.current().id,'test_mate');const before=m.ap;assert.equal(b.useAbility(m.id,'drone_adrenaline',m.id).ok,true);assert.equal(b.useAbility(m.id,'drone_adrenaline',m.id).ok,true);assert.equal(m.ap,before+4);assert.equal(m.cooldowns.drone_adrenaline,2);assert.equal(u.cooldowns.drone_adrenaline,undefined);assert.equal(n.ap,0);assert.equal(u.ap,0);
 assert.equal(b.useAbility(m.id,'drone_overload','drone1').ok,true);assert.equal(m.ap,before+3);assert.equal(u.cooldowns.drone_overload,undefined);b.nextTurn();assert.equal(b.current().id,'uni7');assert.equal(b.useAbility(u.id,'drone_therapy',u.id).ok,true);assert.equal(u.cooldowns.drone_therapy,3);assert.equal(m.cooldowns.drone_therapy,undefined);assert.equal(b.useAbility(u.id,'drone_adrenaline',u.id).ok,false);
 n.hp=9;m.hp=6;u.hp=27;assert.equal(writeBackPartyHp(b,id=>Items.member(id)),true);assert.deepEqual(['noa','test_mate','uni7'].map(id=>Items.member(id).hp),[9,6,27]);
 const instanceM=Items.drone('test_mate').id,instanceU=Items.drone('uni7').id;assert.notEqual(instanceM,instanceU);
 const saved=JSON.parse(Save.serialize());Game.newGame(1,{intro:false});assert.equal(Save.apply(saved),true);swap('uni7');assert.deepEqual(progressionLoadout(State.player.progression).talents,['sanitary','field_protocol','triage']);assert.equal(State.player.hp,27);assert.equal(Items.drone('uni7').id,instanceU);swap('test_mate');assert.equal(State.player.hp,6);assert.equal(Items.drone('test_mate').id,instanceM);swap('noa');assert.equal(State.player.hp,9);
 const next=battleOf();assert.deepEqual(['noa','test_mate','uni7'].map(id=>next.unit(id).hp),[9,6,27]);
 const ui=liveDroneHtml({bay:State.droneBay,inv:State.inv,memberId:'uni7',selected:'ai1',canEdit:true});assert.match(ui,/GTB-02/);assert.doesNotMatch(ui,/HD-04/);
});
test('live party: shared combat XP credits each independent profile once, not the dead participant',()=>{
 setup();const b=battleOf();b.unit('uni7').dead=true;const ids=awardBattlePartyXp(b,10,(n,id)=>Progress.xp(n,id));assert.deepEqual(ids,['noa','test_mate']);assert.equal(Items.member('noa').xp,10);assert.equal(Items.member('test_mate').xp,10);assert.equal(Items.member('uni7').xp,0);
 Progress.partyXp(5);assert.deepEqual(['noa','test_mate','uni7'].map(id=>Items.member(id).xp),[15,15,5]);
 swap('test_mate');assert.equal(State.player.xp,15);swap('noa');assert.equal(State.player.xp,15);assert.equal(Items.member('uni7').xp,5);
});
test('live party: action guard rejects wrong member and enemy turn; zero HP is not a free refill',()=>{
 setup();Items.member('uni7').hp=0;const b=battleOf();assert.equal(b.unit('uni7').hp,0);assert.equal(b.unit('uni7').downed,true);assert.equal(b.current().id,'test_mate');
 setPartyActionGuard((id,action)=>action!=='choose'&&action!=='weaponEquip'&&b.current()?.kind==='hero'&&b.current().id===id);setDroneMutationGuard(()=>false);
 try{assert.equal(inventoryContextFor(b,'noa').id,'test_mate');assert.equal(send('itemEquip',{id:'pulse_rifle',memberId:'noa'}).ok,false);assert.equal(send('itemEquip',{id:'pulse_rifle',memberId:'test_mate'}).ok,false);assert.equal(send('droneAction',{memberId:'test_mate',action:{kind:'equip_new',item:'drone_base'}}).ok,false);assert.equal(Items.drone('test_mate'),null);assert.equal(send('useItem',{id:'medkit',memberId:'noa'}).ok,false);assert.equal(send('useItem',{id:'medkit',memberId:'test_mate'}).ok,true);while(b.current().kind==='hero')b.nextTurn();assert.equal(send('itemEquip',{id:'riot_vest',memberId:'test_mate'}).ok,false);}finally{setPartyActionGuard(null);setDroneMutationGuard(null);}
});


test('new suppression implant follows the actual party member gear when entering battle',()=>{
 setup();assert.equal(send('itemEquip',{id:'suppression_module',memberId:'noa'}).ok,true);const b=battleOf();assert.equal(b.unit('noa').onHitStatuses[0].status,'suppressed');assert.equal(b.unit('test_mate').onHitStatuses.length,0);assert.equal(b.unit('uni7').onHitStatuses.length,0);
});
