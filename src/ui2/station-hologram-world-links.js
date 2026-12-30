import {projectArrivalObjects} from '../core/arrival-world.js';
export function hologramWorldLinks(world,flags={}){
 const doors=new Map(world.rooms.map(r=>[r.id,new Map(projectArrivalObjects(r,flags).filter(o=>['door','airlock','lift'].includes(o.type)).map(o=>[o.tag||o.id,o]))]));
 return world.links.map(l=>{
  const a=doors.get(l.fromRoom)?.get(l.from),b=doors.get(l.toRoom)?.get(l.to);
  return {...l,locked:!!(l.locked||!a||!b||a.locked||a.lockdown||b.locked||b.lockdown),
   access:Math.max(Number(l.access??0),Number(a?.access??0),Number(b?.access??0))};
 });
}
