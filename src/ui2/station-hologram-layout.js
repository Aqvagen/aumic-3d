// Pure screen-space leader/callout placement. Never overlaps an active volume
// or another label; sidebar remains a reliable path if viewport is too small.
const overlaps=(a,b,gap=0)=>a.x<b.x+b.w+gap&&a.x+a.w+gap>b.x&&a.y<b.y+b.h+gap&&a.y+a.h+gap>b.y;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
export function projectedRect(vertices,camera,w,h){
 let x=Infinity,y=Infinity,r=-Infinity,b=-Infinity;
 for(const vertex of vertices){
  const p=vertex.clone().project(camera);
  if(p.z<-1||p.z>1||!Number.isFinite(p.x)||!Number.isFinite(p.y))continue;
  const px=(p.x+1)*w/2,py=(1-p.y)*h/2;
  x=Math.min(x,px);y=Math.min(y,py);r=Math.max(r,px);b=Math.max(b,py);
 }
 return Number.isFinite(x)?{x,y,w:r-x,h:b-y}:null;
}
export function placeCallouts(items,obstacles,width,height){
 const placed=[],margin=9,gap=8;
 for(const item of items){
  const {id,anchor:[x,y],w,h,box}=item;
  if(!box||w+margin*2>width||h+margin*2>height)continue;
  const candidates=[];
  const push=(bx,by)=>{const c={x:clamp(bx,margin,width-w-margin),y:clamp(by,margin,height-h-margin),w,h};
   if(obstacles.some(o=>overlaps(c,o,5))||placed.some(p=>overlaps(c,p,5)))return;
   const edge=[clamp(x,c.x,c.x+w),clamp(y,c.y,c.y+h)];
   candidates.push({...c,edge,score:Math.hypot(edge[0]-x,edge[1]-y)});
  };
  for(const d of [0,-32,32,-64,64,-96,96,-128,128]){
   push(box.x-w-gap,y-h/2+d);push(box.x+box.w+gap,y-h/2+d);
   push(x-w/2+d,box.y-h-gap);push(x-w/2+d,box.y+box.h+gap);
  }
  const best=candidates.sort((a,b)=>a.score-b.score)[0];
  if(best)placed.push({...best,id,anchor:[x,y]});
 }
 return placed;
}
