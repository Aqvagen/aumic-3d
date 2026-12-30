import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
registerHooks({resolve(spec,ctx,next){
 if(spec==='three')return {url:new URL('../vendor/three/three.module.js',import.meta.url).href,shortCircuit:true};
 return next(spec,ctx);
}});
const THREE=await import('three');
const {setupLighting3}=await import('../src/world/lighting3.js');
const read=p=>JSON.parse(readFileSync(new URL('../assets/data/'+p,import.meta.url),'utf8'));
const room=read('world/arrival.json').rooms.find(r=>r.id==='loc_main');
const current=read('lighting.json').lighting3.arrival, previous=structuredClone(current);
const old=previous.roomRig.loc_main.warm;
Object.assign(old.overrides.workbench,{intensity:21.5,angle:.81,aimX:-.55,aimZ:3.12});
Object.assign(old.additional.find(f=>f.id==='aisle'),{color:'#c7dee9',intensity:16.8,aimX:-1.42,aimZ:-2.05});
old.additional.find(f=>f.id==='exam_entry').intensity=5.4;
old.additional.find(f=>f.id==='office_entry').intensity=5.6;
const make=cfg=>setupLighting3(new THREE.Scene(),room,{},cfg,THREE,0);
const local=setup=>setup.lights.filter(l=>l.name.startsWith('lighting3:warm:'));
const compareLight=l=>({name:l.name,kind:l.type,position:l.position.toArray(),shadow:l.castShadow,color:l.color?.getHexString(),intensity:l.intensity,
 distance:l.distance,decay:l.decay,angle:l.angle,penumbra:l.penumbra,target:l.target?.position.toArray()});
// Exact scalar direct attenuation from the vendored Three r160 shader; does
// not estimate rendered pixels, normals, global key/hemi/ambient or exposure.
function attenuate(l,p){
 const ray=p.clone().sub(l.position),d=ray.length();
 let v=l.intensity*Math.max(0,1-(d/l.distance)**4)**2/Math.max(d**l.decay,.01);
 if(l.isSpotLight){const axis=l.target.position.clone().sub(l.position);
  v*=THREE.MathUtils.smoothstep(Math.cos(ray.angleTo(axis)),Math.cos(l.angle),Math.cos(l.angle*(1-l.penumbra)));}
 return v;
}
const npc=id=>room.npcs.find(n=>n.id===id);
const chest=id=>[npc(id).x,1.2,npc(id).z];
test('Arrival focal hierarchy retunes only four existing fixtures, no lights/shadows/position/exposure changes',t=>{
 const a=make(previous),b=make(current);t.after(()=>{a.dispose();b.dispose();});
 assert.equal(b.exposure,a.exposure);
 assert.deepEqual(b.lights.map(l=>l.name),a.lights.map(l=>l.name));
 assert.deepEqual(b.lights.filter(l=>l.castShadow).map(l=>l.name),['lighting3:key']);
 assert.equal(local(b).filter(l=>l.isSpotLight).length,6);
 assert.equal(local(b).filter(l=>l.isPointLight).length,8);
 const changed=['workbench','aisle','exam_entry','office_entry'].map(id=>'lighting3:warm:'+id);
 for(const [i,oldLight] of a.lights.entries()){
  const before=compareLight(oldLight),after=compareLight(b.lights[i]);
  assert.deepEqual(after.position,before.position);assert.equal(after.kind,before.kind);assert.equal(after.shadow,before.shadow);
  if(!changed.includes(before.name))assert.deepEqual(after,before,before.name);
 }
 assert.deepEqual(b.lights.filter((l,i)=>JSON.stringify(compareLight(l))!==JSON.stringify(compareLight(a.lights[i]))).map(l=>l.name).sort(),changed.sort());
});
test('Arrival existing warm fixtures rebalance queue/office direct contribution while keeping Cross focal and staff worklights stable',t=>{
 const a=make(previous),b=make(current);t.after(()=>{a.dispose();b.dispose();});
 const sum=(setup,p)=>local(setup).reduce((s,l)=>s+attenuate(l,new THREE.Vector3(...p)),0);
 const points={cross:chest('cross'),counter:[0,1.05,-5.5],emil:chest('emil_sato'),marek:chest('arrival_queue_marek'),noah:[room.spawn.x,1.2,room.spawn.z],
  office:[8,1.2,-5],exam:[-6.15,1.2,-3.62],mira:chest('mira'),vonom:chest('vonom'),eastFloor:[5,0,-1]};
 const result=Object.fromEntries(Object.entries(points).map(([name,p])=>[name,{before:sum(a,p),after:sum(b,p)}]));
 const ratio=name=>result[name].after/result[name].before;
 assert.ok(ratio('cross')>.88&&ratio('cross')<.99);
 assert.ok(ratio('counter')>.9&&ratio('counter')<1);
 assert.ok(ratio('emil')>=1);
 assert.ok(ratio('marek')>1.10&&ratio('noah')>1.10);
 assert.ok(ratio('office')>1.06&&ratio('exam')<.96&&ratio('exam')>.8);
 assert.ok(Math.abs(ratio('mira')-1)<.03&&Math.abs(ratio('vonom')-1)<.03);
 assert.ok(Math.abs(ratio('eastFloor')-1)<.02);
 assert.ok(result.cross.after>result.marek.after&&result.cross.after>result.noah.after);
 const fixture=id=>b.lights.find(l=>l.name==='lighting3:warm:'+id);
 for(const [id,p] of [['workbench',[npc('cross').x,1.55,npc('cross').z]],['workbench',[0,1,-5.5]],
  ['aisle',[npc('arrival_queue_marek').x,1.55,npc('arrival_queue_marek').z]],['aisle',[room.spawn.x,1.4,room.spawn.z]]]){
  const l=fixture(id),ray=new THREE.Vector3(...p).sub(l.position),axis=l.target.position.clone().sub(l.position);
  assert.ok(ray.length()<l.distance*.88 && ray.angleTo(axis)<l.angle*.8,id+' beam retains actor target');
  if(id==='workbench')assert.ok(ray.angleTo(axis)<l.angle*(1-l.penumbra),'Cross remains within spotlight core');
 }
 console.log('Direct local-light scalar samples only:',JSON.stringify(Object.fromEntries(Object.entries(result).map(([k,v])=>[k,[+v.before.toFixed(2),+v.after.toFixed(2),+(100*(v.after/v.before-1)).toFixed(1)]]))));
});
