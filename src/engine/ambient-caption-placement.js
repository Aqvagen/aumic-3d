import {layoutAmbientCaption} from './ambient-caption-layout.js';
// Only called while an ambient caption is visible. No scene traversal within a room,
// no per-frame DOM reads; sign list invalidates on actual World.interactives rebuild.
export function createAmbientCaptionPlacement(THREE){
 let worldKey=null,cachedRoom=null,signs=[],cachedLabel=null,cachedText='',size=null,vw=0,vh=0,uiRects=[],lastX=NaN,lastY=NaN;
 let uiDirty=true,mapObserver=null,observedMap=null;
 const vec=new THREE.Vector3();
 function scan(scene,key,roomId){
  worldKey=key;cachedRoom=roomId;signs=[];uiDirty=true;
  if(roomId!=='loc_main')return;
  scene.traverse(o=>{
   if(o.name!=='arrival-sign'||!o.isMesh||!o.geometry||signs.length>=3)return;
   if(!o.geometry.boundingBox)o.geometry.computeBoundingBox();
   const b=o.geometry.boundingBox;if(!b)return;
   const corners=Array.from({length:8},(_,i)=>new THREE.Vector3(i&1?b.max.x:b.min.x,i&2?b.max.y:b.min.y,i&4?b.max.z:b.min.z));
   signs.push({node:o,corners});
  });
 }
 function shown(node){for(let n=node;n;n=n.parent)if(!n.visible)return false;return true;}
 function rect({node,corners},camera,w,h){
  if(!shown(node))return null;
  node.updateWorldMatrix(true,false);
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
  for(const v of corners){
   vec.copy(v).applyMatrix4(node.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
   if(vec.z>-camera.near)return null;
   vec.applyMatrix4(camera.projectionMatrix);
   const x=(vec.x+1)*w/2,y=(1-vec.y)*h/2;
   if(!Number.isFinite(x)||!Number.isFinite(y))return null;
   x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);
  }
  x0=Math.max(0,x0-6);y0=Math.max(0,y0-6);x1=Math.min(w,x1+6);y1=Math.min(h,y1+6);
  return x1>x0&&y1>y0?{x:x0,y:y0,w:x1-x0,h:y1-y0,weight:10}:null;
 }
 function watchMap(node){
  if(node===observedMap)return;
  if(observedMap)mapObserver?.unobserve(observedMap);
  observedMap=node;
  if(!node||typeof ResizeObserver!=='function')return;
  // ResizeObserver does not read layout; it just invalidates the cached
  // obstacles after the changing minimap wrapper reaches its new size.
  if(!mapObserver)mapObserver=new ResizeObserver(()=>{uiDirty=true;});
  mapObserver.observe(node,{box:'border-box'});
 }
 function place(label,{text,scene,camera,worldKey:key,roomId,anchor,w,h}){
  if(key!==worldKey||roomId!==cachedRoom)scan(scene,key,roomId);
  if(label!==cachedLabel||text!==cachedText||w!==vw||h!==vh||!size){
   cachedLabel=label;cachedText=text;vw=w;vh=h;
   // Caption is already unhidden. Measure only on text/viewport changes.
   const r=label.getBoundingClientRect();size={w:r.width,h:r.height};uiDirty=true;
  }
  if(uiDirty){
   uiDirty=false;
   uiRects=['.h2d__id','.h2d__vitals','.h2d__btns','#minimapWrap','.perf-hud','#combat2d .b2d-bar'].map(q=>{
    const e=document.querySelector(q);if(q==='#minimapWrap')watchMap(e);
    if(!e||e.hidden)return null;const b=e.getBoundingClientRect();
    return b.width>0&&b.height>0?{x:b.left,y:b.top,w:b.width,h:b.height,weight:7}:null;
   }).filter(Boolean);lastX=lastY=NaN;
  }
  // Do not keep an invalid measurement forever if CSS is still mounting.
  if(!(size.w>0&&size.h>0)){size=null;return false;}
  const obstacles=uiRects.concat(signs.map(s=>rect(s,camera,w,h)).filter(Boolean));
  const p=layoutAmbientCaption({viewport:{w,h},anchor,size,obstacles,safe:{top:45,right:12,bottom:12,left:12},gap:10});
  if(!p)return false;const x=Math.round(p.x+p.w/2),y=Math.round(p.y+p.h);
  if(x!==lastX||y!==lastY){label.style.left=x+'px';label.style.top=y+'px';lastX=x;lastY=y;}
  return true;
 }
 place.dispose=()=>{
  mapObserver?.disconnect();mapObserver=null;observedMap=null;uiDirty=true;
  cachedLabel=null;size=null;worldKey=null;cachedRoom=null;signs=[];lastX=lastY=NaN;
 };
 return place;
}
