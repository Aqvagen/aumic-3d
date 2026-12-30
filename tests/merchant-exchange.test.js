import test from 'node:test';
import assert from 'node:assert/strict';
import {readMerchant,planMerchantExchange,applyMerchantExchange,applyMerchantTrade} from '../src/core/merchant-service.js';
const items={a:{kind:'consumable'},b:{kind:'consumable'},c:{kind:'consumable'},d:{kind:'consumable'},q:{quest:true}};
const catalog={vendors:{merchant:{enabled:true,location:'room',items:{
 a:{stock:3,buyPrice:10,sellPrice:4},b:{stock:3,buyPrice:6,sellPrice:2},c:{stock:2,buyPrice:8,sellPrice:5},d:{stock:3,buyPrice:9,sellPrice:3},q:{stock:1,buyPrice:10,sellPrice:4}
}}}};
function fixture(credits=20){return {started:true,player:{location:'room',hp:10,credits},inv:{a:2,b:2,c:4,d:4,q:1},world:{},flags:{}};}
function request(s,buy=[],sell=[]){
 const data=readMerchant(s,catalog,items,'merchant');
 const lines=xs=>xs.map(([id,n],i)=>{const r=data.items.find(r=>r.id===id);return {itemId:id,quantity:n,stock:r?.stock,inventory:r?.inventory,unitPrice:undefined};});
 const buys=lines(buy),sells=lines(sell);
 for(const l of buys)l.unitPrice=data.items.find(r=>r.id===l.itemId)?.buyPrice;
 for(const l of sells)l.unitPrice=data.items.find(r=>r.id===l.itemId)?.sellPrice;
 return {vendorId:'merchant',revision:data.revision,credits:data.credits,buy:buys,sell:sells};
}
test('multiple rows in both directions commit once at authoritative net, sale funds purchase, duplicate revision rejected',()=>{
 const s=fixture(4),r=request(s,[['a',1],['b',1]],[['c',2],['d',1]]),before=structuredClone(s);
 const plan=planMerchantExchange(s,catalog,items,r);
 assert.equal(plan.ok,true);assert.equal(plan.receipt.buyTotal,16);assert.equal(plan.receipt.sellTotal,13);assert.equal(plan.receipt.net,3);
 assert.deepEqual(s,before);assert.equal(applyMerchantExchange(s,catalog,items,r).ok,true);
 assert.equal(s.player.credits,1);assert.deepEqual(s.inv,{a:3,b:3,c:2,d:3,q:1});
 assert.equal(s.world.merchantRevision,1);assert.deepEqual(s.world.merchantStock.merchant,{a:2,b:2,c:4,d:4});
 const after=structuredClone(s);assert.equal(applyMerchantExchange(s,catalog,items,r).error,'stale_offer');assert.deepEqual(s,after);
 assert.equal(readMerchant(JSON.parse(JSON.stringify(s)),catalog,items,'merchant').revision,1);
});
test('zero difference, receives credits, and legacy single trade advances same revision',()=>{
 const s=fixture(0);
 const zero=request(s,[['a',1]],[['c',2]]);assert.equal(applyMerchantExchange(s,catalog,items,zero).receipt.net,0);assert.equal(s.player.credits,0);
 const sale=request(s,[],[['d',2]]);assert.equal(applyMerchantExchange(s,catalog,items,sale).receipt.net,-6);assert.equal(s.player.credits,6);
 const old=request(s,[['b',1]],[]);assert.equal(applyMerchantTrade(s,catalog,items,{vendorId:'merchant',itemId:'b',action:'buy',quantity:1}).ok,true);
 assert.equal(s.world.merchantRevision,3);assert.equal(applyMerchantExchange(s,catalog,items,old).error,'stale_offer');
});
test('any invalid or stale row, insufficient balance, protected stock and same item across baskets fail atomically',()=>{
 const cases=[
  [s=>request(s,[['a',4]],[['c',2]]),'insufficient_stock'],
  [s=>request(s,[['a',1]],[['c',5]]),'insufficient_inventory'],
  [s=>request(s,[['a',3]],[['d',1]]),'insufficient_credits'],
  [s=>request(s,[['a',1]],[['a',1]]),'duplicate_item'],
  [s=>request(s,[['a',1],['a',1]],[]),'duplicate_item'],
  [s=>request(s,[['a',1]],[['q',1]]),'item_protected'],
  [s=>request(s,[['a',1]],[['unlisted',1]]),'no_item'],
  [s=>{const r=request(s,[['a',1]],[['c',1]]);r.sell[0].unitPrice=100;return r;},'stale_offer'],
  [s=>{const r=request(s,[['a',1]],[['c',1]]);r.sell[0].inventory=99;return r;},'stale_offer'],
  [s=>{const r=request(s,[['a',1]],[['c',1]]);delete r.buy[0].quantity;return r;},'invalid_quantity'],
  [s=>{const r=request(s,[['a',1]],[['c',1]]);r.credits++;return r;},'stale_offer'],
  [s=>{const r=request(s,[['a',1]],[['c',1]]);s.player.location='other';return r;},'vendor_unavailable']
 ];
 for(const [make,error] of cases){const s=fixture(),r=make(s),before=structuredClone(s);assert.equal(applyMerchantExchange(s,catalog,items,r).error,error);assert.deepEqual(s,before);}
});
test('overflows and malformed revision reject without mutation',()=>{
 let s=fixture(Number.MAX_SAFE_INTEGER),r=request(s,[],[['c',1]]),before=structuredClone(s);
 assert.equal(applyMerchantExchange(s,catalog,items,r).error,'invalid_total');assert.deepEqual(s,before);
 s=fixture();s.world.merchantRevision=Number.MAX_SAFE_INTEGER;r=request(s,[['a',1]],[]);before=structuredClone(s);
 assert.equal(applyMerchantExchange(s,catalog,items,r).error,'invalid_state');assert.deepEqual(s,before);
});

test('exact remaining credits can fund a mixed trade and leave a zero balance',()=>{
 const s=fixture(5),r=request(s,[['a',2]],[['c',3]]);
 const applied=applyMerchantExchange(s,catalog,items,r);
 assert.equal(applied.ok,true);assert.equal(applied.receipt.net,5);assert.equal(s.player.credits,0);
 assert.equal(s.inv.a,4);assert.equal(s.inv.c,1);assert.equal(s.world.merchantStock.merchant.a,1);assert.equal(s.world.merchantStock.merchant.c,5);
});
test('unsafe per-line multiplication and unsafe side totals reject before apparently cancelling net',()=>{
 const max=Number.MAX_SAFE_INTEGER;
 const big={vendors:{merchant:{enabled:true,location:'room',items:Object.fromEntries(['a','b','c','d'].map(id=>[id,{stock:3,buyPrice:max,sellPrice:max}]))}}};
 const build=(s,buy,sell)=>{const d=readMerchant(s,big,items,'merchant');const rows=xs=>xs.map(([id,n])=>{const row=d.items.find(r=>r.id===id);return {itemId:id,quantity:n,stock:row.stock,inventory:row.inventory,unitPrice:max};});return {vendorId:'merchant',revision:d.revision,credits:d.credits,buy:rows(buy),sell:rows(sell)};};
 for(const [buy,sell] of [
  [[['a',2]],[['c',2]]],
  [[['a',1],['b',1]],[['c',1],['d',1]]],
  [[['a',1]],[['c',2]]],
  [[['a',1]],[['c',1],['d',1]]]
 ]){
  const s=fixture(0),r=build(s,buy,sell),before=structuredClone(s);
  assert.equal(applyMerchantExchange(s,big,items,r).error,'invalid_total');assert.deepEqual(s,before);
 }
});
test('malformed quantity on second side, empty proposal and external inventory change all reject entire transaction',()=>{
 for(const quantity of [NaN,Infinity,-1,0,1.25,'1',Number.MAX_SAFE_INTEGER+1]){
  const s=fixture(),r=request(s,[['a',1]],[['c',quantity]]),before=structuredClone(s);
  assert.equal(applyMerchantExchange(s,catalog,items,r).error,'invalid_quantity');assert.deepEqual(s,before);
 }
 const s=fixture(),empty=request(s),before=structuredClone(s);
 assert.equal(applyMerchantExchange(s,catalog,items,empty).error,'invalid_offer');assert.deepEqual(s,before);
 const r=request(s,[['a',1]],[['c',1]]);s.inv.c--;const later=structuredClone(s);
 assert.equal(applyMerchantExchange(s,catalog,items,r).error,'stale_offer');assert.deepEqual(s,later);
});
