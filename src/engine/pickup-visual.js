// Ordinary floor-pickup visual only. State commits independently through Core.
// Current approved clip left fingertip is closest to floor from 1.50–1.80s
// of 3.85s (joint-only sample on Noah Industrial V2); never claim contact
// unless the actual world-space fingertip is within the proxy's extent.
export const PICKUP_CONTACT = Object.freeze({start:1.50/3.85,end:1.80/3.85,reach:.24});
export function pickupVisualDecision(record, current){
 if(!record||!current||record.room!==current.room||record.actor!==current.actor||
    record.token!==current.token||current.motion!=='floorPickup'||
    !Number.isFinite(current.progress)||current.progress<0||current.progress>1)return 'remove';
 if(record.held)return 'hand';
 if(current.progress>=PICKUP_CONTACT.start&&current.progress<=PICKUP_CONTACT.end&&
    Number.isFinite(current.distance)&&current.distance<=PICKUP_CONTACT.reach)return 'handoff';
 return 'floor';
}
