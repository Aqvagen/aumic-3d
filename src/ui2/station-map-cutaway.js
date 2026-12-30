/* Pure orthographic projection of visible, authored gameplay rooms.
 * No DOM, renderer, station shell, inferred hallways or hidden-world lookup.
 * Coordinates from the normalized loader; level is only an isolation key. */
const EPS=1e-6;
const finite=Number.isFinite;
const dot=(a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0);
const mean=vs=>[0,1,2].map(i=>vs.reduce((s,v)=>s+v[i],0)/vs.length);
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const overlap=(a,b)=>[0,1,2].every(i=>Math.min(a.max[i],b.max[i])-Math.max(a.min[i],b.min[i])>EPS);
const points=(min,max)=>Array.from({length:8},(_,i)=>[i&1?max[0]:min[0],i&2?max[1]:min[1],i&4?max[2]:min[2]]);
const FACE_DEFS=[
 {kind:'floor',indices:[0,1,5,4]},
 {kind:'wall-x-',indices:[0,4,6,2],normal:[-1,0,0]},
 {kind:'wall-x+',indices:[1,3,7,5],normal:[1,0,0]},
 {kind:'wall-z-',indices:[0,2,3,1],normal:[0,0,-1]},
 {kind:'wall-z+',indices:[4,5,7,6],normal:[0,0,1]}
];
export function roomVolumes(visibleRooms){
 if(!Array.isArray(visibleRooms)||!visibleRooms.length)return {ok:false,reason:'empty'};
 const explicit=visibleRooms.filter(r=>finite(r.baseY)).length;
 const levels=new Set(visibleRooms.map(r=>r.level??null));
 if(explicit!==0&&explicit!==visibleRooms.length)return {ok:false,reason:'mixed-elevation'};
 if(explicit===0&&levels.size>1)return {ok:false,reason:'unresolved-levels'};
 const ids=new Set(),volumes=[];
 for(const r of visibleRooms){
  const {x,z,w,d}=r.rect||{},h=r.h;
  if(typeof r.id!=='string'||ids.has(r.id)||![x,z,w,d,h].every(finite)||w<=0||d<=0||h<=0)
   return {ok:false,reason:'invalid-visible-room'};
  const y=explicit?r.baseY:0;
  const min=[x-w/2,y,z-d/2],max=[x+w/2,y+h,z+d/2];
  const v={id:r.id,module:r.module,name:r.name,level:r.level??null,rect:{x,z,w,d},h,access:r.access,blocked:!!r.blocked,
   min,max,vertices:points(min,max),center:[x,y+h/2,z],floorAnchor:[x,y,z]};
  if(volumes.some(other=>overlap(v,other)))return {ok:false,reason:'intersecting-room-volumes'};
  ids.add(r.id);volumes.push(v);
 }
 const all=volumes.flatMap(v=>v.vertices);
 const min=[0,1,2].map(i=>Math.min(...all.map(p=>p[i]))),max=[0,1,2].map(i=>Math.max(...all.map(p=>p[i])));
 const target=mean([min,max]),radius=Math.max(...all.map(p=>Math.hypot(...p.map((n,i)=>n-target[i]))));
 return {ok:true,datum:explicit?'authored-elevation':'display-datum',volumes,bounds:{min,max,target,radius}};
}
export function orbitBasis(yaw=0,pitch=55){
 const a=yaw*Math.PI/180,b=clamp(pitch,10,75)*Math.PI/180,sy=Math.sin(a),cy=Math.cos(a),sp=Math.sin(b),cp=Math.cos(b);
 return {right:[cy,0,-sy],up:[-sp*sy,cp,-sp*cy],forward:[-cp*sy,-sp,-cp*cy],towardCamera:[cp*sy,sp,cp*cy]};
}
export function projectPoint(p,basis,target,scale=1,origin=[0,0]){
 const q=p.map((n,i)=>n-target[i]);
 return {x:origin[0]+dot(q,basis.right)*scale,y:origin[1]-dot(q,basis.up)*scale,depth:dot(q,basis.forward)};
}
export function projectCutaway(model,{yaw=-20,pitch=55,zoom=1,selected=null,width=1000,height=720,pad=64}={}){
 if(!model?.ok)return {faces:[],rooms:[]};
 const basis=orbitBasis(yaw,pitch);
 const target=zoom>1?(model.volumes.find(v=>v.id===selected)?.center||model.bounds.target):model.bounds.target;
 const scale=Math.max(1,Math.min(width,height)-2*pad)/(2*Math.max(model.bounds.radius,1))*clamp(zoom,.5,4);
 const origin=[width/2,height/2],project=p=>projectPoint(p,basis,target,scale,origin);
 const faces=[],rooms=[];
 for(const room of model.volumes){
  for(const def of FACE_DEFS){
   // Remove the near walls and roof. Edge-on walls are degenerate, not drawn.
   if(def.normal&&dot(def.normal,basis.towardCamera)>=-EPS)continue;
   const vs=def.indices.map(i=>room.vertices[i]);
   faces.push({id:room.id,kind:def.kind,points:vs.map(project),depth:project(mean(vs)).depth});
  }
  rooms.push({id:room.id,anchor:project(room.floorAnchor),top:project([room.center[0],room.max[1],room.center[2]])});
 }
 faces.sort((a,b)=>b.depth-a.depth||a.id.localeCompare(b.id)||a.kind.localeCompare(b.kind));
 return {faces,rooms,basis,target,scale};
}
export function pointInPolygon(point,points){
 let inside=false;
 for(let i=0,j=points.length-1;i<points.length;j=i++){
  const a=points[i],b=points[j];
  if((a.y>point.y)!==(b.y>point.y)&&point.x<(b.x-a.x)*(point.y-a.y)/(b.y-a.y)+a.x)inside=!inside;
 }
 return inside;
}
export function hitRoom(point,faces){
 for(let i=faces.length-1;i>=0;i--)if(pointInPolygon(point,faces[i].points))return faces[i].id;
 return null;
}
/* Links only from the allow-list; route must be wholly visible and visited. */
export function projectVisibleLinks(links,projection,{route=false,visited=[]}={}){
 const byId=new Map(projection.rooms.map(r=>[r.id,r.anchor])),seen=new Set(),allowed=new Set(visited);
 const safe=l=>byId.has(l.fromRoom)&&byId.has(l.toRoom)&&(!route||(allowed.has(l.fromRoom)&&allowed.has(l.toRoom)));
 if(route&&links.some(l=>!safe(l)))return [];
 return links.filter(safe).flatMap(l=>{
  const key=route?l.fromRoom+'/'+l.toRoom:[l.fromRoom,l.toRoom].sort().join('/');
  if(seen.has(key))return [];seen.add(key);return [{from:l.fromRoom,to:l.toRoom,a:byId.get(l.fromRoom),b:byId.get(l.toRoom)}];
 });
}
