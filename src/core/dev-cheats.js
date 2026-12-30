import {State,Items,Progress,Save,host} from '../core.js';

export const DEV_GRANT_MAX=1000000;
// This is a local developer convenience, not a multiplayer authority.
export function devCheatsEnabled(href=globalThis.location?.href){
  let u;
  try{u=new URL(href);}catch{return false;}
  return ['http:','https:'].includes(u.protocol)&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)&&
    !u.username&&!u.password&&u.searchParams.getAll('dev').length===1&&u.searchParams.get('dev')==='1'&&!u.searchParams.has('coop');
}
export function devGrantAmount(raw){
  if(typeof raw==='string'&&!/^[0-9]+$/.test(raw.trim()))return null;
  if(typeof raw!=='string'&&typeof raw!=='number')return null;
  const value=Number(raw);
  return Number.isSafeInteger(value)&&value>0&&value<=DEV_GRANT_MAX?value:null;
}
export function canDevGrant(isBattle){
  return devCheatsEnabled()&&host()?.mode==='local'&&!!State.started&&!State.dialogue&&typeof isBattle==='function'&&isBattle()===false&&
    !!Items.member(Items.activeMemberId())&&Items.member(Items.activeMemberId()).hp>0;
}
export function devGrant(kind,raw,isBattle){
  if(!canDevGrant(isBattle))return {ok:false,reason:'disabled'};
  const amount=devGrantAmount(raw);
  if(amount===null||!['credits','xp'].includes(kind))return {ok:false,reason:'invalid'};
  const id=Items.activeMemberId(),p=Items.member(id);
  if(kind==='credits'){
    if(!Number.isSafeInteger(State.player.credits)||State.player.credits<0||!Number.isSafeInteger(State.player.credits+amount))return {ok:false,reason:'invalid'};
    Progress.credits(amount);
  }else{
    if(!Number.isSafeInteger(p.level)||p.level<1||!Number.isSafeInteger(p.xp)||p.xp<0||!Number.isSafeInteger(p.xp+amount))return {ok:false,reason:'invalid'};
    Progress.xp(amount,id);
  }
  // No explicit save here: normal future gameplay save/autosave persists changes;
  // isolated demo Save continues refusing campaign writes.
  return {ok:true,kind,amount,id,demo:Save.isDemo(),credits:State.player.credits,level:p.level,xp:p.xp};
}
