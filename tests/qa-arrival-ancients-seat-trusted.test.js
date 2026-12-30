import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../tools/qa-arrival-ancients-seat-trusted.js',import.meta.url),'utf8')
 .replace("await import('/src/core.js')","__deps.core")
 .replace("await import('/src/data.js')","__deps.data")
 .replace("await import('/src/i18n.js')","__deps.i18n")
 .replace("await import('/src/engine/npc-hover.js')","__deps.hover")
 .replace("await import('/vendor/three/three.module.js')","__deps.THREE");
const url='./assets/models/characters/ancients/ancients_viridian_rig_v3.glb';
function harness({model=url,look='qa-ancients',visible=true,active=true,search='?play=1&demo=1&dev=1&room=loc_main&qaLook=ancients'}={}){
 let now=0,transition=null;
 const state={started:true,player:{location:'loc_main'},dialogue:null};
 const ctl={ready:true,lookId:look,motionState:'idle',locomotion:'idle',def:{id:'noa',model:{url:model}},
  mixer:{get _actions(){return active?[{isRunning:()=>true,getClip:()=>({name:ctl.motionState==='sit'?'peace_sit_idle':ctl.motionState==='idle'?'idle_anim2':ctl.motionState})}]:[];}}};
 const hero={name:'noa',userData:{ctl},position:{x:9.45,y:0,z:3.04},visible:true,getWorldPosition(v){return v.set(this.position.x,this.position.y,this.position.z)}};
 const modelRoot={parent:hero,visible:true,traverse(f){f(mesh)}},mesh={isSkinnedMesh:true,parent:modelRoot,visible};
 ctl.model=modelRoot;
 const seat={position:{x:10.47,y:0,z:3.04},visible:true};
 const W={interactives:{arrival_wait:seat},nav:{strictRoute:()=>[]}};
 const prompt={getClientRects:()=>[1],textContent:'SPACE \u2014 seat'};const canvas={};
 const document={querySelector:s=>s==='#prompt'?prompt:s==='#stage canvas'?canvas:null};
 const location={hostname:'127.0.0.1',port:'8000',search};
 const window={location,__AUMIC__:{state},__WORLD__:W,__SCENE__:{traverse:f=>f(hero)},__CAMERA__:{position:{x:2,y:3,z:4},updateMatrixWorld(){}}};
 class Empty{} class Vector3{constructor(x=0,y=0,z=0){this.set(x,y,z)}set(x,y,z){Object.assign(this,{x,y,z});return this}add(p){this.x+=p.x;this.y+=p.y;this.z+=p.z;return this}clone(){return new Vector3(this.x,this.y,this.z)}project(){return{x:0,y:0,z:0}}}
 const context={window,location,document,URLSearchParams,innerWidth:1152,innerHeight:768,getComputedStyle:()=>({display:'block'}),performance:{now:()=>now},setTimeout:(f,ms)=>{now+=ms;if(transition&&now>=transition.at){transition.run();transition=null;}f();return 1;},
  __deps:{core:{Save:{isDemo:()=>true,demoRoom:()=> 'loc_main'}},data:{PROPS:{arrival_wait:{prompt:'seat'}},CONFIG:{movement:{interactRadius:1.9}}},i18n:{t:()=> 'SPACE'},hover:{pickInteractiveTag:()=>null},THREE:{Raycaster:Empty,Vector2:Empty,Vector3}}};
 return {run:vm.runInNewContext('('+source+')',context),window,hero,
  simulateSit(){ctl.motionState='sitIn';ctl.locomotion='sit';hero.position.x=10.47;transition={at:now+500,run:()=>{ctl.motionState='sit';}};},
  simulateStand(){ctl.motionState='sitOut';ctl.locomotion='idle';transition={at:now+500,run:()=>{ctl.motionState='idle';hero.position.x=9.45;}};}};
}
test('exact candidate actual visible skinned idle is required, never old/pending/hidden model',async()=>{
 for(const opts of [{model:'NoahV2.glb'},{look:'wrong'},{visible:false},{active:false},{search:'?play=1&demo=1&dev=1&room=loc_main&qaLook=ancients&qaSeatApproach=1'}]){
  const f=harness(opts),r=await f.run();assert.equal(r.status,'fixture unavailable');assert.equal(r.key,undefined);assert.equal(f.hero.position.x,9.45);
 }
});
test('exact candidate bench intent; actual seated and standing observations retain model, no forced placement',async()=>{
 const f=harness(),r=await f.run();assert.equal(r.key,'Space');assert.equal(r.expectedPrompt,'SPACE \u2014 seat');
 assert.equal(f.window.__QA_ANC_SAMPLE__().candidate.valid,true);
 f.simulateSit();const seated=await f.window.__QA_OBSERVE__();assert.equal(seated.status,'seat confirmed');assert.equal(seated.final.model,url);assert.equal(seated.final.candidate.valid,true);assert.equal(seated.exitKey,'Space');
 f.simulateStand();const stood=await f.window.__QA_OBSERVE_EXIT__();assert.equal(stood.status,'seat and stand confirmed');assert.equal(stood.final.model,url);assert.equal(stood.final.hero.x,9.45);
 assert.doesNotMatch(source,/hero\.position\.copy\(/);
});
