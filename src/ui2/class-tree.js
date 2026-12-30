import tree from '../../assets/data/class-tree-preview.json' with { type: 'json' };
import { t } from '../i18n.js';
import {classEligibility,progressionLoadout,normalizeProgression,CLASS_MILESTONES} from '../core/progression.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const label = (key, vars) => escape(t(key, vars));
const clsKey = (id, part) => 'class_tree.' + id + '.' + part;
const skillKey = (id, part) => 'class_tree.skill.' + id + '.' + part;

// These vector symbols are UI decoration, not new item or combat assets.
const paths = {
 shield: '<path d="M12 3 20 6v6c0 4-4 7-8 9-4-2-8-5-8-9V6z"/><path d="M12 8v8m-4-4h8"/>',
 target: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 1v5m0 12v5M1 12h5m12 0h5"/>',
 wall: '<path d="M3 5h18v14H3zM3 10h18M3 15h18M8 5v5m8 0v5M8 15v4"/>',
 bolt: '<path d="m13 2-9 12h7l-1 8 10-13h-7z"/>',
 impact: '<path d="m12 2 2 7 7-4-4 7 5 4-7 1-3 5-3-5-7-1 5-4-4-7 7 4z"/>',
 diamond: '<path d="m12 2 10 10-10 10L2 12z"/><path d="m12 7 5 5-5 5-5-5z"/>',
 eye: '<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="3"/>',
 chip: '<rect x="5" y="5" width="14" height="14" rx="1"/><rect x="9" y="9" width="6" height="6"/><path d="M8 2v3m4-3v3m4-3v3M8 19v3m4-3v3m4-3v3M2 8h3m-3 4h3m-3 4h3m14-8h3m-3 4h3m-3 4h3"/>',
 flag: '<path d="M5 22V3m0 1h14l-3 5 3 5H5"/>',
 spark: '<path d="M12 2v20M2 12h20M5 5l14 14M19 5 5 19"/>',
 cross: '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>',
 drop: '<path d="M12 2C8 8 5 11 5 15a7 7 0 0 0 14 0c0-4-3-7-7-13z"/><path d="M9 16c0 2 1 3 3 3"/>'
};
function icon(id) { return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">' + (paths[id] || paths.diamond) + '</svg>'; }
export function classTreeSelection(classId, skillId = null) {
 const c = tree.classes.find(item => item.id === classId) || tree.classes[0];
 return {classId:c.id, skillId:c.skills.some(s => s.id === skillId) ? skillId : null};
}
export function classSkillScale(skill,attrs={},samples={}) {
 const spec=skill?.scale;
 if(!spec)return null;
 const actual=attrs[spec.attr];
 const sample=!Number.isFinite(actual);
 const raw=sample?(samples[spec.attr]??spec.sample):actual;
 const n=sample?Math.max(1,Math.min(10,Number(raw)||spec.sample)):actual;
 const value=spec.mode==='multiply'?Math.min(spec.cap,n*spec.factor)
  :spec.mode==='threshold'?spec.base+(n>=spec.threshold?spec.bonus:0):spec.base+n;
 return {attr:spec.attr,n,value,metric:spec.metric,sample};
}
export function classPassiveScale(c,attrs={},samples={}) {
 if(!c?.passive)return null;
 const spec=tree.passiveScaling, attr=c.attr, actual=attrs[attr], sample=!Number.isFinite(actual);
 const n=sample?Math.max(1,Math.min(10,Number(samples[attr]??spec.sample)||spec.sample)):actual;
 const rank=Math.min(spec.maxRank,spec.base+spec.thresholds.filter(threshold=>n>=threshold).length);
 const cap=c.passive.capSkillAp?c.skills.find(sk=>sk.id===c.passive.capSkillAp)?.ap:c.passive.cap;
 const value=Math.min(cap??Infinity,rank+(c.passive.offset||0));
 return {attr,n,value,sample,rank};
}
function scaleMarkup(scale) {
 if(!scale)return '';
 return '<div class="ct-scale"><span>'+label('class_tree.scale',{attr:t('class_tree.attr.'+scale.attr)})+'</span>'
  +(scale.sample?'<label>'+label('class_tree.sample',{attr:t('class_tree.attr.'+scale.attr)})+' <select data-ct-scale="'+escape(scale.attr)+'">'+Array.from({length:10},(_,i)=>'<option value="'+(i+1)+'"'+(scale.n===i+1?' selected':'')+'>'+(i+1)+'</option>').join('')+'</select></label>':'<b>'+label('class_tree.scale_live',{attr:t('class_tree.attr.'+scale.attr),n:scale.n})+'</b>')+'</div>';
}
export function classTreeHtml({level=1, selection={}, attrs={}, samples={}, progression=null, canCommit=false, confirming=false}={}) {
 const selected = classTreeSelection(selection.classId, selection.skillId);
 const c = tree.classes.find(item => item.id === selected.classId);
 const skill = c.skills.find(s=>s.id === selected.skillId);
 const live=progression!==null,progress=normalizeProgression(progression);
 const learned=progressionLoadout(progress);
 const access=(owner,id)=>{
  const eligibility=classEligibility(progress,level,owner,id);
  return eligibility.ok&&!canCommit?{ok:false,error:'progress_member'}:eligibility;
 };
 const status=access(c.id,skill?.id);
 const milestone=CLASS_MILESTONES[progress.classChoices.length];
 const action=live&&skill?'<div class="ct-commit">'+(confirming&&status.ok?'<span>'+label('progress_class_confirm')+'</span><button class="btn btn--primary" data-ct-confirm type="button">'+label('progress_confirm')+'</button><button class="btn" data-ct-cancel type="button">'+label('progress_cancel')+'</button>':'<button class="btn btn--primary" data-ct-learn type="button"'+(!status.ok?' disabled':'')+'>'+label(learned.skills.includes(skill.id)?'progress_learned':'progress_confirm_class')+'</button>')+(!status.ok?'<small>'+label(status.error,{n:status.level})+'</small>':'')+'</div>':'';
 const summary=live?'<div class="ct-owned"><b>'+label('progress_saved')+'</b>'+CLASS_MILESTONES.map((at,index)=>{
  const x=progress.classChoices[index];
  const state=x?'learned':at===milestone&&level>=at&&canCommit?'available':'locked';
  return '<span data-progress="'+state+'"><b>'+label('talent_tree.level',{n:at})+'</b> '+
    (x?label(clsKey(x.classId,'name'))+' · '+label(skillKey(x.skillId,'name')):label('talent_tree.unselected'))+'</span>';
 }).join('')+'</div>':'';
 const scale=classSkillScale(skill,attrs,samples);
 const vars=scale?{value:scale.value}:undefined;
 const passiveScale=classPassiveScale(c,attrs,samples);
 const passive=passiveScale?'<div class="ct-passive"><small>'+label('class_tree.passive')+'</small><strong>'+label(clsKey(c.id,'passive_name'))+'</strong><p>'+label(clsKey(c.id,'passive_desc'),{value:passiveScale.value})+'</p>'+scaleMarkup(passiveScale)+'</div>':'';
 const scaleLine=scaleMarkup(scale);
 const metrics=skill?[[label('class_tree.ap'),skill.ap],[label('class_tree.cd'),skill.cooldown],[label('class_tree.range'),label(skillKey(skill.id,'range'),vars)],[label('class_tree.duration'),label(skillKey(skill.id,'duration'))]]:[];
 if(scale&&scale.metric!=='range')metrics.push([label('class_tree.scale_'+scale.metric),scale.metric==='damage'?'1d6 + '+scale.value:scale.metric==='ap'?'+'+scale.value:scale.value+' HP']);
 const classes = tree.classes.map(branch => {
  const on = branch.id === selected.classId;
  return '<article class="ct-branch'+(on?' ct-active':'')+(learned.classes.includes(branch.id)?' ct-owned-class':'')+'" style="--ct-accent:'+escape(branch.color)+'">'
   +'<button class="ct-class" type="button" data-ct-class="'+escape(branch.id)+'" aria-pressed="'+on+'">'
   +'<span class="ct-class-icon">'+icon(branch.icon)+'</span><strong>'+label(clsKey(branch.id,'name'))+'</strong><small>'+label(clsKey(branch.id,'attr'))+'</small>'
   +(learned.classes.includes(branch.id)?'<span class="ct-stamp" aria-label="'+label('progress_learned')+'">✓</span>':'')+'</button>'
   +'<div class="ct-nodes">'+branch.skills.map(s=>{
    const active=selected.skillId===s.id;
    const check=access(branch.id,s.id);
    const state=learned.skills.includes(s.id)?'learned':check.ok?'available':'locked';
    const reason=check.ok?label('progress_available_choice',{n:check.level}):label(check.error,{n:check.level});
    const description=live?' data-progress="'+state+'" title="'+reason+'" aria-description="'+reason+'"':'';
    return '<button class="ct-node'+(active?' ct-selected':'')+(learned.skills.includes(s.id)?' ct-learned':'')+'" type="button" data-ct-skill="'+escape(s.id)+'" data-ct-owner="'+escape(branch.id)+'" aria-pressed="'+active+'"'+description+'>'
      +'<span class="ct-node-icon">'+icon(s.icon)+'</span><span class="ct-node-info"><strong>'+label(skillKey(s.id,'name'))+(learned.skills.includes(s.id)?' ✓':'')+'</strong><small>'+s.ap+' '+label('class_tree.ap')+' · '+label('class_tree.cd')+' '+s.cooldown+'</small></span></button>';
   }).join('')+'</div></article>';
 }).join('');
 const savedSelection=skill?learned.skills.includes(skill.id):learned.classes.includes(c.id);
 const detail = '<div class="ct-detail" style="--ct-accent:'+escape(c.color)+'"><div class="ct-detail-top"><span class="ct-detail-icon">'+icon(skill?.icon || c.icon)+'</span><div><small>'+label(clsKey(c.id,'name'))+' / '+label(clsKey(c.id,'attr'))+'</small><h3>'+label(skill?skillKey(skill.id,'name'):clsKey(c.id,'name'))+'</h3></div><span class="ct-tag">'+label(savedSelection?'progress_learned':'class_tree.selected')+'</span></div>'
 + '<div class="ct-effect">'+(skill?'<div class="ct-metrics">'+metrics.map(([k,v])=>'<div><small>'+k+'</small><b>'+v+'</b></div>').join('')+'</div><p>'+label(skillKey(skill.id,'desc'),vars)+'</p>'+scaleLine:'<p>'+label(clsKey(c.id,'role'))+'</p><p class="ct-muted">'+label('class_tree.choose')+'</p>')+'</div>'+passive+action+'</div>';
 return '<section class="ct"><div class="ct-heading"><div><small>'+label(live?'progress_live':'class_tree.preview')+' / R-7</small><h2>'+label('class_tree.heading')+'</h2><p>'+label('class_tree.subtitle')+'</p></div><div class="ct-level"><b>'+escape(t('class_tree.level',{n:level}))+'</b><small>'+(live?(milestone===undefined?label('progress_no_choice'):level<milestone?label('progress_level',{n:milestone}):!canCommit?label('progress_member'):label('progress_available_choice',{n:milestone})):label(level<tree.unlockLevel?'class_tree.locked':'class_tree.available'))+'</small></div></div>'
 +summary+'<div class="ct-root"><b>'+label('class_tree.root')+'</b><small>'+label('class_tree.root_desc')+'</small>'+(live?'<small>'+label('progress_class_second')+'</small>':'')+'</div><div class="ct-branches">'+classes+'</div>'
 +detail+'<div class="ct-side"><div><b>'+label('class_tree.drone_title')+'</b><p>'+label('class_tree.drone_desc')+'</p></div><div><b>'+label('class_tree.talent_title')+'</b><p>'+label('class_tree.talent_desc')+'</p></div></div><div class="ct-note">'+label(live?'progress_class_live':'class_tree.no_save')+'</div></section>';
}
export function mountClassTree(container, {level=1, selection={}, attrs={}, progression=null, canCommit=false, onSelect=()=>{}, onLearn=()=>{}, onInspect}={}) {
 let confirming=false;
 const samples={};
 let current=classTreeSelection(selection.classId,selection.skillId);
 function render() {
  container.innerHTML=classTreeHtml({level,selection:current,attrs,samples,progression,canCommit,confirming});
  container.querySelector('[data-ct-learn]')?.addEventListener('click',()=>{
    confirming=true;render();container.querySelector('[data-ct-confirm]')?.focus?.();
  });
  container.querySelector('[data-ct-cancel]')?.addEventListener('click',()=>{
    confirming=false;render();container.querySelector('[data-ct-learn]')?.focus?.();
  });
  container.querySelector('[data-ct-confirm]')?.addEventListener('click',()=>onLearn(current));
  container.querySelectorAll('[data-ct-scale]').forEach(b=>b.addEventListener('change',()=>{samples[b.dataset.ctScale]=Number(b.value);render();container.querySelector('[data-ct-scale]')?.focus?.({preventScroll:true});}));
  container.querySelectorAll('[data-ct-class]').forEach(b=>b.addEventListener('click',()=>select(b.dataset.ctClass,null)));
  container.querySelectorAll('[data-ct-skill]').forEach(b=>b.addEventListener('click',()=>select(b.dataset.ctOwner,b.dataset.ctSkill)));
 }
 function select(classId,skillId) {
  confirming=false;current=classTreeSelection(classId,skillId);
  onSelect(current); render();
  // Preserve keyboard focus after replacing only the preview DOM.
  const attr=skillId?'data-ct-skill':'data-ct-class';
  const selector='['+attr+'="'+(skillId||classId)+'"]';
  if(onInspect?.(selector))return;
  container.querySelector(selector)?.focus?.({preventScroll:true});
  if(container.classList?.contains('inv-sheet'))container.querySelector('.ct-detail')?.scrollIntoView?.({block:'nearest'});
 }
 render();
}
