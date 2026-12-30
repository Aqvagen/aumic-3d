import test from 'node:test';
import assert from 'node:assert/strict';
import catalog from '../assets/data/merchants.json' with {type:'json'};
import {readMerchant,planMerchantTrade,applyMerchantTrade,merchantDialogueAllowed} from '../src/core/merchant-service.js';
globalThis.window={};
const memory=new Map();globalThis.localStorage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,String(v)),removeItem:k=>memory.delete(k)};
const {ITEMS}=await import('../src/data.js');
const {Game,State,Save,Items,Merchant,Dialogue,Bus,setDroneMutationGuard}=await import('../src/core.js');
const {patchState}=await import('../src/core/state.js');
// Test-only prices/stock, NOT an approved in-game merchant or economy.
const fakeVendor={enabled:true,location:'loc_main',requiresFlags:['fixture_allowed'],forbiddenFlags:['fixture_closed'],
 items:{medkit:{stock:3,buyPrice:10,sellPrice:4},grenade_frag:{stock:2,buyPrice:9},keycard2:{stock:1,buyPrice:5,sellPrice:2}}};
const fake={vendors:{fixture_a:fakeVendor,fixture_b:{...fakeVendor,items:{medkit:{stock:7,buyPrice:12,sellPrice:3}}}}};
const request={vendorId:'fixture_a',itemId:'medkit',action:'buy',quantity:1};
function reset(){
 memory.clear();Game.newGame(1,{intro:false});
 State.player.location='loc_main';State.player.credits=25;State.inv={medkit:1,grenade_frag:1,keycard2:1};
 State.flags.fixture_allowed=true;delete State.flags.fixture_closed;
}
const snapshot=()=>JSON.stringify([State.player.credits,State.inv,State.world,State.flags,State.quests]);
const trade=(r)=>patchState(s=>applyMerchantTrade(s,fake,ITEMS,{...request,...r}));
const read=(id='fixture_a')=>readMerchant(State,fake,ITEMS,id);
test('production catalog contains only four existing consumables, not equipment or quests',()=>{
 reset();const before=snapshot();
 const ids=Object.values(catalog.vendors).flatMap(v=>Object.keys(v.items)).sort();
 assert.deepEqual(ids,['grenade_flash','grenade_smoke','medkit','stimulator']);
 for(const vendor of Object.values(catalog.vendors))for(const [id,row] of Object.entries(vendor.items)){
  assert.ok(ITEMS[id]);assert.notEqual(ITEMS[id].quest,true);
  assert.ok(!ITEMS[id].slot);assert.equal(row.sellPrice,Math.floor(row.buyPrice*0.4));
 }
 assert.equal(Merchant.info('vonom').ok,false);
 assert.equal(Merchant.trade({...request,vendorId:'vonom'}).ok,false);assert.equal(snapshot(),before);
});
test('actual Vonom dialogue opens the merchant, then real intent buys/sells and saves stock',()=>{
 reset();State.player.location='loc_medbay';State.flags.registered=true;State.flags.f_arrival_onboarding_complete=true;
 const views=[],opens=[];const offView=Bus.on('dialogue',v=>views.push(v)),offOpen=Bus.on('merchant:open',v=>opens.push(v));
 try{
  assert.equal(Dialogue.start('vonom.office.hub'),true);
  assert.equal(views.at(-1).id,'vonom.office.first');
  assert.ok(views.at(-1).choices.some(c=>c.id==='sq11_ask'));
  const choice=views.at(-1).choices.find(c=>c.id==='merchant_trade');assert.ok(choice);
  assert.equal(Dialogue.choose(choice.index),true);
  assert.equal(Dialogue.active,false);assert.equal(opens.length,1);assert.equal(opens[0].vendorId,'vonom');
  assert.deepEqual(Merchant.info('vonom').items.map(r=>[r.id,r.stock,r.buyPrice,r.sellPrice]),[['medkit',5,8,3],['stimulator',2,12,4]]);
  const beforeQuest=JSON.stringify(State.quests);
  const req={vendorId:'vonom',itemId:'medkit',action:'buy',quantity:2};
  const bought=Merchant.trade(req);assert.equal(bought.ok,true);assert.equal(bought.result.total,16);
  assert.equal(State.player.credits,9);assert.equal(Items.count('medkit'),3);
  const sold=Merchant.trade({...req,action:'sell',quantity:1});assert.equal(sold.ok,true);assert.equal(sold.result.total,3);
  assert.equal(State.player.credits,12);assert.equal(Items.count('medkit'),2);
  assert.equal(Merchant.info('vonom').items[0].stock,4);
  assert.equal(JSON.stringify(State.quests),beforeQuest);
  const save=JSON.parse(Save.serialize());
  assert.equal(Save.apply(save),true);assert.equal(Merchant.info('vonom').items[0].stock,4);
  const deniedBefore=snapshot();assert.equal(Merchant.trade({...req,itemId:'cf_vest',action:'sell'}).ok,false);assert.equal(snapshot(),deniedBefore);
  State.player.location='loc_main';assert.equal(Merchant.info('vonom').ok,false);
 }finally{offView();offOpen();if(Dialogue.active)Dialogue.end();}
});
test('actual registration unlocks Vonom trade in public Arrival dialogue, and stock follows him to the office',()=>{
 reset();
 const views=[],opens=[];const offView=Bus.on('dialogue',v=>views.push(v)),offOpen=Bus.on('merchant:open',v=>opens.push(v));
 const req={vendorId:'vonom',itemId:'medkit',action:'buy',quantity:1};
 const available=()=>views.at(-1).choices.find(c=>c.id==='merchant_trade');
 try{
  // Existing public NPC interaction prior to registration: no trade.
  assert.equal(Dialogue.start('vonom.hub'),true);assert.equal(available(),undefined);
  assert.equal(Merchant.info('vonom').ok,false);assert.equal(Merchant.trade(req).ok,false);
  Dialogue.end();
  // Actual Cross registration dialogue, not a fabricated flag or reward.
  assert.equal(Dialogue.start('cross.hub'),true);assert.equal(Dialogue.choose('reg_start'),true);
  assert.equal(Dialogue.choose('verify_help'),true);assert.equal(State.flags.registered,true);
  assert.equal(!!State.flags.f_arrival_onboarding_complete,false);Dialogue.end();
  assert.equal(Dialogue.start('vonom.hub'),true);assert.equal(views.at(-1).id,'vonom.hub');
  assert.ok(views.at(-1).choices.some(c=>c.id==='start_medcheck'));
  assert.ok(available());assert.equal(Dialogue.choose(available().index),true);
  assert.equal(opens.at(-1).vendorId,'vonom');
  assert.equal(Merchant.trade(req).ok,true);assert.equal(State.player.credits,17);
  assert.equal(Merchant.info('vonom').items[0].stock,4);
  // Existing after-medcheck questions hub, still before full onboarding.
  State.flags.f_arrival_medcheck_done=true;
  assert.equal(Dialogue.start('vonom.hub'),true);assert.equal(Dialogue.choose('after_topics'),true);
  assert.equal(views.at(-1).id,'vonom.after.hub');assert.ok(available());
  assert.equal(Dialogue.choose('merchant_trade'),true);assert.equal(opens.at(-1).vendorId,'vonom');
  assert.equal(Merchant.info('vonom').items[0].stock,4);
  // Office cannot be accessed while the public actor is still in Arrival.
  State.player.location='loc_medbay';assert.equal(Merchant.info('vonom').ok,false);
  assert.equal(merchantDialogueAllowed(State,catalog,'vonom','vonom.office.hub'),false);
  State.player.location='loc_main';State.flags.f_arrival_onboarding_complete=true;
  assert.equal(Merchant.info('vonom').ok,false);assert.equal(Merchant.trade(req).ok,false);
  // Once the actual scripted NPC relocation occurs, same vendor ID and stock.
  State.player.location='loc_medbay';
  assert.equal(merchantDialogueAllowed(State,catalog,'vonom','vonom.hub'),false);
  assert.equal(Dialogue.start('vonom.office.hub'),true);assert.ok(available());
  assert.equal(Dialogue.choose('merchant_trade'),true);assert.equal(opens.length,3);
  assert.equal(Merchant.info('vonom').items[0].stock,4);
  assert.deepEqual(Object.keys(State.world.merchantStock),['vonom']);
  assert.equal(Save.apply(JSON.parse(Save.serialize())),true);assert.equal(Merchant.info('vonom').items[0].stock,4);
  State.world.arrivalSecurity={deadNpcs:['vonom']};assert.equal(Merchant.info('vonom').ok,false);
  delete State.world.arrivalSecurity;delete State.flags.registered;
  assert.equal(Merchant.info('vonom').ok,false);
 }finally{offView();offOpen();if(Dialogue.active)Dialogue.end();}
});
test('Wexler trade is repeatable after a resolved peaceful SQ01, but closes for removal/fight/death or battle',()=>{
 reset();State.player.location='loc_cargo_warehouse';State.flags.registered=true;State.flags.f_sq01_resolved=true;
 const views=[],opens=[];const offView=Bus.on('dialogue',v=>views.push(v)),offOpen=Bus.on('merchant:open',v=>opens.push(v));
 try{
  assert.equal(Dialogue.start('martin_wexler.hub'),true);assert.equal(views.at(-1).id,'martin_wexler.after');
  assert.ok(views.at(-1).choices.some(c=>c.id==='sq01_bye'));
  assert.equal(Dialogue.choose('merchant_trade'),true);assert.equal(opens[0].vendorId,'martin_wexler');
  const req={vendorId:'martin_wexler',itemId:'grenade_smoke',action:'buy',quantity:1};
  assert.equal(Merchant.trade(req).ok,true);assert.equal(State.player.credits,13);assert.equal(Items.count('grenade_smoke'),1);
  assert.equal(Dialogue.start('martin_wexler.hub'),true);assert.equal(Dialogue.choose('merchant_trade'),true);assert.equal(opens.length,2);
  for(const flag of ['f_sq01_fight_manager','f_sq01_manager_removed']){
   State.flags[flag]=true;const before=snapshot();assert.equal(Merchant.info('martin_wexler').ok,false);
   assert.equal(Merchant.trade(req).ok,false);assert.equal(snapshot(),before);delete State.flags[flag];
  }
  State.world.arrivalSecurity={deadNpcs:['martin_wexler']};assert.equal(Merchant.info('martin_wexler').ok,false);
  delete State.world.arrivalSecurity;setDroneMutationGuard(()=>false);assert.equal(Merchant.trade(req).ok,false);
  setDroneMutationGuard(()=>true);delete State.flags.registered;assert.equal(Merchant.info('martin_wexler').ok,false);
 }finally{setDroneMutationGuard(()=>true);offView();offOpen();if(Dialogue.active)Dialogue.end();}
});
test('authoritative fixture purchase/sale is atomic, priced by catalog and per-vendor stock persists across actual save/load',()=>{
 reset();const before=snapshot();assert.equal(read().items.find(r=>r.id==='medkit').stock,3);assert.equal(snapshot(),before);
 const plan=planMerchantTrade(State,fake,ITEMS,{...request,quantity:2,unitPrice:1});assert.equal(plan.receipt.total,20);assert.equal(snapshot(),before);
 const buy=trade({quantity:2,unitPrice:1});assert.equal(buy.ok,true);assert.equal(buy.receipt.total,20);
 assert.equal(State.player.credits,5);assert.equal(Items.count('medkit'),3);assert.equal(read().items.find(r=>r.id==='medkit').stock,1);
 const sale=trade({action:'sell',quantity:1});assert.equal(sale.ok,true);assert.equal(State.player.credits,9);assert.equal(Items.count('medkit'),2);
 assert.equal(read().items.find(r=>r.id==='medkit').stock,2);assert.equal(read('fixture_b').items[0].stock,7);
 const serialized=JSON.parse(Save.serialize());assert.equal(serialized.world.merchantStock.fixture_a.medkit,2);
 assert.equal(Save.apply(serialized),true);assert.equal(read().items.find(r=>r.id==='medkit').stock,2);assert.equal(read('fixture_b').items[0].stock,7);
 assert.equal(State.player.credits,9);assert.equal(Items.count('medkit'),2);
 const legacy=JSON.parse(Save.serialize());delete legacy.world.merchantStock;
 assert.equal(Save.apply(legacy),true);assert.equal(read().items.find(r=>r.id==='medkit').stock,3);
 assert.equal(State.world.merchantStock,undefined);
});
test('invalid quantities, credit/stock limits, protected and unlisted sales, flags and location refuse without mutation',()=>{
 reset();
 const cases=[
 [{quantity:0},'invalid_quantity'],[{quantity:-1},'invalid_quantity'],[{quantity:1.5},'invalid_quantity'],[{quantity:'1'},'invalid_quantity'],
 [{quantity:4},'insufficient_stock'],[{quantity:3},'insufficient_credits'],[{action:'sell',quantity:2},'insufficient_inventory'],
 [{itemId:'grenade_frag',action:'sell'},'not_sellable'],[{itemId:'keycard2',action:'sell'},'item_protected'],
 [{itemId:'__proto__'},'no_item'],[{itemId:'pulse_rifle',action:'sell'},'no_item'],[{vendorId:'__proto__'},'no_vendor']
 ];
 for(const [r,error] of cases){const before=snapshot();assert.equal(trade(r).error,error);assert.equal(snapshot(),before);}
 const flagState=()=>{const before=snapshot();assert.equal(trade({}).error,'vendor_unavailable');assert.equal(snapshot(),before);};
 State.flags.fixture_closed=true;flagState();delete State.flags.fixture_closed;
 delete State.flags.fixture_allowed;flagState();State.flags.fixture_allowed=true;
 State.player.location='elsewhere';flagState();
});
test('zero remains exhausted after save/load; malformed persisted stock is not silently refilled',()=>{
 reset();State.player.credits=100;
 assert.equal(trade({quantity:3}).ok,true);assert.equal(read().items.find(r=>r.id==='medkit').stock,0);
 assert.equal(Save.apply(JSON.parse(Save.serialize())),true);
 const before=snapshot();assert.equal(trade({}).error,'insufficient_stock');assert.equal(snapshot(),before);
 State.world.merchantStock.fixture_a.medkit=-1;
 const invalid=snapshot();assert.equal(trade({}).error,'invalid_stock');assert.equal(snapshot(),invalid);
});

test('inherited request/catalog/permission/stock fields are not authoritative, including explicit prototype IDs',()=>{
 reset();
 const before=snapshot();
 const inheritedRequest=Object.create(request);
 assert.equal(planMerchantTrade(State,fake,ITEMS,inheritedRequest).error,'invalid_action');
 const inheritedQuantity=Object.assign(Object.create({quantity:1}),{vendorId:'fixture_a',itemId:'medkit',action:'buy'});
 assert.equal(planMerchantTrade(State,fake,ITEMS,inheritedQuantity).error,'invalid_quantity');
 const variants=[
  [Object.create({vendors:fake.vendors}),'no_vendor'],
  [{vendors:{fixture_a:Object.create(fakeVendor)}},'vendor_unavailable'],
  [{vendors:{fixture_a:Object.assign(Object.create({enabled:true}),{location:'loc_main',items:fakeVendor.items})}},'vendor_unavailable'],
  [{vendors:{fixture_a:Object.assign(Object.create({location:'loc_main'}),{enabled:true,items:fakeVendor.items})}},'vendor_unavailable'],
  [{vendors:{fixture_a:Object.assign(Object.create({items:fakeVendor.items}),{enabled:true,location:'loc_main'})}},'vendor_unavailable'],
  [{vendors:{fixture_a:Object.assign(Object.create({requiresFlags:[]}),{enabled:true,location:'loc_main',items:fakeVendor.items})}},'vendor_unavailable'],
  [{vendors:{fixture_a:{...fakeVendor,items:{medkit:Object.assign(Object.create({stock:9}),{buyPrice:10})}}}},'invalid_catalog'],
  [{vendors:{fixture_a:{...fakeVendor,items:{medkit:Object.assign(Object.create({buyPrice:1}),{stock:9})}}}},'not_buyable']
 ];
 for(const [c,error] of variants)assert.equal(planMerchantTrade(State,c,ITEMS,request).error,error);
 const unsafeVendor=JSON.parse('{"vendors":{"__proto__":{"enabled":true,"location":"loc_main","items":{"medkit":{"stock":1,"buyPrice":1}}}}}');
 assert.equal(planMerchantTrade(State,unsafeVendor,ITEMS,{...request,vendorId:'__proto__'}).error,'no_vendor');
 const inheritedWorld={...State,world:Object.assign(Object.create({merchantStock:{fixture_a:{medkit:42}}}),State.world)};
 assert.equal(readMerchant(inheritedWorld,fake,ITEMS,'fixture_a').items.find(r=>r.id==='medkit').stock,3);
 const malformedWorld={...State,world:{...State.world,merchantStock:{fixture_a:undefined}}};
 assert.equal(planMerchantTrade(malformedWorld,fake,ITEMS,request).error,'invalid_stock');
 assert.equal(snapshot(),before);
});
test('stale quote revalidates actual permission and safe-integer result limits before committing',()=>{
 reset();const plan=planMerchantTrade(State,fake,ITEMS,request);assert.ok(plan.ok);
 State.flags.fixture_closed=true;
 let before=snapshot();assert.equal(trade({}).error,'vendor_unavailable');assert.equal(snapshot(),before);
 delete State.flags.fixture_closed;
 State.player.credits=Number.MAX_SAFE_INTEGER;
 before=snapshot();assert.equal(trade({action:'sell'}).error,'invalid_total');assert.equal(snapshot(),before);
 State.inv.medkit=Number.MAX_SAFE_INTEGER;
 before=snapshot();assert.equal(trade({}).error,'invalid_total');assert.equal(snapshot(),before);
 State.inv.medkit=1;State.player.credits=25;
 State.world.merchantStock={fixture_a:{medkit:Number.MAX_SAFE_INTEGER}};
 before=snapshot();assert.equal(trade({action:'sell'}).error,'invalid_total');assert.equal(snapshot(),before);
});
