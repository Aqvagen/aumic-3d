import catalog from '../../assets/data/drones.json' with {type:'json'};
import {droneTalentCost,droneTalentCooldown} from './talent-effects.js';
export const DRONE_DATA=catalog;
export const DRONE_CHASSIS=Object.freeze(Object.fromEntries(Object.values(catalog.chassis).map(c=>[c.type,{ai:c.ai,skills:c.skills}])));
export const droneItemDefs=Object.fromEntries(Object.entries({...catalog.chassis,...catalog.ai,...catalog.skills,...catalog.materials}).map(([id,d])=>[id,{name:d.name,desc:d.desc||`AI: ${d.ai}, modules: ${d.skills}`,kind:'drone',drone:true}]));
export function droneSlots(chassis){
 const c=catalog.chassis[chassis]||Object.values(catalog.chassis).find(v=>v.type===chassis);
 return c?[...Array.from({length:c.ai},(_,i)=>({id:'ai'+(i+1),kind:'ai'})),...Array.from({length:c.skills},(_,i)=>({id:'skill'+(i+1),kind:'skill'}))]:[];
}
export function emptyDroneBay(){return {nextId:1,instances:{},equipped:{}};}
export function normalizeDroneBay(raw){
 const b=emptyDroneBay(),seen=new Set();
 if(raw?.instances&&typeof raw.instances==='object')for(const [id,v] of Object.entries(raw.instances)){
  if(!/^drone_[1-9]\d*$/.test(id)||!catalog.chassis[v?.chassis])continue;
  const d={id,chassis:v.chassis,modules:{},upgrades:{}};
  for(const slot of droneSlots(v.chassis)){
   const m=v.modules?.[slot.id];if((slot.kind==='ai'?catalog.ai[m]:catalog.skills[m])&&!Object.values(d.modules).includes(m)){d.modules[slot.id]=m;}
  }
  for(const [m,rank] of Object.entries(v.upgrades||{}))if(catalog.skills[m]?.upgrade&&rank===2)d.upgrades[m]=2;
  b.instances[id]=d;b.nextId=Math.max(b.nextId,Number(id.slice(6))+1);
 }
 for(const [member,id] of Object.entries(raw?.equipped||{}))if(b.instances[id]&&!seen.has(id)){b.equipped[member]=id;seen.add(id);}
 return b;
}
export function droneOf(bay,member){return bay?.instances?.[bay.equipped?.[member]]||null;}
export function allowedDroneModule(instance,slotId,itemId){
 const slot=droneSlots(instance?.chassis).find(s=>s.id===slotId);
 if(!slot)return false;if(itemId==null)return true;
 const d=slot.kind==='ai'?catalog.ai[itemId]:catalog.skills[itemId];
 if(!d)return false;
 if(Object.entries(instance.modules||{}).some(([s,i])=>s!==slotId&&i===itemId))return false;
 if(slot.kind==='skill'&&d.protocol&&!Object.values(instance.modules||{}).some(i=>catalog.ai[i]?.protocol===d.protocol))return false;
 return true;
}
export function droneAction(raw,rawInv,member,action){
 const bay=normalizeDroneBay(raw),inv={...rawInv};
 const take=id=>{if(!(Number(inv[id])>0))return false;if(--inv[id]<=0)delete inv[id];return true;};
 const give=id=>{if(id)inv[id]=(inv[id]||0)+1;};
 if(!member||!action?.kind)return {ok:false,error:'bad_action'};
 let d=droneOf(bay,member);
 if(action.kind==='equip_new'){
  if(!catalog.chassis[action.item]||!take(action.item))return {ok:false,error:'no_item'};
  const id='drone_'+bay.nextId++;bay.instances[id]={id,chassis:action.item,modules:{},upgrades:{}};bay.equipped[member]=id;
 }else if(action.kind==='equip_existing'){
  if(!bay.instances[action.id]||Object.entries(bay.equipped).some(([m,id])=>m!==member&&id===action.id))return {ok:false,error:'not_available'};
  bay.equipped[member]=action.id;
 }else if(action.kind==='unequip'){
  if(!d)return {ok:false,error:'no_drone'};delete bay.equipped[member];
 }else if(action.kind==='upgrade'){
  if(!d)return {ok:false,error:'no_drone'};
  const item=d.modules[action.slot],u=catalog.skills[item]?.upgrade;
  if(!u||!allowedDroneModule(d,action.slot,item))return {ok:false,error:'incompatible'};
  if(d.upgrades[item]===2)return {ok:false,error:'max_rank'};
  if(Object.entries(u.cost).some(([id,n])=>(inv[id]||0)<n))return {ok:false,error:'no_item'};
  for(const [id,n] of Object.entries(u.cost))for(let i=0;i<n;i++)take(id);
  d.upgrades[item]=2;
 }else if(action.kind==='install'||action.kind==='remove'){
  if(!d)return {ok:false,error:'no_drone'};const slot=action.slot,item=action.kind==='install'?action.item:null;
  if(!allowedDroneModule(d,slot,item))return {ok:false,error:'incompatible'};
  const old=d.modules[slot];if(old===item)return {ok:true,bay,inv};
  if(item&&!take(item))return {ok:false,error:'no_item'};
  if(item)d.modules[slot]=item;else delete d.modules[slot];give(old);
  // Removing one AI must return incompatible skills; never silently delete modules.
  for(const [s,id] of Object.entries(d.modules))if(s.startsWith('skill')&&!allowedDroneModule(d,s,id)){delete d.modules[s];give(id);}
 }else return {ok:false,error:'bad_action'};
 return {ok:true,bay,inv};
}
export function droneCombatLoadout(instance){
 const empty={ai:[],skills:[],abilities:[],passives:[],upgrades:{}};
 if(!catalog.chassis[instance?.chassis])return empty;
 const entries=droneSlots(instance.chassis).map(s=>[s,instance.modules?.[s.id]]).filter(([s,id])=>id&&allowedDroneModule(instance,s.id,id));
 const ai=entries.filter(([s])=>s.kind==='ai').map(([,id])=>id);
 const skills=entries.filter(([s])=>s.kind==='skill').map(([,id])=>id);
 return {ai,skills,abilities:skills.filter(id=>!catalog.skills[id].passive),passives:[...new Set([...ai.map(id=>catalog.ai[id].passive),...skills.map(id=>catalog.skills[id].passive).filter(Boolean)])],upgrades:{...(instance.upgrades||{})}};
}
export function droneHas(unit,id){return unit?.drone?.passives?.includes(id)===true;}
export function droneUpgrade(unit,id){return unit?.drone?.skills?.includes(id)&&unit.drone.upgrades?.[id]===2?catalog.skills[id]?.upgrade||{}:{};}
export function droneAbility(id,unit,def){
 const d=catalog.skills[id];if(!d||d.passive||!unit?.drone?.abilities?.includes(id))return null;
 const talents=unit.talents||[],u=droneUpgrade(unit,id);
 return {...def,...d,...(u.range?{range:u.range}:{}),name:`t.combat.${id}.name`,desc:`t.combat.${id}.desc`,drone:true,ap:droneTalentCost(talents,d.ap),cooldown:droneTalentCooldown(talents,u.cooldown??d.cooldown,d.oncePerBattle),effect:{...d.effect,...u.effect}};
}
export function droneAbilityDefs(){return Object.fromEntries(Object.entries(catalog.skills).filter(([,d])=>!d.passive).map(([id,d])=>[id,{...d,drone:true,uiHidden:false,name:`t.combat.${id}.name`,desc:`t.combat.${id}.desc`}]));}
