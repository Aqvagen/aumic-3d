import test from 'node:test';
import assert from 'node:assert/strict';
import {mountPartyPanel, partyDropIntent, portraitGroups, formationDiagram} from '../src/ui2/party-panel.js';
class Node {
 constructor(tag){this.tagName=tag;this.children=[];this.events={};this.dataset={};this.hidden=false;this.disabled=false;}
 append(...nodes){this.children.push(...nodes);}
 appendChild(node){this.append(node);return node;}
 replaceChildren(...nodes){this.children=nodes;}
 addEventListener(event,fn){this.events[event]=fn;}
 setAttribute(){}
 async click(){if(!this.disabled)return this.events.click?.();}
}
globalThis.document={createElement:tag=>new Node(tag)};
const members=[
 {id:'noa',name:'Noah',active:true,roomId:'Arrival',groupId:'g1'},
 {id:'uni7',name:'UNI-7',active:false,roomId:'Arrival',groupId:'g1'},
 {id:'local',name:'Local',active:false,roomId:'Arrival',groupId:'g2'},
 {id:'remote',name:'Mate',active:false,roomId:'Heart',groupId:'g3'}
];
const makeFixture=()=>{
 const host=new Node('div'),calls=[];
 const panel=mountPartyPanel(host,{getParty:()=>members,
  switchParty:async id=>{calls.push(['switch',id]);return true;},
  movePartyMember:async (source,target)=>{calls.push(['move',source,target]);return true;}
 },id=>id,key=>key);
 panel.refresh();
 return {host,rail:host.children[0],calls,panel};
};
const dragEvent=()=>({prevented:false,preventDefault(){this.prevented=true;},stopPropagation(){},dataTransfer:{setData(){}}});
const settled=()=>new Promise(resolve=>setImmediate(resolve));

test('party intents exclude same-group, remote and singleton detach; grouping remains stable',()=>{
 assert.deepEqual(portraitGroups(members).map(g=>g.map(m=>m.id)),[['noa','uni7'],['local'],['remote']]);
 assert.deepEqual(partyDropIntent(members,'uni7',null),{source:'uni7',target:null});
 assert.deepEqual(partyDropIntent(members,'uni7','local'),{source:'uni7',target:'local'});
 assert.equal(partyDropIntent(members,'uni7','noa'),null);
 assert.equal(partyDropIntent(members,'uni7','remote'),null);
 assert.equal(partyDropIntent(members,'remote','noa'),null);
 assert.equal(partyDropIntent(members,'remote',null),null);
 assert.equal(partyDropIntent(members,'local',null),null);
});
test('left portrait rail drag to another group and detach drop call only the validated API',async()=>{
 const {rail,calls}=makeFixture(),[rows,detach]=rail.children;
 assert.equal(rail.hidden,false);
 assert.equal(rows.children.length,3);
 const source=rows.children[0].children[1].children[0],target=rows.children[1].children[0];
 source.events.dragstart(dragEvent());
 assert.equal(detach.hidden,false);
 const over=dragEvent();target.events.dragover(over);assert.equal(over.prevented,true);
 target.events.drop(dragEvent());await settled();
 assert.deepEqual(calls.pop(),['move','uni7','local']);
 const fresh=rows.children[0].children[1].children[0];
 fresh.events.dragstart(dragEvent());
 detach.events.drop(dragEvent());await settled();
 assert.deepEqual(calls.pop(),['move','uni7',null]);
 assert.equal(detach.hidden,true);
});
test('remote portraits are labelled, click switches; mobile/keyboard link and unlink controls do not depend on drag',async()=>{
 const {rail,calls}=makeFixture(),rows=rail.children[0];
 const remoteGroup=rows.children[2],remoteRow=remoteGroup.children[1];
 assert.match(remoteGroup.children[0].textContent,/Heart/);
 assert.equal(remoteRow.children.length,1);assert.equal(remoteRow.children[0].draggable,false);
 await remoteRow.children[0].click();assert.deepEqual(calls.pop(),['switch','remote']);
 await rows.children[1].children[0].children[1].click();assert.deepEqual(calls.pop(),['move','local','noa']);
 await rows.children[0].children[1].children[1].click();assert.deepEqual(calls.pop(),['move','uni7',null]);
 assert.equal(calls.length,0);
});
test('formation preview has leader and three unique bounded followers for each existing formation',()=>{
 const patterns=['fan','column','wedge','circle','spread'].map(id=>formationDiagram(id));
 for(const points of patterns){
  assert.equal(points.length,4);assert.equal(points.filter(p=>p.leader).length,1);
  assert.equal(new Set(points.map(p=>p.x+':'+p.y)).size,4);
  assert.ok(points.every(p=>p.x>=0&&p.x<=100&&p.y>=0&&p.y<=100));
 }
 assert.equal(new Set(patterns.map(JSON.stringify)).size,5);
});
