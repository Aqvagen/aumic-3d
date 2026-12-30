import {t} from '../i18n.js';
import {ITEMS} from '../data.js';
import {inventoryIcon} from './inventory-ui.js';

// One shared cabinet, two live inventories. No reward/automatic transfer.
export function mountBaggage(host,{onOpenChange=()=>{},onTransfer}={}){
 const root=document.createElement('div');root.className='loot-layer baggage-layer';root.hidden=true;
 const panel=document.createElement('section');panel.className='loot-panel baggage-panel';
 panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-labelledby','baggage-title');
 const heading=document.createElement('header'),title=document.createElement('h2'),close=document.createElement('button');
 title.id='baggage-title';title.textContent=t('baggage.title');
 close.type='button';close.className='loot-close';close.textContent='×';close.setAttribute('aria-label',t('loot.close'));
 heading.append(title,close);panel.append(heading);
 const caption=document.createElement('p');caption.className='loot-caption';caption.textContent=t('baggage.caption');panel.append(caption);
 const grid=document.createElement('div');grid.className='baggage-grid';
 const columns={},bulkButtons={};
 for(const [key,label] of [['inventory','baggage.inventory'],['stored','baggage.stored']]){
  const col=document.createElement('section');col.className='baggage-column';
  const title=document.createElement('h3');title.textContent=t(label);
  const direction=key==='inventory'?'deposit':'withdraw';
  const bulk=document.createElement('button');bulk.type='button';bulk.className='loot-all baggage-all';
  bulk.textContent=t('baggage.'+direction+'_all');bulk.disabled=true;
  bulk.addEventListener('click',()=>{if(!bulk.disabled)choose({direction,all:true})});bulkButtons[key]=bulk;
  const list=document.createElement('div');list.className='loot-list baggage-list';
  col.append(title,list,bulk);grid.append(col);columns[key]=list;
 }
 panel.append(grid);
 const footer=document.createElement('footer'),hint=document.createElement('span');hint.className='loot-hint';hint.setAttribute('aria-live','polite');
 footer.append(hint);panel.append(footer);root.append(panel);host.append(root);
 let read=null,transfer=null,onClose=null;
 const errors=new Set(['baggage_invalid','baggage_protected','baggage_missing','baggage_no_space','baggage_unavailable']);
 function render(){
  const rows=read?.()||{inventory:[],stored:[]};
  for(const direction of ['deposit','withdraw']){
   const key=direction==='deposit'?'inventory':'stored',list=columns[key],scroll=list.scrollTop;
   const eligible=(rows[key]||[]).filter(row=>ITEMS[row.id]&&Number.isSafeInteger(row.count)&&row.count>0&&(direction!=='deposit'||!ITEMS[row.id].quest));
   bulkButtons[key].disabled=!eligible.length;
   list.replaceChildren();
   if(!eligible.length){const empty=document.createElement('div');empty.className='loot-empty';empty.textContent=t('baggage.empty');list.append(empty);continue;}
   for(const row of eligible){
    const item=ITEMS[row.id];if(!item)continue;
    const wrapper=document.createElement('div');wrapper.className='baggage-row';
    const one=document.createElement('button');one.type='button';one.className='loot-item baggage-one';
    one.setAttribute('aria-label',t('baggage.'+direction+'_one',{name:item.name}));
    const icon=document.createElement('span');icon.className='loot-icon';icon.innerHTML=inventoryIcon({...item,id:row.id});
    const name=document.createElement('span');name.textContent=item.name||row.id;
    const number=document.createElement('span');number.className='loot-count';number.textContent='×'+row.count;
    const action=document.createElement('small');action.className='baggage-action';action.textContent=t('baggage.'+direction);
    one.append(icon,name,number,action);
    one.addEventListener('click',()=>choose({id:row.id,direction,count:1}));
    wrapper.append(one);
    if(row.count>1){
     const all=document.createElement('button');all.type='button';all.className='baggage-stack';all.textContent=t('baggage.stack');
     all.setAttribute('aria-label',t('baggage.'+direction+'_stack',{name:item.name,n:row.count}));
     all.addEventListener('click',()=>choose({id:row.id,direction,count:row.count}));wrapper.append(all);
    }
    list.append(wrapper);
   }
   list.scrollTop=scroll;
  }
  hint.textContent=t('baggage.hint');
 }
 function choose(request){
  if(root.hidden||!transfer)return;
  let result;try{result=transfer(request)}catch{result={ok:false,error:'baggage_unavailable'}}
  if(result?.ok)onTransfer?.();
  render();
  if(!result?.ok)hint.textContent=t('baggage.error.'+(errors.has(result?.error)?result.error:'baggage_unavailable'));
 }
 function closeWindow(){
  if(root.hidden)return;
  root.hidden=true;const after=onClose;read=transfer=onClose=null;
  try{after?.()}finally{onOpenChange()}
 }
 close.addEventListener('click',closeWindow);
 root.addEventListener('click',e=>{if(e.target===root)closeWindow()});
 root.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeWindow()}});
 return {isOpen:()=>!root.hidden,close:closeWindow,open(contents,action,closed){
  if(!root.hidden)closeWindow();read=contents;transfer=action;onClose=closed;root.hidden=false;
  try{render();onOpenChange();close.focus()}catch(error){closeWindow();throw error}
 }};
}
