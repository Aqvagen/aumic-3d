import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import arrival from '../assets/data/world/arrival.json' with {type:'json'};
import world from '../assets/data/lang/ru/world.json' with {type:'json'};
test('live Arrival diagnostic terminal has specific concise UI copy, no personal order/energy language',()=>{
 const terminal=arrival.rooms.find(r=>r.id==='loc_main').objects.find(o=>o.id==='main_term');
 assert.equal(terminal.event,'terminal:main_term');
 assert.equal(world[terminal.label],'GRAILOS');
 assert.equal(world[terminal.prompt],'GrailOS · Инфотерминал');
 const ui=readFileSync(new URL('../src/ui2/index.js',import.meta.url),'utf8');
 const interaction=readFileSync(new URL('../src/engine/interaction.js',import.meta.url),'utf8');
 for(const key of ['prompt_order','prompt_done','pending','retry','check'])assert.ok(ui.includes('prop.main_term.'+key),key);
 for(const key of ['need.mira','already','hero_down','unavailable'])assert.ok(interaction.includes('prop.main_term.'+key),key);
 for(const key of ['prompt_order','need.mira','need','focus_bad'])assert.doesNotMatch(world['prop.main_term.'+key],/Мир[аы]|наряд|энерги/i);
 assert.match(world['prop.main_term.focus_ok'],/реле, 07-B, три нуля/);
 assert.match(interaction,/Games\.factDone\('f_order_taken'\)/);
 assert.match(interaction,/Games\.factDone\('f_term_ok'\)/);
});

import {runInNewContext} from 'node:vm';
import {arrivalTerminalMode,arrivalPublicTerminal} from '../src/core/arrival-terminal.js';
import {loadModule} from '../src/world/loader.js';
import {PROPS,isCheckTerminal} from '../src/data.js';
test('actual authored main_prop is an interactive terminal in fresh game, public without any order',async()=>{
 await loadModule('arrival');
 assert.ok(isCheckTerminal('main_term',PROPS.main_term));
 const source=readFileSync(new URL('../src/engine/interaction.js',import.meta.url),'utf8').replace(/\r\n/g,'\n');
 const start=source.indexOf('function openTerminal('),end=source.indexOf('\n}',start);
 const fn=source.slice(start,end+2);
 for(const flags of [{},{registered:true},{registered:true,f_arrival_onboarding_complete:true}]){
  const before=JSON.stringify(flags),events=[];
  const ctx={State:{flags},arrivalTerminalMode,isCheckTerminal,Games:{factDone:k=>!!flags[k]},UI:{openTerminal:p=>events.push(p)},deps:{player:{act:p=>events.push(p),gesture:p=>events.push(p)}},toast:p=>events.push(p),t:k=>k,Audio:{play:()=>{}},terminalCheck:()=>events.push('oldCheck')};
  runInNewContext(fn+'\nopenTerminal("main_term")',ctx);
  assert.deepEqual(events,['terminalCode','arrivalInfo']);assert.equal(JSON.stringify(flags),before);
 }
 const states=[
  [{f_shift_open:true},['shake','prop.main_term.need.mira']],
  [{f_shift_open:true,f_order_taken:true},['terminalCode','oldCheck']],
  [{f_shift_open:true,f_order_taken:true,f_term_ok:true},['prop.main_term.already']]
 ];
 for(const [flags,expected] of states){
  const events=[];
  const ctx={State:{flags},arrivalTerminalMode,isCheckTerminal,Games:{factDone:k=>!!flags[k]},UI:{openTerminal:p=>events.push(p)},deps:{player:{act:p=>events.push(p),gesture:p=>events.push(p)}},toast:p=>events.push(p),t:k=>k,Audio:{play:()=>{}},terminalCheck:()=>events.push('oldCheck')};
  runInNewContext(fn+'\nopenTerminal("main_term")',ctx);assert.deepEqual(events,expected);
 }
});
test('only real registration with issued MaskLink authorizes two translated tabs, never possession alone',()=>{
 const valid={registered:true,f_arrival_mask_issued:true},before=JSON.stringify(valid);
 assert.deepEqual(arrivalPublicTerminal({},{}),[]);
 assert.deepEqual(arrivalPublicTerminal({},{masklink:1}),[]);
 assert.deepEqual(arrivalPublicTerminal({registered:true},{masklink:1}),[]);
 assert.deepEqual(arrivalPublicTerminal(valid,{}),[]);
 const tabs=arrivalPublicTerminal(valid,{masklink:1});
 assert.deepEqual(tabs.map(p=>p.id),['navigation','schedule']);
 assert.ok(tabs.every(p=>world[p.title]?.length));
 assert.equal(JSON.stringify(valid),before);
 const ui=readFileSync(new URL('../src/ui2/index.js',import.meta.url),'utf8');
 assert.match(ui,/panels.isOpen\('term'\).*panels.close\('term'\)/);
});
import {arrivalTerminalSchematic} from '../src/core/arrival-terminal.js';
import {renderArrivalTerminal} from '../src/ui2/arrival-terminal-ui.js';
function node(tag,cls,text){
 return {tag,cls,text,dataset:{},attrs:{},style:{},children:[],events:{},
  replaceChildren(){this.children=[];},appendChild(child){this.children.push(child);},
  setAttribute(k,v){this.attrs[k]=v;},addEventListener(k,fn){this.events[k]=fn;},
  querySelector(q){const pane=q.match(/data-pane="([^"]+)"/)?.[1],point=q.match(/data-point="([^"]+)"/)?.[1];return flatten(this).find(c=>pane?c.dataset.pane===pane:point?c.dataset.point===point:c.tag===q);},
  focus(){this.focused=true;}
 };
}
function flatten(n){return [n,...n.children.flatMap(flatten)];}
const room=arrival.rooms.find(r=>r.id==='loc_main');
test('public kiosk uses actual room geometry and only explicit public destinations, with live flags',()=>{
 const m=arrivalTerminalSchematic(room,{});
 assert.deepEqual(m.destinations.map(d=>d.id),['registration','medical','assignment','baggage','waiting','corridor']);
 assert.ok(m.walls.length>5);assert.ok(m.origin.x>50);assert.equal(m.destinations[0].status,'required');
 assert.equal(m.destinations[1].status,'pending');assert.equal(m.destinations.at(-1).status,'locked');
 const target=m.destinations.find(d=>d.id==='baggage'),origin=room.objects.find(o=>o.id==='main_term').position,p=room.objects.find(o=>o.id==='arrival_baggage').position;
 assert.equal(target.distance,Math.hypot(p.x-origin.x,p.z-origin.z));
 const done=arrivalTerminalSchematic(room,{registered:true,f_arrival_medcheck_done:true,f_arrival_assignment_done:true,f_arrival_onboarding_complete:true});
 assert.deepEqual(done.destinations.map(d=>d.status),['done','done','done','available','available','available']);
 assert.equal(arrivalTerminalSchematic(null,{}),null);
});
test('production kiosk tabs, actual map marker and service/transport links select and focus real destinations',()=>{
 const panel=readFileSync(new URL('../src/ui2/panels.js',import.meta.url),'utf8').replace(/\r\n/g,'\n');
 const start=panel.indexOf('function showArrivalInfo('),end=panel.indexOf('\n  }',start);
 const infoTabs=node('div'),infoPane=node('div'),flags={registered:true,f_arrival_mask_issued:true};
 const ctx={infoTabs,infoPane,infoTab:'navigation',infoDestination:'registration',arrivalPublicTerminal,arrivalTerminalSchematic,renderArrivalTerminal,LOCATIONS:{loc_main:room},State:{flags,inv:{masklink:1}},el:node,t:k=>world[k]};
 runInNewContext(panel.slice(start,end+4)+'\nshowArrivalInfo("navigation")',ctx);
 const pins=()=>flatten(infoPane).filter(n=>n.cls==='arrival-map-pin');
 assert.equal(pins().length,6);assert.equal(pins()[0].attrs['aria-pressed'],'true');
 assert.ok(flatten(infoPane).some(n=>n.cls==='arrival-map-wall'));
 pins().find(n=>n.dataset.point==='medical').events.click();
 const med=pins().find(n=>n.dataset.point==='medical');assert.equal(med.attrs['aria-pressed'],'true');assert.ok(med.focused);
 assert.equal(flatten(infoPane).find(n=>n.cls==='arrival-distance').text,arrivalTerminalSchematic(room,flags).destinations[1].distance.toFixed(1)+' '+world['arrival.info.ui.meters']);
 infoTabs.children.find(n=>n.dataset.pane==='schedule').events.click();
 assert.ok(flatten(infoPane).some(n=>n.text==='SOLTRANS'));assert.equal(flatten(infoPane).filter(n=>n.tag==='button').length,1);
 assert.ok(flatten(infoPane).some(n=>n.text===world['arrival.info.ui.noSchedule']));
 flatten(infoPane).find(n=>n.dataset.point==='baggage').events.click();
 assert.equal(pins().find(n=>n.dataset.point==='baggage').attrs['aria-pressed'],'true');
 assert.deepEqual(infoTabs.children.map(n=>n.dataset.pane),['navigation','schedule']);
 pins().find(n=>n.dataset.point==='corridor').events.click();
 assert.equal(pins().find(n=>n.dataset.point==='corridor').attrs['aria-pressed'],'true');
 assert.ok(flatten(infoPane).some(n=>n.cls==='arrival-status-chip'&&n.text===world['arrival.info.ui.status.locked']));
 assert.equal(JSON.stringify(flags),'{"registered":true,"f_arrival_mask_issued":true}');

});

test('production kiosk locked until actual Cross dialogue issues MaskLink; save/load retains correct gate',async()=>{
 globalThis.window={};const memory=new Map();
 globalThis.localStorage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,String(v)),removeItem:k=>memory.delete(k)};
 const {State,Game,Dialogue,Save}=await import('../src/core.js');
 assert.equal(Game.newGame(1,{intro:false}),true);
 const panel=readFileSync(new URL('../src/ui2/panels.js',import.meta.url),'utf8').replace(/\r\n/g,'\n');
 const start=panel.indexOf('function showArrivalInfo('),end=panel.indexOf('\n  }',start);
 const infoTabs=node('div'),infoPane=node('div');
 let projected=0;
 const ctx={infoTabs,infoPane,infoTab:'navigation',infoDestination:'registration',arrivalPublicTerminal,
  arrivalTerminalSchematic:(...args)=>{projected++;return arrivalTerminalSchematic(...args);},
  renderArrivalTerminal,LOCATIONS:{loc_main:room},State,el:node,t:k=>world[k]};
 runInNewContext(panel.slice(start,end+4)+'\nshowArrivalInfo("navigation")',ctx);
 const expectLocked=()=>{
  assert.equal(infoTabs.children.length,0);assert.equal(infoTabs.style.display,'none');
  assert.ok(flatten(infoPane).some(n=>n.text===world['arrival.info.ui.lockedTitle']));
  assert.equal(flatten(infoPane).filter(n=>n.tag==='button'||n.cls==='arrival-map-pin').length,0);
 };
 assert.ok(Object.keys(State.inv).length>100);expectLocked();assert.equal(projected,0);
 // Explicit valid access0 must still reach the same locked public screen.
 State.player.access=0;ctx.showArrivalInfo('navigation');expectLocked();assert.equal(projected,0);
 assert.equal(Save.save(true,'manual-1'),true);
 assert.equal(Dialogue.start('cross.hub'),true);assert.equal(Dialogue.choose('reg_start'),true);assert.equal(Dialogue.choose('verify_help'),true);Dialogue.end();
 assert.equal(State.inv.masklink,1);assert.equal(State.flags.registered,true);assert.equal(State.player.access,1);
 ctx.showArrivalInfo('navigation');assert.equal(infoTabs.children.length,2);assert.equal(projected,1);
 assert.equal(Save.save(true,'manual-2'),true);
 assert.equal(Save.load(true,'manual-1'),true);ctx.showArrivalInfo('schedule');expectLocked();assert.equal(projected,1);
 assert.equal(Save.load(true,'manual-2'),true);ctx.showArrivalInfo('help');
 assert.deepEqual(infoTabs.children.map(n=>n.dataset.pane),['navigation','schedule']);
 assert.equal(projected,2);assert.ok(flatten(infoPane).some(n=>n.cls==='arrival-map-pin'));
});
