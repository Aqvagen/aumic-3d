import { t } from '../i18n.js';
import { ATTR_KEYS,initialAllocation } from '../combat/attributes.js';
import { maxHeroHp } from '../combat/hero-health.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const label=(key,vars)=>esc(t(key,vars));
export function allocationRemaining(attrs,base,budget){
 return budget-ATTR_KEYS.reduce((n,key)=>n+attrs[key]-base[key],0);
}
export function changeAllocation(attrs,base,budget,max,key,delta){
 if(!ATTR_KEYS.includes(key)||![-1,1].includes(delta))return attrs;
 const v=attrs[key]+delta;
 if(v<base[key]||v>max||delta>0&&allocationRemaining(attrs,base,budget)<=0)return attrs;
 return {...attrs,[key]:v};
}
export function creationHtml(attrs,base,budget,max,hero){
 const remaining=allocationRemaining(attrs,base,budget);
 return '<div class="win ac-window"><div class="win-head"><span class="lamp"></span><h2 id="ac-title">'+label('creation.title')+'</h2><button type="button" class="win-close" data-ac-cancel>'+label('creation.cancel')+'</button></div><div class="ac-content"><p>'+label('creation.subtitle',{n:budget})+'</p><div class="ac-metrics"><div><small>'+label('creation.points')+'</small><b>'+remaining+'</b></div><div><small>'+label('creation.health')+'</small><b>'+maxHeroHp(attrs,hero||{},1)+' HP</b></div></div><div class="ac-list">'+ATTR_KEYS.map(key=>'<div class="ac-row"><div><strong>'+label('class_tree.attr.'+key)+'</strong><p>'+label('growth.'+key+'.desc')+'</p></div><button type="button" class="grow-plus" data-ac-minus="'+key+'" aria-label="'+label('creation.minus',{attr:t('class_tree.attr.'+key)})+'"'+(attrs[key]<=base[key]?' disabled':'')+'>−</button><b>'+attrs[key]+'</b><button type="button" class="grow-plus" data-ac-plus="'+key+'" aria-label="'+label('creation.plus',{attr:t('class_tree.attr.'+key)})+'"'+(remaining===0||attrs[key]>=max?' disabled':'')+'>+</button></div>').join('')+'</div><small>'+label('creation.limit',{min:Math.min(...Object.values(base)),max})+'</small></div><div class="ac-actions"><button type="button" class="btn" data-ac-reset>'+label('creation.reset')+'</button><button type="button" class="btn btn--primary" data-ac-start'+(remaining!==0?' disabled':'')+'>'+label('creation.start')+'</button></div></div>';
}
export function mountAttributeCreation(host,{base,budget,max,hero,onOpenChange=()=>{}}){
 const root=document.createElement('div');root.className='modal ac-modal';root.setAttribute('role','dialog');root.setAttribute('aria-modal','true');root.setAttribute('aria-labelledby','ac-title');root.hidden=true;host.appendChild(root);
 let attrs={...base},callback=null,opener=null;
 const focusable=()=>[...root.querySelectorAll('button:not(:disabled)')];
 const focus=(selector,fallback)=>{const node=root.querySelector(selector);(node&&!node.disabled?node:root.querySelector(fallback))?.focus?.({preventScroll:true});};
 root.addEventListener('keydown',e=>{
  if(root.hidden)return;
  e.stopPropagation(); // This dialog owns keys; never forward an interaction to the world.
  if(e.key==='Escape'){e.preventDefault();if(!e.repeat)close();return;}
  if(e.key!=='Tab')return; // native Space/Enter and scrolling remain available
  const nodes=focusable(),first=nodes[0],last=nodes.at(-1);
  if(!first)return;
  if(!nodes.includes(document.activeElement)||document.activeElement===(e.shiftKey?first:last)){
   e.preventDefault();(e.shiftKey?last:first).focus();
  }
 });
 function render(){
  const scrollTop=root.querySelector('.ac-content')?.scrollTop??0;
  root.innerHTML=creationHtml(attrs,base,budget,max,hero);
  const content=root.querySelector('.ac-content');if(content)content.scrollTop=scrollTop;
  function change(key,delta){attrs=changeAllocation(attrs,base,budget,max,key,delta);render();focus('[data-ac-'+(delta>0?'plus':'minus')+'="'+key+'"]','[data-ac-'+(delta>0?'minus':'plus')+'="'+key+'"]');}
  root.querySelectorAll('[data-ac-minus]').forEach(b=>b.addEventListener('click',()=>change(b.dataset.acMinus,-1)));
  root.querySelectorAll('[data-ac-plus]').forEach(b=>b.addEventListener('click',()=>change(b.dataset.acPlus,1)));
  root.querySelector('[data-ac-reset]')?.addEventListener('click',()=>{attrs={...base};render();focus('[data-ac-reset]','[data-ac-cancel]');});
  root.querySelector('[data-ac-cancel]')?.addEventListener('click',()=>close());
  root.querySelector('[data-ac-start]')?.addEventListener('click',()=>{const result=initialAllocation(base,budget,max,attrs);if(!result)return;const done=callback;close(false);done?.(result.attrs);});
 }
 function close(restore=true){if(root.hidden)return;root.classList.remove('open');root.hidden=true;callback=null;onOpenChange();if(restore&&opener?.isConnected)opener.focus?.({preventScroll:true});opener=null;}
 return {open(done){if(!root.hidden)return;opener=document.activeElement;attrs={...base};callback=done;root.hidden=false;root.classList.add('open');render();root.querySelector('.ac-content').scrollTop=0;onOpenChange();focus('[data-ac-cancel]','[data-ac-reset]');},close,isOpen:()=>!root.hidden};
}
