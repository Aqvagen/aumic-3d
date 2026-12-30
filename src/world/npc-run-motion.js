// Presentation-only NPC locomotion. Reuse authored full-stride legs and an
// existing rifle upper-body baseline; never mutate the shared source clips.
const boneOf=name=>String(name||'').split('.')[0].toLowerCase().replace(/[^a-z0-9]/g,'').replace(/^mixamorig/,'');
const lower=name=>/^(hips|(?:left|right)(?:upleg|leg|foot|toe))/.test(boneOf(name));
const leg=name=>/^(?:left|right)(?:upleg|leg|foot)/.test(boneOf(name));
const rotation=t=>t?.name?.endsWith('.quaternion');
export function hasNpcStride(clip){
 return !!clip?.tracks?.some(t=>{
  if(!rotation(t)||!leg(t.name)||t.values.length<8)return false;
  const v=t.values;
  for(let i=4;i<v.length;i+=4){
   let dot=0;for(let j=0;j<4;j++)dot+=v[j]*v[i+j];
   if(Math.abs(dot)<.9995)return true;
  }
  return false;
 });
}
export function composeNpcRifleRun(stride,aim,THREE,name='npc_rifle_full_stride'){
 if(!hasNpcStride(stride)||!aim?.tracks?.length||!(stride.duration>0))return null;
 const baseline=new Map(aim.tracks.filter(rotation).map(t=>[boneOf(t.name),t]));
 // Reject incomplete source poses instead of creating mismatched arm chains.
 for(const bone of ['spine','leftarm','leftforearm','lefthand','rightarm','rightforearm','righthand'])
  if(!baseline.has(bone))return null;
 const tracks=stride.tracks.map(t=>{
  if(!rotation(t)||lower(t.name))return t.clone();
  const aimTrack=baseline.get(boneOf(t.name));
  if(!aimTrack)return t.clone();
  const q=Array.from(aimTrack.values.slice(0,4));
  return new THREE.QuaternionKeyframeTrack(t.name,[0,stride.duration],[...q,...q]);
 });
 return new THREE.AnimationClip(name,stride.duration,tracks);
}
// A complete stride advances roughly one character height per cycle. Use
// actual root displacement (not planned path distance), undo the separate
// battle playback multiplier, and bound animation to plausible cadence.
export function npcRunTimeScale(speed,duration,height,playbackRate=1){
 if(!Number.isFinite(speed)||!(duration>0)||!(height>0))return 1;
 const rate=speed*duration/(height*1.1*Math.max(.01,playbackRate));
 return Math.max(.05,Math.min(1.6,rate));
}

// The hero change is restricted to the measured GG rig and pulse-rifle
// attachment. Pistol, melee, another rifle family item, or another model
// retains its existing animation selection.
// Exact new GrailTech guards: source arms angled forward and rest axes
// were measured incompatible with the shared library. Use full fitted
// rest-axis conversion on these two exact paths only.
export const AEGIS_HORIZON_GUARD_CANDIDATE='./tools/qa-models/aegis-horizon-guard/aegis_horizon_rig_v1.glb';
export const AEGIS_HORIZON_GUARD_RUNTIME='./assets/models/characters/aegis_horizon/aegis_horizon_rig_v1.glb';
export function isVerifiedHorizonGuardUrl(url){
 return url===AEGIS_HORIZON_GUARD_CANDIDATE||url===AEGIS_HORIZON_GUARD_RUNTIME;
}
export const NOAH_INDUSTRIAL_V2_CANDIDATE='./tools/qa-models/noah_industrial_two_view_20261227/noah_industrial_rig_v2.glb';
export const NOAH_INDUSTRIAL_V2_RUNTIME='./assets/models/characters/noah_industrial/noah_industrial_rig_v2.glb';
export function isVerifiedIndustrialNoahV2Url(url){
 return url===NOAH_INDUSTRIAL_V2_CANDIDATE||url===NOAH_INDUSTRIAL_V2_RUNTIME;
}
// Civilian recolors share prototype1's exact old fitted skeleton; only these
// independently reviewed QA model paths are eligible, not the current hero.
export const MAREK_PROTOTYPE1_CANDIDATE='./tools/qa-models/marek-prototype1-olive/marek_rig_olive.glb';
export const EMIL_PROTOTYPE1_CANDIDATE='./tools/qa-models/emil-prototype1-slate/emil_rig_slate.glb';
export const MAREK_PROTOTYPE1_RUNTIME='./assets/models/characters/marek/marek_rig_olive.glb';
export const EMIL_PROTOTYPE1_RUNTIME='./assets/models/characters/emil/emil_rig_slate.glb';
export function isVerifiedCivilianPrototype1Url(url){
 return [MAREK_PROTOTYPE1_CANDIDATE,EMIL_PROTOTYPE1_CANDIDATE,MAREK_PROTOTYPE1_RUNTIME,EMIL_PROTOTYPE1_RUNTIME].includes(url);
}
export function isVerifiedNoahFittedRigUrl(url){
 return url==='./assets/models/characters/noah_cloud_candidate/noah_rig_v2.glb'||isVerifiedIndustrialNoahV2Url(url);
}
export function isVerifiedHeroRunRig(ctl){
 return ctl?.def?.id==='noa'&&(isVerifiedNoahFittedRigUrl(ctl.def.model?.url)||/(?:^|[/\\])GG_FULL_ANIM\.glb$/.test(ctl.def.model?.url||''));
}
export function usesVerifiedHeroRifleRun(ctl){
 if(!isVerifiedHeroRunRig(ctl))return false;
 const eq=ctl.equipment;
 if(eq)return (eq[2]==='handL'?eq[1]:eq[0])==='pulserifle';
 return /(?:^|[/\\])ares_arx7_sty003\.glb$/.test(ctl.def.weapon||'');
}
