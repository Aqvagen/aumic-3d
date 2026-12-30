import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import COMBAT from '../assets/data/combat.json' with {type:'json'};
import {inventoryIconPath} from '../src/ui2/inventory-ui.js';
import {slotConsumableIconPath,slotGlyph,actionIcon,createSlotIconLoader} from '../src/ui2/combat.js';

test('all and only nine current inventory-backed abilities reuse canonical PNG art',()=>{
 const expected=['medkit','stimulator','grenade_thermal','grenade_frag','grenade_flash','grenade_paralytic','grenade_acid','grenade_smoke','grenade_emp'];
 const actual=Object.keys(COMBAT.abilities).filter(id=>COMBAT.abilities[id].effect?.requiresItem&&slotConsumableIconPath({kind:'ability',id}));
 assert.deepEqual(actual.sort(),expected.sort());
 for(const id of expected){
   const p=slotConsumableIconPath({kind:'ability',id});
   assert.equal(p,inventoryIconPath(COMBAT.abilities[id].effect.requiresItem));
   const b=readFileSync(new URL('../'+p,import.meta.url));
   assert.equal(b.toString('hex',0,8),'89504e470d0a1a0a');assert.equal(b.readUInt32BE(16),512);assert.equal(b.readUInt32BE(20),512);
 }
 for(const slot of [{kind:'attack',weapon:'medkit',id:'attack'},{kind:'revive',id:'revive'},{kind:'ability',id:'medic_heal'},{kind:'ability',id:'drone_therapy'},{kind:'ability',id:'toString'},{kind:'ability',id:'missing'},{kind:'empty',id:'medkit'}])
   assert.equal(slotConsumableIconPath(slot),undefined);
});
test('actual glyphs have immediate inline fallback, one asset preload, decoded canonical art and permanent safe failure',async t=>{
 const old=globalThis.document;t.after(()=>{globalThis.document=old});
 const requests=[],images=[];
 function node(tag){
   const classes=new Set(),events={};
   const n={tag,children:[],style:{},attributes:{},classList:{add(x){classes.add(x)},remove(x){classes.delete(x)},contains(x){return classes.has(x)}},setAttribute(k,v){this.attributes[k]=v},appendChild(x){this.children.push(x)},replaceChildren(...x){assert(x.length>0,'atomic replacement never empties glyph');this._html='';this.children=x},addEventListener(k,f){events[k]=f},fire(k){events[k]?.()},remove(){this.removed=true}};
   Object.defineProperty(n,'innerHTML',{get(){return this._html||''},set(v){this._html=v;this.children=[]}});
   if(tag==='img'){
     n.complete=false;n.naturalWidth=0;
     Object.defineProperty(n,'src',{get(){return this._src},set(v){this._src=v;requests.push(v)}});
     n.decode=()=>new Promise((resolve,reject)=>{n.resolveDecode=resolve;n.rejectDecode=reject});
     n.cloneNode=()=>{const c=node('img');c._src=n.src;c.complete=true;c.naturalWidth=n.naturalWidth;return c};
     images.push(n);
   }
   return n;
 }
 globalThis.document={createElement:node};
 const ready=createSlotIconLoader(()=>node('img'));
 const frag={kind:'ability',id:'grenade_frag'},med={kind:'ability',id:'medkit'},non={kind:'ability',id:'medic_heal'},attack={kind:'attack',id:'attack',weapon:'cfsting'},shove={kind:'ability',id:'shove'};
 const glyph=slot=>slotGlyph(slot,actionIcon(slot),true,ready);
 const g=glyph(frag),g2=glyph(frag),m=glyph(med),a=glyph(non),b=glyph(attack),c=glyph(shove);
 assert.equal(g.attributes['aria-hidden'],'true');
 for(const el of [g,g2,m,a,b,c]){assert(el.innerHTML.includes('<svg'));assert(!el.classList.contains('b2d-slot__icon--inventory'));assert.equal(el.children.length,0)}
 assert.deepEqual(requests,[inventoryIconPath('grenade_frag'),inventoryIconPath('medkit'),'assets/img/r7-actions.webp']);
 assert.equal(g.innerHTML,slotGlyph(frag,actionIcon(frag),false,ready).innerHTML);
 const flush=()=>new Promise(resolve=>setImmediate(resolve));
 const fragPreload=images[0];fragPreload.complete=true;fragPreload.naturalWidth=512;fragPreload.fire('load');await flush();
 assert(g.innerHTML.includes('<svg'),'load event is not yet decode-ready');
 fragPreload.resolveDecode();await flush();
 for(const el of [g,g2]){assert(el.classList.contains('b2d-slot__icon--inventory'));assert.equal(el.innerHTML,'');const img=el.children[0];assert.equal(img.src,inventoryIconPath('grenade_frag'));assert.equal(img.alt,'');assert.equal(img.draggable,false);}
 const cached=glyph(frag);assert(cached.classList.contains('b2d-slot__icon--inventory'));
 images[1].fire('error');assert(m.innerHTML.includes('<svg'));assert(glyph(med).innerHTML.includes('<svg'));
 const atlas=images[2];atlas.complete=true;atlas.naturalWidth=512;atlas.fire('load');await flush();assert(a.innerHTML.includes('<svg'));
 atlas.resolveDecode();await flush();
 const clones=images.filter(img=>img!==atlas&&img.src===atlas.src);
 assert.equal(clones.length,5);
 for(const el of [a,b,c,m])assert(el.innerHTML.includes('<svg'),'atlas resource decoded but sprite clone still pending');
 for(const clone of clones)clone.resolveDecode();await flush();
 for(const [el,icon] of [[a,10],[b,13],[c,6],[m,10]]){
   assert.equal(el.innerHTML,'');assert.equal(el.children.length,1);assert(el.classList.contains('b2d-slot__icon--atlas'));
   assert(!el.classList.contains('b2d-slot__icon--inventory'));assert.equal(el.style.backgroundPosition,undefined);
   const sprite=el.children[0];assert.equal(sprite.src,atlas.src);assert.equal(sprite.className,'b2d-slot__atlas-image');
   assert.equal(sprite.style.left,(-100*(icon%4))+'%');assert.equal(sprite.style.top,(-100*Math.floor(icon/4))+'%');
 }
 const failedClone=glyph(attack);await flush();assert(failedClone.innerHTML.includes('<svg'));
 images.at(-1).rejectDecode(new Error('sprite decode failed'));await flush();
 assert(failedClone.innerHTML.includes('<svg'));assert.equal(failedClone.children.length,0);
 assert.deepEqual(requests,[inventoryIconPath('grenade_frag'),inventoryIconPath('medkit'),'assets/img/r7-actions.webp'],'one preload per canonical URL, reused on rerender');
 const missingReady=createSlotIconLoader(()=>node('img')),failAtlas=slotGlyph(non,actionIcon(non),true,missingReady);
 images.at(-1).fire('error');assert(failAtlas.innerHTML.includes('<svg'));assert(slotGlyph(non,actionIcon(non),true,missingReady).innerHTML.includes('<svg'));
});
