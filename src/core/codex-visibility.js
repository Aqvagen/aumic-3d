import {knowledgeEntry,isKnowledgeFound} from './knowledge.js';
import {projectPartyCodexFlags} from './party-info.js';
// Shared discovery policy for the game UI and authoritative read intent.
export function codexLevel(state={}) {
  const raw=state.level;
  const n=raw==null||raw===''?1:Number(raw);
  return Math.max(0,Math.min(5,Number.isFinite(n)?n:1));
}
export function codexRuleMet(rule,state={}) {
  if(!rule||typeof rule!=='object')return false;
  let condition=false;
  const flag=key=>key.startsWith('!')?!state.flags?.[key.slice(1)]:!!state.flags?.[key];
  if(rule.always===true)condition=true;
  if(Array.isArray(rule.all)){condition=true;if(!rule.all.length||!rule.all.every(r=>codexRuleMet(r,state)))return false;}
  if(Array.isArray(rule.any)){condition=true;if(!rule.any.some(r=>codexRuleMet(r,state)))return false;}
  if(typeof rule.knowledge==='string'){condition=true;if(!isKnowledgeFound(state.knowledge,rule.knowledge))return false;}
  if(typeof rule.flag==='string'){condition=true;if(!flag(rule.flag))return false;}
  if(typeof rule.fact==='string'){condition=true;if(!state.facts?.[rule.fact]&&!state.flags?.[rule.fact])return false;}
  if(Array.isArray(rule.facts)){condition=true;if(!rule.facts.every(k=>state.facts?.[k]||state.flags?.[k]))return false;}
  if(typeof rule.hero==='string'){condition=true;if(state.hero!==rule.hero)return false;}
  if(typeof rule.item==='string'){condition=true;if(!(state.items||[]).includes(rule.item))return false;}
  if(typeof rule.location==='string'){condition=true;if(!state.seen?.[rule.location]&&state.loc!==rule.location&&!state.flags?.['loc:'+rule.location])return false;}
  if(rule.quest?.id){condition=true;const q=state.quests?.[rule.quest.id];if(!q||(q.status!=='done'&&!q.done)||(rule.quest.branch&&q.branch!==rule.quest.branch))return false;}
  return condition;
}
export function codexFound(entry,id,state={}) {
  if(!entry||entry.draft)return false;
  return !!(state.found?.[id]||state.flags?.['found:'+id]||codexRuleMet(entry.discover,state));
}
// Fragments reuse the real knowledge registry, including its discovery order and read state.
// Optional non-knowledge fragments use individual read flags scoped to article + id.
export function codexFragmentRead(id,fragment,state={}) {
  return fragment.knowledge?!!state.knowledge?.read?.[fragment.knowledge]
    : !!(state.read?.[id+'#'+fragment.id]||state.flags?.['read:'+id+'#'+fragment.id]);
}
export function codexVisibleFragments(entry,state={}) {
  if(!entry||entry.draft||codexLevel(state)<(entry.access??1))return [];
  const order=state.knowledge?.order||[];
  return (entry.fragments||[]).filter(f=>f?.id&&
    (f.knowledge?isKnowledgeFound(state.knowledge,f.knowledge):!!f.discover)&&
    (!f.discover||codexRuleMet(f.discover,state))
  ).map(f=>{
    const k=f.knowledge?knowledgeEntry(f.knowledge):null;
    return {...f,source:f.source||k?.sourceKey||k?.source||'',blocks:f.blocks||[{t:'p',text:k?.textKey||k?.text||''}]};
  }).sort((a,b)=>{
    const i=a.knowledge?order.indexOf(a.knowledge):-1,j=b.knowledge?order.indexOf(b.knowledge):-1;
    return (i<0?Number.MAX_SAFE_INTEGER:i)-(j<0?Number.MAX_SAFE_INTEGER:j);
  });
}
export function codexStatus(entry,id,state={}) {
  if(!entry)return 'missing';
  if(entry.draft||!codexFound(entry,id,state))return 'hidden';
  if(codexLevel(state)<(entry.access??1))return 'locked';
  if(codexVisibleFragments(entry,state).some(f=>!codexFragmentRead(id,f,state)))return 'new';
  return state.read?.[id]||state.flags?.['read:'+id]?'read':'new';
}
export function codexBlockVisible(block,state={}) {
  return !!block&&(!block.when||codexRuleMet(block.when,state));
}
export function codexSearchText(entry,id,state={},translate=x=>x) {
  const status=codexStatus(entry,id,state);
  if(status==='hidden'||status==='missing')return '';
  const words=[entry.title,...(entry.tags||[])];
  if(status==='new'||status==='read'){
    const fragments=codexVisibleFragments(entry,state);
    for(const f of fragments)if(f.source)words.push(f.source);
    for(const b of [...(entry.blocks||[]),...(entry.hero?.[state.hero]?.blocks||[]),...fragments.flatMap(f=>f.blocks||[])]){
      if(!codexBlockVisible(b,state)||(b.t==='redact'&&codexLevel(state)<(b.level||2)))continue;
      for(const key of ['text','caption','title','by','reason'])if(typeof b[key]==='string')words.push(b[key]);
      for(const key of ['items','transcript'])if(Array.isArray(b[key]))words.push(...b[key]);
      if(Array.isArray(b.rows))for(const row of b.rows)if(Array.isArray(row))words.push(...row);
    }
    words.push(...(entry.react?.[state.hero]||[]));
  }
  return words.filter(x=>typeof x==='string').map(translate).join(' ').toLowerCase();
}
export function codexStateFromGame(state) {
  const facts=state.flags||{},p=state.player;
  const record=p?.partyInfo?.byMember?.[p?.partyGroups?.activeMember];
  const flags=projectPartyCodexFlags(facts,record);
  return {flags,facts,level:state.player?.access??1,hero:state.player?.hero,loc:state.player?.location,
    items:Object.keys(state.inv||{}).filter(k=>state.inv[k]>0), quests:state.quests||{},knowledge:state.knowledge||{}};
}
