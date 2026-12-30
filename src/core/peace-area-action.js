// Selection only: the actual area effect, AP and item spending remain in combat.
import { cellAtPoint, cellCentreOf } from '../combat/scene.js';
const SUPPORTED_AREA_ITEMS = new Set([
  'grenade_thermal','grenade_frag','grenade_flash','grenade_paralytic',
  'grenade_acid','grenade_smoke','grenade_emp'
]);
export function isPeaceAreaConsumable(id,combatData) {
  const def=combatData?.abilities?.[id], e=def?.effect;
  return SUPPORTED_AREA_ITEMS.has(id)&&def?.target==='area'&&e?.pickCell===true
    &&e.requiresItem===id&&Number.isFinite(e.area)&&e.area>0;
}
// Spatial validation uses only the currently pointed cell. It does not inspect
// actors or precompute any eligible cells around them.
function peaceAreaCell({grid,hero,point,range,radius,epsilon=1e-6}={}) {
  if(!grid||!hero||!point||![hero.x,hero.z,point.x,point.z,range,radius].every(Number.isFinite)||radius<=0)return {ok:false,error:'bad-target'};
  const from=cellAtPoint(grid,hero.x,hero.z), to=cellAtPoint(grid,point.x,point.z);
  if(!from||!to||grid.blocked[to.j*grid.w+to.i])return {ok:false,error:'bad-target'};
  const centre=cellCentreOf(grid,to.i,to.j), origin=cellCentreOf(grid,from.i,from.j);
  const distance=Math.hypot(centre.x-origin.x,centre.z-origin.z);
  if(range>0&&distance>range+epsilon)return {ok:false,error:'range',distance,range};
  return {ok:true,centre,cell:to};
}
export function previewPeaceArea(options={}){
  const picked=peaceAreaCell(options);if(!picked.ok)return picked;
  const {grid,radius,epsilon=1e-6}=options,{centre,cell}=picked,areaCells=[];
  const span=Math.ceil(radius/grid.cell)+1;
  for(let j=Math.max(0,cell.j-span);j<=Math.min(grid.h-1,cell.j+span);j++)
    for(let i=Math.max(0,cell.i-span);i<=Math.min(grid.w-1,cell.i+span);i++){
      const p=cellCentreOf(grid,i,j);
      if(Math.hypot(p.x-centre.x,p.z-centre.z)<=radius+epsilon)areaCells.push({i,j});
    }
  return {ok:true,centre,cell,areaCells};
}
// A real commit still checks eligible live combat/arrival targets with the
// same spatial validation; a preview itself never executes an action.
export function selectPeaceArea(options={}){
  const picked=peaceAreaCell(options);if(!picked.ok)return picked;
  const {radius,candidates,epsilon=1e-6}=options,{centre}=picked;
  const nearby=(candidates||[]).filter(c=>c&&!c.dead&&['npc','enemy'].includes(c.kind)
    &&Number.isFinite(c.x)&&Number.isFinite(c.z)&&Math.hypot(c.x-centre.x,c.z-centre.z)<=radius+epsilon);
  nearby.sort((a,b)=>Math.hypot(a.x-centre.x,a.z-centre.z)-Math.hypot(b.x-centre.x,b.z-centre.z)
    ||String(a.id).localeCompare(String(b.id)));
  if(!nearby.length)return {ok:false,error:'no-target'};
  return {ok:true,centre,target:nearby[0]};
}
