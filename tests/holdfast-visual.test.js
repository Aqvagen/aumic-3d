import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import materials from '../assets/data/materials.json' with {type:'json'};
const hook=registerHooks({resolve(spec,ctx,next){
 const path=spec==='three'?'three/three.module.js':spec.startsWith('three/addons/')?spec.slice(6):'';
 return path?{url:new URL('../vendor/'+path,import.meta.url).href,shortCircuit:true}:next(spec,ctx);
}});
const T=await import('three');
const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
const {createCharacterSockets,weaponStance}=await import('../src/world/character-sockets.js');
hook.deregister();
const paths=materials.weaponAttach;
const variant=paths.itemFiles.paralyzer,normal=paths.files.rifle;
test('only Holdfast selects its separate visual file, existing family unchanged; corrected model binary unchanged in runtime copy',()=>{
 assert.deepEqual(Object.keys(paths.itemFiles),['paralyzer']);
 assert.equal(paths.families.paralyzer,'rifle');
 assert.notEqual(variant,normal);
 assert.equal(weaponStance('paralyzer'),weaponStance('pulserifle'));
 function glb(path){const b=readFileSync(new URL('../'+path,import.meta.url));const n=b.readUInt32LE(12);return {doc:JSON.parse(b.subarray(20,20+n)),bin:b.subarray(28+n)}}
 const x=glb('tools/qa-models/gt-l15-holdfast-trial/holdfast_label_final.glb'),y=glb(variant.replace('./',''));
 assert.deepEqual(x.bin,y.bin);
 for(const k of ['meshes','materials','textures','accessors'])assert.deepEqual(x.doc[k],y.doc[k]);
});
test('actual visual socket uses Holdfast, gracefully falls back to existing family on loader error, and other items keep their models',async t=>{
 let fail=true;const loads=[];
 t.mock.method(GLTFLoader.prototype,'loadAsync',async path=>{
   loads.push(path);
   if(path===variant&&fail)throw Error('simulated visual asset unavailable');
   const scene=new T.Group(),mesh=new T.Mesh(new T.BoxGeometry(1,1,1),new T.MeshStandardMaterial({color:path===variant?0x0055aa:0x808080}));
   scene.add(mesh);return {scene};
 });
 function actor(id){
   const model=new T.Group(),hand=new T.Bone();model.add(hand);
   const sockets=createCharacterSockets({findBone:k=>k==='righthand'?hand:null,model,def:{}});
   sockets.setEquipment(id,null);sockets.setCombat(true);return {hand,sockets};
 }
 const wait=()=>new Promise(r=>setTimeout(r,20));
 const fallback=actor('paralyzer');await wait();
 assert.deepEqual(loads.slice(0,2),[variant,normal]);assert.equal(fallback.hand.children.length,1);
 fail=false;const candidate=actor('paralyzer');await wait();
 assert.equal(loads.at(-1),variant);assert.equal(candidate.hand.children.length,1);
 let color;candidate.hand.children[0].traverse(n=>{if(n.isMesh)color=n.material.color.getHex()});
 assert.equal(color,0x0055aa);
 const ordinary=actor('pulserifle');await wait();let otherColor;
 ordinary.hand.children[0].traverse(n=>{if(n.isMesh)otherColor=n.material.color.getHex()});
 assert.equal(otherColor,0x808080);assert.equal(ordinary.hand.children.length,1);
 [fallback,candidate,ordinary].forEach(a=>a.sockets.dispose());
});
