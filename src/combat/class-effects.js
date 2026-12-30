// Pure shared calculations used by battle rules and slot/forecast UI.
export function classPassiveValue(unit,kind,data){
 const ids=Array.isArray(unit?.classIds)?unit.classIds:[];
 const spec=ids.map(id=>data?.classPassives?.[id]).find(p=>p?.kind===kind);
 if(!spec)return 0;
 const cfg=data.classPassiveScaling||{},n=unit.attrs?.[spec.attr]||0;
 const rank=Math.min(cfg.maxRank??3,(cfg.base??1)+(cfg.thresholds||[]).filter(x=>n>=x).length);
 return Math.max(0,Math.min(spec.capSkillAp?data.abilities?.[spec.capSkillAp]?.ap??Infinity:spec.cap??Infinity,rank+(spec.offset||0)));
}
export function resolveClassAbility(def,unit,data){
 if(!def)return null;
 const effect=def.effect||{},scale=effect.rangeScale,bonus=def.class==='officer'?classPassiveValue(unit,'commandReach',data):0;
 const range=scale?Math.min(scale.cap??Infinity,Math.max(1,(unit?.attrs?.[scale.attr]||0)*scale.factor)):def.range;
 if(!scale&&!bonus)return def;
 return {...def,range:(range||0)>0?range+bonus:range,effect:{...effect,...(effect.teamInspired?{teamInspired:effect.teamInspired+bonus}:{})}};
}
export function classReviveReach(unit,data,base){return Math.max(base||1,classPassiveValue(unit,'reviveRange',data));}
