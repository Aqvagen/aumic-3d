import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
const threeUrl=new URL('../vendor/three/three.module.js',import.meta.url).href;
const hook=registerHooks({resolve(specifier,context,next){if(specifier==='three')return {url:threeUrl,shortCircuit:true};return next(specifier,context);}});
const THREE=await import(threeUrl);
const {createBattleView}=await import('../src/combat/scene-view.js');
hook.deregister();
const grid={x0:0,z0:0,w:5,h:5,cell:1,blocked:new Uint8Array(25)};
const box={x0:0,x1:4.8,z0:0,z1:4.8};
const cells=[{i:1,j:1},{i:2,j:1},{i:2,j:2}];
test('peace area overlay is lazy, uses supplied legal cells and real hovered shape, no battle meshes or persistent grid',()=>{
 const scene=new THREE.Scene(),state={battle:null},view=createBattleView({scene,state});
 assert.equal(scene.children.length,0);
 view.setPeaceTargeting({grid,validCells:cells,areaCells:[{i:2,j:1},{i:3,j:1}],centre:{i:2,j:1},deckY:4,rectBox:box});
 const group=scene.getObjectByName('peace:area-targeting'),range=scene.getObjectByName('peace:target-range'),area=scene.getObjectByName('peace:target-area');
 assert.equal(scene.children.length,1);assert.equal(group.children.length,2);assert.equal(group.position.y,4);
 assert.ok(range.visible&&area.visible);assert.ok(range.geometry.drawRange.count>0&&area.geometry.drawRange.count>0);
 const xs=m=>Array.from(m.geometry.attributes.position.array.slice(0,m.geometry.drawRange.count*3)).filter((_,i)=>i%3===0);
 assert.ok(Math.max(...xs(range))<3.1);assert.ok(Math.max(...xs(area))>3.9);
 // Area is the exact authored shape sent by the engine, not clipped to the
 // allowed-centre set when a blast spills over the edge of that set.

 assert.equal(scene.getObjectByName('battle:overlay'),undefined);
 const firstRange=range.geometry;
 view.setPeaceTargeting({grid,validCells:cells,areaCells:[{i:2,j:1}],centre:{i:4,j:4},deckY:4,rectBox:box});
 assert.equal(range.geometry,firstRange);assert.equal(area.visible,false);
 // Same dimensions, shifted origin: must discard cached coordinates.
 const shifted={...grid,x0:10,z0:20},shiftedBox={x0:10,x1:15,z0:20,z1:25};
 view.setPeaceTargeting({grid:shifted,validCells:cells,areaCells:[{i:3,j:1}],centre:{i:2,j:1},deckY:8,rectBox:shiftedBox});
 assert.equal(group.position.y,8);assert.equal(area.visible,true);
 assert.ok(range.geometry.attributes.position.array[0]>10);
 let disposed=0;range.geometry.addEventListener('dispose',()=>disposed++);area.geometry.addEventListener('dispose',()=>disposed++);
 view.clearPeaceTargeting();assert.equal(scene.getObjectByName('peace:area-targeting'),undefined);assert.equal(disposed,2);
 view.clearPeaceTargeting();assert.equal(scene.children.length,0);
});
test('preview immediately clears when battle is present, when allowed cells go empty, or invalid data',()=>{
 const scene=new THREE.Scene(),state={battle:null},view=createBattleView({scene,state});
 const data={grid,validCells:cells,areaCells:[{i:1,j:1}],centre:{i:1,j:1},deckY:0,rectBox:box};
 view.setPeaceTargeting(data);assert.ok(scene.getObjectByName('peace:area-targeting'));
 state.battle={};view.setPeaceTargeting(data);assert.equal(scene.children.length,0);
 state.battle=null;view.setPeaceTargeting(data);view.setPeaceTargeting({...data,validCells:[]});assert.equal(scene.children.length,0);
 view.setPeaceTargeting(data);view.setPeaceTargeting(null);assert.equal(scene.children.length,0);
});
