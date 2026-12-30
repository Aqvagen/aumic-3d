import tree from '../../assets/data/talent-tree-preview.json' with { type:'json' };
import { t } from '../i18n.js';
import {normalizeProgression,talentEligibility} from '../core/progression.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const label=(key,vars)=>esc(t(key,vars));
const name=id=>label('talent.'+id+'.name');
const nodes=tree.ranks.flatMap(r=>r.nodes.map((n,index)=>({...n,rank:r.rank,level:r.level,index})));
const byId=new Map(nodes.map(n=>[n.id,n]));
const colors={body:'#d6a26a',reflex:'#e68a79',perception:'#91c8df',tech:'#77ccb8',charisma:'#c3a4e6',will:'#a1cf93'};
const roman=['','I','II','III'];
const color=n=>colors[Object.keys(n.attrs)[0]]||'#91c8df';
const req=n=>Object.entries(n.attrs).map(([k,v])=>label('class_tree.attr.'+k)+' ≥ '+v).join(' · ');
export function talentLinks(id) {
 const ancestors=new Set(),descendants=new Set();
 function climb(n){for(const p of n.requiresAny){if(!ancestors.has(p)){ancestors.add(p);climb(byId.get(p));}}}
 function descend(n){for(const c of nodes.filter(item=>item.requiresAny.includes(n.id))){if(!descendants.has(c.id)){descendants.add(c.id);descend(c);}}}
 const current=byId.get(id);
 if(current){climb(current);descend(current);}
 return {ancestors,descendants};
}
export function talentChoose(route={},id) {
 const n=byId.get(id);
 if(!n||n.reserved)return {...route};
 if(n.rank>1&&!n.requiresAny.includes(route[n.rank-1]))return {...route};
 const next={...route,[n.rank]:id};
 for(let rank=n.rank+1;rank<=tree.ranks.length;rank++){
  const later=byId.get(next[rank]);
  if(later&&!later.requiresAny.includes(next[rank-1]))delete next[rank];
 }
 return next;
}
function edgeMarkup(selected,route,owned) {
 const {ancestors,descendants}=talentLinks(selected);
 const x=n=>n.rank===1?0:n.rank===2?360:720;
 const y=n=>28+n.index*62;
 return '<svg class="tt-edges" aria-hidden="true" viewBox="0 0 1000 490" preserveAspectRatio="none">'+nodes.flatMap(n=>n.requiresAny.map(p=>{
  const a=byId.get(p), from=x(a)+280,to=x(n), y1=y(a),y2=y(n), m=(from+to)/2;
  const related=(n.id===selected||ancestors.has(n.id))&&ancestors.has(a.id)||(a.id===selected||descendants.has(a.id))&&descendants.has(n.id);
  const chosen=route[a.rank]===a.id&&route[n.rank]===n.id;
  const saved=owned(a.id)&&owned(n.id);
  return '<path class="tt-edge'+(chosen?' tt-edge-chosen':related?' tt-edge-related':'')+(saved?' tt-edge-saved':'')+'" data-tt-edge="'+esc(a.id+':'+n.id)+'" d="M'+from+' '+y1+' C '+m+' '+y1+' '+m+' '+y2+' '+to+' '+y2+'" />';
 })).join('')+'</svg>';
}
export function talentTreeHtml({selected='hardening',route={},progression=null,level=1,attrs={},canCommit=false,confirming=false,compactRanks=false}={}) {
 const n=byId.get(selected)||nodes[0], links=talentLinks(n.id);
 const child=nodes.filter(c=>c.requiresAny.includes(n.id));
 const chosen=route[n.rank]===n.id,live=progression!==null;
 const learned=normalizeProgression(progression).talentChoices;
 const owned=id=>learned.some(x=>x.id===id);
 // Примерка меняет только route. Отметки изучения берутся из реального прогресса.
 const access=new Map(nodes.map(node=>{
  const check=talentEligibility(progression,level,attrs,node.id);
  return [node.id,check.ok&&!canCommit?{ok:false,error:'progress_member'}:check];
 }));
 const status=access.get(n.id);
 const ownedRank=r=>learned.find(x=>x.rank===r.rank);
 const rankState=r=>!live?'':ownedRank(r)?'learned':r.nodes.some(d=>access.get(d.id).ok)?'available':'locked';
 const requirements=live?Object.entries(n.attrs).map(([key,min])=>{
  const value=attrs?.[key];
  const met=Number.isFinite(value)&&value>=min;
  return '<span data-met="'+met+'">'+label('class_tree.attr.'+key)+' <b>'+(Number.isFinite(value)?value:'—')+' / '+min+'</b></span>';
 }).join(''):req(n);
 const action=live?'<div class="tt-commit">'+(confirming&&status.ok?'<span>'+label('progress_talent_confirm')+'</span><button class="btn btn--primary" data-tt-confirm type="button">'+label('progress_confirm')+'</button><button class="btn" data-tt-cancel type="button">'+label('progress_cancel')+'</button>':'<button class="btn btn--primary" data-tt-learn type="button"'+(!status.ok?' disabled':'')+'>'+label(owned(n.id)?'progress_learned':'progress_confirm_talent')+'</button>')+(!status.ok?'<small>'+label(status.error,{n:status.level})+'</small>':'')+'</div>':'';
 const saved=live?'<div class="tt-saved"><strong>'+label('progress_saved')+'</strong>'+tree.ranks.map(r=>'<span data-progress="'+rankState(r)+'">'+roman[r.rank]+' · '+(ownedRank(r)?name(ownedRank(r).id):label('talent_tree.unselected'))+'</span>').join('')+'</div>':'';
 const canChoose=!n.reserved&&(n.rank===1||n.requiresAny.includes(route[n.rank-1]));
 const rankButtons=compactRanks?'<div class="tt-rank-tabs">'+tree.ranks.map(r=>
   '<button class="chip" type="button" data-tt-rank="'+r.rank+'" aria-pressed="'+(r.rank===n.rank)+'" data-progress="'+rankState(r)+'">'+
   label('talent_tree.rank',{n:roman[r.rank]})+'<small>'+label('talent_tree.level',{n:r.level})+'</small></button>').join('')+'</div>':'';
 const tiers=tree.ranks.map(r=>'<div class="tt-tier" data-rank-current="'+(r.rank===n.rank)+'">'+r.nodes.map(d=>{
  const node=byId.get(d.id),related=links.ancestors.has(d.id)||links.descendants.has(d.id);
  const picked=route[node.rank]===d.id;
  const check=access.get(d.id);
  const state=owned(d.id)?'learned':check.ok?'available':'locked';
  const reason=check.ok?label('progress_available_choice',{n:node.level}):label(check.error,{n:check.level});
  const description=live?' data-progress="'+state+'" title="'+reason+'" aria-description="'+reason+'"':'';
  return '<button type="button" class="tt-node'+(d.id===n.id?' tt-selected':'')+(related?' tt-related':'')+(picked?' tt-picked':'')+(owned(d.id)?' tt-learned':'')+(node.reserved?' tt-reserved':'')+'" style="--tt-accent:'+color(node)+'" data-tt-node="'+esc(d.id)+'" aria-pressed="'+(d.id===n.id)+'"'+description+'><span class="tt-node-dot"></span><span class="tt-node-title"><strong>'+name(d.id)+'</strong><small>'+req(node)+'</small></span><span class="tt-node-rank">'+(owned(d.id)?'✓':picked?'◇':roman[node.rank])+'</span></button>';
 }).join('')+'</div>').join('');
 const head=tree.ranks.map(r=>'<div data-progress="'+rankState(r)+'"><strong>'+label('talent_tree.rank',{n:roman[r.rank]})+'</strong><span>'+label('talent_tree.level',{n:r.level})+'</span></div>').join('');
 const detail='<div class="tt-detail" style="--tt-accent:'+color(n)+'"><div class="tt-detail-main"><span class="tt-kicker">'+label('talent_tree.rank',{n:roman[n.rank]})+' · '+label('talent_tree.level',{n:n.level})+(n.reserved?' · '+label('talent_tree.reserved'):'')+'</span><h3>'+name(n.id)+'</h3><p>'+label('talent.'+n.id+'.desc')+'</p><div class="tt-req">'+label('talent_tree.req')+' '+requirements+'</div><button type="button" class="btn btn--primary" data-tt-choose'+(!canChoose||chosen?' disabled':'')+'>'+label(chosen?'talent_tree.chosen':'talent_tree.choose')+'</button>'+(!canChoose?'<small>'+label(n.reserved?'talent_tree.reserved_note':live?'talent_tree.preview_need_parent':'talent_tree.need_parent')+'</small>':'')+action+'</div>'
 +'<div class="tt-connections"><div><b>'+label('talent_tree.parents')+'</b>'+(n.requiresAny.length?n.requiresAny.map(id=>'<button type="button" data-tt-jump="'+id+'">'+name(id)+'</button>').join(''):'<p>'+label('talent_tree.base')+'</p>')+'</div><div><b>'+label('talent_tree.children')+'</b>'+(child.length?child.map(c=>'<button type="button" data-tt-jump="'+c.id+'">'+name(c.id)+'</button>').join(''):'<p>'+label('talent_tree.final')+'</p>')+'</div></div></div>';
 return '<section class="tt"><header class="tt-header"><div><small>'+label(live?'progress_live':'talent_tree.preview')+' / R-7</small><h2>'+label('talent_tree.title')+'</h2><p>'+label('talent_tree.subtitle')+'</p></div><button class="btn" type="button" data-tt-clear aria-description="'+label('talent_tree.preview')+'">'+label('talent_tree.clear')+'</button></header>'
 +saved+'<div class="tt-route" role="group" aria-label="'+label('talent_tree.path')+'"><strong>'+label(live?'talent_tree.preview':'talent_tree.path')+'</strong>'+tree.ranks.map(r=>'<span class="'+(route[r.rank]?'tt-route-picked':'')+'">'+roman[r.rank]+' · '+(route[r.rank]?name(route[r.rank]):label('talent_tree.unselected'))+'</span>').join('')+'</div>'
 +rankButtons+'<div class="tt-scroll"><div class="tt-board"><div class="tt-head">'+head+'</div><div class="tt-graph">'+edgeMarkup(n.id,route,owned)+tiers+'</div></div></div>'+detail+'<small class="tt-note">'+label(live?'progress_pending_effects':'talent_tree.note')+'</small></section>';
}
export function mountTalentTree(container,{state={},progression=null,level=1,attrs={},canCommit=false,onChange=()=>{},onLearn=()=>{},onInspect}={}) {
 let confirming=false;
 let selected=byId.has(state.selected)?state.selected:'hardening',route={...(state.route||{})};
 const compactRanks=!!container.classList?.contains('inv-sheet');
 const inspected=new Map();
 function render(){
  const oldScroll=container.querySelector('.tt-scroll')?.scrollLeft||0;
  inspected.set(byId.get(selected).rank,selected);
  container.innerHTML=talentTreeHtml({selected,route,progression,level,attrs,canCommit,confirming,compactRanks});
  container.querySelector('[data-tt-learn]')?.addEventListener('click',()=>{
    confirming=true;render();container.querySelector('[data-tt-confirm]')?.focus?.();
  });
  container.querySelector('[data-tt-cancel]')?.addEventListener('click',()=>{
    confirming=false;render();container.querySelector('[data-tt-learn]')?.focus?.();
  });
  container.querySelector('[data-tt-confirm]')?.addEventListener('click',()=>onLearn(selected));
  const scroll=container.querySelector('.tt-scroll'); if(scroll)scroll.scrollLeft=oldScroll;
  const inspect=(id,detail=true)=>{
    confirming=false;selected=id;onChange({selected,route});render();
    const selector='[data-tt-node="'+id+'"]';
    if(detail&&onInspect?.(selector))return;
    const button=container.querySelector(selector);
    button?.focus?.({preventScroll:true});
    if(compactRanks){
      const target=detail?container.querySelector('.tt-detail'):button;
      target?.scrollIntoView?.({block:'nearest'});
    }
  };
  if(compactRanks)container.querySelectorAll('[data-tt-rank]').forEach(b=>b.addEventListener('click',()=>{
    const rank=Number(b.dataset.ttRank);
    inspect(inspected.get(rank)||route[rank]||nodes.find(node=>node.rank===rank).id,false);
  }));
  container.querySelectorAll('[data-tt-node]').forEach(b=>b.addEventListener('click',()=>inspect(b.dataset.ttNode)));
  container.querySelectorAll('[data-tt-jump]').forEach(b=>b.addEventListener('click',()=>inspect(b.dataset.ttJump)));
  container.querySelector('[data-tt-choose]')?.addEventListener('click',()=>{
    route=talentChoose(route,selected);onChange({selected,route});render();
    container.querySelector('[data-tt-choose]')?.focus?.();
  });
  container.querySelector('[data-tt-clear]')?.addEventListener('click',()=>{
    route={};onChange({selected,route});render();container.querySelector('[data-tt-clear]')?.focus?.();
  });
 }
 render();
}
