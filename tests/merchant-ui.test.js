import test from 'node:test';
import assert from 'node:assert/strict';
import {mountMerchant,merchantQuantity,merchantQuote,merchantDialogueChoiceText,merchantInventoryRows,merchantOfferQuote} from '../src/ui2/merchant.js';
import {readMerchant,applyMerchantTrade,applyMerchantExchange} from '../src/core/merchant-service.js';
const items={medkit:{name:'Аптечка',use:{hp:20}},grenade_smoke:{name:'Тестовый предмет'},armor:{name:'Защитный слой',kind:'layer'},keycard:{name:'Пропуск',quest:true},stimulator:{name:'Стимулятор',kind:'consumable'}};
const catalog={vendors:{fixture:{enabled:true,location:'fixture',items:{
 medkit:{stock:3,buyPrice:10,sellPrice:4},grenade_smoke:{stock:0,buyPrice:6},stimulator:{stock:2,buyPrice:6,sellPrice:3}
}}}};
function fixture(){
 const state={started:true,player:{location:'fixture',hp:1,credits:25},inv:{medkit:2,armor:1,keycard:1,stimulator:2},world:{},flags:{}};
 const requests=[];
 const api={info:id=>readMerchant(state,catalog,items,id),
  trade:req=>{requests.push(req);const r=applyMerchantTrade(state,catalog,items,req);return r.ok?{ok:true,result:r.receipt}:r;},
  exchange:req=>{requests.push(req);const r=applyMerchantExchange(state,catalog,items,req);return r.ok?{ok:true,result:r.receipt}:r;}};
 return {state,requests,api};
}
function dom(){
 class Element{
  constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.dataset={};this.events={};this.attrs={};this.hidden=false;this.disabled=false;this.isConnected=true;this.value='';this.textContent='';}
  append(...children){for(const el of children){el.parentNode=this;this.children.push(el);}}
  replaceChildren(...children){this.children=[];this.append(...children);}
  setAttribute(key,value){this.attrs[key]=String(value);}
  addEventListener(name,cb){this.events[name]=cb;}
  focus(){document.activeElement=this;}
  remove(){this.parentNode.children=this.parentNode.children.filter(x=>x!==this);this.isConnected=false;}
  querySelectorAll(selector){
   const tags=selector.split(',').map(s=>s.trim().toUpperCase()),out=[];
   for(const e of this.children){if(tags.includes(e.tagName))out.push(e);out.push(...e.querySelectorAll(selector));}return out;
  }
 }
 globalThis.document={createElement:tag=>new Element(tag),activeElement:null};
 const host=new Element('main'),outside=new Element('button');host.append(outside);outside.focus();
 const findAll=(root,cls)=>[...(root.className?.split(' ').includes(cls)?[root]:[]),...root.children.flatMap(c=>findAll(c,cls))];
 return {host,outside,find:cls=>findAll(host,cls)[0],all:cls=>findAll(host,cls)};
}
const click=node=>node.events.click?.();
const row={id:'medkit',stock:3,inventory:2,buyPrice:10,sellPrice:4};
test('display quote accepts only safe positive integer quantities and correct stock/credit/owned constraints',()=>{
 for(const q of ['',0,-1,'2.5','1e2','9007199254740992'])assert.equal(merchantQuantity(q),null);
 assert.equal(merchantQuantity('2'),2);
 assert.deepEqual(merchantQuote(row,25,'2','buy'),{ok:true,total:20,quantity:2});
 assert.equal(merchantQuote(row,25,'3','buy').error,'insufficient_credits');
 assert.equal(merchantQuote({...row,stock:0},25,'1','buy').error,'insufficient_stock');
 assert.equal(merchantQuote(row,25,'3','sell').error,'insufficient_inventory');
 assert.equal(merchantQuote({...row,sellPrice:null},25,'1','sell').error,'not_sellable');
 assert.equal(merchantQuote({...row,buyPrice:Number.MAX_SAFE_INTEGER},25,'2','buy').error,'invalid_total');
});
test('both baskets: no mutation before confirm, opposing item rejected, explicit net and single mixed settlement',async()=>{
 const d=dom(),f=fixture(),ui=mountMerchant(d.host,{merchant:f.api,items,getInventory:()=>f.state.inv});
 await ui.open('fixture','Воном');
 assert.equal(d.all('merchant-side').length,2);
 assert.equal(d.find('merchant-vendor-list').children.length,3);
 assert.equal(d.find('merchant-player-list').children.length,4);
 for(const id of ['armor','keycard'])assert.equal(d.all('merchant-player-row').find(n=>n.dataset.item===id).dataset.tradeable,'false');
 assert.equal(d.all('merchant-row').find(n=>n.dataset.item==='grenade_smoke').dataset.tradeable,'false');
 const qty=d.find('merchant-qty');qty.value='2';qty.events.input();click(d.find('merchant-buy'));
 assert.equal(f.requests.length,0);assert.match(d.find('merchant-net').textContent,/20/);
 const med=d.all('merchant-player-row').find(n=>n.dataset.item==='medkit');click(med);
 assert.equal(d.find('merchant-sell').disabled,true);
 const stim=d.all('merchant-player-row').find(n=>n.dataset.item==='stimulator');click(stim);
 qty.value='2';qty.events.input();click(d.find('merchant-sell'));
 assert.equal(f.requests.length,0);assert.match(d.find('merchant-net').textContent,/14/);
 const minus=d.find('merchant-sell-basket').children[1].children[0].children[1];click(minus);
 assert.match(d.find('merchant-net').textContent,/17/);
 click(d.find('merchant-sell'));assert.match(d.find('merchant-net').textContent,/14/);
 const confirm=d.find('merchant-confirm'),first=click(confirm);click(confirm);await first;
 assert.equal(f.requests.length,1);assert.equal(f.requests[0].buy.length,1);assert.equal(f.requests[0].sell.length,1);
 assert.equal(f.requests[0].revision,0);assert.equal(f.requests[0].credits,25);
 assert.equal(f.state.player.credits,11);assert.equal(f.state.inv.medkit,4);assert.equal(f.state.inv.stimulator,undefined);
 assert.equal(f.state.inv.armor,1);assert.equal(f.state.inv.keycard,1);
 assert.equal(d.find('merchant-credits').textContent,'Баланс: 11 UCU');
 assert.equal(d.find('merchant-confirm').disabled,true);
 click(d.all('merchant-player-row').find(n=>n.dataset.item==='medkit'));click(d.find('merchant-sell'));
 assert.match(d.find('merchant-net').textContent,/Вы получаете 4/);click(d.find('merchant-clear'));
 assert.equal(d.find('merchant-confirm').disabled,true);
 ui.destroy();
});
test('offer quote permits sales to fund purchase, zero difference and rejects duplicate/stale eligibility',()=>{
 const data={vendorId:'fixture',revision:0,credits:0,items:[row,{id:'stimulator',stock:2,inventory:5,buyPrice:6,sellPrice:2}]};
 let q=merchantOfferQuote(data,new Map([['medkit',1]]),new Map([['stimulator',5]]));
 assert.equal(q.ok,true);assert.equal(q.net,0);
 q=merchantOfferQuote(data,new Map([['medkit',1]]),new Map([['stimulator',4]]));assert.equal(q.error,'insufficient_credits');assert.equal(q.net,2);
 q=merchantOfferQuote(data,new Map([['medkit',1]]),new Map([['medkit',1]]));assert.equal(q.error,'duplicate_item');
});
test('dynamic dialogue choice and authoritative bag projection',()=>{
 assert.equal(merchantDialogueChoiceText({id:'merchant_trade',text:'merchant.dialogue_choice'}),'Покажите, что у вас есть.');
 assert.equal(merchantDialogueChoiceText({id:'normal',text:'merchant.dialogue_choice'}),'merchant.dialogue_choice');
 assert.equal(merchantDialogueChoiceText({id:'normal',text:'Обычная реплика'}),'Обычная реплика');
 const rows=merchantInventoryRows({items:[{...row,inventory:2}]},items,{medkit:99,armor:1,keycard:1});
 assert.deepEqual(rows.map(r=>[r.id,r.count,!!r.row]),[['medkit',2,true],['armor',1,false],['keycard',1,false]].sort((a,b)=>Number(b[2])-Number(a[2])||items[a[0]].name.localeCompare(items[b[0]].name,'ru')));
});
test('close/reopen during pending trade keeps global busy guard and refreshes new session without stale receipt',async()=>{
 const d=dom(),f=fixture();let finish;
 const api={...f.api,exchange:req=>{f.requests.push(req);return new Promise(r=>{finish=()=>{const x=applyMerchantExchange(f.state,catalog,items,req);r(x.ok?{ok:true,result:x.receipt}:x);};});}};
 const events=[],ui=mountMerchant(d.host,{merchant:api,items,onOpenChange:open=>events.push(open)});
 await ui.open('fixture');click(d.find('merchant-buy'));const first=click(d.find('merchant-confirm'));
 assert.equal(d.find('merchant-buy').disabled,true);
 ui.close();assert.equal(document.activeElement,d.outside);
 await ui.open('fixture');assert.equal(d.find('merchant-buy').disabled,true);
 click(d.find('merchant-buy'));click(d.find('merchant-confirm'));assert.equal(f.requests.length,1);
 finish();await first;
 assert.equal(d.find('merchant-credits').textContent,'Баланс: 15 UCU');
 assert.equal(d.find('merchant-status').textContent,'');
 assert.equal(d.find('merchant-buy').disabled,false);
 d.find('merchant-layer').events.keydown({key:'Escape',preventDefault(){},stopPropagation(){}});
 assert.equal(ui.isOpen(),false);assert.equal(document.activeElement,d.outside);
 assert.deepEqual(events,[true,false,true,false]);
 ui.destroy();
});
test('authoritative refusal is visible after reread; empty/unavailable does not fabricate rows',async()=>{
 const d=dom(),f=fixture();let reads=0;
 const ui=mountMerchant(d.host,{items,merchant:{info:id=>{reads++;return f.api.info(id);},exchange:()=>({ok:false,error:'vendor_unavailable'})}});
 await ui.open('fixture');const before=f.state.player.credits;
 click(d.find('merchant-buy'));await click(d.find('merchant-confirm'));assert.equal(reads,2);assert.equal(f.state.player.credits,before);
 assert.equal(d.find('merchant-status').textContent,'Торговец недоступен.');
 await ui.open('unknown');assert.equal(d.all('merchant-row').length,0);
 assert.ok(d.find('merchant-empty').textContent.includes('недоступен'));
 ui.destroy();
});

test('several UI basket lines, remove without mutation, stale server refusal clears the obsolete proposal',async()=>{
 const d=dom(),f=fixture(),ui=mountMerchant(d.host,{merchant:f.api,items,getInventory:()=>f.state.inv});
 await ui.open('fixture');
 click(d.find('merchant-buy'));
 click(d.all('merchant-row').find(n=>n.dataset.item==='stimulator'));click(d.find('merchant-buy'));
 assert.equal(d.find('merchant-buy-basket').children[1].children.length,2);
 const line=d.find('merchant-buy-basket').children[1].children.find(n=>n.dataset.item==='stimulator');
 click(line.children[2]);assert.equal(d.find('merchant-buy-basket').children[1].children.length,1);
 click(line.children[2]);assert.equal(d.find('merchant-buy-basket').children[1].children.length,1);
 assert.equal(f.state.player.credits,25);assert.equal(f.requests.length,0);
 const actual=applyMerchantTrade(f.state,catalog,items,{vendorId:'fixture',itemId:'medkit',quantity:1,action:'buy'});
 assert.equal(actual.ok,true);const before=structuredClone(f.state);
 await click(d.find('merchant-confirm'));assert.equal(f.requests.length,1);assert.deepEqual(f.state,before);
 assert.equal(d.find('merchant-confirm').disabled,true);assert.match(d.find('merchant-status').textContent,/Условия изменились/);
 assert.equal(d.find('merchant-credits').textContent,'Баланс: 15 UCU');ui.destroy();
});

test('both panes sort by name/type/price and selection survives sorting; Ctrl, Shift and checkbox support grouped transfer',async()=>{
 const d=dom(),f=fixture(),ui=mountMerchant(d.host,{merchant:f.api,items,getInventory:()=>f.state.inv});await ui.open('fixture');
 const side=(action,id)=>d.all(action==='buy'?'merchant-row':'merchant-player-row').find(n=>n.dataset.item===id);
 const pick=(action,id,event={})=>side(action,id).events.click(event);
 const sort=(action,mode)=>{const x=d.find('merchant-sort-'+action);x.value=mode;x.events.change()};
 const ids=action=>d.find(action==='buy'?'merchant-vendor-list':'merchant-player-list').children.map(n=>n.dataset.item);
 sort('buy','price_asc');assert.deepEqual(ids('buy'),['stimulator','medkit','grenade_smoke']);
 sort('buy','price_desc');assert.deepEqual(ids('buy'),['medkit','stimulator','grenade_smoke']);
 sort('sell','name');assert.deepEqual(ids('sell'),Object.keys(f.state.inv).sort((a,b)=>items[a].name.localeCompare(items[b].name,'ru')));
 sort('sell','type');assert.equal(ids('sell').length,4);
 pick('sell','medkit');pick('sell','stimulator',{ctrlKey:true});
 assert.equal(side('sell','medkit').dataset.selected,'true');assert.equal(side('sell','stimulator').attrs['aria-pressed'],'true');
 sort('sell','price_desc');assert.equal(side('sell','medkit').dataset.selected,'true');assert.equal(side('sell','stimulator').attrs['aria-pressed'],'true');
 pick('sell','stimulator',{target:{dataset:{pick:'true'}}});assert.equal(side('sell','stimulator').dataset.selected,'false');
 pick('sell','medkit');pick('sell','stimulator',{shiftKey:true});assert.equal(side('sell','stimulator').dataset.selected,'true');
 click(d.find('merchant-bulk-one-sell'));assert.equal(f.requests.length,0);
 assert.equal(d.find('merchant-sell-basket').children[1].children.length,2);
 assert.equal(side('sell','medkit').dataset.remaining,'1');
 click(d.find('merchant-bulk-stack-sell'));assert.equal(side('sell','medkit').dataset.remaining,'0');
 assert.equal(side('sell','stimulator').dataset.remaining,'0');
 assert.equal(d.find('merchant-bulk-stack-sell').disabled,true);
 assert.match(d.find('merchant-net').textContent,/14/);assert.equal(f.state.player.credits,25);
 await click(d.find('merchant-confirm'));assert.equal(f.requests.length,1);assert.deepEqual(f.requests[0].sell.map(x=>[x.itemId,x.quantity]).sort(),[['medkit',2],['stimulator',2]]);
 assert.equal(f.state.player.credits,39);assert.equal(f.state.inv.armor,1);assert.equal(f.state.inv.keycard,1);
 ui.destroy();
});
test('double click adds exactly once in either pane, select-all ignores protected/cross-basket rows, cancel discards offer',async()=>{
 const d=dom(),f=fixture(),ui=mountMerchant(d.host,{merchant:f.api,items,getInventory:()=>f.state.inv});await ui.open('fixture');
 const side=(action,id)=>d.all(action==='buy'?'merchant-row':'merchant-player-row').find(n=>n.dataset.item===id);
 const dbl=(action,id)=>{const c=side(action,id);c.events.click({detail:1});c.events.click({detail:2});c.events.dblclick({preventDefault(){}});};
 dbl('buy','medkit');assert.equal(side('buy','medkit').dataset.remaining,'2');assert.equal(f.requests.length,0);
 dbl('sell','stimulator');assert.equal(side('sell','stimulator').dataset.remaining,'1');assert.match(d.find('merchant-net').textContent,/7/);
 click(d.find('merchant-select-all-sell'));assert.equal(side('sell','stimulator').dataset.selected,'false');click(d.find('merchant-select-all-sell'));assert.equal(side('sell','medkit').dataset.selected,'false');assert.equal(side('sell','stimulator').dataset.selected,'true');assert.equal(side('sell','armor').dataset.tradeable,'false');
 click(d.find('merchant-bulk-stack-sell'));assert.equal(side('sell','stimulator').dataset.remaining,'0');assert.match(d.find('merchant-net').textContent,/4/);
 click(d.find('merchant-clear'));assert.equal(d.find('merchant-confirm').disabled,true);assert.equal(f.requests.length,0);
 dbl('buy','medkit');dbl('sell','stimulator');await click(d.find('merchant-confirm'));
 assert.equal(f.requests.length,1);assert.deepEqual(f.requests[0].buy.map(x=>[x.itemId,x.quantity]),[['medkit',1]]);assert.deepEqual(f.requests[0].sell.map(x=>[x.itemId,x.quantity]),[['stimulator',1]]);
 assert.equal(f.state.player.credits,18);
 ui.destroy();
});
