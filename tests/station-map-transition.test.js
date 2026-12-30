import test from 'node:test';
import assert from 'node:assert/strict';
import { mountStationMap } from '../src/ui2/station-map.js';
import { makeMapState } from '../src/core/station-map.js';
import { loadWorld } from '../src/world/loader.js';
import { createMapTravelFrameGate } from '../src/engine/map-travel-frame.js';

test('map: loading appears before travel; blocks repeat/close; recovers after rejection and closes on success',async()=>{
 class Elem extends EventTarget{
  constructor(){super();this.children=[];this.attrs={};this.className='';this.hidden=false;this.disabled=false;}
  append(...children){this.children.push(...children);}
  replaceChildren(...children){this.children=children;}
  setAttribute(k,v){this.attrs[k]=v;if(k==='class')this.className=v;}
  focus(){}
  scrollIntoView(){}
 }
 const doc=globalThis.document,raf=globalThis.requestAnimationFrame;
 globalThis.document={createElement:()=>new Elem(),createElementNS:()=>new Elem(),activeElement:null};
 globalThis.requestAnimationFrame=fn=>queueMicrotask(fn);
 try{
  const world=await loadWorld(),host=new Elem();
  const state=()=>({map:makeMapState({visited:['loc_main','loc_corridor','loc_medbay']}),player:{location:'loc_main',access:0},flags:{}});
  const find=(n,p)=>p(n)?n:n.children.map(c=>find(c,p)).find(Boolean);
  const cls=name=>find(host,n=>n.className?.split(' ').includes(name));
  let calls=0,settle,reject;const frame=createMapTravelFrameGate({doc:null,win:null});
  const ui=mountStationMap(host,{state,canTravel:()=>true,worldOf:async()=>world,onTravel:async id=>{
    calls++;assert.equal(id,'loc_medbay');
    const committed=await new Promise((resolve,fail)=>{settle=resolve;reject=fail;});
    if(!committed)return false;
    await frame.wait(id);return true;
  }});
  await ui.open();assert.equal(ui.isOpen(),true);
  const row= find(host,n=>n.className?.startsWith('r7-row')&&n.attrs['aria-label']?.includes('Мед'));
  assert.ok(row,'medical destination visible');
  row.onclick();const travel=cls('station-map__travel');assert.ok(travel);
  const first=travel.onclick();assert.equal(cls('station-map__loading').hidden,false);
  assert.equal(travel.disabled,true);assert.equal(calls,0);ui.close();assert.equal(ui.isOpen(),true);
  await travel.onclick();await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,1);
  settle(false);await first;
  assert.equal(ui.isOpen(),true);assert.equal(cls('station-map__loading').hidden,true);assert.equal(travel.disabled,false);
  const second=travel.onclick();await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,2);
  reject(new Error('load failed'));await second;assert.equal(ui.isOpen(),true);assert.equal(cls('station-map__loading').hidden,true);assert.equal(travel.disabled,false);
  const third=travel.onclick();await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,3);
  settle(true);await new Promise(resolve=>setImmediate(resolve));
  assert.equal(frame.pending,true);assert.equal(ui.isOpen(),true);assert.equal(cls('station-map__loading').hidden,false);
  assert.equal(travel.disabled,true);ui.back();assert.equal(ui.isOpen(),true);
  assert.equal(frame.submit('loc_main'),false);assert.equal(cls('station-map__loading').hidden,false);
  assert.equal(frame.submit('loc_medbay'),true);await third;
  assert.equal(ui.isOpen(),false);assert.equal(cls('station-map__loading').hidden,true);
 }finally{globalThis.document=doc;globalThis.requestAnimationFrame=raf;}
});
