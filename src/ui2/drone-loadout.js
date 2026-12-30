import {t} from '../i18n.js';
import {inventoryIcon} from './inventory-ui.js';
import {DRONE_DATA,droneOf,droneSlots,allowedDroneModule,droneCombatLoadout} from '../core/drone-system.js';
import {droneTalentCost,droneTalentCooldown} from '../core/talent-effects.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const label=k=>esc(t(k));
export const DRONE_CHASSIS=Object.freeze({base:{ai:1,skills:2},advanced:{ai:2,skills:4}});
export function droneModuleSlots(chassis='base'){
 const spec=DRONE_CHASSIS[chassis]||DRONE_CHASSIS.base;
 return [...Array.from({length:spec.ai},(_,i)=>({id:'ai'+(i+1),kind:'ai'})),...Array.from({length:spec.skills},(_,i)=>({id:'skill'+(i+1),kind:'skill'}))];
}
const droneIcon='<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M17 15h14l8 8-8 9H17L9 23zM17 15 12 9H3m28 6 5-6h9M17 32l-5 7H4m27-7 5 7h8"/><path d="M3 6h9v6H3zm33 0h9v6h-9zM4 36h8v6H4zm32 0h8v6h-8z"/><circle cx="24" cy="23" r="4"/></svg>';
export function droneSlotHtml(instance=null,selected=null){
 const icon=instance?.chassis ? inventoryIcon({id:instance.chassis,kind:'drone'}) : droneIcon;
 return '<button type="button" class="slot dr-inventory-slot' +(instance?' slot--filled':'')+(selected?' slot--selected':'')+'" '+'data-open-drone="1"'+' aria-label="'+label('drone.open')+'"><span class="slot__label">'+label('drone.slot')+'</span><span class="slot__glyph">'+icon+'</span><span class="'+(instance?'slot__name':'slot__empty')+'">'+(instance?esc(DRONE_DATA.chassis[instance.chassis]?.name):label('drone.empty'))+'</span></button>';
}
// Two distinct schematic chassis, with physical module bay positions.
const ports={
 base:{ai1:[150,87],skill1:[91,150],skill2:[209,150]},
 advanced:{ai1:[121,83],ai2:[179,83],skill1:[69,133],skill2:[231,133],skill3:[111,192],skill4:[189,192]}
};
const compactBody='<g stroke="#87968d" stroke-width="1.6" stroke-linejoin="round"><path d="M150 42 205 69 226 115 212 174 179 213 121 213 88 174 74 115 95 69Z" fill="url(#dr-metal)"/><path d="M150 57 192 80 209 119 195 167 171 198H129l-24-31-14-48 17-39Z" fill="#202a27"/><path d="M89 107H61L39 125v39l22 15h27l13-27-8-28zM211 107h28l22 18v39l-22 15h-27l-13-27 8-28z" fill="url(#dr-dark)"/><path d="M45 135h30l12 13-12 13H45m210-26h-30l-12 13 12 13h30" fill="#101716" stroke="#53635a"/><path d="M121 57h58m-69 125h80M103 111h13m68 0h13M134 198v15m32-15v15" stroke="#bac9bf" opacity=".6"/><path d="M135 58v9h30v-9" fill="#f6c27a"/><circle cx="150" cy="140" r="23" fill="#111817" stroke="#64766d"/><circle cx="150" cy="140" r="14" fill="#294b40" stroke="#91d6c8"/><circle cx="150" cy="140" r="6" fill="#91d6c8"/><path d="M141 164h18m-27 5h36" stroke="#596b60"/></g>';
const expandedBody='<g stroke="#8fa098" stroke-width="1.6" stroke-linejoin="round"><path d="M106 30h88l35 37 15 55-10 65-49 42h-70l-49-42-10-65 15-55Z" fill="url(#dr-metal)"/><path d="M116 44h68l31 34 13 46-10 53-40 37h-56l-40-37-10-53 13-46Z" fill="#202a27"/><path d="M75 90 45 81 19 99 12 134 31 164l36 1 15-25-3-34Zm150 0 30-9 26 18 7 35-19 30-36 1-15-25 3-34Z" fill="url(#dr-dark)"/><path d="M90 169 60 180 57 211 84 237l38-4 12-27-16-30Zm120 0 30 11 3 31-27 26-38-4-12-27 16-30Z" fill="url(#dr-dark)"/><path d="M26 108h27l11 12-8 22H23m251-34h-27l-11 12 8 22h33M68 207h20l10 15H82m150-15h-20l-10 15h16" fill="#111817" stroke="#64766d"/><path d="M110 46h80m-79 14h78m-91 50h17m70 0h17m-74 101h44" stroke="#b9c4c0" opacity=".55"/><path d="M135 36h30v7h-30z" fill="#f6c27a"/><rect x="127" y="108" width="46" height="51" rx="4" fill="#111817" stroke="#7aa89a"/><circle cx="150" cy="133" r="16" fill="#294b40" stroke="#91d6c8"/><circle cx="150" cy="133" r="7" fill="#91d6c8"/><path d="M128 169h44m-40 7h36" stroke="#64766d"/></g>';
export function droneChassisArt(chassis='base',selected='ai1',installed={}){
 const map=ports[chassis]||ports.base;
 const kind=chassis==='advanced'?'advanced':'base';
 const modules=Object.entries(map).map(([id,[x,y]])=>{
  const on=id===selected, ai=id.startsWith('ai'), index=id.replace(/\D/g,''),filled=!!installed[id];
  const shape=ai?'M-18 -14H14L18 -10V14H-14L-18 10Z':'M-20 -15H20V15H-20Z';
  return '<g transform="translate('+x+' '+y+')" class="dr-port'+(on?' dr-port-active':'')+(filled?' dr-port-filled':'')+'" data-dr-port="'+id+'" role="button" tabindex="0" aria-label="'+label('drone.'+id)+'" aria-pressed="'+on+'"><title>'+label('drone.'+id)+'</title><path class="dr-port-outline" d="'+shape+'"/><path class="dr-port-detail" d="M-13 -6H-8M-13 0H-8M-13 6H-8M8 -6H13M8 0H13M8 6H13"/><text x="0" y="4" text-anchor="middle">'+(filled?'▣':(ai?'AI':'M')+index)+'</text></g>';
 }).join('');
 return '<svg class="dr-blueprint" data-dr-model="'+kind+'" viewBox="0 0 300 268" role="group" aria-label="'+label('drone.chassis')+'"><defs><linearGradient id="dr-metal" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#414e48"/><stop offset=".55" stop-color="#29342f"/><stop offset="1" stop-color="#101716"/></linearGradient><linearGradient id="dr-dark" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#303e36"/><stop offset="1" stop-color="#101716"/></linearGradient></defs><g fill="none" stroke="#82978b" stroke-width="1"><circle cx="150" cy="134" r="118" stroke-dasharray="2 6" opacity=".35"/><circle cx="150" cy="134" r="93" opacity=".20"/><path d="M150 4v16m0 228v16M4 134h10m272 0h10" opacity=".6"/><path d="M18 32h25m-25 0v18m239-18h25m0 0v18M18 235h25m-25 0v-19m239 19h25m0 0v-19" stroke="#617669" opacity=".52"/></g>'+(kind==='advanced'?expandedBody:compactBody)+modules+'</svg>';
}
export function droneLoadoutHtml({selected='ai1',owner='',chassis='base'}={}) {
 const spec=DRONE_CHASSIS[chassis]||DRONE_CHASSIS.base;
 const slots=droneModuleSlots(chassis),current=slots.find(s=>s.id===selected)||slots[0];
 const slot=s=>'<button type="button" class="dr-module'+(s.id===current.id?' dr-selected':'')+'" data-dr-module="'+s.id+'" aria-pressed="'+(s.id===current.id)+'"><span class="dr-module-symbol">'+(s.kind==='ai'?'▦':'◇')+'</span><span><strong>'+label('drone.'+s.id)+'</strong><small>'+label('drone.module_empty')+'</small></span></button>';
 return '<section class="dr-loadout"><header class="dr-header"><div><small>'+label('drone.preview')+' / '+esc(owner)+'</small><h2>'+label('drone.heading')+'</h2><p>'+label('drone.subtitle')+'</p></div><button type="button" class="btn" data-dr-back>'+label('drone.back')+'</button></header>'
 +'<div class="dr-status"><span>'+label('drone.slot')+'</span><strong>'+label('drone.empty')+'</strong><small>'+label('drone.profile')+'</small></div>'
 +'<div class="dr-chassis-picker"><small>'+label('drone.case_example')+'</small>'+Object.keys(DRONE_CHASSIS).map(id=>'<button type="button" class="itab'+(id===chassis?' on':'')+'" data-dr-chassis="'+id+'" aria-pressed="'+(id===chassis)+'">'+label('drone.'+id+'_case')+'</button>').join('')+'<strong>'+esc(t('drone.case_capacity',{ai:spec.ai,skills:spec.skills}))+'</strong></div>'
 +'<div class="dr-grid"><div class="dr-side dr-left"><small class="dr-group-title">'+label('drone.ai_group')+'</small>'+slots.filter(s=>s.kind==='ai').map(slot).join('')+'</div><div class="dr-frame">'+droneChassisArt(chassis,current.id)+'<span>'+label('drone.chassis')+'</span></div><div class="dr-side dr-right"><small class="dr-group-title">'+label('drone.skill_group')+'</small>'+slots.filter(s=>s.kind==='skill').map(slot).join('')+'</div></div>'
 +'<div class="dr-lower"><div class="dr-detail"><small>'+label('drone.selected')+'</small><h3>'+label('drone.'+current.id)+'</h3><p>'+label('drone.'+current.kind+'_desc')+'</p></div><div class="dr-modules"><small>'+label('drone.module_inventory')+'</small><div class="dr-empty-modules">'+label('drone.no_modules')+'</div></div></div><small class="dr-note">'+label('drone.note')+'</small></section>';
}
export function mountDroneLoadout(container,{owner='',onBack=()=>{}}={}){
 let selected='ai1',chassis='base';
 function render(){
  container.innerHTML=droneLoadoutHtml({selected,owner,chassis});
  function selectModule(id,source='data-dr-module'){
   if(!droneModuleSlots(chassis).some(s=>s.id===id))return;
   selected=id;render();container.querySelector('['+source+'="'+selected+'"]')?.focus?.({preventScroll:true});
  }
  container.querySelectorAll('[data-dr-module]').forEach(b=>b.addEventListener('click',()=>selectModule(b.dataset.drModule)));
  container.querySelectorAll('[data-dr-port]').forEach(b=>{
   b.addEventListener('click',()=>selectModule(b.dataset.drPort,'data-dr-port'));
   b.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();selectModule(b.dataset.drPort,'data-dr-port');}});
  });
  container.querySelectorAll('[data-dr-chassis]').forEach(b=>b.addEventListener('click',()=>{chassis=b.dataset.drChassis;if(!droneModuleSlots(chassis).some(s=>s.id===selected))selected='ai1';render();}));
  container.querySelector('[data-dr-back]')?.addEventListener('click',onBack);
 }
 render();
}

export function liveDroneHtml({bay,inv={},memberId,owner='',selected='ai1',canEdit=true,talents=[]}={}){
 const d=droneOf(bay,memberId),c=d&&DRONE_DATA.chassis[d.chassis];
 const head='<section class="dr-loadout"><header class="dr-header"><div><small>'+label('drone.live')+' / '+esc(owner)+'</small><h2>'+label('drone.heading')+'</h2><p>'+label('drone.live_subtitle')+'</p></div><button type="button" class="btn" data-dr-back>'+label('drone.back')+'</button></header>';
 const locked=canEdit?'':'<p class="dr-note">'+label('drone.locked_combat')+'</p>';
 const disabled=canEdit?'':' disabled';
 const available=Object.entries(DRONE_DATA.chassis).filter(([id])=>inv[id]>0).map(([id,c])=>'<button class="btn" data-dr-new="'+id+'"'+disabled+'>'+esc(c.name)+' · '+c.ai+'/'+c.skills+' ×'+inv[id]+'</button>');
 const used=new Set(Object.values(bay?.equipped||{}));
 for(const u of Object.values(bay?.instances||{}))if(!used.has(u.id))available.push('<button class="btn" data-dr-existing="'+esc(u.id)+'"'+disabled+'>'+esc(DRONE_DATA.chassis[u.chassis]?.name)+' · '+label('drone.assembled')+' #'+esc(u.id.split('_').at(-1))+'</button>');
 const picker='<div class="dr-chassis-picker"><small>'+label('drone.available_chassis')+'</small>'+(available.join('')||'<small>'+label('drone.no_chassis')+'</small>')+'</div>';
 if(!c)return head+locked+picker+'<div class="dr-empty-modules">'+label('drone.no_selected')+'</div></section>';
 const slots=droneSlots(d.chassis),current=slots.find(s=>s.id===selected)||slots[0];
 const defs={...DRONE_DATA.ai,...DRONE_DATA.skills},installed=d.modules[current.id],item=defs[installed];
 const skillIcon=id=>Object.hasOwn(DRONE_DATA.skills,id)?inventoryIcon({id,kind:'drone'}):'';
 const slot=s=>'<button class="dr-module'+(s.id===current.id?' dr-selected':'')+(d.modules[s.id]?' dr-installed':'')+'" data-dr-module="'+s.id+'" aria-pressed="'+(s.id===current.id)+'"><span class="dr-module-symbol">'+(s.kind==='ai'?'AI':skillIcon(d.modules[s.id])||'M')+'</span><span><strong>'+label('drone.'+s.id)+'</strong><small>'+esc(defs[d.modules[s.id]]?.name||t('drone.module_empty'))+'</small></span></button>';
 const describe=(id,v)=>esc(v.desc)+(d.upgrades?.[id]===2&&v.upgrade?'<br><small class="dr-note">'+label('drone.rank')+' II · '+esc(v.upgrade.desc)+'</small>':'')+(v.passive?'<br><small class="dr-note">'+label('drone.has_passive')+'</small>':v.ap!=null?'<br><small class="dr-note">'+label('drone.ap')+' '+droneTalentCost(talents,v.ap)+' · '+label('drone.cooldown')+' '+(v.oncePerBattle?'1×':droneTalentCooldown(talents,d.upgrades?.[id]===2?(v.upgrade?.cooldown??v.cooldown):v.cooldown,v.oncePerBattle))+' · '+(d.upgrades?.[id]===2?(v.upgrade?.range??v.range):v.range)+' m</small>':'');
 const candidates=Object.entries(current.kind==='ai'?DRONE_DATA.ai:DRONE_DATA.skills).filter(([id])=>inv[id]>0).sort(([a],[b])=>Number(allowedDroneModule(d,current.id,b))-Number(allowedDroneModule(d,current.id,a)));
 const upgrade=item?.upgrade&&d.upgrades?.[installed]!==2?'<p class="dr-note">'+label('drone.upgrade_preview')+' · '+esc(item.upgrade.desc)+'</p><button class="btn" data-dr-upgrade'+(!canEdit||!(inv.drone_upgrade_kit>0)?' disabled':'')+'>'+label('drone.upgrade')+' · '+(inv.drone_upgrade_kit||0)+'/1</button>': '';
 const choices=candidates.map(([id,v])=>{const ok=allowedDroneModule(d,current.id,id);return '<div class="dr-choice"><div><strong>'+skillIcon(id)+esc(v.name)+' ×'+inv[id]+'</strong><p>'+describe(id,v)+'</p></div><button class="btn" data-dr-install="'+id+'"'+(!canEdit||!ok?' disabled':'')+'>'+label(ok?'drone.equip':'drone.incompatible')+'</button></div>';}).join('');
 return head+locked+'<div class="dr-status"><span>'+label('drone.slot')+'</span><strong>'+esc(c.name)+'</strong><small>'+esc(t('drone.case_capacity',{ai:c.ai,skills:c.skills}))+'</small><button class="btn" data-dr-unequip'+disabled+'>'+label('drone.unequip')+'</button></div>'+picker
 +'<div class="dr-grid"><div class="dr-side dr-left"><small class="dr-group-title">'+label('drone.ai_group')+'</small>'+slots.filter(s=>s.kind==='ai').map(slot).join('')+'</div><div class="dr-frame">'+droneChassisArt(c.type,current.id,d.modules)+'<span>'+esc(c.name)+'</span></div><div class="dr-side dr-right"><small class="dr-group-title">'+label('drone.skill_group')+'</small>'+slots.filter(s=>s.kind==='skill').map(slot).join('')+'</div></div>'
 +'<div class="dr-lower"><div class="dr-detail"><small>'+label('drone.selected')+'</small><h3>'+label('drone.'+current.id)+'</h3>'+(item?'<strong>'+skillIcon(installed)+esc(item.name)+'</strong><p>'+describe(installed,item)+'</p><button class="btn" data-dr-remove'+disabled+'>'+label('drone.remove_module')+'</button>'+upgrade:'<p>'+label('drone.module_empty')+'</p>')+'</div><div class="dr-modules"><small>'+label('drone.module_inventory')+'</small>'+(choices||'<div class="dr-empty-modules">'+label('drone.no_modules_live')+'</div>')+'</div></div><small class="dr-note">'+label('drone.modules_returned')+'</small></section>';
}
export function mountLiveDroneLoadout(container,{getState,onAction,onBack=()=>{},initial='ai1',onSelect=()=>{},onInspect}){
 let selected=initial;
 function render(){
  const live=getState(),d=droneOf(live.bay,live.memberId);if(d&&!droneSlots(d.chassis).some(s=>s.id===selected))selected='ai1';
  container.innerHTML=liveDroneHtml({...live,selected});
  const choose=id=>{
   selected=id;onSelect(id);render();
   if(onInspect?.('[data-dr-module="'+selected+'"]'))return;
   if(container.classList?.contains('inv-sheet')){
    container.querySelector('[data-dr-module="'+selected+'"]')?.focus?.({preventScroll:true});
    container.querySelector('.dr-lower')?.scrollIntoView?.({block:'nearest'});
   }
  };
  for(const b of container.querySelectorAll('[data-dr-module]'))b.addEventListener('click',()=>choose(b.dataset.drModule));
  for(const b of container.querySelectorAll('[data-dr-port]')){b.addEventListener('click',()=>choose(b.dataset.drPort));b.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose(b.dataset.drPort);}});}
  const action=(value)=>{
   if(!getState().canEdit||onAction(value)===false||container.isConnected===false)return;
   render();
   const slot='[data-dr-module="'+selected+'"]';
   if(['install','upgrade','remove'].includes(value.kind)&&onInspect?.(slot))return;
   (container.querySelector(slot)||container.querySelector('[data-dr-back]'))?.focus?.();
  };
  for(const b of container.querySelectorAll('[data-dr-new]'))b.addEventListener('click',()=>action({kind:'equip_new',item:b.dataset.drNew}));
  for(const b of container.querySelectorAll('[data-dr-existing]'))b.addEventListener('click',()=>action({kind:'equip_existing',id:b.dataset.drExisting}));
  for(const b of container.querySelectorAll('[data-dr-install]'))b.addEventListener('click',()=>action({kind:'install',slot:selected,item:b.dataset.drInstall}));
  container.querySelector('[data-dr-upgrade]')?.addEventListener('click',()=>action({kind:'upgrade',slot:selected}));
  container.querySelector('[data-dr-remove]')?.addEventListener('click',()=>action({kind:'remove',slot:selected}));
  container.querySelector('[data-dr-unequip]')?.addEventListener('click',()=>action({kind:'unequip'}));
  container.querySelector('[data-dr-back]')?.addEventListener('click',onBack);
 }
 render();
}
