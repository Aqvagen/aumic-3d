import classes from '../../assets/data/class-tree-preview.json' with {type:'json'};
import talents from '../../assets/data/talent-tree-preview.json' with {type:'json'};

export const CLASS_MILESTONES=Object.freeze(classes.choiceLevels.slice());
export const TALENT_MILESTONES=Object.freeze(talents.ranks.map(r=>r.level));
const classById=new Map(classes.classes.map(c=>[c.id,c]));
const talentById=new Map(talents.ranks.flatMap(r=>r.nodes.map(n=>[n.id,{...n,rank:r.rank,level:r.level}])));
export function emptyProgression(){return {classChoices:[],talentChoices:[]};}
export function normalizeProgression(raw){
 const p=emptyProgression(),skills=new Set();
 for(const milestone of CLASS_MILESTONES){
  const c=Array.isArray(raw?.classChoices)&&raw.classChoices.find(x=>x?.level===milestone);
  if(!c||!classById.get(c.classId)?.skills.some(s=>s.id===c.skillId)||skills.has(c.skillId))break;
  p.classChoices.push({level:milestone,classId:c.classId,skillId:c.skillId});skills.add(c.skillId);
 }
 for(const rank of talents.ranks){
  const c=Array.isArray(raw?.talentChoices)&&raw.talentChoices.find(x=>x?.rank===rank.rank);
  const n=talentById.get(c?.id);
  if(!n||n.rank!==rank.rank||n.reserved)break;
  if(rank.rank>1&&!n.requiresAny.includes(p.talentChoices.at(-1)?.id))break;
  p.talentChoices.push({rank:rank.rank,level:rank.level,id:n.id});
 }
 return p;
}
export function classEligibility(raw,level,classId,skillId){
 const p=normalizeProgression(raw),c=classById.get(classId);
 if(!c?.skills.some(s=>s.id===skillId))return {ok:false,error:'progress_invalid'};
 if(p.classChoices.some(x=>x.skillId===skillId))return {ok:false,error:'progress_learned'};
 const milestone=CLASS_MILESTONES[p.classChoices.length];
 if(milestone===undefined)return {ok:false,error:'progress_no_choice'};
 if(level<milestone)return {ok:false,error:'progress_level',level:milestone};
 return {ok:true,level:milestone,newClass:!p.classChoices.some(x=>x.classId===classId)};
}
export function chooseClassSkill(raw,level,classId,skillId){
 const result=classEligibility(raw,level,classId,skillId);
 if(!result.ok)return result;
 const progression=normalizeProgression(raw);
 progression.classChoices.push({level:result.level,classId,skillId});
 return {...result,progression};
}
export function talentEligibility(raw,level,attrs,id){
 const n=talentById.get(id),p=normalizeProgression(raw);
 if(!n)return {ok:false,error:'progress_invalid'};
 if(n.reserved)return {ok:false,error:'progress_reserved'};
 const previous=p.talentChoices.find(x=>x.rank===n.rank);
 if(previous)return {ok:false,error:previous.id===id?'progress_learned':'progress_rank_taken'};
 if(level<n.level)return {ok:false,error:'progress_level',level:n.level};
 if(n.rank>1&&!n.requiresAny.includes(p.talentChoices.find(x=>x.rank===n.rank-1)?.id))return {ok:false,error:'progress_prerequisite'};
 if(Object.entries(n.attrs).some(([key,min])=>!Number.isFinite(attrs?.[key])||attrs[key]<min))return {ok:false,error:'progress_attributes'};
 return {ok:true,rank:n.rank,level:n.level};
}
export function chooseTalent(raw,level,attrs,id){
 const result=talentEligibility(raw,level,attrs,id);
 if(!result.ok)return result;
 const progression=normalizeProgression(raw);
 progression.talentChoices.push({rank:result.rank,level:result.level,id});
 return {...result,progression};
}
export function progressionLoadout(raw){
 const p=normalizeProgression(raw);
 return {classes:[...new Set(p.classChoices.map(x=>x.classId))],skills:p.classChoices.map(x=>x.skillId),talents:p.talentChoices.map(x=>x.id)};
}
