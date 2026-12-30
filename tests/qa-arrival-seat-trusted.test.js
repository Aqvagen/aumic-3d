import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../tools/qa-arrival-seat-trusted.js',import.meta.url),'utf8')
.replace("await import('/src/core.js')","__deps.core")
.replace("await import('/src/data.js')","__deps.data")
.replace("await import('/src/i18n.js')","__deps.i18n")
.replace("await import('/src/engine/npc-hover.js')","__deps.hover")
.replace("await import('/vendor/three/three.module.js')","__deps.THREE");
function fixture({controlled=false,ambiguous=false,shown='SPACE — Скамья'}={}){
 let now=0,transition=null;
 const state={started:true,player:{location:'loc_main'},dialogue:null};
 const ctl={motionState:'idle',locomotion:'idle',def:{model:{url:'NoahV2.glb'}},mixer:{get _actions(){return [{isRunning:()=>true,getClip:()=>({name:ctl.motionState==='sit'?'peace_sit_idle':ctl.motionState})}];}}};
 const hero={name:'noa',userData:{ctl},position:{x:9.45,y:0,z:3.04}};
 ctl.def.id='noa';
 const seat={position:{x:10.47,y:0,z:3.04},visible:true};
 const other={position:{x:ambiguous?10.5:20,y:0,z:3.04},visible:true};
 const W={interactives:{arrival_wait:seat,other},nav:{strictRoute:()=>[]}};
 const prompt={getClientRects:()=>[1],textContent:shown};
 const canvas={};const document={querySelector:s=>s==='#prompt'?prompt:s==='#stage canvas'?canvas:null};
 const window={location:controlled?{search:'?qaSeatApproach=1'}:undefined,__AUMIC__:{state},__WORLD__:W,__SCENE__:{traverse:f=>f(hero)},__CAMERA__:{position:{x:2,y:3,z:4},updateMatrixWorld(){}}};
 class Empty{} class Vector3{constructor(x,y,z){Object.assign(this,{x,y,z})}clone(){return new Vector3(this.x,this.y,this.z)}project(){return {x:0,y:0,z:2}}}
 const context={window,document,URLSearchParams,innerWidth:960,innerHeight:640,getComputedStyle:()=>({display:'block'}),performance:{now:()=>now},setTimeout:(f,ms)=>{now+=ms;if(transition&&now>=transition.at){transition.run();transition=null;}f();return 1;},
  __deps:{core:{Save:{isDemo:()=>true,demoRoom:()=> 'loc_main'}},data:{PROPS:{arrival_wait:{prompt:'Скамья'},other:{prompt:'Скамья'}},CONFIG:{movement:{interactRadius:1.9}}},i18n:{t:()=> 'SPACE'},hover:{pickInteractiveTag:()=>null},THREE:{Raycaster:Empty,Vector2:Empty,Vector3}}};
 return {run:vm.runInNewContext('('+source+')',context),window,
  simulateSit(){ctl.motionState='sitIn';ctl.locomotion='sit';hero.position.x=10.47;transition={at:now+500,run:()=>{ctl.motionState='sit';}};},
  simulateStand(){ctl.motionState='sitOut';ctl.locomotion='idle';transition={at:now+500,run:()=>{ctl.motionState='idle';hero.position.x=9.45;}};}};
}
test('arrival_wait exact unique seat prompt authorizes only real Space; observes sitting then real standing and original approach',async()=>{
 const f=fixture();
 const input=await f.run();
 assert.equal(input.key,'Space');assert.equal(input.expectedPrompt,'SPACE — Скамья');
 f.simulateSit();
 const seated=await f.window.__QA_OBSERVE__();
 assert.equal(seated.status,'seat confirmed');assert.equal(seated.exitKey,'Space');
 f.simulateStand();
 const stood=await f.window.__QA_OBSERVE_EXIT__();
 assert.equal(stood.status,'seat and stand confirmed');
 assert.ok(stood.seated.history.some(x=>x.motion==='sitIn'));
 assert.ok(stood.stood.history.some(x=>x.motion==='sitOut'));
 assert.equal(stood.final.hero.x,9.45);
 const ambiguous=fixture({ambiguous:true});
 assert.equal((await ambiguous.run()).key,undefined);
 const wrong=fixture({shown:'SPACE — Скамья (другая)'});
 assert.equal((await wrong.run()).key,undefined);
});

test('controlled bench QA refuses reposition if actual exact nav route is absent',async()=>{
 const f=fixture({controlled:true});
 const outcome=await f.run();
 assert.equal(outcome.status,'incomplete');
 assert.match(outcome.reason,/actor not moved/);
 assert.equal(outcome.key,undefined);
 assert.equal(outcome.final.hero.x,9.45);
});
