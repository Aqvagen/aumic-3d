// Public Arrival information is read-only; the retired work order survives
// only for the existing old-save flag used by its authored quest.
export function arrivalTerminalMode(flags={}){
  return flags.f_shift_open?'legacy':'public';
}
// Registration issues the quest MaskLink. There is no separate equipment
// activation state; test-bag possession alone cannot authorize the kiosk.
export function arrivalTerminalAuthorized(flags={},inventory={}){
  return !!(flags.registered&&flags.f_arrival_mask_issued&&Number(inventory.masklink)>0);
}
export function arrivalPublicTerminal(flags={},inventory={}){
  if(!arrivalTerminalAuthorized(flags,inventory))return [];
  return [
    {id:'navigation',title:'arrival.info.tab.navigation'},
    {id:'schedule',title:'arrival.info.tab.schedule'}
  ];
}

// The public kiosk projects only the authored, public locations in this room.
// Distances are straight-line schematic measurements, never travel routes.
export function arrivalTerminalSchematic(room,flags={}){
 if(!room?.rect)return null;
 const objects=room.objects||room.props||[],pos=id=>objects.find(o=>o.id===id)?.position;
 const origin=pos('main_term');if(!origin)return null;
 const r=room.rect,point=p=>({x:100*(p.x-r.x+r.w/2)/r.w,y:100*(p.z-r.z+r.d/2)/r.d});
 const registered=!!flags.registered,medical=!!flags.f_arrival_medcheck_done,assignment=!!flags.f_arrival_assignment_done,complete=!!flags.f_arrival_onboarding_complete;
 const defs=[
 ['registration',room.arrivalQueue?.counter,registered?'done':'required'],
 ['medical',(room.npcs||[]).find(n=>n.id==='vonom'),medical?'done':registered?'available':'pending'],
 ['assignment',(room.npcs||[]).find(n=>n.id==='mira'),assignment?'done':registered?'available':'pending'],
 ['baggage',pos('arrival_baggage'),'available'],
 ['waiting',pos('arrival_wait'),'available'],
 ['corridor',pos('main_door'),complete?'available':'locked']
 ];
 const destinations=defs.filter(([,p])=>p&&Number.isFinite(p.x)&&Number.isFinite(p.z)).map(([id,p,status],i)=>({id,number:i+1,status,...point(p),distance:Math.hypot(p.x-origin.x,p.z-origin.z)}));
 const walls=objects.filter(o=>o.type==='wall'&&o.position&&Number.isFinite(o.w)).map(o=>{
  const p=o.position,a=o.rotation||0,dx=Math.cos(a)*o.w/2,dz=Math.sin(a)*o.w/2;
  return {from:point({x:p.x-dx,z:p.z-dz}),to:point({x:p.x+dx,z:p.z+dz})};
 });
 return {origin:point(origin),walls,destinations,aspect:r.w/r.d,registered,medical,assignment,complete};
}
