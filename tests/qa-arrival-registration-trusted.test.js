import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../tools/qa-arrival-registration-trusted.js',import.meta.url),'utf8')
 .replace("await import('/src/core.js')","__deps.core")
 .replace("await import('/src/data.js')","__deps.data")
 .replace("await import('/src/i18n.js')","__deps.i18n")
 .replace("await import('/src/engine/npc-hover.js')","__deps.hover")
 .replace("await import('/vendor/three/three.module.js')","__deps.THREE");
function fixture(routeAssigned=false,floorFirst=false,promptLabel=null,crossApproach=false){
 let walking=false,now=0,done=routeAssigned,text=routeAssigned?'Мира у терминала.':'Серьёзн',domNode=routeAssigned?'cross.registration.hub':'arrival_queue.pressure_fail',domOpen=true,topic=routeAssigned,scheduled=null;
 const state={started:true,player:{location:'loc_main'},flags:{f_arrival_queue_done:true,registered:routeAssigned,f_arrival_route_mira:routeAssigned},inv:{masklink:routeAssigned?1:0},dialogue:{id:domNode,history:['arrival_queue.conflict',domNode]}};
 if(crossApproach){state.dialogue=null;domOpen=false;domNode=null;done=false;state.flags.f_arrival_queue_done=false;}
 const baseButton={hidden:false,disabled:false,getAttribute:()=>null,getClientRects:()=>[1],getBoundingClientRect:()=>({x:10,y:20,width:20,height:20})};
 const button=(label,index)=>({...baseButton,dataset:index==null?{}:{i:String(index)},querySelector:s=>s==='.choice__t'?{textContent:label}:null});
 const dlg={classList:{contains:k=>k==='open'?domOpen:k==='done'&&done}};
 const actualChoices=()=>{
  if(!domOpen)return [];
  if(domNode==='cross.hub')return [button('Start',0)];
  if(domNode==='cross.registration.hub')return topic?[button('Directions',0)]:[button('Directions',0),button('Exit',1)];
  if(domNode==='mira.hub')return [button('Hello',0)];
  return [];
 };
 const canvas={};
 const document={querySelector:s=>{
   if(s==='#prompt')return promptLabel?{...baseButton,textContent:promptLabel}:null;if(s==='#dlg')return dlg;if(s==='#dlgText')return {textContent:text};if(s==='#dlgNext')return domNode==='arrival_queue.pressure_fail'?baseButton:null;if(s==='#stage canvas')return canvas;
   const i=s.match(/data-i="(\d+)"/)?.[1];return i!==undefined?actualChoices().find(x=>x.dataset.i===i):null;
  },querySelectorAll:s=>s==='#dlgChoices button[data-i]'?actualChoices():s==='#dlgChoices .choice--topic'&&domNode==='cross.registration.hub'&&topic?[button('dlg.topic_back')]:[],elementFromPoint:()=>canvas};
 class Vec{constructor(x=0,y=0,z=0){Object.assign(this,{x,y,z});}clone(){return new Vec(this.x,this.y,this.z);}add(v){this.x+=v.x;this.y+=v.y;this.z+=v.z;return this;}sub(v){this.x-=v.x;this.y-=v.y;this.z-=v.z;return this;}length(){return Math.hypot(this.x,this.y,this.z);}distanceTo(v){return this.clone().sub(v).length();}normalize(){const d=this.length()||1;this.x/=d;this.y/=d;this.z/=d;return this;}addScaledVector(v,n){return this.add(new Vec(v.x*n,v.y*n,v.z*n));}project(){this.x=0;this.y=0;this.z=0;return this;}}
 class Ray{setFromCamera(){}intersectObjects(){return [{}];}}
 class Ndc{set(){}}
 const hero={name:'noa',userData:{ctl:{def:{id:'noa'}}},position:new Vec(0,0,crossApproach?-2:-4)};
 const mira={visible:true,userData:{npcId:'mira',npcName:'npc.mira.name'},getWorldPosition:()=>new Vec(6,0,-7),position:new Vec(6,0,-7)};
 const cross={visible:true,userData:{npcId:'cross',npcName:'npc.cross.name'},getWorldPosition:()=>new Vec(0,0,-6.35),position:new Vec(0,0,-6.35)};
 const window={location:{search:'?play=1&demo=1&room=loc_main'},__AUMIC__:{state},__WORLD__:{interactives:{mira,cross},interactiveRoots:[mira,cross]},__SCENE__:{traverse:f=>f(hero)},__CAMERA__:{updateMatrixWorld(){}}};
 const context={window,document,URLSearchParams,innerWidth:960,innerHeight:640,getComputedStyle:()=>({display:'block',visibility:'visible'}),performance:{now:()=>now},
  setTimeout:(f,ms)=>{now+=ms;if(walking){hero.position.x=Math.min(3.5,hero.position.x+.25);if(hero.position.x>=3.5)walking=false;}if(scheduled&&now>=scheduled.at){const update=scheduled.update;scheduled=null;update();}f();return 1;},
  __deps:{core:{Save:{isDemo:()=>true,demoRoom:()=> 'loc_main'}},data:{publicNpcIdentity:id=>({id,name:id==='cross'?'Итан Кросс':'Мира Ван'}),DIALOGUES:{'arrival_queue.pressure_fail':{text:'Серьёзно? Мы ещё поговорим.',next:'cross.hub'},
    'cross.hub':{text:'Здравствуйте',choices:[{id:'reg_start',text:'Start'}]},'cross.registration.hub':{choices:[{id:'topic_directions',text:'Directions',topic:{label:'Life'}},{id:'hub_end',text:'Exit',end:true}]},
    'mira.hub':{choices:[{id:'hello',text:'Hello'}]}}},i18n:{t:v=>v==='hint.interact'?'SPACE':v},hover:{pickInteractiveTag:()=>crossApproach||floorFirst&&hero.position.x<3.5?null:'mira'},THREE:{Raycaster:Ray,Vector2:Ndc,Vector3:Vec}}};
 return {run:vm.runInNewContext('('+source+')',context),window,state,hero,setPrompt(s){promptLabel=s;},walk(){walking=true;},finishPrint(){done=true;text='Серьёзно? Мы ещё поговорим.';},
  advance(){state.dialogue.id='cross.hub';state.dialogue.history.push('cross.hub');scheduled={at:now+500,update:()=>{domNode='cross.hub';done=false;text='Здравствуйте';}};},
  back(){topic=false;},
  close(){state.dialogue=null;scheduled={at:now+500,update:()=>{domOpen=false;domNode=null;}};},
  meetMira(){state.dialogue={id:'mira.hub',history:['mira.hub']};scheduled={at:now+500,update:()=>{domOpen=true;domNode='mira.hub';done=false;text='Hello';}};}};
}
test('real walkthrough observes typewriter completion before issuing a second Next, and stops if completed line remains unchanged',async()=>{
 const f=fixture();
 assert.equal((await f.run()).status,'trusted dialogue');
 f.finishPrint();
 const second=await f.window.__QA_OBSERVE__();
 assert.equal(second.status,'trusted dialogue');assert.equal(second.reason,'next');
 f.advance();
 const next=await f.window.__QA_OBSERVE__();
 assert.equal(next.status,'trusted dialogue');assert.equal(next.reason,'reg_start');
 const stuck=fixture();await stuck.run();stuck.finishPrint();
 assert.equal((await stuck.window.__QA_OBSERVE__()).status,'trusted dialogue');
 const stopped=await stuck.window.__QA_OBSERVE__();
 assert.equal(stopped.status,'incomplete');
 assert.match(stopped.reason,/after visible completion/);
 assert.equal(stopped.clicks.length,2);
 assert.equal(stopped.clicks[0].transition,'typewriter completed');
});

test('route hub retains prior reply and active topic: actual Back, valid Exit, modal close, ray-confirmed Mira',async()=>{
 const f=fixture(true);
 const back=await f.run();
 assert.equal(back.status,'trusted topic-back');
 f.back();
 const exit=await f.window.__QA_OBSERVE__();
 assert.equal(exit.status,'trusted dialogue');assert.equal(exit.reason,'hub_end');
 f.close();
 const mira=await f.window.__QA_OBSERVE__();
 assert.equal(mira.status,'trusted npc');assert.equal(mira.reason,'mira');
 f.meetMira();
 const result=await f.window.__QA_OBSERVE__();
 assert.equal(result.status,'registered and Mira dialogue');
 assert.equal(result.final.dialogue,'mira.hub');
 assert.equal(result.clicks.length,3);
});

test('long real floor route is observed through full displacement and settled stop before the next Mira click',async()=>{
 const f=fixture(true,true);
 await f.run();f.back();await f.window.__QA_OBSERVE__();
 f.close();
 const floor=await f.window.__QA_OBSERVE__();
 assert.equal(floor.status,'trusted floor');
 f.walk();
 const next=await f.window.__QA_OBSERVE__();
 assert.equal(next.status,'trusted npc');assert.equal(next.reason,'mira');
 assert.equal(f.hero.position.x,3.5,'did not replace route after first metre');
 f.meetMira();
 const result=await f.window.__QA_OBSERVE__();
 assert.equal(result.status,'registered and Mira dialogue');
 const route=result.clicks.find(item=>item.type==='floor');
 assert.equal(route.routeResult,'motion settled');
 assert.ok(route.after.hero.x-route.before.hero.x>=3.5);
});

test('exact visible intended NPC HUD text allows Space; another name or suffix never authorizes it',async()=>{
 const hit=fixture(true,false,'SPACE — МИРА ВАН');
 await hit.run();hit.back();await hit.window.__QA_OBSERVE__();hit.close();
 const intent=await hit.window.__QA_OBSERVE__();
 assert.equal(intent.key,'Space');assert.equal(intent.expectedPrompt,'SPACE — МИРА ВАН');
 hit.meetMira();assert.equal((await hit.window.__QA_OBSERVE__()).status,'registered and Mira dialogue');
 const wrong=fixture(true,false,'SPACE — Мира Ван (другой объект)');
 await wrong.run();wrong.back();await wrong.window.__QA_OBSERVE__();wrong.close();
 const fallback=await wrong.window.__QA_OBSERVE__();
 assert.equal(fallback.key,undefined);assert.equal(fallback.status,'trusted npc');
});

test('Cross uses exactly four proven v4 lateral floor targets, then only actual matching HUD Space',async()=>{
 const f=fixture(false,false,null,true);
 const targets=[[-1.2,-5.045],[-1.3607156726507204,-6.32818690309145],[-.2908890059619955,-7.600781391254816],[.8698504620769922,-7.247378673378155]];
 let action=await f.run();
 for(let i=0;i<targets.length;i++){
  assert.equal(action.status,'trusted floor');
  assert.equal(action.floorTarget.x,targets[i][0]);assert.equal(action.floorTarget.z,targets[i][1]);
  f.hero.position.x=targets[i][0];f.hero.position.z=targets[i][1];
  if(i===targets.length-1)f.setPrompt('SPACE — ИТАН КРОСС');
  action=await f.window.__QA_OBSERVE__();
 }
 assert.equal(action.key,'Space');assert.equal(action.expectedPrompt,'SPACE — ИТАН КРОСС');
});
