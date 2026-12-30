/* CPU-only geometry and camera contract for the approved V03 proposal.
 * Standalone tool, never imported by game runtime. No extra rooms/decks. */
import * as T from '../../vendor/three/three.module.js';
const EPS=1e-7;
const valid3=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
const vec=p=>new T.Vector3(...p);
const array=v=>v.toArray();
export function profileRange(points,z){
 const out=[];
 for(let i=0;i<points.length;i++){
  const a=points[i],b=points[(i+1)%points.length];
  const az=a[1],bz=b[1];
  if(z<Math.min(az,bz)-EPS||z>Math.max(az,bz)+EPS)continue;
  if(Math.abs(az-bz)<EPS){if(Math.abs(z-az)<EPS)out.push(a[0],b[0]);}
  else out.push(a[0]+(b[0]-a[0])*(z-az)/(bz-az));
 }
 return out.length?{lo:Math.min(...out),hi:Math.max(...out)}:null;
}
/* Reconstruct a faceted neutral bulk from the approved XZ and ZY outlines.
 * Longitudinal intermediate cross-sections are a rendering interpolation,
 * not authored geology. Cardinal extrema preserve both approved silhouettes. */
export function asteroidLoft(asteroid,{rings=24,step=14}={}){
 const plan=asteroid.plan_xz,side=asteroid.side_zy.map(([z,y])=>[y,z]);
 const lo=Math.max(...[plan,side].map(p=>Math.min(...p.map(v=>v[1]))));
 const hi=Math.min(...[plan,side].map(p=>Math.max(...p.map(v=>v[1]))));
 if(!(hi>lo))throw Error('Invalid approved asteroid profiles');
 const zset=new Set([lo,hi,...plan.map(p=>p[1]),...side.map(p=>p[1])].filter(z=>z>=lo&&z<=hi));
 for(let z=lo+step;z<hi;z+=step)zset.add(z);
 const zs=[...zset].sort((a,b)=>a-b),n=Math.max(12,Math.round(rings/4)*4),pos=[],idx=[];
 for(const z of zs){
  const x=profileRange(plan,z),y=profileRange(side,z);if(!x||!y)throw Error('Unmatched station profile');
  const cx=(x.lo+x.hi)/2,cy=(y.lo+y.hi)/2,rx=(x.hi-x.lo)/2,ry=(y.hi-y.lo)/2;
  for(let j=0;j<n;j++){
   const a=j/n*Math.PI*2,c=Math.cos(a),s=Math.sin(a);
   const sx=Math.abs(c)<EPS?0:Math.sign(c)*Math.pow(Math.abs(c),.56),sy=Math.abs(s)<EPS?0:Math.sign(s)*Math.pow(Math.abs(s),.56);
   pos.push(cx+rx*sx,cy+ry*sy,z);
  }
 }
 for(let i=1;i<zs.length;i++)for(let j=0;j<n;j++){
  const a=(i-1)*n+j,b=(i-1)*n+(j+1)%n,c=i*n+j,d=i*n+(j+1)%n;
  idx.push(a,b,c,b,d,c);
 }
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setIndex(idx);
 g.computeVertexNormals();g.computeBoundingBox();g.computeBoundingSphere();
 return g;
}
export function moduleOutline(m){
 const [x,,z]=m.center,a=m.yaw*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
 return m.local_outline_uv.map(([u,v])=>[x+u*c-v*s,z+u*s+v*c]);
}
export function prismGeometry(outline,ymin,ymax,bevel=0){
 if(!Array.isArray(outline)||outline.length<3||!(Number.isFinite(ymin)&&Number.isFinite(ymax)&&ymax>ymin))throw Error('Invalid approved volume');
 const n=outline.length,polygon=outline.map(([x,z])=>new T.Vector2(x,z)),faces=T.ShapeUtils.triangulateShape(polygon,[]);
 if(!faces.length)throw Error('Invalid volume polygon');
 const cx=outline.reduce((s,p)=>s+p[0],0)/n,cz=outline.reduce((s,p)=>s+p[1],0)/n;
 const d=Math.min((ymax-ymin)/4,Math.max(0,bevel)),levels=d>EPS?[[ymin,.92],[ymin+d,1],[ymax-d,1],[ymax,.92]]:[[ymin,1],[ymax,1]];
 const pos=[],idx=[];
 for(const [y,f] of levels)for(const [x,z] of outline)pos.push(cx+(x-cx)*f,y,cz+(z-cz)*f);
 const last=(levels.length-1)*n;
 for(const [a,b,c] of faces){idx.push(a,b,c,last+c,last+b,last+a);}
 for(let k=1;k<levels.length;k++)for(let j=0;j<n;j++){
  const a=(k-1)*n+j,b=(k-1)*n+(j+1)%n,c=k*n+j,d=k*n+(j+1)%n;
  idx.push(a,c,b,b,c,d);
 }
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setIndex(idx);
 g.computeVertexNormals();g.computeBoundingBox();g.computeBoundingSphere();return g;
}
export function hullGeometry(m,bevel=2.4){
 const p=m.pick_volume;
 return prismGeometry(moduleOutline(m),p.y_min,p.y_max,bevel);
}
export function roomGeometry(room){
 return prismGeometry(room.global_corners.map(p=>[p[0],p[2]]),room.global_center[1],room.global_center[1]+room.authored_height);
}
export function reserveGeometry(reserve){
 return prismGeometry(reserve.global_xz,reserve.y_band[0],reserve.y_band[1],1);
}
export function segmentPlacement(seg){
 if(!valid3(seg.a)||!valid3(seg.b)||!Array.isArray(seg.section_outer_m))throw Error('Invalid communication segment');
 const a=vec(seg.a),b=vec(seg.b),delta=b.clone().sub(a),length=delta.length(),[w,h]=seg.section_outer_m;
 if(!(length>0&&w>0&&h>0))throw Error('Invalid volume dimensions');
 const center=a.clone().add(b).multiplyScalar(.5);
 if(seg.kind==='lift_shaft'){
  if(Math.abs(delta.x)>EPS||Math.abs(delta.z)>EPS)throw Error('Nonvertical approved shaft');
  return {center:array(center),size:[w,length,h],yaw:0,kind:seg.kind};
 }
 if(seg.kind!=='pressurized_gallery'||Math.abs(delta.y)>EPS)throw Error('Nonhorizontal approved gallery');
 center.y+=h/2;
 return {center:array(center),size:[w,h,length],yaw:Math.atan2(delta.x,delta.z),kind:seg.kind};
}
export function segmentGeometry(seg){
 const p=segmentPlacement(seg);
 const g=new T.BoxGeometry(...p.size);g.rotateY(p.yaw);g.translate(...p.center);g.computeBoundingBox();return g;
}
export function collarGeometry(end,adjacent,dims){
 const [w,h,d]=dims,dx=adjacent[0]-end[0],dz=adjacent[2]-end[2],vertical=Math.hypot(dx,dz)<EPS;
 const g=new T.BoxGeometry(...(vertical?[w,d,h]:[w,h,d]));
 if(!vertical)g.rotateY(Math.atan2(dx,dz));
 g.translate(end[0],end[1]+(vertical?0:h/2),end[2]);g.computeBoundingBox();return g;
}
export function overviewPose(bounds,aspect=1.5,fov=42){
 const target=[0,-12,-10],radius=Math.hypot(...bounds.map(v=>v/2));
 return fittedPose(target,[.8,.57,1],radius,aspect,fov,1.04);
}
function fittedPose(target,direction,radius,aspect,fov,pad=1.15){
 const v=fov*Math.PI/180,h=2*Math.atan(Math.tan(v/2)*Math.max(.35,aspect));
 const d=radius/Math.sin(Math.min(v,h)/2)*pad;
 const p=vec(direction).normalize().multiplyScalar(d).add(vec(target));
 return {target:[...target],position:array(p),distance:d};
}
// Fit the actual loft vertices instead of a loose enclosing sphere. A single
// orbit-safe distance avoids a distracting zoom pulse during auto-rotation.
export function overviewLoftPose(geometry,aspect=1.5,fov=42){
 const target=[0,-12,-10],direction=vec([.8,.57,1]).normalize(),up=new T.Vector3(0,1,0);
 const v=Math.tan(fov*Math.PI/360)*.90,h=v*Math.max(.35,aspect);
 const pos=geometry.attributes.position,points=[];
 for(let i=0;i<pos.count;i++)points.push(new T.Vector3().fromBufferAttribute(pos,i).sub(vec(target)));
 let distance=0;
 for(let i=0;i<36;i++){
  const d=direction.clone().applyAxisAngle(up,i*Math.PI/18),right=up.clone().cross(d).normalize(),vertical=d.clone().cross(right);
  for(const q of points)distance=Math.max(distance,q.dot(d)+Math.max(Math.abs(q.dot(right))/h,Math.abs(q.dot(vertical))/v));
 }
 distance*=1.012; // small margin between sampled headings
 return {target,position:array(direction.multiplyScalar(distance).add(vec(target))),distance};
}
export function modulePose(module,aspect=1.5,fov=42){
 return fittedPose(module.focus,module.cam,Math.hypot(...module.size.map(v=>v/2)),aspect,fov,1.05);
}
/* Eased direction slerp, log-distance dolly + moving target. Exact endpoints. */
export function interpolatePose(a,b,t){
 const q=Math.max(0,Math.min(1,t));
 if(q===0)return {target:[...a.target],position:[...a.position]};
 if(q===1)return {target:[...b.target],position:[...b.position]};
 const k=q*q*(3-2*q),target=vec(a.target).lerp(vec(b.target),k);
 const da=vec(a.position).sub(vec(a.target)),db=vec(b.position).sub(vec(b.target));
 const al=da.length(),bl=db.length();
 if(al<EPS||bl<EPS)throw Error('Camera coincides with station focus');
 const rot=new T.Quaternion().setFromUnitVectors(da.clone().normalize(),db.clone().normalize());
 const dir=da.normalize().applyQuaternion(new T.Quaternion().slerp(rot,k));
 return {target:array(target),position:array(target.clone().addScaledVector(dir,Math.exp(Math.log(al)*(1-k)+Math.log(bl)*k)))};
}
export function orbitPose(p,yaw,pitch){
 const d=vec(p.position).sub(vec(p.target)),r=d.length(),az=Math.atan2(d.x,d.z)+yaw;
 const el=Math.max(-1.25,Math.min(1.25,Math.asin(d.y/r)+pitch));
 const target=vec(p.target),v=new T.Vector3(Math.sin(az)*Math.cos(el),Math.sin(el),Math.cos(az)*Math.cos(el));
 return {target:array(target),position:array(v.multiplyScalar(r).add(target))};
}
export function dollyPose(p,factor,min=35,max=2500){
 const d=vec(p.position).sub(vec(p.target)),r=Math.max(min,Math.min(max,d.length()*factor));
 return {target:[...p.target],position:array(d.normalize().multiplyScalar(r).add(vec(p.target)))};
}
