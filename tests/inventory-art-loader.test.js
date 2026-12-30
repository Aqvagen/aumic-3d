import test from 'node:test';
import assert from 'node:assert/strict';
import {createInventoryArtLoader} from '../src/ui2/inventory-art.js';
const flush=()=>new Promise(r=>setImmediate(r));
function fixture(){
 const requests=[],images=[],observers=[];
 const mk=(i)=>({dataset:{invArt:'canonical-'+i+'.png'},children:['fallback'],replaceChildren(...a){assert.equal(a.length,1);this.children=a;}});
 const nodes=Array.from({length:126},(_,i)=>mk(i));
 const root={nodes,querySelectorAll(){return this.nodes},contains(n){return this.nodes.includes(n)}};
 const createImage=()=>{
   const image={handlers:{},complete:false,naturalWidth:0,naturalHeight:0,addEventListener(k,f){this.handlers[k]=f},decode(){return new Promise((r,j)=>{this.resolve=r;this.reject=j})},load(){this.naturalWidth=this.naturalHeight=512;this.handlers.load()},error(){this.handlers.error()}};
   Object.defineProperty(image,'src',{set(v){requests.push(v);image.url=v}});
   images.push(image);return image;
 };
 const createObserver=cb=>{const o={cb,entries:[],observe(n){this.entries.push(n)},unobserve(n){this.entries=this.entries.filter(x=>x!==n)},disconnect(){this.entries=[]},show(...nodes){cb(nodes.map(target=>({target,isIntersecting:true,intersectionRect:{width:50,height:50}})))}};observers.push(o);return o};
 const loader=createInventoryArtLoader({createImage,createObserver,concurrency:4});
 return {loader,nodes,root,requests,images,observers};
}
test('126 mounted cells request zero offscreen PNGs and visible concurrency is bounded',async()=>{
 const f=fixture();f.loader.observe(f.root);assert.equal(f.requests.length,0);
 f.observers[0].show(...f.nodes.slice(0,16));assert.equal(f.requests.length,4);
 assert.deepEqual(f.nodes[0].children,['fallback']);f.images[0].load();await flush();
 assert.deepEqual(f.nodes[0].children,['fallback']);f.images[0].resolve();await flush();
 assert.equal(f.nodes[0].children[0],f.images[0]);assert.equal(f.nodes[0].dataset.invArtState,'ready');
 assert.equal(f.requests.length,5);
});
test('decode or network failure leaves visible fallback and permits next art',async()=>{
 const f=fixture();f.loader.observe(f.root);f.observers[0].show(...f.nodes.slice(0,5));
 f.images[0].load();await flush();f.images[0].reject(new Error('decode'));await flush();
 f.images[1].error();assert.deepEqual(f.nodes[0].children,['fallback']);assert.deepEqual(f.nodes[1].children,['fallback']);
 assert.equal(f.nodes[0].dataset.invArtState,'error');assert.equal(f.requests.length,5);
});
test('old rerender callbacks cannot replace disconnected or newer glyph',async()=>{
 const f=fixture();f.loader.observe(f.root);f.observers[0].show(f.nodes[0]);f.images[0].load();await flush();
 const n={dataset:{invArt:'new.png'},children:['fallback'],replaceChildren(...a){this.children=a}};
 f.root.nodes=[n];f.loader.observe(f.root);f.observers[1].show(n);
 f.images[0].resolve();await flush();assert.deepEqual(f.nodes[0].children,['fallback']);assert.deepEqual(n.children,['fallback']);
 f.images[1].load();await flush();f.images[1].resolve();await flush();assert.equal(n.children[0],f.images[1]);
});
test('closing inventory cancels queue and ignores late results',async()=>{
 const f=fixture();f.loader.observe(f.root);f.observers[0].show(...f.nodes.slice(0,8));
 f.loader.stop();for(const image of f.images)image.error();assert.equal(f.requests.length,4);
 assert.deepEqual(f.nodes[0].children,['fallback']);
});
