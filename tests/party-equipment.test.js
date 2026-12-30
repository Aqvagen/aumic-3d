import test from 'node:test';
import assert from 'node:assert/strict';
import {createBattle} from '../src/combat/core.js';
import {inventoryContextFor,refreshMemberLoadout,healMemberInBattle} from '../src/engine/party-equipment.js';
globalThis.window={};
const {State,Game,Save,Items,Combat,Bus,Progress,applyIntent,setPartyActionGuard}=await import('../src/core.js');
const {inventoryTarget,mountPanels}=await import('../src/ui2/panels.js');
const {ITEMS}=await import('../src/data.js');
const mem=new Map();globalThis.localStorage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,String(v)),removeItem:k=>mem.delete(k)};
function setup(reserve=false){
 Game.newGame(1,{intro:false});
 const p=State.player;p.activeMember='noa';p.hp=31;
 p.gear={handL:null,handR:'cf_sting',body:'cf_vest'};
 p.gears={noa:p.gear,test_mate:{handL:reserve?'pulse_rifle':null,handR:'glasshot',body:'cf_vest'}};
 p.members={noa:{hp:31},test_mate:{hp:25,hpMax:50,maxHp:50,attrs:{body:3,reflex:2,tech:2,perception: 2, charisma: 2, will: 2},level:1,xp:0,points:1}};
 State.inv={pulse_rifle:1,riot_vest:1,medkit:1};
 const battle=createBattle({rect:{x:0,z:0,w:20,d:20},combat:Combat.data,rng:()=>.5,
   party:[{id:'noa',x:.5,z:.5,initiative:20,attrs:{body:3,reflex:2,tech:2,perception: 2, charisma: 2, will: 2},hp:31,maxHp:50,...Items.loadout('noa')},
   {id:'test_mate',x:1.5,z:.5,initiative:19,attrs:p.members.test_mate.attrs,hp:20,maxHp:50,...Items.loadout('test_mate')}],
   enemies:[{id:'enemy',enemy:'korda_leader',x:5.5,z:.5}]});
 const unlisten=Bus.on('gear',(_,id)=>assert.equal(refreshMemberLoadout(battle,id,Items.loadout(id)),true));setPartyActionGuard((id,action)=>action!=='weaponEquip'&&battle.current()?.id===id&&battle.current()?.kind==='hero');const off=()=>{unlisten();setPartyActionGuard(null);};
 assert.equal(battle.current().id,'noa');battle.nextTurn();assert.equal(battle.current().id,'test_mate');
 return {battle,off,api:{inventoryContext:()=>inventoryContextFor(battle,Items.activeMemberId())}};
}
function equip(id,memberId,slot){return applyIntent('itemEquip',{id,memberId,slot}).ok;}
test('AQ10: companion swaps prepared reserve for one AP, cannot equip from bag; armor remains independent and save preserves order',()=>{
 const {battle,off,api}=setup(true);try{
 const target=inventoryTarget(api);assert.equal(target.id,'test_mate');assert.equal(target.p.hp,20);assert.equal(State.player.activeMember,'noa');
 assert.equal(equip('pulse_rifle',target.id),false);assert.equal(equip('riot_vest',target.id),true);
 const ally=battle.unit('test_mate'),ap=ally.ap;assert.equal(battle.swapWeapon(ally.id).ok,true);assert.equal(Items.swapWeapons(ally.id),true);assert.equal(ally.ap,ap-1);
 assert.deepEqual(ally.weapons,{handL:'glasshot',handR:'pulserifle'});assert.equal(ally.armorId,'riotvest');
 assert.deepEqual(battle.unit('noa').weapons,{handL:null,handR:'cfsting'});assert.equal(Items.equipped('handR','noa'),'cf_sting');
 assert.equal(Items.count('pulse_rifle'),1);assert.equal(Items.count('glasshot'),0);assert.equal(Items.count('cf_vest'),1);
 assert.equal(Save.apply(JSON.parse(Save.serialize())),true);assert.equal(Items.equipped('handR','test_mate'),'pulse_rifle');assert.equal(Items.equipped('handL','test_mate'),'glasshot');
 }finally{off();}
});
test('AQ10: invalid member or missing item cannot create or misdirect equipment; old save clears stale party maps',()=>{
 const {off}=setup();try{
 const before=JSON.stringify(State.player.gears);assert.equal(equip('pulse_rifle','unknown'),false);assert.equal(equip('pressure_line','test_mate'),false);assert.equal(JSON.stringify(State.player.gears),before);assert.equal(Items.count('pulse_rifle'),1);
 const old=JSON.parse(Save.serialize());delete old.player.gears;delete old.player.members;delete old.player.activeMember;
 assert.equal(Save.apply(old),true);assert.equal(Items.member('test_mate'),null);assert.equal(Items.equipped('handR'),'cf_sting');
 }finally{off();}
});
test('AQ10: companion medkit uses live unit health and never heals Noah; enemy turns cannot equip via inventory',()=>{
 const {battle,off,api}=setup();const onHeal=Bus.on('item:heal',(hp,detail)=>{const next=healMemberInBattle(battle,detail.memberId,detail.delta,hp);Items.member(detail.memberId).hp=next;});try{
 assert.equal(applyIntent('useItem',{id:'medkit',memberId:inventoryTarget(api).id}).ok,true);
 assert.equal(battle.unit('test_mate').hp,Math.min(50,20+ITEMS.medkit.use.hp));
 assert.equal(battle.unit('noa').hp,31);assert.equal(State.player.hp,31);assert.equal(State.player.members.test_mate.hp,battle.unit('test_mate').hp);assert.equal(Items.count('medkit'),0);
 battle.nextTurn();assert.equal(battle.current().kind,'enemy');assert.equal(inventoryTarget(api).canAct,false);
 }finally{off();onHeal();}
});
// Minimal DOM preserves actual mountPanels click closures; no WebGL or browser.
class Node{
 constructor(tag){this.tagName=tag;this.children=[];this.style={};this.dataset={};this.events={};this.className='';this._html='';this._nodes=new Map();this.scrollTop=0;this.classList={contains:k=>this.className.split(/\s+/).includes(k),add:k=>{if(!this.classList.contains(k))this.className+=' '+k;},remove:k=>{this.className=this.className.split(/\s+/).filter(x=>x!==k).join(' ');},toggle:(k,on)=>on?this.classList.add(k):this.classList.remove(k)};}
 appendChild(n){this.children.push(n);return n;}append(...ns){ns.forEach(n=>this.appendChild(n));}setAttribute(){}addEventListener(k,f){this.events[k]=f;}focus(){this.focused=true;}getContext(){return {};}
 set innerHTML(v){this._html=v;this._nodes.clear();}get innerHTML(){return this._html;}
 querySelectorAll(sel){if(this._nodes.has(sel))return this._nodes.get(sel);
  if(sel==='.jr-list'||sel==='.jr-right'){const a=this._html.includes('class="'+sel.slice(1)+' ')?[new Node('div')]:[];this._nodes.set(sel,a);return a;}
  if(sel==='[aria-current="true"]'){const id=this._html.match(/aria-current="true" data-quest="([^"]+)"/)?.[1];return this.querySelectorAll('[data-quest]').filter(n=>n.dataset.quest===id);}
  const key=/^\[data-([\w-]+)\]$/.exec(sel)?.[1];const a=[];if(key)for(const m of this._html.matchAll(/<(?:button|div)\b([^>]+)>/g)){
  if(!m[1].includes('data-'+key+'='))continue;const n=new Node('button');for(const q of m[1].matchAll(/data-([\w-]+)="([^"]*)"/g))n.dataset[q[1].replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]=q[2];a.push(n);
 }this._nodes.set(sel,a);return a;}
 querySelector(sel){return this.querySelectorAll(sel)[0]||null;}
 find(id){return this.id===id?this:this.children.map(c=>c.find(id)).find(Boolean);}
}
test('AQ10: actual inventory button during companion turn dispatches explicit companion ID',()=>{
 const {battle,off,api}=setup();const old=globalThis.document;const host=new Node('host');globalThis.document={createElement:t=>new Node(t),body:new Node('body')};try{
 const panels=mountPanels(host,{api:()=>api});panels.toggleBag();const pane=host.find('invList');assert.ok(pane);
 assert.equal(pane.querySelectorAll('[data-equip]').length,0);const armor=pane.querySelectorAll('[data-inv]').find(x=>x.dataset.inv==='riot_vest');assert.ok(armor);armor.events.click();const buttons=pane.querySelectorAll('[data-equip]');assert.equal(buttons[0].dataset.equip,'riot_vest');buttons[0].events.click();assert.equal(Items.equipped('body','test_mate'),'riot_vest');assert.equal(Items.equipped('body','noa'),'cf_vest');
 // An obsolete button after the turn advances must not equip the next unit.
 battle.nextTurn();const before=JSON.stringify(State.player.gears);buttons[0].events.click();assert.equal(JSON.stringify(State.player.gears),before);
 panels.close('inv');
 }finally{globalThis.document=old;off();}
});


test('Legacy save: stamina and retired consumables are discarded without touching valid gear or original save',()=>{
 const {off}=setup();try{
  const old=JSON.parse(Save.serialize());old.player.energy=42;old.player.energyMax=100;
  old.player.members.test_mate.energy=17;old.player.members.test_mate.energyMax=90;
  old.inv.coffee=2;old.inv.water_token=1;
  assert.equal(Save.apply(old),true);
  assert.equal(Object.hasOwn(State.player,'energy'),false);assert.equal(Object.hasOwn(State.player,'energyMax'),false);
  assert.equal(Object.hasOwn(State.player.members.test_mate,'energy'),false);assert.equal(Object.hasOwn(State.player.members.test_mate,'energyMax'),false);
  assert.equal(Items.count('coffee'),0);assert.equal(Items.count('water_token'),0);assert.equal(Items.count('medkit'),1);
  assert.equal(Items.equipped('handR','test_mate'),'glasshot');assert.equal(old.player.energy,42);assert.equal(old.player.members.test_mate.energy,17);assert.equal(old.inv.coffee,2);
  const saved=JSON.parse(Save.serialize());assert.equal(Object.hasOwn(saved.player,'energy'),false);assert.equal(Object.hasOwn(saved.player.members.test_mate,'energy'),false);
  assert.equal(applyIntent('useItem',{id:'coffee'}).ok,false);
 }finally{off();}
});


test('HP: level, Body and highest attribute contribute; preserve injury on spending',()=>{
 Game.newGame(1,{intro:false});const p=State.player;assert.equal(p.attrs.body,2);assert.equal(p.hpMax,26);assert.equal(p.hp,26);
 Progress.xp(Progress.needXp());assert.equal(p.level,2);assert.equal(p.hpMax,27);assert.equal(p.maxHp,27);
 p.hp=7;assert.equal(applyIntent('spendProgress',{attr:'body'}).ok,true);
 assert.equal(p.attrs.body,3);assert.equal(p.hpMax,33);assert.equal(p.maxHp,33);assert.equal(p.hp,13);
 p.points=1;assert.equal(applyIntent('spendProgress',{attr:'reflex'}).ok,true);assert.equal(p.hpMax,33);assert.equal(p.hp,13);
 p.points=1;assert.equal(applyIntent('spendProgress',{attr:'reflex'}).ok,true);assert.equal(p.hpMax,35);assert.equal(p.hp,15);
});
test('BODY: default actual battle hero caps and old save injury fractions derive from attributes',()=>{
 const battle=createBattle({rect:{x:0,z:0,w:20,d:20},combat:Combat.data,rng:()=>.5,party:[{id:'noa',attrs:{body:2},x:.5,z:.5},{id:'test_mate',attrs:{body:4},x:1.5,z:.5}],enemies:[{id:'enemy',enemy:'korda_leader',x:5.5,z:.5}]});
 assert.equal(battle.unit('noa').maxHp,26);assert.equal(battle.unit('test_mate').maxHp,38);
 Game.newGame(1,{intro:false});const old=JSON.parse(Save.serialize());Object.assign(old.player,{hp:25,hpMax:50,maxHp:50,members:{test_mate:{attrs:{body:3},hp:30,hpMax:60,maxHp:60},uni7:{attrs:{body:4},hp:0,hpMax:70,maxHp:70}}});
 assert.equal(Save.apply(old),true);assert.equal(State.player.hp,13);assert.equal(State.player.hpMax,26);
 assert.equal(State.player.members.test_mate.hp,16);assert.equal(State.player.members.test_mate.hpMax,32);assert.equal(State.player.members.uni7.hp,0);assert.equal(State.player.members.uni7.hpMax,38);
 assert.equal(old.player.hpMax,50);assert.equal(old.player.members.test_mate.hpMax,60);
});

test('INV actual slot filters weapons and accessory targets; party arrows do not switch avatar',()=>{
 const {off,api}=setup(true);const old=globalThis.document;const host=new Node('host');globalThis.document={createElement:t=>new Node(t),body:new Node('body')};
 api.party=[{id:'noa'},{id:'test_mate'}];
 try{
  const panels=mountPanels(host,{api:()=>api});panels.toggleBag();const pane=host.find('invList');
  const slot=pane.querySelectorAll('[data-doll]').find(n=>n.dataset.doll==='handL');slot.events.click({});
  assert.ok(pane.querySelectorAll('[data-inv]').some(n=>n.dataset.inv==='pulse_rifle'));assert.ok(!pane.querySelectorAll('[data-inv]').some(n=>n.dataset.inv==='medkit'));
  pane.querySelectorAll('[data-member-step]').find(n=>n.dataset.memberStep==='1').events.click();
  assert.equal(State.player.activeMember,'noa');
  assert.match(pane.innerHTML,/1 \/ 2/);
 }finally{off();globalThis.document=old;}
});

test('INV double click equips and removes from the acting member, touch stays explicit',()=>{
 const {off,api}=setup();const old=globalThis.document;const host=new Node('host');globalThis.document={createElement:t=>new Node(t),body:new Node('body')};
 try{
  const panels=mountPanels(host,{api:()=>api});panels.toggleBag();const pane=host.find('invList');
  const clickArmor=()=>pane.querySelectorAll('[data-inv]').find(n=>n.dataset.inv==='riot_vest').events.click({pointerType:'mouse'});
  clickArmor();clickArmor();assert.equal(Items.equipped('body','test_mate'),'riot_vest');assert.equal(Items.equipped('body','noa'),'cf_vest');
  const clickSlot=()=>pane.querySelectorAll('[data-doll]').find(n=>n.dataset.doll==='body').events.click({pointerType:'mouse'});
  clickSlot();clickSlot();assert.equal(Items.equipped('body','test_mate'),null);assert.equal(Items.count('riot_vest'),1);
  api.isTouch=true;clickArmor();clickArmor();assert.equal(Items.equipped('body','test_mate'),null);
 }finally{off();globalThis.document=old;}
});

test('INV drone opens directly and related set accents follow viewed member',()=>{
 const {off,api}=setup();const old=globalThis.document;const host=new Node('host');globalThis.document={createElement:t=>new Node(t),body:new Node('body')};
 api.party=[{id:'noa'},{id:'test_mate'}];
 State.player.gears.test_mate.layer='layer_kepler';State.inv.head_kepler=1;State.inv.head_monolith=1;
 try{
  const panels=mountPanels(host,{api:()=>api});panels.toggleBag();const pane=host.find('invList');
  const matching=()=>pane.querySelectorAll('[data-set-match]').map(n=>n.dataset.inv);
  assert.deepEqual(matching(),['head_kepler']);assert.doesNotMatch(pane.innerHTML,/inv-type-link/);
  pane.querySelectorAll('[data-member-step]').find(n=>n.dataset.memberStep==='1').events.click();
  assert.deepEqual(matching(),[]);
  const controls=pane.querySelectorAll('[data-open-drone]');assert.equal(controls.length,1);controls[0].events.click();
  assert.match(pane.innerHTML,/data-tab="drone"/);
 }finally{off();globalThis.document=old;}
});

test('UI-CODEX-DIARY: earned events appear only inside matching quests and opened article contexts',async t=>{
 const {Facts,Games,Quests,PartyGroups,PartyInformation,applyEffect}=await import('../src/core.js');
 const {splitGroup}=await import('../src/core/party-groups.js');
 const {t:tr}=await import('../src/i18n.js');
 const old=globalThis.document;
 globalThis.document={createElement:tag=>new Node(tag),body:new Node('body')};
 t.after(()=>{globalThis.document=old;});
 Game.newGame(1,{intro:false});
 State.quests={q_order:{status:'active',stage:0},q_med:{status:'active',stage:0}};
 const host=new Node('host'),opened=[];
 const panels=mountPanels(host,{onCodex:id=>opened.push(id)});
 panels.toggleJournal();
 const pane=host.find('journalList');
 const choose=(key,id)=>pane.querySelectorAll('[data-'+key+']').find(n=>n.dataset[key]===id).events.click();
 assert.deepEqual(pane.querySelectorAll('[data-filter]').map(n=>n.dataset.filter),['active','done','all']);
 assert.ok(!pane.innerHTML.includes(tr('fact.f_term_ok')));
 const legacy=JSON.parse(Save.serialize());
 legacy.flags.f_cross_met=true;delete legacy.world.journalOrder;
 assert.ok(Save.apply(legacy));
 assert.deepEqual(Quests.contextFacts({articleId:'cx_cross'}),[]);
 Facts.set('found:cx_cross',true);
 Games.fact('f_cross_contact');
 Games.fact('f_shift_open');
 applyEffect({flags:{f_mira_contact:true,f_arrival_assignment_done:true}});
 Facts.set('f_arrival_directions',true);
 Games.fact('f_order_taken');Games.fact('f_term_ok');Games.fact('f_shift_open');
 assert.ok(Save.apply(JSON.parse(Save.serialize())));
 const before=Save.serialize();
 panels.renderQuests();
 choose('quest','q_order');
 assert.ok(pane.innerHTML.includes(tr('fact.f_term_ok')));
 assert.ok(!pane.innerHTML.includes(tr('fact.f_term_fail')));
 assert.ok(!pane.innerHTML.includes(tr('fact.f_cross_contact')));
 choose('quest','q_med');
 assert.ok(!pane.innerHTML.includes(tr('fact.f_term_ok')));
 const rows=Quests.changes().flatMap(group=>group.rows);
 assert.equal(rows.length,7);
 assert.equal(rows.filter(row=>row.recent).length,5);
 const article=Quests.contextFacts({articleId:'cx_cross'});
 assert.equal(article.filter(row=>row.text===tr('fact.f_cross_contact')).length,1);
 assert.ok(!article.some(row=>row.text===tr('fact.f_term_ok')));
 assert.ok(!Quests.contextFacts({articleId:'cx_cross',existingTexts:[tr('fact.f_cross_contact')]}).some(row=>row.text===tr('fact.f_cross_contact')));
 assert.deepEqual(Quests.contextFacts({articleId:'cx_mira'}),[]);
 assert.deepEqual(Quests.contextFacts({questId:'q_sq09_off_contract'}),[]);
 assert.deepEqual(State.world.journalOrder,JSON.parse(before).world.journalOrder);
 assert.deepEqual(opened,[]);
 Game.newGame(1,{intro:false});
 assert.deepEqual(Quests.contextFacts({articleId:'cx_cross'}),[]);
 // Story companion is recruited explicitly; fresh campaign has no test mate.
 State.flags.uni7_joined=true;
 const together=PartyGroups.sync({initialize:true});
 State.player.partyGroups=splitGroup(together,['uni7']);
 PartyInformation.transition(together,State.player.partyGroups);
 Games.fact('f_noa_arrival_archive_lead');
 Games.fact('f_sq09_instruments_found');
 assert.deepEqual(Quests.changes(),[]);
 Facts.set('found:cx_mira',true);
 assert.deepEqual(Quests.contextFacts({articleId:'cx_mira'}),[]);
 applyEffect({knowledgeFound:'mira_archive'});
 assert.deepEqual(Quests.contextFacts({articleId:'cx_mira'}).map(row=>row.text),[tr('fact.f_noa_arrival_archive_lead')]);
 panels.close('journal');
});

test('ASTRA-04X: journal filters, mobile back and only earned source links use live quest data',async t=>{
 const {learnKnowledge}=await import('../src/core/knowledge.js');
 const {Quests}=await import('../src/core.js');
 const {t:tr}=await import('../src/i18n.js');
 const old=globalThis.document,media=globalThis.matchMedia;
 Game.newGame(1,{intro:false});
 State.quests={q_noa_daughter:{status:'active',stage:0},q_arrival_registration:{status:'done',stage:1}};
 const before=JSON.stringify(State.quests);
 learnKnowledge(State.knowledge,'cross_admin');
 const host=new Node('host'),opened=[];
 globalThis.document={createElement:t=>new Node(t),body:new Node('body')};
 globalThis.matchMedia=()=>({matches:true});
 t.after(()=>{globalThis.document=old;globalThis.matchMedia=media;});
 const panels=mountPanels(host,{onCodex:id=>opened.push(id)});
 panels.toggleJournal();
 const pane=host.find('journalList');
 const choose=(key,id)=>pane.querySelectorAll('[data-'+key+']').find(n=>n.dataset[key]===id).events.click();
 assert.equal(pane.dataset.page,'list');
 assert.equal(pane.querySelectorAll('[data-quest]').length,1);
 pane.querySelector('.jr-list').scrollTop=41;
 choose('quest','q_noa_daughter');
 assert.equal(pane.dataset.page,'detail');
 assert.ok(pane.innerHTML.includes(tr('journal.personal')));
 assert.ok(pane.innerHTML.includes(Quests.knownLeads(Quests.list()[0])[0].text));
 assert.deepEqual(pane.querySelectorAll('[data-source]').map(n=>n.dataset.source),['cross_admin']);
 choose('source','cross_admin');
 assert.deepEqual(opened,['knowledge:cross_admin']);
 pane.querySelector('.jr-right').scrollTop=123;
 pane.querySelector('.jr-list').scrollTop=0;
 assert.equal(panels.journalBack(),true);
 assert.equal(pane.dataset.page,'list');
 assert.equal(pane.querySelector('.jr-list').scrollTop,41);
 assert.equal(pane.querySelector('[aria-current="true"]').focused,true);
 choose('quest','q_noa_daughter');
 assert.equal(pane.querySelector('.jr-right').scrollTop,123);
 pane.querySelector('.jr-right').scrollTop=234;
 pane.querySelector('.jr-list').scrollTop=0;
 pane.querySelector('[data-jback]').events.click();
 assert.equal(pane.dataset.page,'list');assert.equal(pane.querySelector('.jr-list').scrollTop,41);
 choose('quest','q_noa_daughter');assert.equal(pane.querySelector('.jr-right').scrollTop,234);
 globalThis.matchMedia=()=>({matches:false});assert.equal(panels.journalBack(),false);
 assert.equal(pane.dataset.page,'detail');assert.equal(panels.isOpen('journal'),true);
 globalThis.matchMedia=()=>({matches:true});assert.equal(panels.journalBack(),true);
 choose('filter','done');assert.equal(pane.dataset.renderedSelection,'q_arrival_registration');
 choose('filter','all');assert.equal(pane.querySelectorAll('[data-quest]').length,2);
 choose('filter','active');assert.equal(pane.dataset.renderedSelection,'q_noa_daughter');
 assert.equal(JSON.stringify(State.quests),before);
 panels.close('journal');panels.showQuest('q_arrival_registration');
 assert.equal(pane.dataset.renderedFilter,'done');assert.equal(pane.dataset.page,'detail');
 State.quests={};panels.renderQuests();
 assert.equal(pane.dataset.page,'list');assert.ok(pane.innerHTML.includes(tr('journal.none')));
 panels.close('journal');
});

test('INV real card: comparison shows signed defense/absorption/AP/initiative/resistance deltas and set button respects availability',async ()=>{
 Game.newGame(1,{intro:false});
 const p=State.player;p.activeMember='noa';p.hp=31;
 p.attrs={body:2,reflex:2,tech:2,perception:2,charisma:2,will:2};
 p.gear={handL:null,handR:'cf_sting',body:'cf_vest',layer:null};
 p.gears={noa:{...p.gear},test_mate:{handL:null,handR:'glasshot',body:'cf_vest',layer:'layer_flex'}};
 p.members={noa:{hp:31,attrs:{...p.attrs},level:1,xp:0,points:0},test_mate:{hp:25,attrs:{...p.attrs},level:1,xp:0,points:0}};
 State.inv={layer_ap6:1,acc_ap_a6:1};
 const ctxState={id:'test_mate',canAct:true,inBattle:false};
 const api={inventoryContext:()=>ctxState,party:[{id:'noa'},{id:'test_mate'}]};
 const old=globalThis.document,host=new Node('host');
 globalThis.document={createElement:t=>new Node(t),body:new Node('body')};
 try{
  const panels=mountPanels(host,{api:()=>api});
  panels.toggleBag();
  const pane=host.find('invList');
  const select=id=>pane.querySelectorAll('[data-inv]').find(n=>n.dataset.inv===id).events.click({});
  select('layer_ap6');
  const html=pane.innerHTML;
  assert.match(html,/class="inv-compare"/);
  assert.match(html,/Защита экипировки/);
  assert.match(html,/Поглощение/);
  assert.match(html,/Изменение инициативы/);
  assert.match(html,/кинетический/);
  assert.match(html,/→/);
  assert.match(html,/class="(up|down)"/);
  const setBtn=pane.querySelectorAll('[data-equip-set]').find(b=>b.dataset.equipSet==='ap');
  assert.ok(setBtn,'set button present for set item');
  assert.match(html,/Надеть доступные части комплекта \(2\)/);
  assert.equal(/data-equip-set="ap"[^>]*\bdisabled\b/.test(html),false);
  // unavailable character: button present but disabled
  ctxState.canAct=false;
  panels.close('inv');panels.toggleBag();
  const pane2=host.find('invList');
  pane2.querySelectorAll('[data-inv]').find(n=>n.dataset.inv==='layer_ap6').events.click({});
  const html2=pane2.innerHTML;
  assert.match(html2,/Надеть доступные части комплекта \(2\)/);
  assert.match(html2,/data-equip-set="ap"[^>]*\bdisabled\b/);
  // Real mismatched equipment: medium EVA suit + heavy Monolith layer.
  // The actual item card must show the AP penalty (not only helper output).
  panels.close('inv'); ctxState.canAct=true;
  p.gears.test_mate.body='suit_evam4'; p.gears.test_mate.layer=null;
  State.inv.layer_monolith=1;
  panels.toggleBag();
  const pane3=host.find('invList');
  pane3.querySelectorAll('[data-inv]').find(n=>n.dataset.inv==='layer_monolith').events.click({});
  const html3=pane3.innerHTML;
  assert.match(html3,/Изменение ОД<\/span><b>0 → <em class="down">-2<\/em>/);
  assert.match(html3,/Изменение инициативы<\/span><b>0 → <em class="down">-2<\/em>/);
  panels.close('inv');
 }finally{globalThis.document=old;}
});

test('ASTRA-04Y: touch selection, comparison, member tabs and actual development views',async t=>{
 const {off,api}=setup();
 api.isTouch=true;api.party=[{id:'noa'},{id:'test_mate'}];
 const old=globalThis.document,media=globalThis.matchMedia;
 const host=new Node('host');
 globalThis.document={createElement:name=>new Node(name),body:new Node('body')};
 globalThis.matchMedia=()=>({matches:true});
 t.after(()=>{off();globalThis.document=old;globalThis.matchMedia=media;});
 State.player.gears.test_mate.layer='layer_kepler';
 State.player.gears.test_mate.accessory1='acc_kepler_a21';
 State.inv.head_kepler=1;
 const original=JSON.stringify(State.player.gears);
 const panels=mountPanels(host,{api:()=>api});
 panels.toggleBag();
 const pane=host.find('invList'),stats=host.find('invStats');
 const click=(key,id)=>pane.querySelectorAll('[data-'+key+']').find(b=>Object.values(b.dataset).includes(id)).events.click({pointerType:'touch'});
 assert.equal(pane.dataset.gearPage,'kit');
 assert.equal(pane.querySelectorAll('[data-tab]').length,5);
 click('doll','head');assert.equal(pane.dataset.gearPage,'pack');
 click('inv','head_kepler');assert.equal(pane.dataset.gearPage,'item');
 assert.match(pane.innerHTML,/class="inv-compare"/);
 assert.match(pane.innerHTML,/2 → <em class="up">3/);
 assert.equal(pane.querySelectorAll('[data-equip]')[0].dataset.equip,'head_kepler');
 click('page','kit');click('doll','body');click('doll','body');
 assert.equal(JSON.stringify(State.player.gears),original);
 const query=pane.querySelector.bind(pane);
 let child;
 pane.querySelector=selector=>{
   if(selector!=='.inv')return query(selector);
   child=new Node('div');child.className='inv inv-sheet';return child;
 };
 for(const [tab,cls] of [['grow','gr gr-v2'],['classes','ct'],['talents','tt'],['drone','dr-loadout']]){
   click('tab',tab);
   assert.equal(pane.dataset.tabView,tab);assert.ok(stats.hidden);
   assert.equal(pane.querySelectorAll('[data-inv]').length,0);
   assert.ok(child.innerHTML.includes('class="'+cls+'"'),tab);
   assert.ok(pane.innerHTML.includes('test_mate:'+tab));
   if(tab==='talents'){
     const ranks=child.querySelectorAll('[data-tt-rank]');
     assert.equal(ranks.length,3);
     ranks[1].events.click();
     assert.match(child.innerHTML,/data-tt-rank="2" aria-pressed="true"/);
   }
 }
 click('tab','gear');
 assert.ok(!stats.hidden);
 assert.equal(pane.querySelectorAll('[data-doll]').length,9);
 assert.equal(pane.querySelectorAll('[data-open-drone]').length,1);
 assert.equal(JSON.stringify(State.player.gears),original);
 panels.close('inv');
});

// The existing panel mock stores HTML. Model the sheet and its buttons too,
// so rerendering disconnects the focused control like a real innerHTML write.
class InventoryNode extends Node {
 isConnected=true;
 scrollTop=0;
 controls=[];
 focus(){if(!this.disabled&&this.isConnected)document.activeElement=this;}
 closest(sel){return sel==='button'&&this.tagName==='button'?this:null;}
 hasAttribute(key){return this.getAttribute(key)!==null;}
 getAttribute(key){return this.attrs?.[key]??null;}
 getClientRects(){return this.isConnected?[{}]:[];}
 contains(node){return node===this||this.controls.includes(node)||!!this.sheet?.contains(node);}
 click(){if(!this.disabled){this.focus();this.events.click?.({target:this,detail:0,stopPropagation(){}});}}
 set innerHTML(value){
   for(const b of this.controls)b.isConnected=false;
   if(this.sheet){this.sheet.innerHTML='';this.sheet.isConnected=false;}
   super.innerHTML=value;
   this.controls=[];this.sheet=null;
   if(value.includes('class="inv inv-sheet ')){
     this.sheet=new InventoryNode('div');this.sheet.className='inv inv-sheet';
   }
   for(const [,raw] of value.matchAll(/<button\b([^>]*)>/g)){
     const b=new InventoryNode('button');b.attrs={};b.disabled=/\sdisabled\b/.test(raw);
     for(const [,key,v] of raw.matchAll(/\b(data-[\w-]+|aria-pressed|aria-description)(?:="([^"]*)")?/g)){
       b.attrs[key]=v??'';
       if(key.startsWith('data-'))b.dataset[key.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]=v??'';
     }
     this.controls.push(b);
   }
 }
 get innerHTML(){return super.innerHTML;}
 querySelectorAll(sel){
   if(sel==='.inv'||sel==='.inv-sheet')return this.sheet?[this.sheet]:[];
   const match=/^\[(data-[\w-]+)(?:="([^"]*)")?\]$/.exec(sel);
   if(!match)return super.querySelectorAll(sel);
   const [,key,v]=match;
   return [...this.controls,...(this.sheet?.controls||[])].filter(n=>n.hasAttribute(key)&&(v===undefined||n.attrs[key]===v));
 }
}
test('ASTRA-04Y: keyboard tabs, mobile drill-down, Escape, I and close restore the actual controls',async t=>{
 const {api,off}=setup();
 api.party=[{id:'noa'},{id:'test_mate'}];
 const old=globalThis.document,media=globalThis.matchMedia;
 const host=new InventoryNode('host'),trigger=new InventoryNode('button');
 globalThis.document={createElement:name=>new InventoryNode(name),body:new InventoryNode('body'),activeElement:trigger};
 let mobile=true;globalThis.matchMedia=()=>({matches:mobile});
 t.after(()=>{off();globalThis.document=old;globalThis.matchMedia=media;});
 const panels=mountPanels(host,{api:()=>api}),root=host.find('inv'),pane=host.find('invList');
 const key=(key,code=key)=>root.events.keydown({target:document.activeElement,key,code,preventDefault(){},stopPropagation(){}});
 const control=selector=>pane.querySelector(selector);
 panels.toggleBag();
 assert.equal(document.activeElement.dataset.tab,'gear');
 key('ArrowRight');assert.equal(document.activeElement.dataset.tab,'grow');
 key('ArrowRight');assert.equal(document.activeElement.dataset.tab,'classes');
 const skill=control('[data-ct-skill]');pane.sheet.scrollTop=195;
 skill.click();assert.equal(pane.dataset.inspect,'classes');
 assert.equal(pane.sheet.scrollTop,0);
 assert.equal(document.activeElement.dataset.sheetBack,'1');
 key('Escape');
 assert.ok(panels.isOpen('inv'));assert.equal(pane.dataset.inspect,undefined);
 assert.equal(pane.sheet.scrollTop,195);
 assert.equal(document.activeElement.dataset.ctSkill,skill.dataset.ctSkill);
 control('[data-tab="talents"]').click();
 const node=control('[data-tt-node="hardening"]');
 node.click();assert.equal(pane.dataset.inspect,'talents');
 control('[data-sheet-back]').click();assert.equal(document.activeElement.dataset.ttNode,'hardening');
 control('[data-tab="gear"]').click();
 control('[data-doll="body"]').click();assert.equal(pane.dataset.gearPage,'item');
 key('Escape');assert.equal(pane.dataset.gearPage,'kit');
 assert.equal(document.activeElement.dataset.doll,'body');
 key('i','KeyI');assert.equal(panels.isOpen('inv'),false);
 assert.equal(document.activeElement,trigger);
 mobile=false;panels.toggleBag();panels.setInvTab('talents');
 control('[data-tt-node="hardening"]').click();assert.equal(pane.dataset.inspect,undefined);
 assert.equal(document.activeElement.dataset.ttNode,'hardening');
 key('Escape');assert.equal(document.activeElement,trigger);
 panels.toggleBag();host.find('invClose').click();
 assert.equal(document.activeElement,trigger);
});
test('UI-ACCEPT: mounted classes distinguish inspection, earned skill, next level and permission to commit',async t=>{
 const {mountClassTree}=await import('../src/ui2/class-tree.js');
 const old=globalThis.document;globalThis.document={};t.after(()=>{globalThis.document=old;});
 const pane=new InventoryNode('div'),calls=[];
 pane.className='inv-sheet';
 const progression={classChoices:[{level:3,classId:'tank',skillId:'tank_taunt'}]};
 const open=(level,canCommit)=>mountClassTree(pane,{level,canCommit,progression,onLearn:choice=>calls.push(choice)});
 const node=id=>pane.querySelector('[data-ct-skill="'+id+'"]');
 const action=id=>pane.querySelector('[data-ct-'+id+']');
 open(5,true);
 assert.equal(pane.querySelectorAll('[data-ct-skill]').length,18);
 assert.equal(node('tank_taunt').dataset.progress,'learned');
 assert.match(pane.innerHTML,/Танк · Провокация/);
 assert.equal(node('assault_charge').dataset.progress,'locked');
 assert.match(node('assault_charge').getAttribute('aria-description'),/уровень 6/);
 node('assault_charge').click();
 assert.equal(document.activeElement,node('assault_charge'));
 assert.equal(action('learn').disabled,true);
 assert.match(pane.innerHTML,/class="ct-metrics"/);
 assert.match(pane.innerHTML,/class="ct-passive"/);
 open(6,false);
 assert.equal(node('assault_charge').dataset.progress,'locked');
 assert.match(node('assault_charge').getAttribute('aria-description'),/вне боя/);
 open(6,true);
 assert.equal(node('tank_intercept').dataset.progress,'available');
 assert.equal(node('assault_charge').dataset.progress,'available');
 node('assault_charge').click();
 action('learn').click();
 assert.equal(document.activeElement,action('confirm'));
 action('cancel').click();
 assert.equal(document.activeElement,action('learn'));
 assert.deepEqual(calls,[]);
 action('learn').click(); action('confirm').click();
 assert.deepEqual(calls,[{classId:'assault',skillId:'assault_charge'}]);
 assert.equal(progression.classChoices.length,1);
});

test('UI-ACCEPT: mounted talent ranks and real conditions stay independent from the preview path',async t=>{
 const {mountTalentTree}=await import('../src/ui2/talent-tree.js');
 const old=globalThis.document;globalThis.document={};t.after(()=>{globalThis.document=old;});
 const pane=new InventoryNode('div');pane.className='inv-sheet';
 const progression={talentChoices:[{rank:1,id:'hardening'}]};
 const open=body=>mountTalentTree(pane,{level:5,attrs:{body},canCommit:true,progression});
 const node=id=>pane.querySelector('[data-tt-node="'+id+'"]');
 const action=id=>pane.querySelector('[data-tt-'+id+']');
 open(3);
 assert.equal(pane.querySelectorAll('[data-tt-node]').length,24);
 assert.equal(node('hardening').dataset.progress,'learned');
 assert.equal(node('anchor').dataset.progress,'locked');
 assert.match(node('anchor').getAttribute('aria-description'),/атрибутов/);
 node('anchor').click();
 assert.match(pane.innerHTML,/data-met="false">Тело <b>3 \/ 4/);
 assert.equal(action('learn').disabled,true);
 open(4);
 assert.equal(pane.querySelector('[data-tt-rank="2"]').dataset.progress,'available');
 assert.equal(node('anchor').dataset.progress,'available');
 assert.equal(node('emergency').dataset.progress,'locked');
 node('signal').click();action('choose').click();
 node('anchor').click();
 assert.equal(action('choose').disabled,true,'preview needs its own prerequisite');
 assert.equal(action('learn').disabled,false,'the actual prerequisite is learned');
 assert.match(pane.innerHTML,/data-met="true">Тело <b>4 \/ 4/);
 action('clear').click();
 assert.equal(node('hardening').dataset.progress,'learned');
 assert.equal(progression.talentChoices.length,1);
 progression.talentChoices.push({rank:2,id:'anchor'});
 open(4);
 assert.match(pane.innerHTML,/tt-edge-saved" data-tt-edge="hardening:anchor"/);
});

test('UI-ACCEPT: compact progression CSS keeps the inspector return and active talent rank',async ()=>{
 const {readFileSync}=await import('node:fs');
 const css=readFileSync(new URL('../src/ui2/panels.css',import.meta.url),'utf8');
 const compact=css.slice(css.indexOf('@media(max-width:800px){',css.indexOf('#inv .tt-rank-tabs{display:none}')));
 assert.match(compact,/\[data-inspect\] \.inv-sheet-back\{display:inline-flex/);
 assert.match(compact,/\[data-inspect="classes"\] \.ct>:not\(\.ct-detail\)/);
 assert.match(compact,/\[data-inspect="talents"\] \.tt>:not\(\.tt-detail\)/);
 assert.match(compact,/\.tt-rank-tabs\{display:grid/);
 assert.match(compact,/\.tt-tier\[data-rank-current="false"\]\{display:none/);
});

test('ASTRA-04Y: choosing, cancelling and confirming a talent keeps focus and commits only once',async t=>{
 const {mountTalentTree}=await import('../src/ui2/talent-tree.js');
 const old=globalThis.document;
 globalThis.document={};t.after(()=>{globalThis.document=old;});
 const container=new InventoryNode('div'),learned=[];
 container.className='inv-sheet';
 mountTalentTree(container,{level:2,attrs:{body:9,tech:9,will:9,reflex:9,perception:9,charisma:9},
   progression:{},canCommit:true,onLearn:id=>learned.push(id)});
 const click=k=>container.querySelector('[data-tt-'+k+']').click();
 click('learn');assert.ok(document.activeElement.hasAttribute('data-tt-confirm'));
 click('cancel');assert.ok(document.activeElement.hasAttribute('data-tt-learn'));
 assert.deepEqual(learned,[]);
 click('learn');click('confirm');assert.deepEqual(learned,['hardening']);
});

test('UI-ACCEPT / RPG-01: mounted gear card compares both sockets, respects member and available set parts',t=>{
 const {off,api}=setup();
 api.party=[{id:'noa'},{id:'test_mate'}];
 const old=globalThis.document,host=new InventoryNode('host');
 globalThis.document={createElement:tag=>new InventoryNode(tag),body:new InventoryNode('body')};
 t.after(()=>{off();globalThis.document=old;});
 State.player.gears.test_mate.accessory1='acc_kepler_a21';
 State.inv={acc_ap_a6:1,layer_ap6:1,medkit:2};
 const panels=mountPanels(host,{api:()=>api});
 panels.toggleBag();
 const pane=host.find('invList'),button=selector=>pane.querySelector(selector);
 const card=()=>pane.innerHTML.split('<aside class="inv__detail')[1];
 assert.equal(pane.dataset.tabView,'gear');
 assert.match(pane.innerHTML,/class="inv__left r7-scroll" aria-label="СНАРЯЖЕНИЕ"/);
 assert.match(pane.innerHTML,/class="inv__right r7-scroll" aria-label="РЮКЗАК"/);
 assert.match(pane.innerHTML,/class="slot__empty">пусто/);
 assert.match(pane.innerHTML,/class="bcell__count">×2/);
 const accessory=button('[data-inv="acc_ap_a6"]');
 assert.equal(typeof accessory.events.pointerenter,'function');
 accessory.click();
 assert.equal(document.activeElement,button('[data-inv="acc_ap_a6"]'));
 const html=card();
 const previews=html.split('<section class="previewbox"').slice(1);
 assert.equal(previews.length,2);
 for(const [i,preview] of previews.entries()){
   assert.ok(preview.includes('АКСЕССУАР '+(i+1)+' · '+inventoryTarget(api).p.name));
   const from=i===0?ITEMS.acc_kepler_a21.name:'пусто';
   assert.ok(preview.includes(from+' → <strong>'+ITEMS.acc_ap_a6.name+'</strong>'));
   const comparison=preview.indexOf('Сейчас → после установки');
   assert.ok(comparison>0 && comparison<preview.indexOf('<details class="setbox'));
 }
 assert.equal(html.indexOf('data-equip-set')<html.indexOf('inv-compare'),true);
 assert.ok(html.lastIndexOf('inv-compare')<html.indexOf('detail__desc'));
 assert.equal(button('[data-equip-set="ap"]').disabled,false);
 assert.deepEqual(pane.querySelectorAll('[data-equip]').map(b=>b.dataset.slot),['accessory1','accessory2']);
 button('[data-member-step="-1"]').click();
 assert.equal(button('[data-equip-set="ap"]').disabled,true);
 button('[data-equip-set="ap"]').click();
 assert.equal(State.inv.acc_ap_a6,1);
 assert.ok(!card().includes(ITEMS.acc_kepler_a21.name));
 button('[data-member-step="1"]').click();
 button('[data-inv="medkit"]').click();
 assert.equal(button('[data-equip-set]'),null);
 assert.equal(button('[data-use="medkit"]').disabled,false);
 assert.equal(button('[data-drop="medkit"]').disabled,true);
 button('[data-filter="head"]').click();
 assert.match(card(),/По этому фильтру предметов нет/);
 assert.ok(!card().includes('inv-compare'));
 panels.close('inv');
});

test('Set action in item card equips available parts of the viewed companion, with no Codex button',async t=>{
 const {off,api}=setup();api.party=[{id:'noa'},{id:'test_mate'}];
 const old=globalThis.document;const root=new Node('host');
 globalThis.document={createElement:name=>new Node(name),body:new Node('body')};
 t.after(()=>{off();globalThis.document=old;});
 State.inv.head_kepler=1;State.inv.layer_kepler=1;
 const panels=mountPanels(root,{api:()=>api});panels.toggleBag();const pane=root.find('invList');
 const click=(key,id)=>pane.querySelectorAll('[data-'+key+']').find(b=>Object.values(b.dataset).includes(id)).events.click({pointerType:'touch'});
 const original=JSON.stringify(Items.gearOf('noa'));
 click('inv','head_kepler');assert.equal(pane.querySelectorAll('[data-inv-codex]').length,0);
 assert.ok(pane.innerHTML.indexOf('inv-compare')<pane.innerHTML.indexOf('detail__desc'));
 click('equip-set','kepler');
 assert.equal(Items.equipped('head','test_mate'),'head_kepler');assert.equal(Items.equipped('layer','test_mate'),'layer_kepler');
 click('doll','head');
 assert.equal(pane.querySelectorAll('[data-equip-set]').length,0,'no button when all owned parts are worn');
 assert.equal(JSON.stringify(Items.gearOf('noa')),original);
 panels.close('inv');
});


test('PROG-COMPANION-ATTR-01 mounted inventory spends selected companion and stale button cannot spend Noah',async t=>{
 const {off,api}=setup();api.party=[{id:'noa'},{id:'test_mate'}];api.inventoryContext=()=>({id:'noa',inBattle:false,canAct:true});
 setPartyActionGuard((id,action)=>action!=='spend'||['noa','test_mate'].includes(id));
 const old=globalThis.document,media=globalThis.matchMedia,root=new InventoryNode('host'),trigger=new InventoryNode('button');
 globalThis.document={createElement:name=>new InventoryNode(name),body:new InventoryNode('body'),activeElement:trigger};globalThis.matchMedia=()=>({matches:false});
 t.after(()=>{off();globalThis.document=old;globalThis.matchMedia=media;});
 const panels=mountPanels(root,{api:()=>api});panels.toggleBag();const pane=root.find('invList');
 const member=Items.member('test_mate'),noah={body:State.player.attrs.body,points:State.player.points};
 pane.querySelector('[data-member-step="1"]').click();panels.setInvTab('grow');
 assert.equal(Items.activeMemberId(),'noa');assert.equal(pane.querySelectorAll('[data-spend]').length,6);
 const plus=pane.querySelector('[data-spend="body"]');assert.ok(plus);plus.click();
 assert.equal(member.attrs.body,4);assert.equal(member.points,0);assert.equal(pane.querySelectorAll('[data-spend]').length,0);assert.deepEqual({body:State.player.attrs.body,points:State.player.points},noah);
 pane.querySelector('[data-member-step="1"]').click();
 plus.events.click({target:plus,detail:0,stopPropagation(){}});
 assert.deepEqual({body:State.player.attrs.body,points:State.player.points},noah);assert.equal(member.attrs.body,4);assert.equal(Items.activeMemberId(),'noa');
 panels.close('inv');
});
