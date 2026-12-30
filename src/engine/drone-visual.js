import * as THREE from 'three';
import { loadModel } from '../world/fabrics/model.js';
// Decorative game companion only: no collision, picking, AI or extra render pass.
const parts=new Map();
function template(kind){
 if(parts.has(kind))return parts.get(kind);
 const wide=kind==='advanced',metal=new THREE.MeshStandardMaterial({color:0x53616d,metalness:.62,roughness:.53}),dark=new THREE.MeshStandardMaterial({color:0x233540,metalness:.45,roughness:.62}),light=new THREE.MeshBasicMaterial({color:0x70e5f3});
 const group=new THREE.Group();
 function mesh(g,m,x,y,z){const o=new THREE.Mesh(g,m);o.position.set(x,y,z);o.userData.noPick=true;group.add(o);return o;}
 mesh(new THREE.CylinderGeometry(wide?.26:.19,wide?.23:.16,.15,6),metal,0,0,0);
 mesh(new THREE.BoxGeometry(wide?.54:.40,.095,.22),dark,0,0,0);
 mesh(new THREE.CylinderGeometry(.07,.07,.035,8),light,0,-.01,.12).rotation.x=Math.PI/2;
 for(const x of [-1,1])mesh(new THREE.BoxGeometry(.09,.055,wide?.22:.15),metal,x*(wide?.27:.21),.015,0);
 if(wide)mesh(new THREE.BoxGeometry(.22,.05,.19),dark,0,.10,0);
 parts.set(kind,group);return group;
}
// Temporary static CF-12 external art: lazy-load only the basic decorative view.
const CF12_ART='./assets/models/props/player-drone-cf12-v3.glb';
let basicArt;
function loadBasicArt(){
 if(!basicArt)basicArt=loadModel(CF12_ART).then(({group})=>{
  const art=group.clone(true);
  art.updateMatrixWorld(true);
  const bounds=new THREE.Box3().setFromObject(art),size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());
  if(bounds.isEmpty()||!Number.isFinite(size.x)||!(size.x>0))throw Error('Invalid static CF-12 art bounds');
  // Keep the prior decorative view's approximate screen footprint, not a gameplay scale.
  const scale=.51/size.x;
  art.scale.multiplyScalar(scale);art.position.addScaledVector(center,-scale);
  art.traverse(o=>{o.userData.noPick=true;});
  return art;
 }).catch(error=>{console.warn('[CF-12 cosmetic] using existing static fallback',error);return null;});
 return basicArt;
}
export function syncDroneVisual(root,kind){
 if(!root)return null;
 const old=root.userData.r7DroneVisual;
 if(old?.userData.kind===kind)return old;
 if(old){root.remove(old);delete root.userData.r7DroneVisual;}
 if(!kind)return null;
 const view=template(kind).clone();view.name='cosmetic-drone';view.userData.kind=kind;view.userData.noPick=true;view.position.set(.6,1.48,-.38);root.add(view);root.userData.r7DroneVisual=view;
 if(kind==='base')loadBasicArt().then(art=>{
  if(!art||root.userData.r7DroneVisual!==view||view.parent!==root)return;
  const replacement=art.clone(true);
  view.clear();view.add(replacement);
 });
 return view;
}
export function animateDroneVisual(root,time,phase=0){const d=root?.userData?.r7DroneVisual;if(d){d.position.y=1.48+.045*Math.sin(time*2.1+phase);d.rotation.z=.045*Math.sin(time*1.7+phase);}}
