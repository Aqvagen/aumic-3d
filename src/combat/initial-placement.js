// Resolve shared or illegal starting cells before initiative and occupancy are built.
// Reserve every unique authored cell first, so resolving one overlap cannot
// displace an actor whose original cell was already distinct.
export function separateInitialBattleCells(grid,units,rect) {
  const moved=[],unresolved=[];
  if(!grid)return {moved,unresolved};
  const {w,h,cell,x0,z0,blocked}=grid;
  const positionOf=index=>({x:x0+(index%w+.5)*cell,z:z0+(Math.floor(index/w)+.5)*cell});
  const indexOf=u=>{
    const i=Math.max(0,Math.min(w-1,Math.floor((u.x-x0)/cell)));
    const j=Math.max(0,Math.min(h-1,Math.floor((u.z-z0)/cell)));
    return j*w+i;
  };
  const legal=index=>{
    if(index<0||index>=w*h||blocked[index])return false;
    const p=positionOf(index);
    // The nav grid uses ceil for partial border cells; do not put a newly
    // relocated actor beyond the actual room rectangle.
    return p.x<=x0+rect.w+1e-6&&p.z<=z0+rect.d+1e-6;
  };
  const groups=new Map();
  for(const u of units){
    if(u.dead||u.kind==='decoy')continue;
    const index=indexOf(u);
    if(!groups.has(index))groups.set(index,[]);
    groups.get(index).push(u);
  }
  const pending=[];
  const reserved=new Set(groups.keys());
  for(const [index,group] of groups){
    if(group.length<2&&legal(index))continue;
    // The earliest actor stays if the shared cell is legal. If the shared
    // cell itself is blocked, every actor (including a lone actor) needs a legal start.
    for(const u of group.slice(legal(index)?1:0))pending.push({u,index});
  }
  if(!pending.length)return {moved,unresolved};

  function nearest(origin){
    const visited=new Uint8Array(w*h),queue=[origin];
    visited[origin]=1;
    const oi=origin%w,oj=Math.floor(origin/w);
    // Search the same walkable component. An occupied cell can be traversed
    // conceptually when choosing the starting formation, never selected as
    // the destination. Walls/colliders cannot be crossed.
    for(let head=0;head<queue.length;){
      const limit=queue.length;
      let best=-1,bestD=Infinity;
      for(;head<limit;head++){
        const index=queue[head],i=index%w,j=Math.floor(index/w);
        if(index!==origin&&!reserved.has(index)&&legal(index)){
          const d=(i-oi)**2+(j-oj)**2;
          if(d<bestD){best=index;bestD=d;}
        }
        for(const [di,dj] of [[0,-1],[-1,0],[1,0],[0,1]]){
          const x=i+di,z=j+dj;
          if(x<0||z<0||x>=w||z>=h)continue;
          const n=z*w+x;
          if(visited[n]||!legal(n))continue;
          visited[n]=1;queue.push(n);
        }
      }
      if(best>=0)return best;
    }
    return -1;
  }

  for(const {u,index} of pending){
    const target=nearest(index);
    if(target<0){
      // There is mathematically no legal start in this component. Preserve
      // the unit rather than delete it or teleport across a wall.
      unresolved.push(u.id);
      continue;
    }
    const p=positionOf(target);
    u.x=p.x;u.z=p.z;
    reserved.add(target);
    moved.push(u.id);
  }
  return {moved,unresolved};
}

// The engine binds actor roots before enabling combat controls. Only corrected
// overlaps snap here; all distinct actors retain their normal entry animation.
export function applyInitialBattleCell(node,unit,relocated){
  if(!node?.position||!relocated.has(unit.id))return false;
  node.position.x=unit.x;
  node.position.z=unit.z;
  return true;
}
