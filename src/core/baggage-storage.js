// Exactly the existing Arrival baggage cabinet; no random starting items.
export const BAGGAGE_ROOM='loc_main', BAGGAGE_TAG='library_3';
export const isBaggageLocker=(room,tag)=>room===BAGGAGE_ROOM&&tag===BAGGAGE_TAG;
const own=(obj,key)=>Object.prototype.hasOwnProperty.call(obj||{},key);
const record=value=>value&&typeof value==='object'&&!Array.isArray(value)?value:{};
const count=(obj,id)=>own(obj,id)?obj[id]:0;
const valid=n=>Number.isSafeInteger(n)&&n>0;
export function baggageRows(inventory,stored,items){
 const rows=(obj,deposit)=>Object.entries(record(obj))
   .filter(([id,n])=>own(items,id)&&valid(n)&&(!deposit||!items[id].quest))
   .map(([id,count])=>({id,count}));
 return {inventory:rows(inventory,true),stored:rows(stored,false)};
}
// Plan an entire eligible direction against a snapshot; commit only if every
// stack passes exactly the existing single-stack guard. Unknown/protected
// inventory entries never enter the bulk plan.
export function planBaggageBulkTransfer(inventory,stored,items,direction){
 if(!['deposit','withdraw'].includes(direction))return {ok:false,error:'baggage_invalid'};
 const rows=baggageRows(inventory,stored,items)[direction==='deposit'?'inventory':'stored'];
 if(!rows.length)return {ok:false,error:'baggage_missing'};
 let result={ok:true,inventory:record(inventory),stored:record(stored)};
 for(const {id,count} of rows){
  result=planBaggageTransfer(result.inventory,result.stored,items,{id,direction,count});
  if(!result.ok)return result;
 }
 return result;
}
export function planBaggageTransfer(inventory,stored,items,{id,direction,count:n}={}){
 if(typeof id!=='string'||!own(items,id)||!valid(n)||!['deposit','withdraw'].includes(direction))
   return {ok:false,error:'baggage_invalid'};
 if(direction==='deposit'&&items[id].quest)return {ok:false,error:'baggage_protected'};
 const from=direction==='deposit'?record(inventory):record(stored);
 const to=direction==='deposit'?record(stored):record(inventory);
 const fromCount=count(from,id),toCount=count(to,id);
 if(!valid(fromCount)||n>fromCount)return {ok:false,error:'baggage_missing'};
 if(!Number.isSafeInteger(toCount)||toCount<0||toCount>Number.MAX_SAFE_INTEGER-n)
   return {ok:false,error:'baggage_no_space'};
 const source={...from},destination={...to};
 if(fromCount===n)delete source[id];else source[id]=fromCount-n;
 destination[id]=toCount+n;
 return {ok:true,inventory:direction==='deposit'?source:destination,stored:direction==='deposit'?destination:source};
}
