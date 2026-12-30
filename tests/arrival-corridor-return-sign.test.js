import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const ROOT=pathToFileURL(process.cwd()+'/');
registerHooks({resolve(s,c,n){
 if(s==='three')return {url:new URL('vendor/three/three.module.js',ROOT).href,shortCircuit:true};
 if(s.startsWith('three/addons/'))return {url:new URL('vendor/addons/'+s.slice(13),ROOT).href,shortCircuit:true};
 return n(s,c);
}});
const ctxOf=()=>new Proxy({},{get(o,k){return o[k]??(k==='createLinearGradient'||k==='createRadialGradient'?()=>({addColorStop(){}}):k==='measureText'?()=>({width:8}):k==='getImageData'||k==='createImageData'?()=>({data:new Uint8ClampedArray(4)}):()=>{})},set(o,k,v){o[k]=v;return true}});
globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>ctxOf()}),querySelectorAll:()=>[],querySelector:()=>null,getElementById:()=>null,addEventListener(){},documentElement:{}};
globalThis.window={};
const THREE=await import('three'),{buildRoom}=await import(new URL('src/world/builder.js',ROOT));
const {bindDoorSign}=await import(new URL('src/world/wayfinding.js',ROOT));
const a=JSON.parse(readFileSync(new URL('assets/data/world/arrival.json',ROOT),'utf8')),room=a.rooms.find(r=>r.id==='loc_corridor');
const mat=JSON.parse(readFileSync(new URL('assets/data/materials.json',ROOT),'utf8')).palette;
const palette={metal:mat.ship,panel:mat.neonDark,accent:mat.amber,light:mat.lampSoft,grime:mat.black};
const native={...room,objects:room.objects.map(({model,look,anim,...o})=>o),npcs:[],enemies:[]};
function blocked(sign,door,yaw,tilt){
 const u=yaw*Math.PI/180,v=tilt*Math.PI/180;
 const normal=new THREE.Vector3(Math.sin(u)*Math.cos(v),Math.sin(v),Math.cos(u)*Math.cos(v));
 let count=0;
 for(let i=0;i<=12;i++)for(let j=0;j<=4;j++){
  const p=new THREE.Vector3(sign.wall.x+sign.width*(i/12-.5),sign.wall.y+sign.height*(j/4-.5),sign.wall.z);
  const eye=p.clone().addScaledVector(normal,20),ray=new THREE.Raycaster(eye,normal.clone().negate(),0,19.999);
  if(ray.intersectObject(door,true).length)count++;
 }
 return count;
}
test('Arrival return sign is beside its actual native hood, same wall plane; other four signs and floor arrow unchanged',()=>{
 const before=buildRoom({...native,id:'loc_corridor-baseline'},palette,THREE),after=buildRoom(native,palette,THREE);
 before.group.updateMatrixWorld(true);after.group.updateMatrixWorld(true);
 const oldMesh=before.group.getObjectByName('wayfinding'),mesh=after.group.getObjectByName('wayfinding');
 const old=oldMesh.userData.wayfinding,now=mesh.userData.wayfinding;
 const i=now.findIndex(p=>p.door==='corridor_door');assert.ok(i>=0);
 const source=old[i],candidate=now[i],door=after.props.corridor_door;
 assert.equal(candidate.wall.x,source.wall.x+2.4);
 assert.deepEqual(candidate,{...source,wall:{...source.wall,x:source.wall.x+2.4}});
 assert.deepEqual(now.filter((_,j)=>j!==i),old.filter((_,j)=>j!==i));
 assert.deepEqual(after.colliders,before.colliders);
 assert.equal(candidate.wall.z,source.wall.z);assert.equal(candidate.wall.y,source.wall.y);
 const doorBox=new THREE.Box3().setFromObject(door);
 assert.ok(candidate.wall.x-candidate.width/2>doorBox.max.x+.2);
 assert.ok(candidate.wall.x+candidate.width/2<room.rect.x+room.rect.w/2-.24);
 assert.equal(blocked(source,before.props.corridor_door,45,42),31);
 for(const tilt of [25,42])for(const yaw of [-75,-60,-45,0,45,60,75])
  assert.equal(blocked(candidate,door,yaw,tilt),0,'actual hood occlusion at azimuth '+yaw+' tilt '+tilt);
 const oldPos=oldMesh.geometry.attributes.position, pos=mesh.geometry.attributes.position;
 for(let j=0;j<12;j++){
  const v=i*12+j;
  assert.ok(Math.abs(pos.getX(v)-oldPos.getX(v)-(j<4?2.4:0))<1e-5);
  assert.equal(pos.getY(v),oldPos.getY(v));assert.equal(pos.getZ(v),oldPos.getZ(v));
 }
 const update=bindDoorSign(mesh,'corridor_door',doorBox),idx=mesh.geometry.index;
 const start=i*18,original=idx.array.slice(start,start+6),cam=new THREE.OrthographicCamera(),toward=new THREE.Vector3(0,0,1);
 update(true,cam,toward);assert.equal(new Set(idx.array.slice(start,start+6)).size,1);
 update(false,cam,toward);assert.deepEqual(idx.array.slice(start,start+6),original);
});
