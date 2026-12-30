import test from 'node:test';
import assert from 'node:assert/strict';
import config from '../assets/data/config.json' with {type:'json'};
import arrival from '../assets/data/world/arrival.json' with {type:'json'};
import {createArrivalQueue} from '../src/world/arrival-queue.js';
import {projectArrivalNPCs} from '../src/core/arrival-world.js';
import {mountMerchant,merchantDialogueChoiceText} from '../src/ui2/merchant.js';

// Independent code-level ordinary campaign + live trade UI integration path.
// No real browser, user profile, disk save, debug flag, or direct inventory write.
globalThis.window={}; globalThis.location={search:''};
const storage=new Map();
globalThis.localStorage={
 getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)
};
const {loadModule,loadWorld}=await import('../src/world/loader.js'); await loadModule('arrival');
const {setupTransitions}=await import('../src/world/transitions.js');
const {arrivePartyGroup}=await import('../src/engine/party-locations.js');
const {Game, State, Bus, Save, Dialogue, Items, Games, Baggage, setBaggageMutationGuard, Facts, PartyGroups, Merchant, applyIntent}=await import('../src/core.js');
const {ITEMS}=await import('../src/data.js');
function testDOM(){
 class Node {
  constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.dataset={};this.events={};this.attrs={};this.isConnected=true;this.hidden=false;this.disabled=false;this.value='';this.textContent='';}
  append(...xs){for(const x of xs){x.parentNode=this;this.children.push(x);}}
  replaceChildren(...xs){for(const x of this.children)x.isConnected=false;this.children=[];this.append(...xs);}
  setAttribute(k,v){this.attrs[k]=String(v);}
  addEventListener(k,cb){this.events[k]=cb;}
  focus(){globalThis.document.activeElement=this;}
  remove(){this.parentNode.children=this.parentNode.children.filter(x=>x!==this);this.isConnected=false;}
  querySelectorAll(s){const tags=s.split(',').map(x=>x.trim().toUpperCase());return this.children.flatMap(x=>[...(tags.includes(x.tagName)?[x]:[]),...x.querySelectorAll(s)]);}
 }
 const previous=globalThis.document;globalThis.document={createElement:tag=>new Node(tag),activeElement:null};
 const host=new Node('main'),outside=new Node('button');host.append(outside);outside.focus();
 const findAll=(node,cls)=>[...(node.className===cls?[node]:[]),...node.children.flatMap(n=>findAll(n,cls))];
 return {host,outside,all:(cls)=>findAll(host,cls),one:(cls)=>findAll(host,cls)[0],restore:()=>{globalThis.document=previous;}};
}
const pick=id=>{const choices=Dialogue._view(State.dialogue.id).choices;
 assert.ok(choices.some(c=>c.id===id),id+' unavailable at '+State.dialogue.id);
 assert.equal(Dialogue.choose(id),true,id);
};
const available=id=>Dialogue._view(State.dialogue.id).choices.some(c=>c.id===id);
const room=arrival.rooms.find(r=>r.id==='loc_main');
const startTalk=id=>assert.equal(Dialogue.start(room.npcs.find(n=>n.id===id).dialogue),true,id);
const normalParty=()=>{assert.deepEqual(Object.keys(PartyGroups.sync({initialize:true}).participants),['noa']);assert.ok(!State.player.members?.test_mate);};
const stock=()=>Object.fromEntries(Merchant.info('vonom').items.map(r=>[r.id,r.stock]));
// ARR-D30-LOOT: isolated campaign after trading. The physical distance/LOS
// guard is covered in arrival-baggage; here we exercise transfers and saves.
async function verifyLootRoundTrip(){
 const world=await loadWorld({modules:['arrival']});
 function passDoor(tag,destination){
  const from=world.rooms.find(r=>r.id===State.player.location);
  const {position}=from.objects.find(o=>o.id===tag);
  const doors=setupTransitions(world,{group:{name:'room:'+from.id},props:{[tag]:{position,userData:{}}}},({roomId,spawn})=>{
   assert.equal(roomId,destination);
   State.player.partyGroups=arrivePartyGroup(PartyGroups.sync(),roomId,spawn);
   assert.ok(applyIntent('move',{...spawn,location:roomId}).ok);
   assert.ok(applyIntent('enterLocation',{locId:roomId}).ok);
  });
  assert.ok(doors.trigger(tag,position,State.player.access));
  assert.equal(State.player.location,destination);
 }
 const transfer=(direction,tag='library_3')=>applyIntent('baggageTransfer',
  {tag,roomId:'loc_main',direction,id:'medkit',count:1}).ok;
 const slot={silent:true,slot:'manual-2'};
 const meds=Items.count('medkit'),stims=Items.count('stimulator');
 assert.equal(Games.takeProp('main_crate'),true);
 assert.equal(Items.count('medkit'),meds+1);
 assert.equal(Items.count('stimulator'),stims+1);
 setBaggageMutationGuard(()=>State.player.location==='loc_main');
 try{
  assert.equal(transfer('deposit','intake_locker'),false);
  assert.equal(transfer('deposit'),true);
  passDoor('main_door','loc_corridor');
  assert.ok(applyIntent('saveGame',slot).ok);
  for(const reload of [false,true]){
   if(reload)assert.ok(applyIntent('loadGame',slot).ok);
   assert.equal(State.player.location,'loc_corridor');
   assert.equal(transfer('withdraw'),false);
   passDoor('corridor_door','loc_main');
   assert.equal(Items.count('medkit'),meds);
   assert.equal(Items.count('stimulator'),stims+1);
   assert.deepEqual(Baggage.rows().stored,[{id:'medkit',count:1}]);
   assert.equal(State.player.credits,13);
   assert.equal(Items.count('masklink'),1);
   assert.deepEqual(stock(),{medkit:3,stimulator:3});
   assert.equal(Games.takeProp('main_crate'),false);
   assert.equal(transfer('withdraw'),true);
   assert.equal(transfer('withdraw'),false);
   assert.deepEqual(Baggage.rows().stored,[]);
   assert.equal(Items.count('medkit'),meds+1);
   assert.equal(Games.takeProp('main_med'),true);
   assert.equal(Games.takeProp('main_med'),false);
   assert.equal(Items.count('medkit'),meds+2);
  }
 }finally{setBaggageMutationGuard(null);}
}

test('Ordinary New intro → waiting queue → Cross registration → actual Vonom modal purchase → manual slot reload',async()=>{
 storage.clear();
 assert.equal(Save.isDemo(),false);
 const intro=new Promise(resolve=>{const off=Bus.on('dialogue',v=>{if(v.id==='act1.intro'){off();resolve();}});});
 assert.equal(Game.newGame(1,{startingAttrs:{...config.player.attrs,body:4}}),true);
 await intro;
 normalParty();
 assert.deepEqual(State.inv,config.player.startInv);
 assert.equal(State.player.credits,config.player.credits);
 assert.equal(State.player.location,'loc_main');
 assert.equal(Items.count('masklink'),0);
 assert.equal(Merchant.info('vonom').ok,false);
 assert.equal(Dialogue.advance(),true);assert.equal(State.dialogue?.id,'act1.task');
 assert.equal(Dialogue.advance(),true);assert.equal(State.dialogue,null);
 assert.ok(applyIntent('enterLocation',{locId:'loc_main'}).ok);
 // Actual return-to-queue dialogue and queue controller. Nav resolver here is a
 // lightweight fixture; this does not claim physical browser movement.
 assert.equal(Dialogue.start('arrival_queue.conflict'),true);pick('queue_return');pick('queue_return_end');
 assert.equal(State.dialogue,null);
 const npcs=projectArrivalNPCs(room,State.flags,true,State.world.arrivalSecurity);
 const props=Object.fromEntries(npcs.map(({id,x,z})=>[id,{position:{x,z},rotation:{y:0},userData:{},visible:true}]));
 const queue=createArrivalQueue(room,props);queue.reset(State.flags);
 const reached=[];const ctx={flags:State.flags,positions:[],listener:room.arrivalQueue.lineBack,
 onQueueFact(id){if(Facts.set(id,true)){reached.push(id);Save.auto();}}};
 const nav={strictRoute:(_,to)=>[{...to}],resolve:(_,to)=>to};
 for(let i=0;i<400&&queue.dialogue(State.flags);i++)queue.update(.1,nav,ctx);
 assert.deepEqual(reached,['f_arrival_queue_first_done','f_arrival_queue_done']);
 assert.equal(queue.dialogue(State.flags),null);assert.equal(!!State.flags.f_arrival_queue_grudge,false);
 startTalk('cross');pick('reg_start');pick('verify_help');assert.equal(Dialogue.advance(),true);
 assert.equal(Items.count('masklink'),1);assert.equal(State.flags.registered,true);
 pick('topic_directions');pick('dir_vonom');assert.equal(Dialogue.advance(),true);pick('hub_end');
 assert.equal(State.dialogue,null);assert.equal(State.flags.f_arrival_route_vonom,true);
 assert.equal(!!State.flags.f_arrival_onboarding_complete,false);
 assert.equal(State.player.credits,25);assert.deepEqual(stock(),{medkit:5,stimulator:2});
 // Actual production modal, Merchant API, and same event sequence as ui2/index.
 const d=testDOM(),ui=mountMerchant(d.host,{merchant:Merchant,items:ITEMS,getInventory:()=>State.inv});
 let opening=null;const events=[];
 const offOpen=Bus.on('merchant:open',({vendorId,label})=>{
   events.push({vendorId,dialogue:State.dialogue});opening=ui.open(vendorId,label);
 });
 const offDialog=Bus.on('dialogue',()=>ui.close());
 const offLoaded=Bus.on('loaded',()=>ui.close());
 try{
  startTalk('vonom');assert.ok(available('start_medcheck'));const tradeChoice=Dialogue._view(State.dialogue.id).choices.find(c=>c.id==='merchant_trade');assert.equal(merchantDialogueChoiceText(tradeChoice),'Покажите, что у вас есть.');pick('merchant_trade');await opening;
  assert.equal(State.dialogue,null);assert.equal(ui.isOpen(),true);
  assert.deepEqual(events,[{vendorId:'vonom',dialogue:null}]);
  assert.equal(d.all('merchant-row').length,2);
  assert.deepEqual(d.all('merchant-row').map(n=>n.children[1].children[0].textContent),[ITEMS.medkit.name,ITEMS.stimulator.name]);
  assert.equal(d.all('merchant-player-row').length,Object.keys(State.inv).filter(id=>State.inv[id]>0&&ITEMS[id]).length);
  assert.equal(d.all('merchant-player-row').find(n=>n.dataset.item==='masklink').dataset.tradeable,'false');
  assert.equal(d.all('merchant-player-row').find(n=>n.dataset.item==='cf_sting').dataset.tradeable,'false');
  assert.equal(d.one('merchant-credits').textContent,'Баланс: 25 UCU');
  const qty=d.one('merchant-qty');qty.value='2';qty.events.input();
  assert.match(d.one('merchant-total').textContent,/16/);
  d.one('merchant-buy').events.click();
  const offerCard=d.all('merchant-player-row').find(n=>n.dataset.item==='stimulator');
  offerCard.events.click();assert.equal(d.one('merchant-buy').disabled,true);assert.equal(d.one('merchant-sell').disabled,false);
  d.one('merchant-sell').events.click();assert.match(d.one('merchant-net').textContent,/12/);
  assert.equal(State.player.credits,25);assert.deepEqual(stock(),{medkit:5,stimulator:2});
  const confirm=d.one('merchant-confirm');const first=confirm.events.click();confirm.events.click();await first;
  assert.equal(State.player.credits,13);assert.equal(Items.count('medkit'),config.player.startInv.medkit+2);
  assert.equal(Items.count('stimulator'),config.player.startInv.stimulator-1);
  assert.equal(d.one('merchant-credits').textContent,'Баланс: 13 UCU');
  assert.deepEqual(stock(),{medkit:3,stimulator:3});assert.equal(State.world.merchantRevision,1);
  assert.equal(d.one('merchant-confirm').disabled,true);
  const snapshot=Save.serialize();assert.equal(Merchant.trade({vendorId:'vonom',itemId:'cf_sting',action:'sell',quantity:1}).ok,false);
  // Compare relevant persistent data instead of serialization timestamp.
  assert.deepEqual(JSON.parse(Save.serialize()).inv,JSON.parse(snapshot).inv);
  assert.equal(State.player.credits,13);assert.deepEqual(stock(),{medkit:3,stimulator:3});
  d.one('merchant-close').events.click();assert.equal(ui.isOpen(),false);assert.equal(document.activeElement,d.outside);
  startTalk('vonom');pick('merchant_trade');await opening;
  assert.equal(d.one('merchant-credits').textContent,'Баланс: 13 UCU');
  // Prepare a second valid purchase, then cancel it before saving.
  d.one('merchant-buy').events.click();
  assert.equal(d.one('merchant-confirm').disabled,false);
  d.one('merchant-clear').events.click();
  assert.equal(d.one('merchant-confirm').disabled,true);
  assert.equal(State.world.merchantRevision,1);
  assert.deepEqual(stock(),{medkit:3,stimulator:3});d.one('merchant-close').events.click();
  assert.equal(Save.slots().find(s=>s.id==='manual-1').status,'empty');
  assert.ok(applyIntent('saveGame',{silent:true,slot:'manual-1'}).ok);
  const raw=[...storage].find(([k])=>k.endsWith(':slots:solo:manual-1'));
  assert.ok(raw);const saved=JSON.parse(raw[1]);
  assert.equal(saved.inv.masklink,1);assert.equal(saved.inv.medkit,12);assert.equal(saved.player.credits,13);
  assert.equal(saved.world.merchantStock.vonom.medkit,3);assert.equal(saved.world.merchantStock.vonom.stimulator,3);assert.equal(saved.world.merchantRevision,1);assert.equal(saved.inv.stimulator,1);
  assert.equal(Game.newGame(1,{intro:false}),true);normalParty();
  assert.equal(Items.count('masklink'),0);assert.equal(Merchant.info('vonom').ok,false);
  assert.ok(applyIntent('loadGame',{silent:true,slot:'manual-1'}).ok);
  normalParty();assert.equal(State.player.location,'loc_main');assert.equal(State.dialogue,null);
  assert.equal(Items.count('masklink'),1);assert.equal(Items.count('medkit'),12);assert.equal(State.player.credits,13);
  assert.deepEqual(stock(),{medkit:3,stimulator:3});
  startTalk('cross');assert.equal(available('reg_start'),false);pick('reg_questions');pick('hub_end');
  assert.equal(Items.count('masklink'),1);
  startTalk('vonom');pick('merchant_trade');await opening;assert.equal(ui.isOpen(),true);
  assert.deepEqual(stock(),{medkit:3,stimulator:3});
  assert.equal(storage.get(raw[0]),raw[1]);
  d.one('merchant-close').events.click();
  await verifyLootRoundTrip();
  assert.equal(storage.get(raw[0]),raw[1]);
 }finally{offOpen();offDialog();offLoaded();ui.destroy();d.restore();storage.clear();}
});
