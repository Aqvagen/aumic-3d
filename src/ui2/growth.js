import tree from '../../assets/data/class-tree-preview.json' with { type: 'json' };
import { t } from '../i18n.js';
import {CLASS_MILESTONES,normalizeProgression,classEligibility} from '../core/progression.js';
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const label=(key,vars)=>escape(t(key,vars));
export function growthHtml({player={},canGrow=false,canSpend=canGrow,canChooseClass=canGrow,needXp=0,damage='',defense=0}={}) {
 const p=player,attrs=p.attrs||{},xp=Math.max(0,Math.round(p.xp||0)),points=p.points||0;
 const percent=needXp>0?Math.min(100,100*xp/needXp):0;
 const hp=Math.max(0,Math.round(p.hp||0)),maxHp=Math.max(0,Math.round(p.hpMax||0));
 const healthPct=maxHp?Math.min(100,hp/maxHp*100):0;
 const level=p.level||1,progression=normalizeProgression(p.progression);
 const nextClass=CLASS_MILESTONES[progression.classChoices.length];
 const classHint=nextClass===undefined?label('growth.class_complete'):
   level<nextClass?label(progression.classChoices.length?'growth.class_next':'growth.class_unlock',{level:nextClass}):
   canChooseClass&&tree.classes.some(c=>c.skills.some(s=>classEligibility(progression,level,c.id,s.id).ok))?
     label('growth.class_available'):label('growth.class_readonly');
 const card=(attr,name,desc,color)=>{
  const active=Number.isFinite(attrs[attr]);
  const btn=active&&canSpend&&points>0?'<button class="grow-plus" type="button" data-spend="'+attr+'" aria-label="'+label('growth.attr_plus',{attr:name})+'">+</button>':'<span class="gr-action-space" aria-hidden="true"></span>';
  return '<article class="gr-card'+(!active?' gr-future':'')+'" style="--gr-accent:'+color+'"><span class="gr-dot" aria-hidden="true"></span><div class="gr-text"><b>'+escape(name)+'</b><p>'+escape(desc)+'</p></div><div class="gr-value">'+(active?attrs[attr]:'—')+'</div>'+btn+'</article>';
 };
 const ordered=['body','reflex','perception','tech','charisma','will'].map(attr=>tree.classes.find(c=>c.attr===attr));
 const cards=ordered.map(c=>card(c.attr,t('class_tree.attr.'+c.attr),t('growth.'+c.attr+'.desc'),c.color)).join('');
 const legacy='';
 const stat=(name,value)=>'<div class="gr-stat"><small>'+label(name)+'</small><b>'+escape(value)+'</b></div>';
 return '<section class="gr gr-v2"><header class="gr-heading"><div><small>'+label('growth.profile')+' / R-7</small><h2>'+escape(p.name)+'</h2></div><span class="gr-heading-tag">'+label('growth.title')+'</span></header>'
 +'<div class="gr-layout"><div class="gr-attributes"><div class="gr-section-head"><h3>'+label('inv.grow_attrs')+'</h3><span class="gr-free">'+label('growth.points')+' <b>'+points+'</b></span></div><div class="gr-grid">'+cards+'</div>'+legacy
 +(ordered.some(c=>!Number.isFinite(attrs[c.attr]))?'<p class="gr-note">'+label('growth.attrs_pending')+'</p>':'')+'</div>'
 +'<aside class="gr-aside"><div class="gr-progress"><div class="gr-level"><small>'+label('growth.level_short')+'</small><b>'+escape(p.level||1)+'</b></div><div class="gr-xp"><div><small>'+label('growth.progress')+'</small><b>'+xp+' / '+escape(needXp)+' XP</b></div><div class="gr-track"><i style="width:'+percent+'%"></i></div></div></div>'
 +'<div class="gr-summary"><h3>'+label('growth.current')+'</h3><div class="gr-hp"><div><span>'+label('growth.health')+'</span><b>'+hp+' / '+maxHp+'</b></div><div class="gr-track gr-health-track"><i style="width:'+healthPct+'%"></i></div></div><div class="gr-stats">'+stat('inv.damage',damage)+stat('inv.base_defense',defense)+stat('inv.access',p.access??1)+stat('inv.credits',p.credits||0)+'</div></div>'
 +'<div class="gr-class-link"><span>' +classHint+'</span><button class="btn btn--primary" type="button" data-open-classes>'+label('growth.class_preview')+'</button></div></aside></div></section>';
}
