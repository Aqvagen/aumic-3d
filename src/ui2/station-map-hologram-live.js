import {playerHologramData} from './station-hologram-data.js';
import {hologramWorldLinks} from './station-hologram-world-links.js';
import {campaignMapRoute} from '../core/station-map-travel.js';
import {mapRoomStatus} from '../core/station-map.js';
import {t} from '../i18n.js';
const assetBase=new URL('../../assets/data/station-hologram/',import.meta.url);
const validModule=id=>typeof id==='string'&&/^[a-z0-9_-]+$/.test(id);
async function loadAsset(name){
 const response=await fetch(new URL(name+'.json',assetBase));
 if(!response.ok)throw Error('Station geometry unavailable');
 return response.json();
}
export function placeLiveRoom(room,module){
 const {x,z,w,d}=room.rect??{},h=room.h;
 if(![x,z,w,d,h].every(Number.isFinite)||w<=0||d<=0||h<=0)return null;
 const [sx,sz]=module.source_origin,[cx,,cz]=module.center,a=module.yaw*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
 // Approved hulls have straight, convex irregular profiles. Do not fabricate
 // a physical hull extension if a future authored room exceeds that envelope.
 const inside=(u,v)=>{const poly=module.local_outline_uv;let hit=false;
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
   const [ax,ay]=poly[j],[bx,by]=poly[i],dx=bx-ax,dy=by-ay;
   if(Math.abs((u-ax)*dy-(v-ay)*dx)<1e-5&&u>=Math.min(ax,bx)-1e-5&&u<=Math.max(ax,bx)+1e-5&&v>=Math.min(ay,by)-1e-5&&v<=Math.max(ay,by)+1e-5)return true;
   if((ay>v)!==(by>v)&&u<(bx-ax)*(v-ay)/(by-ay)+ax)hit=!hit;
  }return hit;
 };
 if(![[x-w/2,z-d/2],[x+w/2,z-d/2],[x+w/2,z+d/2],[x-w/2,z+d/2]].every(([px,pz])=>inside(px-sx,pz-sz))||module.floor+h>module.pick_volume.y_max+1e-6)return null;
 const point=(px,pz)=>[cx+(px-sx)*c-(pz-sz)*s,module.floor,cz+(px-sx)*s+(pz-sz)*c];
 return {id:room.id,authored_rect:{x,z,w,d},authored_height:h,global_center:point(x,z),
  global_corners:[point(x-w/2,z-d/2),point(x+w/2,z-d/2),point(x+w/2,z+d/2),point(x-w/2,z+d/2)]};
}
// Use only the caller's filtered visibleMap. No owner design file or demo save.
export async function buildLiveHologramData({world,map,player,flags,rooms,links,nameOf,moduleOf,allowTravel,readAsset=loadAsset}){
 if(!rooms.length)return null;
 const ids=[...new Set(rooms.map(r=>r.module))];
 if(ids.some(id=>!validModule(id)))return null;
 const byId=new Map(rooms.map(r=>[r.id,r]));
 const bulk=await readAsset('bulk');
 const modules=await Promise.all(ids.map(async id=>{
  const m=await readAsset(id);
  if(m.id!==id)return null;
  const known=rooms.filter(r=>r.module===id);
  const projected=known.map(r=>placeLiveRoom(r,m));
  if(projected.some(r=>!r))return null;
  return {...m,name:moduleOf(known[0]),rooms:projected};
 }));
 if(modules.some(m=>!m))return null;
 const pairs=new Set(links.map(l=>[byId.get(l.fromRoom)?.module,byId.get(l.toRoom)?.module])
  .filter(([a,b])=>a&&b&&a!==b).map(p=>p.sort().join('-')));
 // Only public authored intermodule transitions have exact V03 volumes.
 // A future real link may have doors but no approved corridor layout yet.
 const actualLinks=hologramWorldLinks(world,flags);
 const connections=(await Promise.all([...pairs].map(async pair=>{
  try{return await readAsset('link-'+pair);}catch{return null;}
 }))).filter(Boolean);
 const visible={rooms:rooms.map(r=>({...r,name:nameOf(r),status:r.id===player.location?'current':mapRoomStatus(map,r.id)})),links};
 const routes={};
 if(allowTravel)for(const r of rooms){
  const route=campaignMapRoute({world,map,player,flags,to:r.id});
  if(route?.length)routes[r.id]=route;
 }
 const data=playerHologramData({design:{asteroid:bulk.asteroid,modules,connections,public_bulk_shell:{dock_apron_xyz:bulk.dock}},
  visible,actualLinks,visited:map.visited??[],player,routes});
 data.mode='live-player';data.playerAccess=Number(player.access??0);
 return data;
}
const E=(tag,cls='',text='')=>{const n=document.createElement(tag);n.className=cls;if(text)n.textContent=text;return n;};
const B=(cls,text)=>{const n=E('button',cls,text);n.type='button';return n;};
export function prepareLiveHologramElements({view,list,side,label}){
 const elements={};
 const add=(name,tag,cls,text)=>elements[name]=E(tag,cls,text);
 const btn=(name,cls,text)=>elements[name]=B(cls,text);
 const top=E('header','station-map__holo-top');
 top.append(add('view-title','strong','',label('map.title')),add('orientation','small','orientation'));
 const stage=add('stage','div','station-map__holo-stage');
 const loading=add('loading','div','loading',label('map.loading'));loading.setAttribute('role','status');
 stage.append(loading,add('labels','div','labels'));
 for(const dir of ['tl','tr','bl','br'])stage.append(E('div','reticle '+dir));
 const controls=E('div','station-map__holo-controls');
 controls.append(btn('orbit','r7-action',t('map.hologram.orbit')),btn('reset','r7-action',t('map.hologram.reset')));
 for(const [type,n,glyph,key] of [['turn',-1,'↶','map.cutaway_turn_left'],['turn',1,'↷','map.cutaway_turn_right'],['zoom',-1,'−','hud.minimap_zoom_out'],['zoom',1,'+','hud.minimap_zoom_in']]){
  const b=B('r7-action',glyph);b.dataset[type]=String(n);b.title=label(key)||glyph;b.setAttribute('aria-label',b.title);controls.append(b);
 }
 const directory=E('div','station-map__holo-directory');
 directory.append(btn('overview','view-home r7-action',t('map.hologram.overview')),add('count','small','count'),add('modules','nav','modules'),add('source-note','small','source-note'));
 const details=E('section','station-map__holo-details');
 details.append(add('details','div','details'),add('room-list','div','room-list'),add('footnote','small','footnote'));
 // One left directory, one right focus panel: the actual existing modal.
 view.setAttribute('data-map-mode','hologram');view.replaceChildren(top,stage,controls);
 list.replaceChildren(directory);side.replaceChildren(details);
 return {elements,controlRoot:controls};
}
