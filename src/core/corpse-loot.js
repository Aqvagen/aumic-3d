// Persistent authored drops from defeated enemies; no random rolls or rewards here.
// The caller controls victory, room/range and inventory transfer.
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const safeId=x=>typeof x==='string'&&/^[A-Za-z0-9_.-]+$/.test(x)&&!['__proto__','prototype','constructor'].includes(x);
const pos=u=>Number.isFinite(u?.x)&&Number.isFinite(u?.z);
const localModel=x=>typeof x==='string'&&/^(?:\.\/)?assets\/(?:models|props-code)\/[A-Za-z0-9_./-]+\.(?:glb|gltf|fbx|js)$/i.test(x)&&!x.includes('..');
function appearanceOf(raw,unit){
 if(!raw||raw.id!==unit.id||raw.enemy!==unit.type||!localModel(raw.model))return null;
 const out={model:raw.model};
 if(Number.isFinite(raw.modelHeight)&&raw.modelHeight>0)out.modelHeight=raw.modelHeight;
 if(safeId(raw.characterId))out.characterId=raw.characterId;
 if(safeId(raw.npcId))out.npcId=raw.npcId;
 if(raw.arrivalActor===true)out.arrivalActor=true;
 return out;
}

export const corpseTag=id=>'corpse:'+id;
export function corpseRecords(world,room){
 const list=world?.corpseLoot;
 if(!Array.isArray(list)||!safeId(room))return [];
 return list.filter(r=>r&&r.room===room&&safeId(r.id)&&safeId(r.type)&&pos(r)&&Array.isArray(r.remaining));
}
export function corpseRecord(world,room,id){return corpseRecords(world,room).find(r=>r.id===id)||null;}
export function isDefeated(world,room,id){return !!corpseRecord(world,room,id);}
export function authoredDropId(drop,items){
 if(typeof drop!=='string'||!drop||!items)return null;
 if(own(items,drop)&&items[drop])return drop;
 return Object.keys(items).find(id=>items[id]?.combat===drop)||null;
}
// Register exactly once per room and encounter unit. All defeated bodies are
// recorded (including empty), otherwise they could respawn after loading.
export function rememberCorpse(world,room,unit,items,raw=null,visual=null){
 if(!world||!safeId(room)||!safeId(unit?.id)||!safeId(unit?.type)||unit.kind!=='enemy'||unit.dead!==true||!pos(unit))return null;
 const existing=corpseRecord(world,room,unit.id);if(existing)return existing;
 const item=authoredDropId(unit.drop,items);
 const r={room,id:unit.id,type:unit.type,name:typeof unit.name==='string'?unit.name:unit.id,
  x:unit.x,z:unit.z,facing:Number.isFinite(unit.facing)?unit.facing:0,stationary:unit.stationary===true,appearance:appearanceOf(raw,unit),
  deathClip:['death','deathCrouch','deathFall','deathHeadshot'].includes(visual?.clip)?visual.clip:'death',
  groundY:Number.isFinite(visual?.groundY)?visual.groundY:0,remaining:item?[{id:item,count:1}]:[]};
 world.corpseLoot=[...(Array.isArray(world.corpseLoot)?world.corpseLoot:[]),r];return r;
}
export function corpseContents(world,room,id,items){
 const r=corpseRecord(world,room,id);if(!r)return [];
 return r.remaining.filter(x=>safeId(x?.id)&&own(items,x.id)&&Number.isSafeInteger(x.count)&&x.count>0)
  .map(x=>({id:x.id,count:x.count}));
}
// Return exact transfer rows; mutate only the selected body's remaining items.
// No item is awarded on interaction/open, and repeated take on empty returns [].
export function takeCorpseLoot(world,room,id,itemId,items){
 const r=corpseRecord(world,room,id);if(!r)return [];
 const rows=corpseContents(world,room,id,items);
 const chosen=itemId===null?rows:rows.filter(x=>x.id===itemId).map(x=>({id:x.id,count:1}));
 if(!chosen.length)return [];
 const remove=new Map(chosen.map(x=>[x.id,x.count]));
 r.remaining=r.remaining.flatMap(x=>{
  const n=x.count-(remove.get(x.id)||0);
  return Number.isSafeInteger(n)&&n>0?[{id:x.id,count:n}]:[];
 });
 return chosen;
}

// Room mounting uses the exact stored original model and location; never invent
// a prop. A missing/invalid model is not presented as a fake body.
export function projectCorpsePlacements(world,room,liveEnemies=[]){
 const records=corpseRecords(world,room);
 const dead=new Set(records.map(r=>r.id));
 const live=liveEnemies.filter(x=>!dead.has(x?.id));
 const bodies=records.flatMap(r=>{
  const a=appearanceOf({id:r.id,enemy:r.type,...r.appearance},{id:r.id,type:r.type});
  return a?[{...a,id:r.id,enemy:r.type,x:r.x,z:r.z,rot:r.facing,corpse:r}]:[];
 });
 return [...live,...bodies];
}
