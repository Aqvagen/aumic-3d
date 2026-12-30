import { t } from '../i18n.js';
import { ITEMS } from '../data.js';
import { inventoryIcon } from './inventory-ui.js';

export function mountLoot(host,{onOpenChange=()=>{},onTake}={}) {
 const root=document.createElement('div');
 root.className='loot-layer';root.hidden=true;
 const panel=document.createElement('section');
 panel.className='loot-panel';panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-labelledby','loot-title');
 const heading=document.createElement('header'), title=document.createElement('h2'), caption=document.createElement('p');
 title.id='loot-title';title.textContent=t('loot.title');caption.className='loot-caption';
 const close=document.createElement('button');close.type='button';close.className='loot-close';close.textContent='×';close.setAttribute('aria-label',t('loot.close'));
 heading.append(title,close);panel.append(heading,caption);
 const list=document.createElement('div');list.className='loot-list';panel.append(list);
 const footer=document.createElement('footer'), hint=document.createElement('span');hint.className='loot-hint';
 const all=document.createElement('button');all.type='button';all.textContent=t('loot.take_all')+' · '+t('combat.space_key');all.className='loot-all';all.setAttribute('aria-keyshortcuts','Space');
 footer.append(hint,all);panel.append(footer);root.append(panel); host.append(root);
 let contents=null,take=null;
 function closeWindow(){if(root.hidden)return;root.hidden=true;contents=take=null;onOpenChange();}
 function render(){
  const rows=contents?.()||[];list.replaceChildren();all.disabled=!rows.length;hint.textContent=rows.length?t('loot.hint'):t('loot.empty');
  if(!rows.length){const empty=document.createElement('div');empty.className='loot-empty';empty.textContent=t('loot.empty');list.append(empty);return;}
  for(const row of rows){
   const it=ITEMS[row.id],btn=document.createElement('button');btn.type='button';btn.className='loot-item';
   const icon=document.createElement('span');icon.className='loot-icon';icon.innerHTML=inventoryIcon({...it,id:row.id});
   const name=document.createElement('span');name.textContent=it?.name||row.id;
   const count=document.createElement('span');count.className='loot-count';count.textContent=t('loot.count',{n:row.count});
   btn.append(icon,name,count);btn.addEventListener('click',()=>choose(row.id));list.append(btn);
  }
 }
 function choose(id){
  if(root.hidden||!take||(id===null&&all.disabled))return;
  const ok=take(id);
  if(ok)onTake?.();
  if(ok&&id===null){closeWindow();return;}
  render();if(!ok)hint.textContent=t('loot.unavailable');
 }
 close.addEventListener('click',closeWindow);all.addEventListener('click',()=>choose(null));
 root.addEventListener('click',e=>{if(e.target===root)closeWindow();});
 root.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeWindow();}});
 // Listen before the world input handler even when rendering a selected item
 // has removed its focused button. The Space that opens loot reaches the world
 // handler only while the window is still closed; repeated presses never loot.
 document.addEventListener('keydown',e=>{
  if(root.hidden||(e.code!=='Space'&&e.key!==' '))return;
  e.preventDefault();e.stopPropagation();
  if(!e.repeat)choose(null);
 },true);
 return {isOpen:()=>!root.hidden,get hasContents(){return !all.disabled;},close:closeWindow,open(label,read,action){contents=read;take=action;caption.textContent=label;root.hidden=false;render();onOpenChange();close.focus();}};
}
