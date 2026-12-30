import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as T from '../vendor/three/three.module.js';
import {asteroidLoft,profileRange,moduleOutline,hullGeometry,roomGeometry,reserveGeometry,segmentPlacement,segmentGeometry,collarGeometry,overviewPose,overviewLoftPose,modulePose,interpolatePose,orbitPose,dollyPose} from '../tools/station-hologram-geometry.js';
import {projectedRect,placeCallouts} from '../tools/station-hologram-layout.js';
import {hologramWorldLinks} from '../tools/station-hologram-world-links.js';
import {playerHologramData,ownerHologramData,doorPoint} from '../tools/station-hologram-data.js';
import {loadWorld} from '../src/world/loader.js';
import {grantMap,visitRoom,visibleMap,mapRoomStatus} from '../src/core/station-map.js';
import {CAMP_MAP_SOURCES,isCampaignMapRoom} from '../src/core/station-map-catalog.js';
import {campaignMapRoute} from '../src/core/station-map-travel.js';
import {t} from '../src/i18n.js';
const design=JSON.parse(await readFile(new URL('../docs/R7-STATION-GEOMETRY-PROPOSAL-03.json',import.meta.url),'utf8'));
const safe=JSON.parse(await readFile(new URL('../tools/station-hologram-player-data.json',import.meta.url),'utf8'));
const world=await loadWorld(),candidates=world.rooms.filter(r=>isCampaignMapRoom(r.id)),eligible=candidates.map(r=>r.id);
const ids=arr=>new Set(arr.map(x=>x.id));
const close=(a,b,e=.01)=>Math.abs(a-b)<e;
const fin=g=>{assert.ok(g.attributes.position.count>0);assert.ok([...g.attributes.position.array].every(Number.isFinite));const b=g.boundingBox;assert.ok(b.min.toArray().every(Number.isFinite));assert.ok(b.max.toArray().every(Number.isFinite));};
test('V03 outline loft is true 3D and preserves the two accepted silhouettes and nominal bounds',()=>{
 const g=asteroidLoft(design.asteroid);fin(g);
 const b=g.boundingBox,extent=b.getSize(new T.Vector3()).toArray();
 assert.ok(extent.every((v,i)=>close(v,design.asteroid.proposal_bounds_xyz[i])));
 assert.ok(g.index.count>1000);
 // Distinct X and Y around a central longitudinal z, not extruded diagram.
 const pos=g.attributes.position,pZ=0,points=[];
 for(let i=0;i<pos.count;i++)if(close(pos.getZ(i),pZ))points.push([pos.getX(i),pos.getY(i)]);
 assert.ok(points.length>=12);assert.ok(new Set(points.map(p=>Math.round(p[0]))).size>5);assert.ok(new Set(points.map(p=>Math.round(p[1]))).size>5);
 const plan=profileRange(design.asteroid.plan_xz,pZ),side=profileRange(design.asteroid.side_zy.map(([z,y])=>[y,z]),pZ);
 assert.ok(close(Math.min(...points.map(p=>p[0])),plan.lo));assert.ok(close(Math.max(...points.map(p=>p[1])),side.hi));
 g.dispose();
});
test('all six exact oriented hulls, 20 room prisms and 12 structural masses use approved coordinates and heights',()=>{
 assert.equal(design.modules.length,6);
 let rooms=0,reserves=0;
 for(const m of design.modules){
  const g=hullGeometry(m,0);fin(g);
  const outline=moduleOutline(m),b=g.boundingBox;
  assert.ok(close(b.min.x,Math.min(...outline.map(p=>p[0]))));assert.ok(close(b.max.z,Math.max(...outline.map(p=>p[1]))));
  assert.ok(close(b.min.y,m.pick_volume.y_min)&&close(b.max.y,m.pick_volume.y_max));
  const shade=hullGeometry(m,2.4);fin(shade);assert.ok(shade.boundingBox.equals(b));
  // Actual CPU raycaster hits the agreed oriented proxy from its approved focus camera.
  const p=modulePose(m),origin=new T.Vector3(...p.position),dir=new T.Vector3(...p.target).sub(origin).normalize();
  const proxy=new T.Mesh(g,new T.MeshBasicMaterial({side:T.DoubleSide}));
  proxy.updateMatrixWorld(true);
  assert.ok(new T.Raycaster(origin,dir).intersectObject(proxy,false).length>0,m.id);
  proxy.material.dispose();g.dispose();shade.dispose();
  for(const r of m.rooms){
   const rg=roomGeometry(r);fin(rg);rooms++;
   assert.ok(close(rg.boundingBox.min.y,r.global_center[1]));assert.ok(close(rg.boundingBox.max.y-rg.boundingBox.min.y,r.authored_height));
   const a=r.global_corners[0],q=r.global_corners[1],p=r.global_corners[3];
   assert.ok(close(Math.hypot(a[0]-q[0],a[2]-q[2]),r.authored_rect.w));
   assert.ok(close(Math.hypot(a[0]-p[0],a[2]-p[2]),r.authored_rect.d));
   rg.dispose();
  }
  for(const v of m.reserve_volumes){const g=reserveGeometry(v);fin(g);reserves++;assert.ok(close(g.boundingBox.min.y,v.y_band[0]));g.dispose();}
 }
 assert.equal(rooms,20);assert.equal(reserves,12);
});
test('physical communication volumes retain every approved segment/section; real L2 is exact vertical 17m',()=>{
 let count=0,shafts=0;
 for(const c of design.connections){
  for(const seg of c.segments){
   const p=segmentPlacement(seg),g=segmentGeometry(seg);fin(g);count++;
   if(seg.kind==='lift_shaft'){shafts++;assert.ok(close(p.size[1],seg.length_m));assert.ok(close(p.center[0],seg.a[0]));assert.ok(close(p.center[2],seg.a[2]));}
   else {assert.ok(close(p.size[2],seg.length_m));assert.ok(close(g.boundingBox.min.y,seg.a[1]));}
   g.dispose();
  }
  for(const [i,end] of c.airlocks.endpoints.entries()){const g=collarGeometry(end,i===0?c.points[1]:c.points.at(-2),c.airlocks.outer_collar_m);fin(g);g.dispose();}
 }
 assert.equal(count,18);assert.equal(shafts,5);
 const L2=design.connections.find(c=>c.id==='L2').segments[0];
 assert.deepEqual(L2.a,[-3.7,8,-18.35]);assert.deepEqual(L2.b,[-3.7,-9,-18.35]);assert.equal(L2.length_m,17);
 const g=segmentGeometry(L2);assert.ok(close(g.boundingBox.min.y,-9));assert.ok(close(g.boundingBox.max.y,8));g.dispose();
});
test('published example payload rebuilt from real visibleMap, no hidden hull/room/path or reserved names',()=>{
 let map=grantMap({},'official_work',CAMP_MAP_SOURCES);
 for(const id of ['loc_main','loc_corridor','loc_medbay','loc_cocoon_hub'])map=visitRoom(map,id,eligible);
 const player={location:'loc_main',access:1},visible=visibleMap(map,candidates.map(r=>({id:r.id,module:r.module,name:t(r.name)||r.id,status:r.id===player.location?'current':mapRoomStatus(map,r.id),access:r.access,blocked:!!(r.locked||r.lockdown)})),world.links);
 const routes={};for(const r of visible.rooms){const route=campaignMapRoute({world,map,player,flags:{},to:r.id});if(route?.length)routes[r.id]=route;}
 const expected=playerHologramData({design,visible,actualLinks:hologramWorldLinks(world),visited:map.visited,player,routes});
 assert.deepEqual(safe,expected);assert.deepEqual([...ids(safe.modules)],['arrival','cocoon','heart']);
 assert.deepEqual([...ids(safe.connections)],['A1','L2']);assert.equal(safe.mining.length,0);
 const text=JSON.stringify(safe),known=ids(visible.rooms);
 for(const r of candidates)if(!known.has(r.id))assert.ok(!text.includes('"'+r.id+'"'),r.id);
 for(const m of design.modules)if(!safe.modules.some(x=>x.id===m.id))assert.ok(!text.includes('"'+m.id+'"'),m.id);
 for(const c of design.connections.filter(c=>c.type!=='runtime_pair'))assert.ok(!text.includes('"'+c.id+'"'));
 assert.ok(safe.modules.every(m=>m.reserves.every(v=>!Object.hasOwn(v,'name'))));
 for(const route of Object.values(safe.routes))assert.ok(route.every(l=>map.visited.includes(l.fromRoom)&&map.visited.includes(l.toRoom)));
 assert.equal(ownerHologramData(design).modules.length,6);
 // Removing one known endpoint hides its entire intermodule geometry, even if both modules remain known.
 const limited={rooms:visible.rooms.filter(r=>r.id!=='loc_cocoon_hub'),links:visible.links.filter(l=>l.fromRoom!=='loc_cocoon_hub'&&l.toRoom!=='loc_cocoon_hub')};
 const smaller=playerHologramData({design,visible:limited,actualLinks:hologramWorldLinks(world),visited:map.visited,player,routes});
 assert.equal(smaller.connections.length,0);
});
test('selected module camera uses approved focus/direction, smooth endpoint, orbit and dolly without touching design',()=>{
 const from=overviewPose(design.asteroid.proposal_bounds_xyz,1.4),m=design.modules.find(m=>m.id==='iron'),to=modulePose(m,1.4);
 assert.deepEqual(to.target,m.focus);
 const dv=new T.Vector3(...to.position).sub(new T.Vector3(...to.target)).normalize().toArray();
 assert.ok(dv.every((x,i)=>close(x,m.cam[i],.001)));
 assert.deepEqual(interpolatePose(from,to,0),{target:from.target,position:from.position});assert.deepEqual(interpolatePose(from,to,1),{target:to.target,position:to.position});
 const samples=Array.from({length:25},(_,i)=>interpolatePose(from,to,i/24)),distance=p=>new T.Vector3(...p.position).distanceTo(new T.Vector3(...p.target));
 assert.ok(samples.every(p=>p.position.concat(p.target).every(Number.isFinite)));
 assert.ok(samples.every((p,i)=>i===0||distance(p)<=distance(samples[i-1])+.0001));
 const orbit=orbitPose(to,.4,.2);assert.deepEqual(orbit.target,to.target);assert.ok(close(distance(orbit),distance(to)));assert.notDeepEqual(orbit.position,to.position);
 const zoom=dollyPose(orbit,.8);assert.ok(close(distance(zoom),distance(orbit)*.8));
 assert.equal(m.floor,-29);assert.equal(design.modules.find(m=>m.id==='root').floor,-2);
});

const pointsOf=g=>Array.from({length:g.attributes.position.count},(_,i)=>new T.Vector3().fromBufferAttribute(g.attributes.position,i));
const cameraAt=(p,w,h)=>{const c=new T.PerspectiveCamera(42,w/h,.5,4000);c.position.fromArray(p.position);c.lookAt(...p.target);c.updateMatrixWorld(true);return c;};
const overlaps=(a,b)=>a.x<b.x+b.w&&a.x+a.w>b.x&&a.y<b.y+b.h&&a.y+a.h>b.y;
test('actual approved loft occupies >70% of 1280 QA stage at initial orbit, remains framed over all headings and narrow viewport',()=>{
 const g=asteroidLoft(safe.asteroid),points=pointsOf(g);
 for(const [w,h] of [[650,478],[330,350],[950,500]]){
  const pose=overviewLoftPose(g,w/h),initial=projectedRect(points,cameraAt(pose,w,h),w,h);
  if(w===650){const old=projectedRect(points,cameraAt(overviewPose(safe.asteroid.proposal_bounds_xyz,w/h),w,h),w,h);assert.ok(initial.w/w>.70);assert.ok(initial.w>old.w*1.4);}
  for(let i=0;i<72;i++){
   const box=projectedRect(points,cameraAt(orbitPose(pose,i*Math.PI/36,0),w,h),w,h);
   assert.ok(box.x>=w*.02&&box.y>=h*.02&&box.x+box.w<=w*.98&&box.y+box.h<=h*.98,JSON.stringify({w,h,i,box}));
  }
 }
 g.dispose();
});
test('known module callouts have leaders, full label bounds outside every hull and no collisions, incl. selected room labels',()=>{
 const g=asteroidLoft(safe.asteroid),w=650,h=478,pose=overviewLoftPose(g,w/h),camera=cameraAt(pose,w,h);
 const anchorOf=p=>{const a=new T.Vector3(...p).project(camera);return [(a.x+1)*w/2,(1-a.y)*h/2];};
 const items=safe.modules.map(m=>{const shape=hullGeometry(m),box=projectedRect(pointsOf(shape),camera,w,h);shape.dispose();return {id:m.id,box,anchor:anchorOf([m.focus[0],m.pick_volume.y_max,m.focus[2]]),w:106,h:27};});
 const obstacles=items.map(i=>i.box),placed=placeCallouts(items,obstacles,w,h);
 assert.equal(placed.length,3);
 for(const [i,p] of placed.entries()){assert.ok(obstacles.every(b=>!overlaps(p,b)));assert.ok(placed.slice(i+1).every(b=>!overlaps(p,b)));assert.ok(p.edge[0]>=p.x&&p.edge[0]<=p.x+p.w&&p.edge[1]>=p.y&&p.edge[1]<=p.y+p.h);}
 const m=safe.modules.find(m=>m.id==='cocoon'),mp=modulePose(m,w/h),mc=cameraAt(mp,w,h),hg=hullGeometry(m),box=projectedRect(pointsOf(hg),mc,w,h);
 const roomItems=m.rooms.map(r=>{const a=new T.Vector3(r.global_center[0],r.global_center[1]+r.authored_height,r.global_center[2]).project(mc);return {id:r.id,box,anchor:[(a.x+1)*w/2,(1-a.y)*h/2],w:160,h:25};});
 const labels=placeCallouts(roomItems,[box],w,h);assert.equal(labels.length,m.rooms.length);
 for(const [i,p] of labels.entries()){assert.ok(!overlaps(p,box));assert.ok(labels.slice(i+1).every(b=>!overlaps(p,b)));}
 g.dispose();hg.dispose();
});

test('all real known door links plotted at exact endpoints without disclosing unknown branches or creating travel',()=>{
 assert.equal(safe.passages.length,10);assert.equal(safe.passages.filter(p=>p.fromModule===p.toModule).length,8);
 const allowed=ids(safe.modules.flatMap(m=>m.rooms)),roomRef=new Map(safe.modules.flatMap(m=>m.rooms.map(r=>[r.id,{r,m}])));
 for(const p of safe.passages){
  assert.ok(allowed.has(p.fromRoom)&&allowed.has(p.toRoom));
  const l=world.links.find(l=>l.fromRoom===p.fromRoom&&l.toRoom===p.toRoom&&[l.from,l.to].sort().join('>')===p.id);
  assert.ok(l);const a=roomRef.get(p.fromRoom),b=roomRef.get(p.toRoom);
  assert.deepEqual(p.a,doorPoint(a.r,a.m,l.fromDoor));assert.deepEqual(p.b,doorPoint(b.r,b.m,l.toDoor));
  if(a.m===b.m)assert.ok(Math.hypot(...p.a.map((x,i)=>x-p.b[i]))<3);
 }
 const known={rooms:safe.modules.flatMap(m=>m.rooms.map(r=>({...r,module:m.id}))),links:world.links.filter(l=>allowed.has(l.fromRoom)&&allowed.has(l.toRoom)).map(l=>({fromRoom:l.fromRoom,toRoom:l.toRoom}))};
 const restricted=playerHologramData({design,visible:known,actualLinks:hologramWorldLinks(world),visited:safe.visited,player:{location:'loc_main',access:0},routes:{}});
 assert.ok(restricted.passages.some(p=>p.state==='restricted'));assert.equal(restricted.connections.find(c=>c.id==='L2').state,'restricted');
 const owner=ownerHologramData(design,{},hologramWorldLinks(world));assert.equal(owner.passages.length,15);
 assert.equal(owner.connections.flatMap(c=>c.segments).length,18);
 assert.equal(owner.connections.filter(c=>c.state==='project').length,4);
 assert.ok(!JSON.stringify(safe).includes('loc_cocoon_water'));assert.ok(!JSON.stringify(safe).includes('loc_korda_service'));
 assert.equal(safe.routes.loc_cocoon_hub.length,2); // route eligibility unchanged
});
