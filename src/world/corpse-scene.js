import {corpseTag} from '../core/corpse-loot.js';
// The root is the actual defeated actor/model, never a spawned loot proxy.
export function markCorpseNode(node,r){
 const d=node.userData;
 Object.assign(d,{tag:corpseTag(r.id),corpseId:r.id,corpseRoom:r.room,corpseName:r.name,interactive:true,isEnemy:false,npcBattleDead:true,npcMoving:false,npcMoveSpeed:0});
 delete d.npcId;delete d.dialogue;delete d.enemy;
 return d.tag;
}
export function settleCorpseNode(node,r,THREE,liveDeath=null){
 if(!node||!r)return false;
 markCorpseNode(node,r);
 const d=node.userData,actor=d.enemyActor||d.npcBattleActor,model=d.enemyModel||d.corpseAnimation;
 let real=false,stub=false;
 node.traverse(o=>{if(o.name==='enemy-stub')stub=true;if(o.isMesh&&o.name!=='enemy-stub')real=true});
 if(!real||stub||actor?.ready===false||actor?.kind==='humanoid'){node.visible=false;return false;}
 const ground=Number.isFinite(r.groundY)?r.groundY:0;
 node.position.set(r.x,ground,r.z);node.rotation.set(0,r.facing,0);
 let posed=false;
 if(actor?.act){
  actor.setPlaybackRate?.(1);if(actor.contact)actor.contact.visible=false;
  let n=liveDeath?.total>0?Math.max(0,liveDeath.left||0):actor.act(r.deathClip||'death',{hold:true});
  if(!(n>0)&&!liveDeath&&r.deathClip!=='death')n=actor.act('death',{hold:true});
  // A held live clip that already finished is the real pose, not a second play.
  posed=!!(liveDeath?.total>0||n>0);
  if(n>0)actor.update?.(n+.1,{anim:1,speed:0});
 }else if(model?.mixer){
  const a=model.actions?.[r.deathClip]||model.actions?.death;
  if(a&&a!==model.idle){
   model.current?.stop();model.hold=true;model.current=a;
   a.reset().setLoop(THREE.LoopOnce,1);a.clampWhenFinished=true;a.play();
   model.mixer.timeScale=1;model.mixer.update(a.getClip().duration+.01);posed=true;
  }
  model.mixer.timeScale=0;
 }
 // Actual static mesh without a death clip: visibly grounded wreck/body, never
 // a fabricated asset. Stationary emplacement remains bolted in place.
 if(!posed&&!r.stationary)node.rotation.z=Math.PI/2;
 node.updateMatrixWorld(true);
 const box=new THREE.Box3();
 const skinned=[];
 node.traverse(o=>{if(o.isSkinnedMesh)skinned.push(o)});
 if(skinned.length)for(const o of skinned){o.computeBoundingBox?.();if(o.boundingBox)box.union(o.boundingBox.clone().applyMatrix4(o.matrixWorld));}
 else node.traverse(o=>{
  if(!o.isMesh||o.visible===false||o===actor?.contact||o.userData?.noPick)return;
  o.geometry?.computeBoundingBox?.();if(o.geometry?.boundingBox)box.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld));
 });
 if(Number.isFinite(box.min.y))node.position.y+=ground-box.min.y;
 node.updateMatrixWorld(true);node.visible=true;return true;
}
