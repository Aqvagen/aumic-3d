import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
const root=new URL('../',import.meta.url);
registerHooks({resolve(spec,ctx,next){if(spec==='three')return {url:new URL('vendor/three/three.module.js',root).href,shortCircuit:true};return next(spec,ctx);}});
const {Cache}=await import('three');
const {GLTFLoader}=await import('../vendor/addons/loaders/GLTFLoader.js');
// Valid tiny embedded image. Actual vendored parser/loader, only browser's
// native decoder substituted in Node. No network, GPU, asset or global clear.
const rgbaPng=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jD1sAAAAASUVORK5CYII=','base64');
function glb(){
 const model={asset:{version:'2.0'},scene:0,scenes:[{nodes:[]}],nodes:[],
  buffers:[{byteLength:rgbaPng.length}],bufferViews:[{buffer:0,byteOffset:0,byteLength:rgbaPng.length}],
  images:[{bufferView:0,mimeType:'image/png'}],textures:[{source:0}]};
 const json=Buffer.from(JSON.stringify(model)),jsonPadded=Buffer.alloc(Math.ceil(json.length/4)*4,32);json.copy(jsonPadded);
 const bin=Buffer.alloc(Math.ceil(rgbaPng.length/4)*4);rgbaPng.copy(bin);
 const b=Buffer.alloc(12+8+jsonPadded.length+8+bin.length);
 b.writeUInt32LE(0x46546c67,0);b.writeUInt32LE(2,4);b.writeUInt32LE(b.length,8);
 b.writeUInt32LE(jsonPadded.length,12);b.writeUInt32LE(0x4e4f534a,16);jsonPadded.copy(b,20);
 const offset=20+jsonPadded.length;b.writeUInt32LE(bin.length,offset);b.writeUInt32LE(0x004e4942,offset+4);bin.copy(b,offset+8);
 return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);
}
test('real GLTF embedded image uses temporary decoded cache key only until parse; repeated parse, shared source and failure clean up',async t=>{
 const savedSelf=Object.getOwnPropertyDescriptor(globalThis,'self'),savedBitmap=Object.getOwnPropertyDescriptor(globalThis,'createImageBitmap');
 const savedEnabled=Cache.enabled,create=URL.createObjectURL,release=URL.revokeObjectURL;
 const urls=[],revoked=[],decoded=[];let rejectDecode=false,closed=0;
 Object.defineProperty(globalThis,'self',{configurable:true,value:globalThis});
 Object.defineProperty(globalThis,'createImageBitmap',{configurable:true,value:async blob=>{
  assert.ok(blob instanceof Blob);assert.ok(blob.size>0);
  if(rejectDecode)throw Error('fixture decode failure');
  const bitmap={width:1,height:1,close(){closed++;}};decoded.push(bitmap);return bitmap;
 }});
 URL.createObjectURL=function(blob){const u=create.call(this,blob);urls.push(u);return u;};
 URL.revokeObjectURL=function(u){revoked.push(u);return release.call(this,u);};
 Cache.enabled=true;const sentinel='https://example.invalid/persistent-external-texture';const external={image:true};Cache.add(sentinel,external);
 t.after(()=>{
  for(const u of urls){Cache.remove(u);release.call(URL,u);}Cache.remove(sentinel);Cache.enabled=savedEnabled;
  URL.createObjectURL=create;URL.revokeObjectURL=release;
  for(const [k,d] of [['self',savedSelf],['createImageBitmap',savedBitmap]]){if(d)Object.defineProperty(globalThis,k,d);else delete globalThis[k];}
 });
 const one=await new GLTFLoader().parseAsync(glb(),'');
 const first=await one.parser.getDependency('texture',0),repeat=await one.parser.getDependency('texture',0);
 assert.equal(first,repeat);assert.equal(first.image,decoded[0]);assert.equal(urls.length,1);assert.deepEqual(revoked,urls);
 assert.equal(Cache.get(urls[0]),undefined,'revoked temporary URL must not pin decoded image');
 const two=await new GLTFLoader().parseAsync(glb(),'');
 const second=await two.parser.getDependency('texture',0);
 assert.notEqual(second.image,first.image);assert.equal(second.image,decoded[1]);assert.equal(first.image,decoded[0],'live texture image stays intact');
 assert.equal(urls.length,2);assert.deepEqual(revoked,urls);assert.ok(urls.every(u=>Cache.get(u)===undefined));
 rejectDecode=true;const three=await new GLTFLoader().parseAsync(glb(),'');
 assert.equal(await three.parser.getDependency('texture',0),null);
 assert.equal(urls.length,3);assert.deepEqual(revoked,urls,'failed decode still releases parser-owned blob');
 assert.ok(urls.every(u=>Cache.get(u)===undefined));assert.equal(Cache.get(sentinel),external);assert.equal(closed,0);
});
