// Request ordering only. Scene construction and actor routine order remain
// authored. Restrict prewarming to selected, nearby, registry GLBs with no
// per-character texture URL modifier; ordinary loaders still own attachment.
// Startup already requests the party model GLBs before mounting the world.
 // The first actor's explicit shared clip library is likewise required by
 // characterAssets, so request it in parallel rather than after room assembly.
export function initialHeroPreloadPlan(definitions){
 const list=Array.isArray(definitions)?definitions:[];
 const eligible=def=>!def?.model?.texture&&typeof def?.model?.url==='string'&&/\.glb$/i.test(def.model.url);
 const urls=new Set(list.filter(eligible).map(def=>def.model.url));
 const hero=list[0];
 if(eligible(hero)&&typeof hero.clipLibrary==='string'&&/\.glb$/i.test(hero.clipLibrary))urls.add(hero.clipLibrary);
 return [...urls];
}
export function initialCharacterPreloadPlan(npcs,origin,radius,definitionOf){
  if(!Array.isArray(npcs)||!Number.isFinite(origin?.x)||!Number.isFinite(origin?.z)||!(radius>0))return [];
  const rows=[];
  for(const [index,npc] of npcs.entries()){
    if(typeof npc?.id!=='string'||!npc.id.trim()||!Number.isFinite(npc.x)||!Number.isFinite(npc.z))continue;
    const distance=Math.hypot(npc.x-origin.x,npc.z-origin.z);
    if(distance>radius)continue;
    const def=definitionOf(npc);
    if(!def||def.model?.texture||typeof def.model?.url!=='string'||!/\.glb$/i.test(def.model.url))continue;
    rows.push({id:npc.id,index,distance,model:def.model.url,library:def.clipLibrary});
  }
  rows.sort((a,b)=>a.distance-b.distance||a.index-b.index);
  const seen=new Set(),plan=[];
  const add=(url,id,kind)=>{
    if(typeof url!=='string'||!/\.glb$/i.test(url)||seen.has(url))return;
    seen.add(url);plan.push({url,id,kind});
  };
  // Queue all near character models first, then their already-required shared
  // libraries. No source is added that the normal character path won't use.
  for(const row of rows)add(row.model,row.id,'model');
  for(const row of rows)add(row.library,row.id,'library');
  return plan;
}
