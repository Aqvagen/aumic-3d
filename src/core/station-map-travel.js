import {findMapRoute} from './station-map-route.js';
import {isCampaignMapRoom} from './station-map-catalog.js';
import {arrivalRoomFacts,projectArrivalEnemies,projectArrivalObjects} from './arrival-world.js';
/* Fast travel may skip no story gate or unexplored room. Shadow needs its
   own permit system, so until that exists it is never a fast-travel endpoint. */
export function campaignMapRoute({world,map,player,flags={},to}){
  if(!world||!player||!map)return null;
  const rooms=world.rooms||[],byId=new Map(rooms.map(r=>[r.id,r]));
  const safe=room=>isCampaignMapRoom(room.id)&&room.module!=='ten'&&!room.locked&&!room.lockdown
    &&projectArrivalEnemies(room,flags).length===0&&arrivalRoomFacts(room.id,flags).length===0;
  function actualDoor(room,tag){
    return !!tag&&projectArrivalObjects(room,flags).some(o=>(o.tag===tag||o.id===tag)&&['door','airlock','lift'].includes(o.type)&&!o.locked&&!o.lockdown);
  }
  return findMapRoute({from:player.location,to,visited:map.visited,rooms,links:world.links,
    access:Number(player.access??0),isSafeRoom:safe,isAllowedLink:link=>
      !link.locked&&!link.lockdown&&!!link.spawn&&actualDoor(byId.get(link.fromRoom),link.from)&&actualDoor(byId.get(link.toRoom),link.to)
  });
}
