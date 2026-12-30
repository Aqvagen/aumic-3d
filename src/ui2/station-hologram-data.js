/* Owner draft -> minimal player-demo projection. Never copy owner-only strings,
 * unknown hulls, hidden room coordinates or proposed unbuilt tunnel geometry
 * into the player data file. Actual visibleMap is the sole allow-list. */
const clone=v=>JSON.parse(JSON.stringify(v));
const moduleFields=m=>({id:m.id,name:m.name,center:clone(m.center),yaw:m.yaw,size:clone(m.size),floor:m.floor,decks:clone(m.decks),focus:clone(m.focus),cam:clone(m.cam),local_outline_uv:clone(m.local_outline_uv),pick_volume:clone(m.pick_volume)});
const roomFields=(r,meta)=>({id:r.id,name:meta.name,status:meta.status,access:meta.access,blocked:!!meta.blocked,authored_rect:clone(r.authored_rect),authored_height:r.authored_height,global_center:clone(r.global_center),global_corners:clone(r.global_corners)});
const physicalLink=c=>({id:c.id,fromModule:c.fromModule,toModule:c.toModule,type:c.type,points:clone(c.points),segments:clone(c.segments),airlocks:clone(c.airlocks)});
// Convert actual authored door positions using the accepted rigid room transform.
export function doorPoint(room,module,door){
 const a=module.yaw*Math.PI/180,x=door.position.x-room.authored_rect.x,z=door.position.z-room.authored_rect.z;
 return [room.global_center[0]+x*Math.cos(a)-z*Math.sin(a),room.global_center[1],room.global_center[2]+x*Math.sin(a)+z*Math.cos(a)];
}
function availability(link,from,to,access){
 return link.locked||link.lockdown||from.blocked||to.blocked||
  Math.max(Number(link.access??0),Number(from.access??0),Number(to.access??0))>access?'restricted':'open';
}
function actualPassages(modules,links,allowed,access){
 const byRoom=new Map(modules.flatMap(m=>m.rooms.map(r=>[r.id,{r,m}]))),seen=new Set(),result=[];
 for(const l of links){
  const a=byRoom.get(l.fromRoom),b=byRoom.get(l.toRoom);
  if(!a||!b||!l.fromDoor?.position||!l.toDoor?.position||!allowed(l))continue;
  const key=[l.from,l.to].sort().join('>');
  if(seen.has(key))continue;seen.add(key);
  const state=availability(l,a.r,b.r,access);
  result.push({id:key,fromRoom:a.r.id,toRoom:b.r.id,fromModule:a.m.id,toModule:b.m.id,kind:l.kind||'door',
   state,a:doorPoint(a.r,a.m,l.fromDoor),b:doorPoint(b.r,b.m,l.toDoor)});
 }
 return result;
}
export function playerHologramData({design,visible,actualLinks,visited,player,routes}){
 const byId=new Map(visible.rooms.map(r=>[r.id,r])),known=new Set(byId.keys()),knownModules=new Set(visible.rooms.map(r=>r.module));
 const vPairs=new Set(visible.links.map(l=>l.fromRoom+'>'+l.toRoom));
 const result={mode:'player-demo',basis:'V03',asteroid:clone(design.asteroid),modules:[],connections:[],mining:[],routes:{},currentRoom:player.location,visited:[...visited].filter(id=>known.has(id))};
 for(const m of design.modules){
  if(!knownModules.has(m.id))continue;
  const rooms=m.rooms.filter(r=>known.has(r.id)).map(r=>roomFields(r,byId.get(r.id)));
  if(!rooms.length)continue;
  result.modules.push({...moduleFields(m),rooms,
   // Blank noninteractive mass, not its owner-only title/function.
   reserves:m.reserve_volumes.map(v=>({global_xz:clone(v.global_xz),y_band:clone(v.y_band)}))});
 }
 const ids=new Set(result.modules.map(m=>m.id));
 for(const c of design.connections){
  if(c.type!=='runtime_pair'||!ids.has(c.fromModule)||!ids.has(c.toModule)||!Array.isArray(c.tags)||c.tags.length!==2)continue;
  const tags=new Set(c.tags);
  const knownPairs=actualLinks.filter(l=>tags.has(l.from)&&tags.has(l.to)&&known.has(l.fromRoom)&&known.has(l.toRoom)&&vPairs.has(l.fromRoom+'>'+l.toRoom));
  if(!knownPairs.length)continue;
  result.connections.push({...physicalLink(c),roomPairs:knownPairs.map(l=>[l.fromRoom,l.toRoom])});
 }
 const vv=new Set(result.visited);
 for(const [id,rs] of Object.entries(routes||{})){
  if(!known.has(id)||!Array.isArray(rs)||!rs.length||rs.some(l=>!vv.has(l.fromRoom)||!vv.has(l.toRoom)||!vPairs.has(l.fromRoom+'>'+l.toRoom)))continue;
  result.routes[id]=rs.map(l=>({fromRoom:l.fromRoom,toRoom:l.toRoom}));
 }
 if(ids.has('arrival'))result.dock=clone(design.public_bulk_shell.dock_apron_xyz);
 result.passages=actualPassages(result.modules,actualLinks,l=>vPairs.has(l.fromRoom+'>'+l.toRoom),Number(player.access??0));
 for(const c of result.connections)c.state=result.passages.some(p=>c.roomPairs.some(pair=>pair[0]===p.fromRoom&&pair[1]===p.toRoom||pair[1]===p.fromRoom&&pair[0]===p.toRoom)&&p.state==='restricted')?'restricted':'open';
 return result;
}
export function ownerHologramData(design,roomNames={},actualLinks=[]){
 const result={mode:'owner',basis:'V03',asteroid:clone(design.asteroid),currentRoom:null,visited:[],routes:{},
  dock:clone(design.public_bulk_shell.dock_apron_xyz),mining:clone(design.mining_shaft_reserves),
  modules:design.modules.map(m=>({...moduleFields(m),ship:m.ship,kind:m.kind,
   rooms:m.rooms.map(r=>roomFields(r,{name:roomNames[r.id]?.name||r.id,status:'authored',access:roomNames[r.id]?.access,blocked:roomNames[r.id]?.blocked})),
   reserves:clone(m.reserve_volumes),ownerHidden:m.id==='ten'})),
  connections:design.connections.map(c=>({...physicalLink(c),state:c.type==='runtime_pair'?'open':'project'}))};
 result.passages=actualPassages(result.modules,actualLinks,()=>true,Infinity);
 return result;
}
