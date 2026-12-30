import test from 'node:test';
import assert from 'node:assert/strict';
class Node {
 constructor(tag){this.tag=tag;this.children=[];this.attributes={};this.dataset={};this.events={};this.textContent='';}
 append(...children){this.children.push(...children);}
 replaceChildren(...children){this.children=[...children];}
 setAttribute(k,v){this.attributes[k]=String(v);}
 querySelectorAll(q){return q==='.room'?this.children.filter(n=>n.className==='room'):[];}
 addEventListener(k,v){this.events[k]=v;}
}
const flat=n=>[n,...n.children.flatMap(flat)];
test('actual preview boots on authored world, renders SVG only on demand, filters known and route state',async()=>{
 const ids=Object.fromEntries(['map','rooms','count','details','source','orientation','error','reset'].map(i=>[i,new Node(i)]));
 ids.source.value='official_work';let frames=[];
 const oldDoc=globalThis.document,oldRAF=globalThis.requestAnimationFrame;
 globalThis.document={getElementById:i=>ids[i],createElement:t=>new Node(t),createElementNS:(_,t)=>new Node(t),querySelectorAll:()=>[]};
 globalThis.requestAnimationFrame=f=>{frames.push(f);return frames.length;};
 const frame=()=>{assert.ok(frames.length===1);frames.shift()();assert.equal(frames.length,0,'no continuous render loop');};
 try{
  await import('../tools/station-map-cutaway-preview.js');
  frame();
  assert.equal(ids.rooms.querySelectorAll('.room').length,11);
  assert.equal(flat(ids.map).filter(n=>n.tag==='polygon').length,33);
  assert.ok(flat(ids.map).some(n=>n.attributes.class==='map-route'));
  assert.ok(!flat(ids.rooms).some(n=>n.dataset.id==='loc_ten_hub'));
  assert.ok(!flat(ids.map).some(n=>n.textContent.includes('loc_ten_hub')));
  const polygons=flat(ids.map).filter(n=>n.tag==='polygon').map(n=>n.attributes.points);
  ids.map.events.keydown({key:'ArrowRight',preventDefault(){}});frame();
  assert.notDeepEqual(flat(ids.map).filter(n=>n.tag==='polygon').map(n=>n.attributes.points),polygons);
  ids.source.value='visited';ids.source.onchange();frame();
  assert.equal(ids.rooms.querySelectorAll('.room').length,3);
  assert.equal(flat(ids.map).filter(n=>n.tag==='polygon').length,9);
  const current=ids.rooms.querySelectorAll('.room').find(n=>n.dataset.id==='loc_main');
  current.onclick();frame();
  assert.equal(current.attributes['aria-current'],'true');
  assert.ok(!flat(ids.map).some(n=>n.attributes.class==='map-route'));
  assert.ok(flat(ids.details).some(n=>n.textContent.includes('Вы уже здесь')));
 }finally{globalThis.document=oldDoc;globalThis.requestAnimationFrame=oldRAF;}
});
