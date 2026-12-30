import * as T from '../../vendor/three/three.module.js';
import {asteroidLoft,hullGeometry,roomGeometry,reserveGeometry,segmentGeometry,collarGeometry,overviewLoftPose,modulePose,interpolatePose,orbitPose,dollyPose} from './station-hologram-geometry.js';
import {projectedRect,placeCallouts} from './station-hologram-layout.js';
import {t} from '../i18n.js';
const E=(tag,cls,text='')=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text)n.textContent=text;return n;};
const palette={arrival:0xd2a86f,cocoon:0x82bdb5,iron:0xc89473,heart:0x8dadc9,root:0xaac184,ten:0xb6a0c3};
const colorHex=c=>'#'+c.toString(16).padStart(6,'0');
const captions={current:t('map.hologram.current'),visited:t('map.hologram.visited'),known:t('map.hologram.known'),authored:t('map.hologram.authored')};
function volume(scene,g,c,opacity=.18,edgeOpacity=.8,{threshold=16,order=2,edgeColor=c,lit=false}={}){
 const material=lit?new T.MeshPhongMaterial({color:c,transparent:true,opacity,depthWrite:false,side:T.DoubleSide,flatShading:true,shininess:0}):
  new T.MeshBasicMaterial({color:c,transparent:true,opacity,depthWrite:false,side:T.DoubleSide});
 const mesh=new T.Mesh(g,material);mesh.renderOrder=order;
 const edges=new T.LineSegments(new T.EdgesGeometry(g,threshold),new T.LineBasicMaterial({color:edgeColor,transparent:true,opacity:edgeOpacity,depthWrite:false}));
 edges.renderOrder=order+1;
 const group=new T.Group();group.add(mesh,edges);scene.add(group);
 return {group,mesh,edges,opacity,edgeOpacity,set(visible,fill,edge){group.visible=visible;material.opacity=fill;edges.material.opacity=edge;}};
}
function boxAt(center,size){const g=new T.BoxGeometry(...size);g.translate(...center);return g;}
function pathLine(scene,points,color,opacity=.85,dashed=false){
 const g=new T.BufferGeometry().setFromPoints(points.map(p=>new T.Vector3(...p)));
 const mat=dashed?new T.LineDashedMaterial({color,transparent:true,opacity,dashSize:2,gapSize:1.5,depthWrite:false}):new T.LineBasicMaterial({color,transparent:true,opacity,depthWrite:false});
 const l=new T.Line(g,mat);if(dashed)l.computeLineDistances();l.renderOrder=12;scene.add(l);return l;
}
export function mountStationHologram(data,{elements,controlRoot,owner=false,active=()=>true,onDetails=null,live=false}){
 const $=id=>elements[id],stage=$('stage'),labelLayer=$('labels');
 const activeNow=()=>active()&&stage.clientWidth>0&&stage.clientHeight>0;

 const renderer=new T.WebGLRenderer({antialias:true,alpha:true,powerPreference:'low-power'});
 try{
 renderer.setPixelRatio(Math.min(1,window.devicePixelRatio||1));renderer.setClearColor(0x0b1820,0);
 renderer.outputColorSpace=T.SRGBColorSpace;renderer.domElement.tabIndex=0;
 renderer.domElement.setAttribute('aria-label',t('map.hologram.aria'));
 stage.insertBefore(renderer.domElement,labelLayer);
 const scene=new T.Scene(),camera=new T.PerspectiveCamera(42,1,.5,4000);
 scene.add(new T.AmbientLight(0xb8d8da,1.05));
 const key=new T.DirectionalLight(0xd1e9e8,1.1);key.position.set(150,250,-160);scene.add(key);
 const bulk=volume(scene,asteroidLoft(data.asteroid),0x5d8791,.10,.18,{threshold:14,order:0,edgeColor:0x89b5c0,lit:true});
 const ns='http://www.w3.org/2000/svg',leaders=document.createElementNS(ns,'svg');
 leaders.classList.add('leaders');leaders.setAttribute('aria-hidden','true');labelLayer.append(leaders);
 const vertices=g=>{const attr=g.attributes.position;return Array.from({length:attr.count},(_,i)=>new T.Vector3().fromBufferAttribute(attr,i));};
 const fitOverview=(aspect=1.5)=>overviewLoftPose(bulk.mesh.geometry,aspect);
 const byId=new Map(),roomMap=new Map(),allLabels=[],moduleBtns=new Map(),roomBtns=new Map(),links=[],traces=[],passages=[];
 let dock=null;
 if(data.dock)dock=volume(scene,boxAt(data.dock.center,data.dock.size),0xb4a17e,.20,.65,{order:3});
 const makeLabel=(title,color,anchor,activate,kind,id)=>{
  const b=E('button','label'+(kind==='room'?' room-label':''),title);b.type='button';b.dataset[kind==='room'?'roomId':'moduleId']=id;
  b.style.setProperty('--module',colorHex(color));b.onclick=activate;b.setAttribute('aria-label',title);b.title=title;
  if(kind==='room'&&title.length>25)b.textContent=title.slice(0,24)+'…';labelLayer.append(b);
  const line=document.createElementNS(ns,'line');line.setAttribute('stroke',colorHex(color));leaders.append(line);
  const item={node:b,line,anchor:new T.Vector3(...anchor),kind,id,active:false,size:null};allLabels.push(item);return item;
 };
 for(const [idx,m] of data.modules.entries()){
  const color=palette[m.id]??0x8eb7bf;
  const hull=volume(scene,hullGeometry(m),color,.19,.8,{order:2,threshold:10});
  hull.mesh.userData={kind:'module',id:m.id};
  // Pick the exact approved oriented volume, not an oversized global AABB.
  const pickMesh=new T.Mesh(hullGeometry(m,0),new T.MeshBasicMaterial({side:T.DoubleSide}));
  pickMesh.userData={kind:'module',id:m.id};pickMesh.updateMatrixWorld(true);
  const reserves=m.reserves.map(r=>volume(scene,reserveGeometry(r),0x70848d,.14,.24,{order:3,threshold:20,edgeColor:0x82999f}));
  const entry={m,hull,pickMesh,reserves,rooms:[],color,idx};byId.set(m.id,entry);
  const labelPos=[m.focus[0],m.pick_volume.y_max,m.focus[2]];
  entry.label=makeLabel(m.name,color,labelPos,()=>selectModule(m.id),'module',m.id);entry.label.vertices=vertices(hull.mesh.geometry);
  for(const [j,r] of m.rooms.entries()){
   const rc=r.status==='current'?0xf6c27a:r.status==='visited'?0x91d6c8:r.status==='known'?0x789ca8:color;
   const vol=volume(scene,roomGeometry(r),rc,.33,.95,{order:6,threshold:1});
   vol.mesh.userData={kind:'room',id:r.id};
   const num=String(j+1).padStart(2,'0'),anchor=[r.global_center[0],r.global_center[1]+r.authored_height,r.global_center[2]];
   const l=makeLabel(num+' '+r.name,rc,anchor,()=>selectRoom(r.id),'room',r.id);
   l.vertices=vertices(vol.mesh.geometry);
   const rr={r,module:m.id,vol,label:l,num,color:rc};entry.rooms.push(rr);roomMap.set(r.id,rr);
  }
  const b=E('button','module');b.type='button';b.dataset.moduleId=m.id;b.style.setProperty('--module',colorHex(color));
  b.append(E('span','num',String(idx+1).padStart(2,'0')),E('span','',m.name),E('small','',t('map.hologram.module_summary',{count:m.rooms.length,floor:signed(m.floor)})));
  b.onclick=()=>selectModule(m.id);$('modules').append(b);moduleBtns.set(m.id,b);
 }
 for(const c of data.connections){
  const color=c.state==='restricted'?0xe1aa72:c.state==='project'?0x829099:0x9bd7bf;
  const segments=c.segments.map(seg=>volume(scene,segmentGeometry(seg),color,.28,.6,{order:4,threshold:5}));
  const endpoints=c.airlocks?.endpoints||[];
  const collars=endpoints.map((end,i)=>volume(scene,collarGeometry(end,i===0?c.points[1]:c.points.at(-2),c.airlocks.outer_collar_m),color,.32,.75,{order:4}));
  links.push({c,segments,collars});
 }
 // Door-to-door short connectors follow actual transformed endpoints. Long
 // intermodule corridors and shafts are already rendered from approved V03.
 for(const p of data.passages||[]){
  if(p.fromModule!==p.toModule)continue;
  const color=p.state==='restricted'?0xe1aa72:0x9bd7bf,a=new T.Vector3(...p.a),b=new T.Vector3(...p.b),delta=b.clone().sub(a),length=delta.length();
  if(!Number.isFinite(length)||length<.05)continue;
  const center=a.clone().add(b).multiplyScalar(.5);center.y+=.8;
  const g=new T.BoxGeometry(.85,1.6,length);g.rotateY(Math.atan2(delta.x,delta.z));g.translate(...center.toArray());
  const connector=volume(scene,g,color,.44,1,{order:8,threshold:10});
  const ends=[a,b].map(v=>{const q=new T.BoxGeometry(1.15,1.9,.16);q.rotateY(Math.atan2(delta.x,delta.z));q.translate(v.x,v.y+.95,v.z);return volume(scene,q,color,.55,1,{order:8});});
  const trace=pathLine(scene,[[a.x,a.y+1.9,a.z],[b.x,b.y+1.9,b.z]],color,1,p.state==='restricted');
  passages.push({p,vols:[connector,...ends],trace});
 }
 for(const s of data.mining||[])traces.push({line:pathLine(scene,s.points,0xd2a073,.65,true),id:s.id});
 const routeLines=[];
 let selected=null,selectedRoom=null,auto=true,pose=fitOverview(),transition=null,
  dirty=true,raf=0,lastDraw=0,pointer=null,aspect=1.5,disposed=false;
 const target=new T.Vector3();
 function signed(n){return n>0?'+'+n:String(n);}
 function metric(parent,title,val){const card=E('div','metric');card.append(E('small','',title),E('b','',String(val)));parent.append(card);}
 function updateDetails(){
  const details=$('details'),list=$('room-list');details.replaceChildren();list.replaceChildren();roomBtns.clear();
  if(!selected){
   details.append(E('span','tag',owner?t('map.hologram.owner_section'):t('map.hologram.known_section')),E('h2','','R-7'));
   const metrics=E('div','metrics');metric(metrics,t('map.hologram.asteroid_dimensions'),t('map.hologram.asteroid_value'));metric(metrics,t('map.hologram.hulls'),data.modules.length);metric(metrics,owner?t('map.hologram.rooms'):t('map.hologram.known_rooms'),roomMap.size);metric(metrics,t('map.hologram.passage_count'),(data.passages||[]).length);details.append(metrics);
   details.append(E('p','',owner?t('map.hologram.owner_overview_help'):t('map.hologram.known_overview_help')));
   $('view-title').textContent=t('map.hologram.overview_title');onDetails?.({selected,selectedRoom,details,list});return;
  }
  const {m}=byId.get(selected);
  details.append(E('span','tag',owner?m.ship+' / '+m.kind:t('map.hologram.known_module')),E('h2','',m.name));
  const metrics=E('div','metrics');metric(metrics,t('map.hologram.hull'),t('map.hologram.metres',{value:m.size.join(' × ')}));metric(metrics,t('map.hologram.level'),t('map.hologram.metres',{value:signed(m.floor)}));metric(metrics,t('map.hologram.rooms'),m.rooms.length);metric(metrics,t('map.hologram.passage_count'),(data.passages||[]).filter(p=>p.fromModule===selected||p.toModule===selected).length);details.append(metrics);
  if(owner)details.append(E('p','',t('map.hologram.center_course',{center:m.center.join(' / '),course:signed(m.yaw)})));
  if(selectedRoom){
   const rr=roomMap.get(selectedRoom)?.r;
   if(rr){
    details.append(E('h3','subhead',rr.name),E('span','tag',captions[rr.status]||t('map.hologram.room')),E('p','',t('map.hologram.room_dimensions',{w:rr.authored_rect.w,d:rr.authored_rect.d,h:rr.authored_height,access:rr.access??'—'})));
    if(live)details.append(E('p','',rr.blocked||Number(rr.access??0)>data.playerAccess?t('map.hologram.blocked'):t('map.hologram.allowed')));
    const route=data.routes[rr.id];
    if(route?.length){
     details.append(E('div','route-note',live?t('map.hologram.route_available'):t('map.hologram.route_preview')));
     const steps=E('ol','steps');for(const id of [route[0].fromRoom,...route.map(l=>l.toRoom)])steps.append(E('li','',roomMap.get(id)?.r.name||'—'));details.append(steps);
    }else if(!owner)details.append(E('p','',rr.status==='current'?t('map.hologram.current_sentence'):t('map.hologram.route_unavailable')));
   }
  }
  list.append(E('h3','subhead',owner?t('map.hologram.owner_rooms'):t('map.hologram.known_rooms_title')));
  for(const rr of byId.get(selected).rooms){
   const b=E('button','room-row');b.type='button';b.dataset.status=rr.r.status;b.dataset.roomId=rr.r.id;
   b.append(E('span','',rr.r.name),E('small','',rr.num));b.setAttribute('aria-current',String(rr.r.id===selectedRoom));b.onclick=()=>selectRoom(rr.r.id);list.append(b);roomBtns.set(rr.r.id,b);
  }
  const related=(data.passages||[]).filter(p=>p.fromModule===selected||p.toModule===selected);
  if(related.length){
   list.append(E('h3','subhead',t('map.hologram.passages')));
   for(const p of related){
    const a=roomMap.get(p.fromRoom),b=roomMap.get(p.toRoom);
    if(!a||!b)continue;
    const target=p.fromModule===p.toModule?(selectedRoom===b.r.id?a:b):p.fromModule===selected?b:a;
    const row=E('button','passage-row');row.type='button';row.dataset.state=p.state;row.dataset.passageId=p.id;
    row.append(E('span','',a.r.name+' ↔ '+b.r.name),E('small','',p.state==='restricted'?t('map.hologram.restricted'):p.kind==='lift'?t('map.hologram.lift'):t('map.hologram.door')));
    row.onclick=()=>selectRoom(target.r.id);list.append(row);
   }
  }
  $('view-title').textContent=t('map.hologram.section_title',{name:m.name});onDetails?.({selected,selectedRoom,details,list});
 }
 function clearRoute(){
  for(const l of routeLines){scene.remove(l);l.geometry.dispose();l.material.dispose();}routeLines.length=0;
 }
 function drawRoute(){
  clearRoute();const route=data.routes[selectedRoom];if(!route?.length)return;
  for(const step of route){
   const a=roomMap.get(step.fromRoom),b=roomMap.get(step.toRoom);if(!a||!b)continue;
   const ll=links.find(l=>l.c.roomPairs?.some(pair=>pair[0]===a.r.id&&pair[1]===b.r.id));
   // Physical inter-module path only when known and actual link pair matches.
   // Within a module the route line is a schematic overlay, not invented architecture.
   const dp=(data.passages||[]).find(p=>p.fromRoom===a.r.id&&p.toRoom===b.r.id||p.fromRoom===b.r.id&&p.toRoom===a.r.id);
   const local=dp?(dp.fromRoom===a.r.id?[dp.a,dp.b]:[dp.b,dp.a]):[];
   const pts=ll?ll.c.points.map(p=>[p[0],p[1]+.7,p[2]]):[a.r.global_center,...local,b.r.global_center].map(p=>[p[0],p[1]+.6,p[2]]);
   routeLines.push(pathLine(scene,pts,0xffca81,1,false));
  }
 }
 function visualState(){
  bulk.set(true,selected ? .035:.10,selected ? .07:.18);
  for(const [id,entry] of byId){
   const active=selected===id,overview=selected===null;
   entry.hull.set(true,overview?.21:active?.105:.045,overview?.8:active?.96:.17);
   entry.label.active=overview;entry.label.node.classList.toggle('selected',active);
   entry.reserves.forEach(v=>v.set(true,overview?.15:active?.18:.025,overview?.24:active?.40:.07));
   for(const rr of entry.rooms){
    const on=selectedRoom===rr.r.id;rr.vol.set(active,on?.64:.36,on?1:.90);
    rr.label.active=active;rr.label.node.classList.toggle('selected',on);
   }
   moduleBtns.get(id)?.setAttribute('aria-current',String(active));
  }
  if(dock)dock.set(true,selected===null?.20:selected==='arrival'?.20:.04,selected===null?.65:selected==='arrival'?.65:.11);
  for(const l of links){
   const related=selected===null||l.c.fromModule===selected||l.c.toModule===selected;
   for(const v of [...l.segments,...l.collars])v.set(true,related?.27:.045,related?.75:.15);
  }
  for(const {p,vols,trace} of passages){
   const related=selected===null||selected===p.fromModule;
   const bright=selected===p.fromModule;
   for(const v of vols)v.set(related,bright?.55:.28,bright?1:.8);
   trace.visible=related;trace.material.opacity=bright?1:.72;
  }
  for(const tr of traces)tr.line.material.opacity=selected===null||selected==='iron'?.60:.08;
  $('overview').setAttribute('aria-current',String(selected===null));
  updateDetails();drawRoute();dirty=true;request();
 }
 function setAuto(value){auto=!!value;$('orbit').setAttribute('aria-pressed',String(auto));$('orbit').textContent=auto?t('map.hologram.orbit_enabled'):t('map.hologram.orbit_disabled');dirty=true;request();}
 function go(next,duration=850){
  transition={from:{target:[...pose.target],position:[...pose.position]},to:next,started:performance.now(),duration};
  dirty=true;request();
 }
 function selectModule(id){
  if(!byId.has(id))return;
  selected=id;selectedRoom=null;setAuto(false);visualState();go(modulePose(byId.get(id).m,aspect));
 }
 function selectRoom(id){
  const rr=roomMap.get(id);if(!rr)return;
  if(selected!==rr.module)selectModule(rr.module);
  selectedRoom=id;visualState();
 }
 function overview(){
  selected=null;selectedRoom=null;visualState();go(fitOverview(aspect));setAuto(true);
 }
 function manual(){
  transition=null;setAuto(false);
 }
 function turn(yaw,pitch){
  manual();pose=orbitPose(pose,yaw,pitch);dirty=true;request();
 }
 function zoom(f){
  manual();pose=dollyPose(pose,f,selected?18:100,2400);dirty=true;request();
 }
 function applyPose(){
  camera.position.fromArray(pose.position);target.fromArray(pose.target);camera.lookAt(target);camera.updateMatrixWorld();
 }
 const temp=new T.Vector3();
 function layoutLabels(){
  const w=stage.clientWidth,h=stage.clientHeight,items=[];
  const considered=allLabels.filter(l=>l.active).sort((a,b)=>Number(b.id===selectedRoom)-Number(a.id===selectedRoom));
  for(const l of considered){
   temp.copy(l.anchor).project(camera);
   if(!Number.isFinite(temp.x)||temp.z<-1||temp.z>1||Math.abs(temp.x)>1.1||Math.abs(temp.y)>1.1)continue;
   const box=projectedRect(l.vertices,camera,w,h);if(!box)continue;
   if(!l.size){l.node.style.visibility='hidden';l.node.hidden=false;
    l.size={w:l.node.offsetWidth,h:l.node.offsetHeight};l.node.hidden=true;l.node.style.visibility='';}
   items.push({id:l.id,anchor:[(temp.x+1)*w/2,(1-temp.y)*h/2],box,...l.size});
  }
  // In a module the entire focused hull remains unobstructed, not just the
  // separate rooms. In overview labels stay outside all known hulls.
  const obstacles=(selected?[byId.get(selected)]:[...byId.values()])
   .map(e=>projectedRect(e.label.vertices,camera,w,h)).filter(Boolean);
  const positions=placeCallouts(selected&&obstacles[0]?items.map(i=>({...i,box:obstacles[0]})):items,obstacles,w,h);
  const placedIds=new Set(positions.map(p=>p.id));
  for(const l of allLabels)if(!placedIds.has(l.id)){l.node.hidden=true;l.line.style.display='none';}
  for(const pos of positions){
   const l=considered.find(x=>x.id===pos.id);l.node.hidden=false;
   l.node.style.left=(pos.x+pos.w/2)+'px';l.node.style.top=(pos.y+pos.h/2)+'px';
   l.line.setAttribute('x1',pos.anchor[0]);l.line.setAttribute('y1',pos.anchor[1]);
   l.line.setAttribute('x2',pos.edge[0]);l.line.setAttribute('y2',pos.edge[1]);l.line.style.display='';
  }
 }
 function resize(){
  const w=Math.max(1,stage.clientWidth),h=Math.max(1,stage.clientHeight);
  const prev=aspect;aspect=w/h;if(!selected&&auto&&!transition&&Math.abs(prev-aspect)>.01){
   const next=fitOverview(aspect),d=new T.Vector3(...pose.position).sub(new T.Vector3(...pose.target)).normalize();
   pose={target:next.target,position:d.multiplyScalar(next.distance).add(new T.Vector3(...next.target)).toArray()};
  }camera.aspect=aspect;camera.updateProjectionMatrix();renderer.setSize(w,h,false);dirty=true;request();
 }
 const ro=typeof ResizeObserver==='function'?new ResizeObserver(resize):null;
 ro?.observe(stage);window.addEventListener('resize',resize);resize();
 function request(){if(!disposed&&!raf&&!document.hidden&&activeNow())raf=requestAnimationFrame(frame);}
 function frame(now){
  raf=0;if(disposed||document.hidden||!activeNow())return;
  if(now-lastDraw<(live?50:33)){if(dirty||auto||transition)request();return;}
  const dt=lastDraw?Math.min(.12,(now-lastDraw)/1000):.033;lastDraw=now;
  if(transition){
   const t=Math.max(0,Math.min(1,(now-transition.started)/transition.duration));
   pose=interpolatePose(transition.from,transition.to,t);dirty=true;
   if(t===1)transition=null;
  }else if(auto&&!pointer&&!selected){pose=orbitPose(pose,dt*.07,0);dirty=true;}
  if(dirty){
   applyPose();renderer.render(scene,camera);layoutLabels();
   const d=new T.Vector3(...pose.position).sub(new T.Vector3(...pose.target));
   $('orientation').textContent=t('map.hologram.orientation',{course:Math.round((Math.atan2(d.x,d.z)*180/Math.PI+360)%360),distance:Math.round(d.length())});
   dirty=false;
  }
  if(auto&&!selected||transition||dirty)request();
 }
 const ray=new T.Raycaster(),pointerNdc=new T.Vector2(),canvas=renderer.domElement;
 function pick(e){
  const r=canvas.getBoundingClientRect();if(!r.width||!r.height)return;
  pointerNdc.set((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2);
  ray.setFromCamera(pointerNdc,camera);
  const moduleTargets=[...byId.values()].map(v=>v.pickMesh);
  const targets=selected?[...byId.get(selected).rooms.map(rr=>rr.vol.mesh),...moduleTargets]:moduleTargets;
  // First visible actual known geometry only; asteroid is never a pick target.
  const hits=ray.intersectObjects(targets,false);
  const hit=hits.find(h=>h.object.userData.kind==='room')||hits[0];
  if(hit){const u=hit.object.userData;if(u.kind==='module')selectModule(u.id);else if(u.kind==='room')selectRoom(u.id);}
 }
 canvas.addEventListener('pointerdown',e=>{
  if(e.button!==0||pointer)return;
  pointer={id:e.pointerId,x:e.clientX,y:e.clientY,sx:e.clientX,sy:e.clientY,moved:false};canvas.setPointerCapture(e.pointerId);
 });
 canvas.addEventListener('pointermove',e=>{
  if(!pointer||pointer.id!==e.pointerId)return;
  if(Math.hypot(e.clientX-pointer.sx,e.clientY-pointer.sy)>5)pointer.moved=true;
  if(pointer.moved)turn((pointer.x-e.clientX)*.008,(e.clientY-pointer.y)*.006);
  pointer.x=e.clientX;pointer.y=e.clientY;
 });
 canvas.addEventListener('pointerup',e=>{
  if(!pointer||pointer.id!==e.pointerId)return;const p=pointer;pointer=null;
  if(!p.moved)pick(e);
 });
 canvas.addEventListener('pointercancel',()=>{pointer=null;});
 canvas.addEventListener('wheel',e=>{e.preventDefault();zoom(e.deltaY>0?1.14:.88);},{passive:false});
 canvas.addEventListener('keydown',e=>{
  const actions={ArrowLeft:()=>turn(-.18,0),ArrowRight:()=>turn(.18,0),ArrowUp:()=>turn(0,.14),ArrowDown:()=>turn(0,-.14),Home:overview,'+':()=>zoom(.85),'=':()=>zoom(.85),'-':()=>zoom(1.18),...(!live?{Escape:overview}:{})};
  if(actions[e.key]){e.preventDefault();actions[e.key]();}
 });
 $('overview').onclick=overview;$('reset').onclick=overview;
 $('orbit').onclick=()=>{if(selected){selected=null;selectedRoom=null;visualState();go(fitOverview(aspect));setAuto(true);}else setAuto(!auto);};
 for(const b of controlRoot.querySelectorAll('[data-turn]'))b.onclick=()=>turn(Number(b.dataset.turn)*.3,0);
 for(const b of controlRoot.querySelectorAll('[data-zoom]'))b.onclick=()=>zoom(Number(b.dataset.zoom)>0?.85:1.18);
 const onVisibility=()=>{
  if(document.hidden||!activeNow()){if(raf)cancelAnimationFrame(raf);raf=0;lastDraw=0;}
  else {dirty=true;request();}
 };
 function dispose(){
  if(disposed)return;disposed=true;if(raf)cancelAnimationFrame(raf);raf=0;ro?.disconnect();
  window.removeEventListener('resize',resize);document.removeEventListener('visibilitychange',onVisibility);
  window.removeEventListener('pagehide',dispose);
  for(const entry of byId.values()){entry.pickMesh.geometry.dispose();entry.pickMesh.material.dispose();}
  scene.traverse(n=>{n.geometry?.dispose();if(Array.isArray(n.material))n.material.forEach(m=>m.dispose());else n.material?.dispose();});
  renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();
 }
 document.addEventListener('visibilitychange',onVisibility);
 window.addEventListener('pagehide',dispose);
 if(!live){
 $('mode').textContent=owner?t('map.hologram.owner_mode'):t('map.hologram.preview_mode');
 $('count').textContent=t('map.hologram.owner_count',{modules:data.modules.length,rooms:roomMap.size});
 $('source-note').textContent=owner?t('map.hologram.owner_source'):t('map.hologram.preview_source');
 $('footnote').textContent=owner?t('map.hologram.owner_footnote'):t('map.hologram.preview_footnote');
 if(owner){const a=E('a','',t('map.hologram.player_view'));a.href='./station-hologram-draft.html';$('footnote').append(E('br'),a);}
 }else{
  $('count').textContent=t('map.hologram.known_count',{modules:data.modules.length,rooms:roomMap.size});
  $('source-note').textContent=t('map.hologram.live_source');
  $('footnote').textContent='';
 }
 $('loading').hidden=true;pose=fitOverview(aspect);
 visualState();request();
 return Object.freeze({dispose,refresh:()=>{dirty=true;resize();request();},overview,selectModule,selectRoom,snapshot:()=>({mode:data.mode,basis:'V03',selected,selectedRoom,autoOrbit:auto,transition:!!transition,
  moduleIds:[...byId.keys()],roomIds:[...roomMap.keys()],renderedRoomIds:[...roomMap.values()].filter(r=>r.vol.group.visible).map(r=>r.r.id),connectionIds:links.map(l=>l.c.id),
  passageIds:passages.map(v=>v.p.id),pose:JSON.parse(JSON.stringify(pose)),renderer:{calls:renderer.info.render.calls,triangles:renderer.info.render.triangles}})});
 }catch(error){
  renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();throw error;
 }
}
