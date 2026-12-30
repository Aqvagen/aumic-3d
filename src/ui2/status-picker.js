import {t} from '../i18n.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function mountStatusPicker(host,{onOpenChange=()=>{}}={}){
 const root=document.createElement('div');root.className='modal status-picker';root.hidden=true;root.setAttribute('role','dialog');root.setAttribute('aria-modal','true');host.appendChild(root);
 let callback=null;
 function close(){root.hidden=true;root.classList.remove('open');callback=null;onOpenChange();}
 function open(statuses,done){
  callback=done;root.hidden=false;root.classList.add('open');
  root.innerHTML='<div class="win narrow"><div class="win-head"><span class="lamp"></span><h2>'+esc(t('combat.err_select_status'))+'</h2><button class="win-close" type="button" data-status-cancel>'+esc(t('win.close'))+'</button></div><div class="status-pick-list">'+statuses.map(st=>'<button class="btn" type="button" data-status-id="'+esc(st.id)+'">'+esc(t('t.combat.status.'+st.id)||st.id)+' · '+st.turns+'</button>').join('')+'</div></div>';
  root.querySelectorAll('[data-status-id]').forEach(b=>b.addEventListener('click',()=>{const id=b.dataset.statusId,fn=callback;close();fn?.(id);}));
  root.querySelector('[data-status-cancel]')?.addEventListener('click',close);onOpenChange();
 }
 return {open,close,isOpen:()=>!root.hidden};
}
