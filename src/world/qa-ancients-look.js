// Explicit local, isolated visual test only. Never a campaign NPC or gear entry.
export const QA_ANCIENTS_LOOK = 'qa-ancients';
export const QA_ANCIENTS_MODEL_URL = './assets/models/characters/ancients/ancients_viridian_rig_v3.glb';
export const QA_SHARED_CLIPS = './assets/models/GG_CLIPS_ONLY.glb';
export function qaAncientsLookId({search,hostname,dev,demo,demoRoom,characterId}={}) {
  const query = new URLSearchParams(search || '');
  const local = ['localhost','127.0.0.1','[::1]','::1'].includes(hostname);
  return local && dev === true && demo === true && demoRoom === 'loc_main' &&
    characterId === 'noa' && query.get('dev') === '1' && query.get('demo') === '1' &&
    query.get('room') === 'loc_main' && query.get('qaLook') === 'ancients'
    ? QA_ANCIENTS_LOOK : null;
}
export function qaAncientsDefinition(base,lookId) {
  if (lookId !== QA_ANCIENTS_LOOK || base?.id !== 'noa') return null;
  // Reuse Noah's existing shared animation mapping, identity and gameplay.
  // Only the model URL changes; no public NPC, gear, save or route is added.
  return {...base,model:{url:QA_ANCIENTS_MODEL_URL,height:1.8},
    clipLibrary:QA_SHARED_CLIPS,peacefulAnimations:true};
}
const fittedFreePoses = new Set(['idle','walk','run','talkStand','talkFemale']);
export function qaAncientsKeepsLocalPose(modelUrl,name) {
  return modelUrl===QA_ANCIENTS_MODEL_URL && fittedFreePoses.has(name);
}
