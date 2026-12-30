// Merchant transactions are data-driven. No vendor, price or stock is enabled
// until an authoritative catalog explicitly supplies it. Requests contain IDs
// and quantities only, never prices or permission overrides.
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const own=(obj,key)=>object(obj)&&typeof key==='string'&&Object.hasOwn(obj,key);
const field=(obj,key)=>own(obj,key)?obj[key]:undefined;
const safeId=id=>typeof id==='string'&&id.length>0&&id!=='prototype'&&!Object.hasOwn(Object.prototype,id);
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const price=x=>Number.isSafeInteger(x)&&x>0;
const fail=error=>({ok:false,error});
const flagList=x=>x===undefined||Array.isArray(x)&&x.every(k=>typeof k==='string'&&k.length>0);

function flagPolicyAllowed(policy,flags){
  if(!object(policy)||!flagList(field(policy,'requiresFlags'))||!flagList(field(policy,'forbiddenFlags'))
    ||['requiresFlags','forbiddenFlags'].some(key=>key in policy&&!own(policy,key)))return false;
  const hasFlag=id=>own(flags,id)&&!!flags[id];
  return !(policy.requiresFlags||[]).some(id=>!hasFlag(id))&&!(policy.forbiddenFlags||[]).some(hasFlag);
}
function vendorOf(state,catalog,vendorId){
  const vendors=field(catalog,'vendors');
  if(!safeId(vendorId)||!own(vendors,vendorId))return fail('no_vendor');
  const vendor=vendors[vendorId];
  if(!object(vendor)||field(vendor,'enabled')!==true||!object(field(vendor,'items'))
    ||!flagPolicyAllowed(vendor,state?.flags))return fail('vendor_unavailable');
  if(state?.started!==true||!object(state?.player)||!(state.player.hp>0))return fail('vendor_unavailable');
  const deaths=state.world?.arrivalSecurity?.deadNpcs;
  if(Array.isArray(deaths)&&deaths.includes(vendorId))return fail('vendor_unavailable');
  const room=state.player.location;
  let placement=vendor;
  // A moving NPC has a single vendor identity and stock, with mutually
  // exclusive room/flag policies matching its actual authored placements.
  if('placements' in vendor){
    const placements=field(vendor,'placements');
    if('location' in vendor||!safeId(room)||!own(placements,room))return fail('vendor_unavailable');
    placement=placements[room];
    if(!flagPolicyAllowed(placement,state.flags))return fail('vendor_unavailable');
  }else if(!safeId(field(vendor,'location'))||room!==vendor.location)return fail('vendor_unavailable');
  return {ok:true,vendor,placement};
}
export function merchantDialogueAllowed(state,catalog,vendorId,nodeId){
  const access=vendorOf(state,catalog,vendorId);
  const nodes=access.ok?field(access.placement,'dialogues'):null;
  return Array.isArray(nodes)&&typeof nodeId==='string'&&nodes.includes(nodeId);
}
function stockOf(state,vendorId,itemId,row){
  const world=state.world;
  const all=field(world,'merchantStock');
  if(own(world,'merchantStock')&&!object(all))return null;
  const stored=field(all,vendorId);
  if(own(all,vendorId)&&!object(stored))return null;
  const value=own(stored,itemId)?stored[itemId]:field(row,'stock');
  return integer(value)?value:null;
}
function rowOf(state,vendor,vendorId,items,itemId){
  if(!safeId(itemId)||!own(items,itemId)||!own(vendor.items,itemId))return fail('no_item');
  const item=items[itemId],row=vendor.items[itemId];
  if(!object(item)||item.quest===true)return fail('item_protected');
  if(!object(row)||!integer(field(row,'stock')))return fail('invalid_catalog');
  const buy=own(row,'buyPrice')?row.buyPrice:null,sell=own(row,'sellPrice')?row.sellPrice:null;
  if(buy!==null&&!price(buy)||sell!==null&&!price(sell)||buy!==null&&sell!==null&&sell>buy)return fail('invalid_catalog');
  const stock=stockOf(state,vendorId,itemId,row);
  if(stock===null)return fail('invalid_stock');
  const inventory=own(state.inv,itemId)?state.inv[itemId]:0;
  if(!integer(inventory))return fail('invalid_inventory');
  return {ok:true,id:itemId,buyPrice:buy,sellPrice:sell,stock,inventory};
}
function revisionOf(state){
  const value=own(state.world,'merchantRevision')?state.world.merchantRevision:0;
  return integer(value)?value:null;
}
export function readMerchant(state,catalog,items,vendorId){
  const access=vendorOf(state,catalog,vendorId);if(!access.ok)return access;
  const rows=[];
  for(const id of Object.keys(access.vendor.items)){
    const row=rowOf(state,access.vendor,vendorId,items,id);
    if(row.ok&&(row.buyPrice!==null||row.sellPrice!==null))rows.push(row);
  }
  if(!integer(state.player.credits))return fail('invalid_credits');
  const revision=revisionOf(state);if(revision===null)return fail('invalid_state');
  return {ok:true,vendorId,credits:state.player.credits,revision,items:rows};
}
export function planMerchantTrade(state,catalog,items,request={}){
  const vendorId=field(request,'vendorId'),itemId=field(request,'itemId'),
    action=field(request,'action'),quantity=field(request,'quantity');
  if(action!=='buy'&&action!=='sell')return fail('invalid_action');
  if(!Number.isSafeInteger(quantity)||quantity<=0)return fail('invalid_quantity');
  if(!object(state?.inv)||!object(state?.world))return fail('invalid_state');
  const access=vendorOf(state,catalog,vendorId);if(!access.ok)return access;
  const row=rowOf(state,access.vendor,vendorId,items,itemId);if(!row.ok)return row;
  const buy=action==='buy',unitPrice=buy?row.buyPrice:row.sellPrice;
  if(unitPrice===null)return fail(buy?'not_buyable':'not_sellable');
  const credits=state.player.credits;
  if(!integer(credits))return fail('invalid_credits');
  const total=unitPrice*quantity;if(!integer(total))return fail('invalid_total');
  if(buy&&row.stock<quantity)return fail('insufficient_stock');
  if(buy&&credits<total)return fail('insufficient_credits');
  if(!buy&&row.inventory<quantity)return fail('insufficient_inventory');
  const nextCredits=credits+(buy?-total:total),
    nextStock=row.stock+(buy?-quantity:quantity),nextInventory=row.inventory+(buy?quantity:-quantity);
  if(![nextCredits,nextStock,nextInventory].every(integer))return fail('invalid_total');
  const inv={...state.inv};
  if(nextInventory>0)inv[itemId]=nextInventory;else delete inv[itemId];
  const all=field(state.world,'merchantStock')||{},previous=own(all,vendorId)?all[vendorId]:{};
  const merchantStock={...all,[vendorId]:{...previous,[itemId]:nextStock}};
  const revision=revisionOf(state);if(revision===null||!integer(revision+1))return fail('invalid_state');
  return {ok:true,next:{credits:nextCredits,inv,merchantStock,revision:revision+1},
    receipt:{vendorId,itemId,action,quantity,unitPrice,total,credits:nextCredits,stock:nextStock,inventory:nextInventory}};
}
export function applyMerchantTrade(state,catalog,items,request){
  const plan=planMerchantTrade(state,catalog,items,request);
  if(!plan.ok)return plan;
  // All arithmetic, data and permission checks precede these writes. The game
  // adapter calls this inside one patchState transaction, then emits/saves once.
  state.player.credits=plan.next.credits;
  state.inv=plan.next.inv;
  state.world={...state.world,merchantStock:plan.next.merchantStock,merchantRevision:plan.next.revision};
  return {ok:true,receipt:plan.receipt};
}

// One proposal, one revision, one authoritative commit. All rows are validated
// against the pre-trade state (selling can fund purchases, never replenish a
// requested buy). A product may appear on only one side.
export function planMerchantExchange(state,catalog,items,request={}){
  const vendorId=field(request,'vendorId'),buy=field(request,'buy'),sell=field(request,'sell');
  const expectedRevision=field(request,'revision'),expectedCredits=field(request,'credits');
  if(!object(state?.inv)||!object(state?.world))return fail('invalid_state');
  const access=vendorOf(state,catalog,vendorId);if(!access.ok)return access;
  if(!Array.isArray(buy)||!Array.isArray(sell)||!buy.length&&!sell.length
    ||buy.length+sell.length>Object.keys(access.vendor.items).length)return fail('invalid_offer');
  const revision=revisionOf(state),credits=state.player.credits;
  if(revision===null||!integer(revision+1)||!integer(credits))return fail('invalid_state');
  if(expectedRevision!==revision||expectedCredits!==credits)return fail('stale_offer');
  const seen=new Set(),changes=[],inv={...state.inv};
  let buyTotal=0,sellTotal=0;
  const all=field(state.world,'merchantStock')||{},previous=own(all,vendorId)?all[vendorId]:{};
  const vendorStock={...previous};
  for(const [action,lines] of [['buy',buy],['sell',sell]])for(const line of lines){
    const id=field(line,'itemId'),quantity=field(line,'quantity');
    if(!safeId(id)||seen.has(id))return fail(seen.has(id)?'duplicate_item':'no_item');seen.add(id);
    if(!Number.isSafeInteger(quantity)||quantity<=0)return fail('invalid_quantity');
    const row=rowOf(state,access.vendor,vendorId,items,id);if(!row.ok)return row;
    const buying=action==='buy',unitPrice=buying?row.buyPrice:row.sellPrice;
    if(unitPrice===null)return fail(buying?'not_buyable':'not_sellable');
    if(field(line,'stock')!==row.stock||field(line,'inventory')!==row.inventory||field(line,'unitPrice')!==unitPrice)return fail('stale_offer');
    if(buying&&row.stock<quantity)return fail('insufficient_stock');
    if(!buying&&row.inventory<quantity)return fail('insufficient_inventory');
    const total=unitPrice*quantity,stock=row.stock+(buying?-quantity:quantity),owned=row.inventory+(buying?quantity:-quantity);
    if(![total,stock,owned].every(integer))return fail('invalid_total');
    if(buying)buyTotal+=total;else sellTotal+=total;
    if(!integer(buyTotal)||!integer(sellTotal))return fail('invalid_total');
    vendorStock[id]=stock;if(owned>0)inv[id]=owned;else delete inv[id];
    changes.push({id,action,quantity,unitPrice,total,stock,inventory:owned});
  }
  const net=buyTotal-sellTotal,nextCredits=credits-net;
  if(!Number.isSafeInteger(nextCredits))return fail('invalid_total');
  if(nextCredits<0)return fail('insufficient_credits');
  return {ok:true,next:{credits:nextCredits,inv,merchantStock:{...all,[vendorId]:vendorStock},revision:revision+1},
    receipt:{vendorId,buyTotal,sellTotal,net,total:Math.abs(net),credits:nextCredits,revision:revision+1,changes}};
}
export function applyMerchantExchange(state,catalog,items,request){
  const plan=planMerchantExchange(state,catalog,items,request);
  if(!plan.ok)return plan;
  state.player.credits=plan.next.credits;
  state.inv=plan.next.inv;
  state.world={...state.world,merchantStock:plan.next.merchantStock,merchantRevision:plan.next.revision};
  return {ok:true,receipt:plan.receipt};
}
