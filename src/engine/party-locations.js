import {movingMembers,relocateGroup,setMemberPose} from '../core/party-groups.js';

// The scene contains one room only; members in other rooms have no local
// position to sample. Preserve their last recorded real position verbatim.
export function capturePartyRoom(state,roomId,actors) {
  if(!state||!roomId)return state;
  let next=state;
  for(const a of actors||[]){
    const old=next.participants[a.id];
    if(old?.roomId!==roomId||![a.x,a.z,a.facing].every(Number.isFinite))continue;
    if(old.x===a.x&&old.z===a.z&&old.facing===a.facing)continue;
    next=setMemberPose(next,a.id,{roomId,x:a.x,z:a.z,facing:a.facing});
  }
  return next;
}
export function partyRoomMembers(state,roomId,roster=[]) {
  return state?roster.filter(id=>state.participants[id]?.roomId===roomId):roster.slice();
}
export function partyFollowers(state,active,roster=[]) {
  return state?movingMembers(state,active).filter(id=>id!==active):roster.filter(id=>id!==active);
}
export function arrivePartyGroup(state,roomId,pose,{restore=false}={}) {
  if(!state)return state;
  const active=state.activeMember;
  if(!state.participants[active])return state;
  if(restore&&state.participants[active].roomId===roomId)
    return setMemberPose(state,active,{roomId,...pose});
  const placements=Object.fromEntries(movingMembers(state,active).map(id=>[id,pose]));
  return relocateGroup(state,active,roomId,placements);
}
export function battleRoomMembers(state,roomId,roster,rect,actors) {
  const present=partyRoomMembers(state,roomId,roster), byId=new Map((actors||[]).map(a=>[a.id,a]));
  if(!state||!rect)return present;
  return present.filter(id=>{
    const a=byId.get(id);return a&&Math.abs(a.x-rect.x)<=rect.w/2&&Math.abs(a.z-rect.z)<=rect.d/2;
  });
}
