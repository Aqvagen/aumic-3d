import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// Exercise the actual browser-controller function against documented facade shapes.
// No game/browser load: the test itself simulates the runner's click outcomes.
const source = readFileSync(new URL('../tools/qa-demo-ares-fight-controller.js',import.meta.url),'utf8')
  .replace("await import('/src/core.js')", '__deps.core')
  .replace("await import('/src/i18n.js')", '__deps.i18n')
  .replace("await import('/vendor/three/three.module.js')", '__deps.THREE');

function makeFixture(room='loc_arena_ares',deadline=110000,allowFloor=false){
  const coord=room==='loc_arena_ares'?{x:80.5,z:9}:{x:82.5,z:28};
  const approach=room==='loc_arena_ares'?{x:89.5,z:9.5}:{x:91.5,z:28};
  class Vector3 {
    constructor(x,y,z){this.x=x;this.y=y;this.z=z;}
    clone(){return new Vector3(this.x,this.y,this.z);}
    project(){this.x=(this.x-coord.x)/18; this.y=(this.z-coord.z)/20;this.z=0;return this;}
  }
  let now=0,active=false,selected=null,status='ongoing',currentId='noa',ap=6,targetHp=36,visibleEnd=false,foeDistance=2,noaHp=36,round=1,probeTarget='foe';
  const hero={name:'hero',parent:{},userData:{ctl:{def:{id:'noa'}}},position:new Vector3(coord.x,0,coord.z)};
  const canvas={};
  const bounds={left:200,top:400,width:40,height:40};
  const suppression={disabled:false,dataset:{orderKey:'ability:assault_suppress',kind:'ability'},getAttribute:k=>k==='aria-label'?'localized suppression, 3 AP':null,getBoundingClientRect:()=>bounds};
  const makeSlot=(kind,key,label)=>({disabled:false,dataset:{kind,orderKey:key},getAttribute:k=>k==='aria-label'?label:null,getBoundingClientRect:()=>bounds});
  const attack=makeSlot('attack','attack:handR','Attack (9 m), 2 AP');
  const heal=makeSlot('ability','ability:medic_heal','Heal, 2 AP');
  const medkit=makeSlot('ability','ability:medkit','Medkit, 2 AP');
  let slots=[suppression],nav=[];
  const endButton={hidden:false,disabled:false,textContent:'Continue',getAttribute:()=>null,getClientRects:()=>[bounds],getBoundingClientRect:()=>bounds};
  const endScreen={get hidden(){return !visibleEnd;},textContent:'Actual result',getAttribute:()=>null,getClientRects:()=>visibleEnd?[bounds]:[],querySelectorAll:()=>[endButton]};
  const root={querySelector:sel=>sel==='.b2d-result'?endScreen:sel==='.b2d-end'?endButton:null,querySelectorAll:sel=>sel==='button[data-slot]'?slots:sel==='.b2d-rows__btn'?nav:[]};
  const grid={x0:coord.x-3,z0:coord.z-4,cell:1,w:20,h:14};
  const units=()=>[{id:'noa',side:'party',hp:noaHp,x:approach.x,z:approach.z},{id:'test_mate',side:'party',hp:34,x:approach.x-1,z:approach.z},{id:'foe',side:'hostiles',hp:targetHp,x:approach.x+foeDistance,z:approach.z}];
  const B={
    get active(){return active;},
    get state(){return active?{status,result:status==='victory'||status==='defeat'?status:null,round,current:currentId,selected,busy:false}:null;},
    probeGrid(){if(!active)return {battle:false};const cur=units().find(u=>u.id===currentId);return {me:{id:cur.id,x:cur.x,z:cur.z,ap},units:units(),grid};},
    probe(x,y){
      if(!allowFloor||selected)return {battle:active,unit:{id:probeTarget},cell:{i:12,j:4}};
      const wx=coord.x+(x/480-1)*18,wz=coord.z+(1-y/320)*20;
      return {battle:active,unit:null,cell:{i:Math.floor((wx-grid.x0)/grid.cell),j:Math.floor((wz-grid.z0)/grid.cell)}};
    },
    probeBlocked(){return {cells:[]};}
  };
  const enemies=Array.from({length:4},(_,i)=>({userData:{isEnemy:true,tag:room+'_enemy_'+i},visible:true,position:{x:coord.x+10+i%2,z:coord.z+i}}));
  const freshState=()=>({player:{location:room,hp:36,hpMax:36,level:3,members:{test_mate:{hp:34,hpMax:34,level:3}},gears:{noa:{handR:'pulse_rifle'},test_mate:{handR:'arc_emitter'}}},inv:{medkit:4,grenade_frag:2}});
  const window={__SCENE__:{traverse:f=>{f(hero);enemies.forEach(f);}},__BATTLE__:B,__CAMERA__:{updateMatrixWorld(){}},__AUMIC__:{state:freshState()}};
  const context={window,location:{search:'?demo=1&room='+room+'&deadlineMs='+deadline},URLSearchParams,performance:{now:()=>now},
    Date,innerWidth:960,innerHeight:640,document:{querySelector:sel=>sel==='#combat2d'?root:sel==='#stage canvas'?canvas:null,elementFromPoint:()=>canvas},
    getComputedStyle:()=>({display:'block',visibility:'visible'}),setTimeout:(fn,ms)=>{now+=Math.max(1,ms||0);fn();return 1;},
    __deps:{core:{Save:{isDemo:()=>true}},i18n:{t:()=>null},THREE:{Vector3}}};
  const run=vm.runInNewContext('('+source+')',context);
  return {
    run,window,hero,approach,coord,
    enterBattle(){hero.position.x=approach.x;hero.position.z=approach.z;active=true;},
    setSelection(value){selected=value;},
    setSlots(...kinds){slots=kinds.map(k=>({suppression,attack,heal,medkit})[k]);},
    setNav(prev,next){nav=[{textContent:'<',disabled:!prev,getBoundingClientRect:()=>bounds},{textContent:'>',disabled:!next,getBoundingClientRect:()=>bounds}];},
    setOutcome(value){if('foeDistance' in value)foeDistance=value.foeDistance;if('noaHp' in value)noaHp=value.noaHp;if('round' in value)round=value.round;if('probeTarget' in value)probeTarget=value.probeTarget;if('ap' in value)ap=value.ap;if('targetHp' in value)targetHp=value.targetHp;if('status' in value)status=value.status;if('current' in value)currentId=value.current;if('end' in value)visibleEnd=value.end;},
    dismiss(){visibleEnd=false;active=false;},
    hideOnly(){visibleEnd=false;},
    restart(){visibleEnd=false;active=false;hero.position.x=coord.x;hero.position.z=coord.z;window.__AUMIC__.state=freshState();},
    dirty(){const st=window.__AUMIC__.state;st.player.hp=0;st.player.members.test_mate.hp=0;st.inv.medkit=0;},
    get elapsed(){return now;}
  };
}

test('cold public ARES and Builds issue real floor-click intents; active facade without battle flag continues to suppression',async()=>{
  for(const room of ['loc_arena_ares','loc_arena_builds']){
    const f=makeFixture(room);
    const first=await f.run();
    assert.equal(first.status,'peaceful approach');
    assert.ok(first.click.x>0&&first.click.y>0);
    assert.equal(f.hero.position.x,f.coord.x,'controller did not move hero directly');
    f.enterBattle(); // runner's real game click effect is simulated only in this test
    const next=await f.window.__QA_OBSERVE__();
    assert.equal(next.status,'select suppression');
    assert.equal(next.actionCount,2);
  }
});

test('actual facade supplies only current actor AP; verified suppression and terminal click use that AP without a fake win',async()=>{
  const f=makeFixture();
  await f.run();f.enterBattle();
  assert.equal((await f.window.__QA_OBSERVE__()).status,'select suppression');
  f.setSelection({id:'assault_suppress'});
  assert.equal((await f.window.__QA_OBSERVE__()).status,'targeting');
  f.setSelection(null);
  f.setOutcome({ap:3,targetHp:32,status:'victory',end:true});
  assert.equal((await f.window.__QA_OBSERVE__()).status,'click end-screen button');
  f.dismiss();
  const final=await f.window.__QA_OBSERVE__();
  assert.equal(final.status,'victory');
  assert.equal(final.suppressionAttempt.apConsumed,true);
  assert.equal(final.suppressionAttempt.afterAP,3);
  assert.equal(final.suppressionAttempt.hpDelta,-4);
  assert.equal(final.endScreen.dismissed,true);
  assert.equal(final.approach.reachedBattle,true);
});

test('AP unavailable after handoff is never coerced to a confirmed debit',async()=>{
  const f=makeFixture();await f.run();f.enterBattle();
  await f.window.__QA_OBSERVE__();
  f.setSelection({id:'assault_suppress'});await f.window.__QA_OBSERVE__();
  f.setSelection(null);f.setOutcome({current:'foe',status:'defeat',end:true});
  await f.window.__QA_OBSERVE__();f.dirty();f.restart();
  const final=await f.window.__QA_OBSERVE__();
  assert.equal(final.status,'defeat');assert.equal(final.endScreen.restartVerified,true);
  assert.equal(final.suppressionAttempt.apConsumed,false);
  assert.equal(final.suppressionAttempt.afterAP,null);
});

test('blocked peaceful click terminates honestly within bounded wait',async()=>{
  const f=makeFixture();
  await f.run();
  const terminal=await f.window.__QA_OBSERVE__();
  assert.match(terminal.status,/did not move hero/);
  assert.equal(terminal.approach.reachedBattle,false);
  assert.equal(terminal.approach.clicks.length,1);
  assert.ok(f.elapsed<=12125);
});

test('result modal disappearance alone is not proof of battle exit or clean defeat restart in either arena',async()=>{
 for(const room of ['loc_arena_ares','loc_arena_builds']){
  for(const terminal of ['victory','defeat']){
   const f=makeFixture(room);await f.run();f.enterBattle();
   await f.window.__QA_OBSERVE__();
   f.setOutcome({status:terminal,end:true});f.dirty();
   assert.equal((await f.window.__QA_OBSERVE__()).status,'click end-screen button');
   if(terminal==='victory')f.hideOnly();else f.dismiss();
   const final=await f.window.__QA_OBSERVE__();
   assert.match(final.status,/^incomplete/);
   assert.equal(final.observedBattleResult,terminal);
   if(terminal==='victory')assert.equal(final.endScreen.battleExited,false);
   else {assert.equal(final.endScreen.battleExited,true);assert.equal(final.endScreen.restartVerified,false);}
  }
 }
});

test('real AP1 bounds movement; unchanged attempted move hands off instead of retrying the same cell',async()=>{
 const f=makeFixture('loc_arena_ares',110000,true);
 await f.run();f.enterBattle();
 assert.equal((await f.window.__QA_OBSERVE__()).status,'select suppression');
 f.setSelection({id:'assault_suppress'});
 assert.equal((await f.window.__QA_OBSERVE__()).status,'targeting');
 f.setSelection(null);f.setOutcome({ap:1});
 const move=await f.window.__QA_OBSERVE__();
 assert.equal(move.status,'move');
 // The nominated click is a one-cell target in this actual projected grid.
 const pt=f.window.__BATTLE__.probe(move.click.x,move.click.y).cell;
 const g=f.window.__BATTLE__.probeGrid().grid,me=f.window.__BATTLE__.probeGrid().me;
 const i=Math.floor((me.x-g.x0)/g.cell),j=Math.floor((me.z-g.z0)/g.cell);
 assert.ok(Math.hypot(pt.i-i,pt.j-j)<=1,'did not nominate an unaffordable distant cell');
 // Simulate no effect from the trusted click; AP/position remain unchanged.
 const next=await f.window.__QA_OBSERVE__();
 assert.equal(next.status,'end turn');
 assert.equal(f.window.__BATTLE__.probeGrid().me.ap,1);
});


async function afterSuppression(f,update={}){
 await f.run();f.enterBattle();
 assert.equal((await f.window.__QA_OBSERVE__()).status,'select suppression');
 f.setSelection({id:'assault_suppress'});
 assert.equal((await f.window.__QA_OBSERVE__()).status,'targeting');
 f.setSelection(null);f.setOutcome({ap:3,...update});
}
test('displayed range rejects the out-of-range attack before selecting or targeting',async()=>{
 const f=makeFixture();
 await afterSuppression(f,{foeDistance:9.06});
 f.setSlots('attack');
 const next=await f.window.__QA_OBSERVE__();
 assert.equal(next.status,'end turn');
 assert.equal(f.window.__BATTLE__.probeGrid().me.ap,3);
});
test('unchanged attack is rejected once; trusted Escape clears it; new actor can choose independently',async()=>{
 const f=makeFixture();
 await afterSuppression(f);f.setSlots('attack');
 assert.equal((await f.window.__QA_OBSERVE__()).status,'select attack');
 f.setSelection({kind:'attack',hand:'handR'});
 assert.equal((await f.window.__QA_OBSERVE__()).status,'targeting');
 // No actual effect, AP or target change; selection remains active.
 const cancel=await f.window.__QA_OBSERVE__();
 assert.equal(cancel.status,'cancel selection');assert.equal(cancel.key,'Escape');
 f.setSelection(null);
 assert.equal((await f.window.__QA_OBSERVE__()).status,'end turn');
 f.setOutcome({current:'test_mate',ap:6});
 assert.equal((await f.window.__QA_OBSERVE__()).status,'select attack');
});
test('unavailable medic healing never substitutes medkit; actual heal ID chooses damaged ally',async()=>{
 const noHeal=makeFixture();
 await afterSuppression(noHeal,{current:'test_mate',noaHp:21,ap:6});
 noHeal.setSlots('medkit','attack');
 assert.equal((await noHeal.window.__QA_OBSERVE__()).status,'select attack');
 const withHeal=makeFixture();
 await afterSuppression(withHeal,{current:'test_mate',noaHp:21,ap:6});
 withHeal.setSlots('medkit','heal','attack');
 const action=await withHeal.window.__QA_OBSERVE__();
 assert.equal(action.status,'select heal');assert.match(action.reason,/Heal/);
 withHeal.setSelection({kind:'ability',id:'medic_heal'});
 withHeal.setOutcome({probeTarget:'noa'});
 const target=await withHeal.window.__QA_OBSERVE__();
 assert.equal(target.status,'targeting');assert.match(target.reason,/target noa/);
});

test('true hotbar search can go back from later page and unchanged page cannot loop',async()=>{
 const f=makeFixture();
 await afterSuppression(f);f.setSlots('medkit');f.setNav(true,false);
 assert.equal((await f.window.__QA_OBSERVE__()).status,'paging hotbar');
 f.setSlots('attack');f.setNav(false,true);
 assert.equal((await f.window.__QA_OBSERVE__()).status,'select attack');
 const stuck=makeFixture();
 await afterSuppression(stuck);stuck.setSlots('medkit');stuck.setNav(true,false);
 assert.equal((await stuck.window.__QA_OBSERVE__()).status,'paging hotbar');
 // UI never changed its page. The same navigation is not issued again.
 assert.equal((await stuck.window.__QA_OBSERVE__()).status,'end turn');
});
