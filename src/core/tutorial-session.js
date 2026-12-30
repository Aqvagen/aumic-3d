import {makeTutorialState,unlockTutorial,resolveTutorial,tutorialLibrary} from './tutorials.js';

// Profile history is local and independent from quests and saved games.
// v1 "seen" meant merely displayed; migrate it to shown, not completion.
const KEY='aumic.tutorials.v1';
export function createTutorialSession(storage){
  let profile;
  try{profile=JSON.parse(storage?.getItem(KEY));}catch{}
  const legacy=makeTutorialState(profile?.topics);
  let state=profile?.schema===2?legacy:makeTutorialState({available:[...legacy.available,...legacy.seen],dismissed:legacy.dismissed});
  let shown=new Set(profile?.schema===2&&Array.isArray(profile.shown)?profile.shown.filter(id=>state.available.includes(id)||state.seen.includes(id)||state.dismissed.includes(id)):legacy.seen);
  let enabled=profile?.enabled!==false,active=false,enrolled=profile?.enrolled===true,demoMode=false;
  let current=null,context=null,elapsed=0;
  function persist(){
    try{storage?.setItem(KEY,JSON.stringify({schema:2,topics:state,shown:[...shown],enabled,enrolled}));}catch{}
  }
  function known(id){return state.seen.includes(id)||state.dismissed.includes(id);}
  function offered(id){return known(id)||shown.has(id);}
  function complete(id,skip=false){
    if(!active||!enabled||!id||known(id))return;
    state=resolveTutorial(unlockTutorial(state,id),id,{skip});
    if(current===id)current=null;
    persist();
  }
  function clearCurrent(){current=null;elapsed=0;}
  return {
    get current(){return current;},
    get enabled(){return enabled;},
    get active(){return active;},
    library:()=>tutorialLibrary(state).map(row=>row.status==='available'&&shown.has(row.id)?{...row,status:'shown'}:row),
    start({demo=false,fresh=false,suspended=false}={}){
      context=null;clearCurrent();demoMode=demo;
      if(fresh&&!demoMode){enrolled=true;persist();}
      active=!demoMode&&!suspended&&enrolled;
    },
    setEnabled(value){
      if(demoMode)return;
      enabled=!!value;enrolled=active=true;
      clearCurrent();context=null;persist();
    },
    known,offered,complete,
    skip(){complete(current,true);},
    hide(){clearCurrent();context=null;},
    reset(){
      if(demoMode)return false;
      state=makeTutorialState();shown.clear();context=null;clearCurrent();
      active=enrolled=enabled=true;persist();return true;
    },
    replay(id){
      if(demoMode||!tutorialLibrary(state).some(row=>row.id===id))return false;
      state=makeTutorialState({available:[...state.available,id],seen:state.seen.filter(x=>x!==id),dismissed:state.dismissed.filter(x=>x!==id)});
      shown.delete(id);enabled=active=enrolled=true;context=null;clearCurrent();persist();return true;
    },
    // Changing context or reaching the reading time hides, never completes.
    visit(key,id,dt=0){
      if(!active)return null;
      if(context!==key){
        if(current!==id)clearCurrent();context=key;
        if(id&&!known(id)){
          state=unlockTutorial(state,id);
          if(enabled&&!shown.has(id)&&state.available.includes(id)){
            current=id;shown.add(id);
          }
          persist();
        }
      }
      if(current&&(elapsed+=Math.max(0,Number(dt)||0))>=9)clearCurrent();
      return current;
    },
  };
}

export function dialogueLesson(view,visible,registered){
  if(!view||view.view||view.pendingCheck||!visible?.length)return null;
  if(!registered&&view.id==='cross.registration.verify')return 'registration';
  if(visible.some(c=>c.check))return 'skill_check';
  return 'dialogue';
}

export function panelLesson(panel,tab){
  if(panel==='inv')return ({gear:'inventory',grow:'growth',classes:'class_choice',talents:'talents',drone:'drones'})[tab]||null;
  return ({journal:'journal',term:'terminal',loot:'loot',baggage:'storage',merchant:'trade',map:'station_map'})[panel]||null;
}

export function combatLesson(view,{forecast,cell,ending}={}){
  if(!view?.canAct||view.idle||view.busy||view.arrivalDeploying)return null;
  if(ending)return 'combat_wait_end';
  if(forecast==='hit')return 'combat_hit';
  if(forecast==='cover'||cell==='cover')return 'combat_cover';
  if(cell==='move')return 'combat_move';
  return 'combat_ap';
}


// Pure UI observation, not an action generator. Only accepted visible state
// transitions count; hover or selection cancellation alone cannot complete a forecast.
export function battleTutorialProgress(previous,context){
  const view=context?.view,ids=[];
  if(!view?.slotOwner)return {next:null,completed:ids};
  const selected=view.slots?.find(slot=>slot.selected);
  const same=previous?.owner===view.slotOwner&&previous.round===view.round;
  const token=selected?String(selected.id??selected.kind??'selected'):null;
  const sawHit=!!(token&&(context.forecast==='hit'||(same&&previous.selected===token&&previous.sawHit)));
  const sawCover=context.cell==='cover'||context.forecast==='cover'||context.cover===true||!!(token&&same&&previous.selected===token&&previous.sawCover);
  const spent=same&&Number.isFinite(view.apLeft)&&view.apLeft<previous.ap;
  const moved=same&&!previous.moved&&view.movedThisTurn;
  const acceptedSelection=!!(same&&previous.selected&&(!token||token===previous.selected)&&!moved&&(spent||previous.acceptedSelection));
  if(same){
    if(token&&token!==previous.selected)ids.push('combat_action');
    if(moved){ids.push('combat_move');if(previous.sawCover)ids.push('combat_cover');}
    if(spent)ids.push('combat_ap');
    if(acceptedSelection&&!token){ids.push('combat_action');if(previous.sawHit)ids.push('combat_hit');if(previous.sawCover)ids.push('combat_cover');}
  }else if(view.canAct&&token)ids.push('combat_action');
  return {next:{owner:view.slotOwner,round:view.round,ap:view.apLeft,moved:!!view.movedThisTurn,selected:token,sawHit,sawCover,acceptedSelection:!!(token&&acceptedSelection)},completed:[...new Set(ids)]};
}
