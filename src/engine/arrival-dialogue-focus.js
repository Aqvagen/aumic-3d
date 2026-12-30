// Actual authored dialogue node, not the object which opened the dialogue.
const ARRIVAL_FRAMED_SPEAKERS=new Set(['cross','mira','vonom','guard','arrival_patrol_b','emil_sato','arrival_queue_marek']);
export const isArrivalFramedSpeaker=(speaker,location)=>location==='loc_main'&&ARRIVAL_FRAMED_SPEAKERS.has(speaker);
export function arrivalDialogueSpeaker(dialogue,dialogues,interactives,location,{cameraMedbay=false}={}){
 const medbay=cameraMedbay&&location==='loc_medbay';
 if((location!=='loc_main'&&!medbay)||!dialogue)return null;
 const speaker=dialogues?.[dialogue.id]?.speaker;
 if(!speaker||speaker==='system'||(medbay&&speaker!=='vonom'))return null;
 const actor=interactives?.[speaker];
 if(!actor||actor.visible===false||!actor.position||!Number.isFinite(actor.position.x)||!Number.isFinite(actor.position.z))return null;
 return {speaker,actor,framed:medbay||isArrivalFramedSpeaker(speaker,location)};
}

// Conversation animation follows the speaker, and only a standing queue speaker
// temporarily turns toward the player. Restore its exact authored yaw on release.
export function createDialogueActorBinding(playerRoot){
 let active=null,originalYaw=null;
 function clear(){
  if(active){
   active.userData.npcConversation=false;
   delete active.userData.npcDialogueLine;
   if(originalYaw!==null&&active.rotation)active.rotation.y=originalYaw;
  }
  active=null;originalYaw=null;
 }
 function bind(actor,facePlayer=false,line=null){
  if(actor===active&&active&&actor.visible!==false){active.userData.npcDialogueLine=line;return;}
  clear();
  if(!actor?.userData||actor.visible===false)return;
  active=actor;
  // A staged rig turns through its visual root, neck and chest. Rotating the
  // interaction capsule here would snap the whole body twice, on entry and exit.
  const staged=actor.userData.npcRoutine&&actor.userData.npcBattleActor;
  if(facePlayer&&!staged&&!actor.userData.npcSeatedWork&&!actor.userData.npcSeatPlacement&&actor.rotation&&Number.isFinite(actor.rotation.y)){
   const p=playerRoot()?.position,a=actor.position,dx=p?.x-a?.x,dz=p?.z-a?.z;
   if(Number.isFinite(dx)&&Number.isFinite(dz)&&Math.hypot(dx,dz)>.05){originalYaw=actor.rotation.y;actor.rotation.y=Math.atan2(dx,dz);}
  }
  actor.userData.npcDialogueLine=line;
  actor.userData.npcConversation=true;actor.userData.playPeaceful?.('conversation');
 }
 // Follow the visible speaker even when its interaction capsule is in the aisle.
 // Only the heading is changed. The caller retains control of position and input.
 function faceSpeaker(dt){
  if(!active||active.visible===false||!(dt>0))return;
  const root=playerRoot(),p=root?.position;
  const a=active.userData.npcSeatPlacement||active.userData.npcSeatedWork||active.position;
  const dx=a?.x-p?.x,dz=a?.z-p?.z,y=root?.rotation?.y;
  if(!Number.isFinite(y)||!(Math.hypot(dx,dz)>.05))return;
  const delta=Math.atan2(dx,dz)-y;
  const turn=Math.atan2(Math.sin(delta),Math.cos(delta)),step=Math.min(.1,dt)*6;
  return root.rotation.y=y+Math.max(-step,Math.min(step,turn));
 }
 return {bind,clear,faceSpeaker};
}
