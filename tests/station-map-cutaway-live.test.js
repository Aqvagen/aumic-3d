import test from 'node:test';
import assert from 'node:assert/strict';
import {mountStationMap} from '../src/ui2/station-map.js';
import {loadWorld} from '../src/world/loader.js';
import {grantMap,visitRoom} from '../src/core/station-map.js';
import {CAMP_MAP_SOURCES,isCampaignMapRoom} from '../src/core/station-map-catalog.js';
class Node extends EventTarget{
 constructor(tag){super();this.tag=tag;this.children=[];this.attrs={};this.className='';this.hidden=false;this.disabled=false;this.textContent='';this.parent=null;this.tabIndex=tag==='button'||tag==='select'?0:-1;}
 append(...c){for(const n of c)n.parent=this;this.children.push(...c);}
 replaceChildren(...c){for(const n of this.children)n.parent=null;this.children=[];this.append(...c);}
 setAttribute(k,v){this.attrs[k]=String(v);if(k==='class')this.className=String(v);if(k==='tabindex')this.tabIndex=Number(v);}
 focus(){if(globalThis.document)globalThis.document.activeElement=this;}scrollIntoView(){}setPointerCapture(){}
 closest(sel){for(let n=this;n;n=n.parent)if(sel.includes('[hidden]')&&n.hidden||sel.includes('[inert]')&&n.inert)return n;return null;}
 getClientRects(){
   for(let n=this;n;n=n.parent){
     if(n.hidden||n.inert||n.attrs['data-map-visible']==='false')return [];
     if(n.className.split(' ').includes('r7-mobile')&&!globalThis.matchMedia?.('').matches)return [];
     if(globalThis.matchMedia?.('').matches&&n.parent?.className==='station-map__body'){
       const ending={ 'station-map__list':'rooms','station-map__view':'scheme','station-map__side':'room' };
       const token=n.className.split(' ')[0];if(ending[token]&&ending[token]!==n.parent.attrs['data-page'])return [];
     }
   }
   return [{width:1,height:1}];
 }
 querySelectorAll(){return flat(this).slice(1).filter(n=>!n.disabled&&(n.tag==='button'||n.tag==='select'||n.tabIndex>=0));}
 getScreenCTM(){return {inverse:()=>({})};}
 createSVGPoint(){return {x:0,y:0,matrixTransform(){return {x:this.x,y:this.y};}};}
}
const flat=n=>[n,...n.children.flatMap(flat)];
const cls=(n,k)=>flat(n).find(x=>x.className.split(' ').includes(k));
function event(node,type,extra){const e=new Event(type,{cancelable:true});for(const [k,v] of Object.entries(extra))Object.defineProperty(e,k,{value:v});node.dispatchEvent(e);return e;}
test('game M map uses authored cutaway, real selection, known groups, route, and closed lifecycle',async()=>{
 const doc=globalThis.document,raf=globalThis.requestAnimationFrame,media=globalThis.matchMedia;
 let frames=[];globalThis.document={createElement:t=>new Node(t),createElementNS:(_,t)=>new Node(t),activeElement:null};
 globalThis.requestAnimationFrame=fn=>{frames.push(fn);return frames.length;};globalThis.matchMedia=()=>({matches:false});
 try{
  const world=await loadWorld(),host=new Node('host'),ids=world.rooms.filter(r=>isCampaignMapRoom(r.id)).map(r=>r.id);
  let map=grantMap({},'official_work',CAMP_MAP_SOURCES);
  for(const id of ['loc_main','loc_corridor','loc_medbay','loc_cocoon_hub'])map=visitRoom(map,id,ids);
  const state=()=>({map,player:{location:'loc_main',access:1},flags:{}});
  const ui=mountStationMap(host,{state,canTravel:()=>true,onTravel:()=>false,worldOf:async()=>world});
  await ui.open();
  assert.equal(cls(host,'station-map__view').attrs['data-map-mode'],'volume');
  const shape=cls(host,'station-map__volume'),polygons=()=>flat(shape).filter(x=>x.tag==='polygon');
  assert.equal(polygons().length,33);assert.ok(polygons().every(p=>map.known.includes(p.attrs['data-room-id'])));
  assert.equal(flat(shape).filter(x=>x.className.includes('station-map__volume-anchor')).length,11);
  const original=polygons().map(p=>p.attrs.points);
  event(shape,'keydown',{key:'ArrowRight'});assert.equal(frames.length,1);frames.shift()();
  assert.notDeepEqual(polygons().map(p=>p.attrs.points),original);
  assert.equal(frames.length,0,'no idle render loop');
  const mapRows=()=>flat(host).filter(x=>x.className.split(' ').includes('r7-row'));
  const med=mapRows().find(x=>x.attrs['aria-label'].includes('Медицинский'));
  assert.ok(med);med.onclick();
  assert.equal(med.attrs['aria-current'],'true');
  assert.equal(flat(shape).filter(x=>x.className==='station-map__volume-route').length,2);
  assert.ok(cls(host,'station-map__travel'),'existing fast travel remains available');
  const anchor=flat(shape).find(x=>x.className.includes('station-map__volume-anchor')&&x.attrs['aria-label'].includes('Общий отсек'));
  const [x,y]=anchor.attrs.transform.match(/-?\d+(?:\.\d+)?/g).map(Number);
  event(shape,'pointerdown',{button:0,pointerId:1,clientX:x,clientY:y});
  event(shape,'pointerup',{pointerId:1,clientX:x,clientY:y});
  assert.equal(anchor.attrs['aria-pressed'],'true','actual SVG anchor click changes selected room');
  assert.equal(flat(shape).filter(x=>x.className==='station-map__volume-route').length,0);
  const scope=cls(host,'station-map__scope');
  assert.deepEqual(scope.children.map(o=>o.value),['all','module:arrival','module:cocoon','module:heart']);
  assert.ok(flat(host).some(n=>n.className==='station-map__cutaway-note'&&n.textContent.includes('физические палубы не заданы')));
  scope.value='module:cocoon';scope.onchange();
  assert.equal(polygons().length,15);
  assert.ok(polygons().every(p=>p.attrs['data-room-id'].startsWith('loc_cocoon_')));
  assert.equal(flat(shape).filter(x=>x.className.includes('station-map__volume-anchor')&&x.attrs['data-map-visible']==='true').length,5);
  assert.ok(cls(host,'station-map__travel'),'visited hub route remains available in group view');
  assert.equal(flat(shape).filter(x=>x.className==='station-map__volume-route').length,0,'cross-zone route cannot draw nonvisible endpoints');
  assert.ok(flat(host).some(n=>n.className==='station-map__cutaway-note'&&n.textContent.includes('Часть маршрута')));
  const unvisited=mapRows().find(x=>x.attrs['aria-label'].includes('кантина'));assert.ok(unvisited);unvisited.onclick();
  assert.ok(!cls(host,'station-map__travel'),'unvisited group member does not unlock travel');
  med.onclick();assert.equal(scope.value,'all','list remains usable while map is filtered');
  assert.ok(cls(host,'station-map__travel'));
  event(shape,'keydown',{key:'ArrowRight'});assert.equal(frames.length,1);
  ui.close();assert.equal(ui.isOpen(),false);frames.shift()();assert.equal(frames.length,0);
 }finally{globalThis.document=doc;globalThis.requestAnimationFrame=raf;globalThis.matchMedia=media;}
});
test('incomplete room volumes keep existing planar fallback, never invent a physical level',async()=>{
 const doc=globalThis.document;globalThis.document={createElement:t=>new Node(t),createElementNS:(_,t)=>new Node(t),activeElement:null};
 try{
  const host=new Node('host'),room={id:'loc_main',module:'arrival',name:'room.loc_main.name',rect:{x:0,z:0,w:10,d:10},h:0,access:0};
  const ui=mountStationMap(host,{state:()=>({map:{known:['loc_main'],visited:['loc_main']},player:{location:'loc_main',access:0}}),worldOf:async()=>({rooms:[room],links:[]})});
  await ui.open();assert.equal(cls(host,'station-map__view').attrs['data-map-mode'],'planar');
  assert.equal(flat(host).filter(x=>x.tag==='polygon').length,0);
  assert.ok(flat(host).some(n=>n.className==='station-map__cutaway-note'&&n.textContent.includes('плановая схема')));
 }finally{globalThis.document=doc;}
});


test('live M map traps keyboard focus without leaking gameplay keys or disabling known room inspection',async()=>{
 const doc=globalThis.document,raf=globalThis.requestAnimationFrame,media=globalThis.matchMedia;
 const opener=new Node('button');let frames=[],small=false;
 globalThis.document={createElement:t=>new Node(t),createElementNS:(_,t)=>new Node(t),activeElement:opener};
 globalThis.requestAnimationFrame=fn=>{frames.push(fn);return frames.length;};globalThis.matchMedia=()=>({matches:small});
 try{
  const world=await loadWorld(),host=new Node('host');
  const map=grantMap({visited:['loc_main']},'official_work',CAMP_MAP_SOURCES);
  let travel=0;
  const ui=mountStationMap(host,{state:()=>({map,player:{location:'loc_main',access:0},flags:{}}),canTravel:()=>true,onTravel:()=>{travel++;return true;},worldOf:async()=>world});
  await ui.open();
  const root=cls(host,'station-map'),close=cls(host,'station-map__close');
  assert.equal(document.activeElement,close,'open focuses visible close button');
  const tab=event(root,'keydown',{target:close,key:'Tab',code:'Tab',shiftKey:false});
  assert.equal(tab.defaultPrevented,true,'map handles Tab before engine global preventDefault');
  assert.notEqual(document.activeElement,close,'Tab must move to a visible next control');
  assert.ok(document.activeElement.getClientRects().length);
  event(root,'keydown',{target:document.activeElement,key:'Tab',code:'Tab',shiftKey:true});
  assert.equal(document.activeElement,close);
  event(root,'keydown',{target:close,key:'Tab',code:'Tab',shiftKey:true});
  assert.equal(document.activeElement,cls(host,'station-map__side'),'Shift+Tab wraps to last visible control');
  const move=event(root,'keydown',{target:document.activeElement,key:'w',code:'KeyW'});
  assert.equal(move.cancelBubble,true,'gameplay key must not propagate to global movement handler');
  const anchor=flat(host).find(n=>n.className.includes('station-map__volume-anchor')&&n.attrs['aria-label'].includes('Сердце'));
  assert.ok(anchor&&!anchor.disabled);anchor.focus();
  event(anchor,'keydown',{key:'Enter',code:'Enter'});
  assert.equal(anchor.attrs['aria-pressed'],'true','restricted known room remains keyboard-selectable');
  assert.ok(flat(cls(host,'station-map__side')).some(n=>n.textContent.includes('Требуется дополнительный допуск')));
  assert.ok(!cls(host,'station-map__travel'));assert.equal(travel,0);
  const shape=cls(host,'station-map__volume');
  event(shape,'keydown',{key:'ArrowRight'});frames.shift()();
  const orientation=cls(host,'station-map__orientation').textContent;
  const scope=cls(host,'station-map__scope');scope.value='module:heart';scope.onchange();
  assert.equal(cls(host,'station-map__orientation').textContent,orientation,'filter preserves yaw and pitch');
  const m=event(root,'keydown',{target:shape,key:'m',code:'KeyM',repeat:false});
  assert.equal(m.cancelBubble,true);assert.equal(ui.isOpen(),false);assert.equal(document.activeElement,opener);
  small=true;await ui.open();
  const newAnchor=flat(host).find(n=>n.className.includes('station-map__volume-anchor')&&n.attrs['aria-label'].includes('Сердце'));
  event(newAnchor,'keydown',{key:'Enter'});assert.equal(cls(host,'station-map__body').attrs['data-page'],'room');
  event(root,'keydown',{target:document.activeElement,key:'Escape',repeat:false});
  assert.equal(ui.isOpen(),true);assert.equal(cls(host,'station-map__body').attrs['data-page'],'scheme');
  event(root,'keydown',{target:document.activeElement,key:'Escape',repeat:true});
  assert.equal(ui.isOpen(),true,'held Escape must not close mobile map after going back');
  event(root,'keydown',{target:document.activeElement,key:'Escape',repeat:false});
  assert.equal(ui.isOpen(),false);assert.equal(document.activeElement,opener);
 }finally{globalThis.document=doc;globalThis.requestAnimationFrame=raf;globalThis.matchMedia=media;}
});
