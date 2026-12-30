import {t} from '../i18n.js';
import {arrivalTerminalAuthorized} from '../core/arrival-terminal.js';
import {createTutorialSession,dialogueLesson,panelLesson,combatLesson,battleTutorialProgress} from '../core/tutorial-session.js';

function element(tag,key){
  const node=document.createElement(tag);
  if(key)node.textContent=t(key);
  if(tag==='button')node.type='button';
  return node;
}

export function mountTutorial(host,touch){
  let storage;
  try{storage=window.localStorage;}catch{}
  const session=createTutorialSession(storage);
  const card=element('aside'),title=element('strong'),body=element('p');
  const skip=element('button','tutorial.skip'),disable=element('button','tutorial.disable');
  card.className='r7-lesson';
  card.setAttribute('aria-live','polite');
  card.hidden=true;
  card.append(title,body,skip,disable);
  host.append(card);
  const copy=id=>t('tutorial.'+id+(touch()&&['camera','interact'].includes(id)?'.touch':'.body'));
  let shown=null,choices=[],afterIntro=false,issued=false,level=0,levelPending=false;
  let previous=null,travel=0,detail=null,lastPanel=null,maskPending=false,arrival=false,member=null,turn=null;
  function render(id,layer){
    if(id===shown){if(id)card.dataset.layer=layer;return;}
    shown=id;
    if(card.style)card.style.left=card.style.top='';
    card.hidden=!id;
    if(!id)return;
    card.dataset.layer=layer;
    card.dataset.lesson=id;
    title.textContent=t('tutorial.'+id+'.title');
    body.textContent=copy(id);
  }
  skip.onclick=()=>{session.skip();render(null);};
  disable.onclick=()=>{session.setEnabled(false);render(null);};
  card.addEventListener('keydown',e=>{
    if(e.key===' '||e.key==='Enter')e.stopPropagation();
  });

  function start(state,{restore=false,fresh=false,demo=false}={}){
    session.start({fresh,demo,suspended:!restore&&!fresh});
    render(null);
    lastPanel=detail=previous=turn=null;travel=0;
    member=state.player.partyGroups?.activeMember;
    choices=[];
    issued=arrivalTerminalAuthorized(state.flags,state.inv);
    level=state.player.level;
    levelPending=maskPending=false;
    afterIntro=restore;
    arrival=fresh||(restore&&state.player.location==='loc_main');
  }
  function complete(id){
    if(session.active&&id)session.complete(id);
    if(shown===id)render(null);
  }
  function tick(dt,state,ctx,ui){
    if(!session.active)return;
    const {panel,tab,dialogue,battle,hidden,party}=ui;
    card.dataset.arrival=String(state.player.location==='loc_main');
    const mask=arrivalTerminalAuthorized(state.flags,state.inv);
    if(!issued&&mask)maskPending=true;
    issued=mask;
    const activeMember=state.player.partyGroups?.activeMember;
    if(activeMember!==member){
      if(member&&activeMember)complete('party');
      member=activeMember;
      previous=null;
    }else if(state.player.level>level)levelPending=true;
    level=state.player.level;
    if(hidden){session.hide();render(null);return;}
    if(lastPanel!==panel){detail=null;lastPanel=panel;}
    const visit=(key,id,layer)=>render(session.visit(key,id,dt),layer);
    if(panel){
      if(['term','loot','baggage','merchant'].includes(panel))complete('interact');
      // Opening a terminal is not the same as selecting its actual navigation/schedule.
      if(panel==='inv'&&tab!=='gear')detail=null;
      // View-only progression tabs never consume the actual upgrade lesson.
      const candidate=detail||panelLesson(panel,tab);
      const id=ui.unavailable||ui.tutorialAvailability?.[candidate]===false?null:candidate;
      return visit(panel+'/'+id,id,'panel');
    }
    if(dialogue){
      if(dialogue.speaker!=='system'&&!dialogue.view)complete('interact');
      const id=dialogueLesson(dialogue,choices,!!state.flags.registered);
      return visit('talk/'+dialogue.id+'/'+id,id,'dialogue');
    }
    if(battle){
      if(battle.view){
        const progress=battleTutorialProgress(turn,battle);turn=progress.next;
        for(const completed of progress.completed)complete(completed);
      }else turn=null;
      let id=combatLesson(battle.view,battle);
      if(id==='combat_ap'&&session.offered('combat_ap')&&session.current!=='combat_ap'){
        id=battle.view?.slots?.length&&!session.offered('combat_action')?'combat_action':null;
      }
      return visit('battle/'+id,id,'battle');
    }
    turn=null;
    if(!afterIntro)return render(null);
    const pos=ctx.player?.root?.position;
    if(arrival&&state.player.location!=='loc_main')arrival=false;
    if(arrival&&pos){
      if(previous&&ctx.speed>0){travel+=Math.hypot(previous.x-pos.x,previous.z-pos.z);if(travel>=.5)complete('movement');}
      previous={x:pos.x,z:pos.z};
    }
    let id=null;
    // Keep a visible world lesson until dismissal/action/timeout; a displayed
    // but unfinished topic never blocks the next relevant contextual cue.
    if(session.current&&((['movement','camera','masklink','journal'].includes(session.current)&&arrival)||(session.current==='interact'&&ctx.nearest)||(session.current==='party'&&party)||session.current==='level_up'))id=session.current;
    else if((maskPending||issued)&&arrival&&!session.offered('masklink'))id='masklink';
    else if(levelPending&&!session.offered('level_up'))id='level_up';
    else if(arrival&&!session.offered('movement'))id='movement';
    else if(ctx.nearest&&!session.offered('interact'))id='interact';
    else if(arrival&&!session.offered('camera'))id='camera';
    else if(arrival&&state.flags.registered&&Object.keys(state.quests||{}).length&&!session.offered('journal'))id='journal';
    else if(party&&!session.offered('party'))id='party';
    visit('world/'+id,id,'world');
  }
  function help(container,back){
    container.replaceChildren();
    const toggle=element('button'),close=element('button','tutorial.back'),reset=element('button','tutorial.reset');
    const refresh=()=>{toggle.textContent=t(session.enabled&&session.active?'tutorial.disable':'tutorial.enable');};
    refresh();
    toggle.onclick=()=>{session.setEnabled(!(session.enabled&&session.active));refresh();};
    close.onclick=back;
    reset.onclick=()=>{session.reset();help(container,back);};
    container.append(close,toggle,reset);
    const topics=session.library();
    if(!topics.length)container.append(element('p','tutorial.empty'));
    for(const {id} of topics){
      const row=element('details');
      const status=element('small','tutorial.status.'+session.library().find(x=>x.id===id).status);
      const text=element('p');text.textContent=copy(id);
      const replay=element('button','tutorial.replay');
      replay.onclick=()=>{session.replay(id);help(container,back);};
      row.append(element('summary','tutorial.'+id+'.title'),status,text,replay);
      container.append(row);
    }
    close.focus();
  }
  return {start,tick,help,complete,get active(){return session.active;},
    visibleChoices(list){choices=list;},
    choice({check=false,registration=false}={}){complete('dialogue');if(check)complete('skill_check');if(registration)complete('registration');},
    terminalSelection(id){complete('terminal');if(['navigation','schedule'].includes(id)&&issued){complete('masklink');maskPending=false;}},
    action(id){complete(id);if(id==='growth'){complete('level_up');levelPending=false;}},
    dialogueEnd(id){if(id==='act1.task'||id==='act1.intro')afterIntro=true;},
    selected(panel,id,next){complete(id);lastPanel=panel;detail=next;},
    hide(){render(null);}
  };
}
