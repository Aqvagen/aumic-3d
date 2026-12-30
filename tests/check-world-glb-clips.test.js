import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseAnimationNames, createAssetReferenceChecker } from '../tools/check-world.mjs';

function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'r7-clip-ref-'));
  const files=[];
  t.after(()=>{for(const p of files)unlinkSync(p);rmdirSync(root);});
  return {root, put(name,bytes){const p=join(root,name);writeFileSync(p,bytes);files.push(p);return p;}};
}
function pad(bytes,fill=0x20) {
  const n=(bytes.length+3)&~3;
  return Buffer.concat([bytes,Buffer.alloc(n-bytes.length,fill)]);
}
function glb(doc,bin=Buffer.alloc(0)) {
  const json=pad(Buffer.from(typeof doc==='string'?doc:JSON.stringify(doc)));
  const body=pad(bin,0);
  const head=Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67,0);head.writeUInt32LE(2,4);
  head.writeUInt32LE(20+json.length+(body.length?8+body.length:0),8);
  head.writeUInt32LE(json.length,12);head.writeUInt32LE(0x4e4f534a,16);
  if(!body.length)return Buffer.concat([head,json]);
  const h=Buffer.alloc(8);h.writeUInt32LE(body.length,0);h.writeUInt32LE(0x004e4942,4);
  return Buffer.concat([head,json,h,body]);
}
const doc=(animations=[{name:'Custom Peace Clip 42'},{name:'idle:custom'},{name:'Сесть_новая'}])=>({asset:{version:'2.0'},nodes:[{name:'idle_anim2'}],animations});

test('reads arbitrary exact animation names, never node or binary names',t=>{
  const f=fixture(t), p=f.put('clip.glb',glb(doc(),Buffer.from('{"name":"run_anim2"}')));
  const names=parseAnimationNames(p);
  assert.deepEqual([...names],['Custom Peace Clip 42','idle:custom','Сесть_новая']);
  assert.equal(names.has('idle_anim2'),false);assert.equal(names.has('run_anim2'),false);
  assert.equal(names.has('custom Peace Clip 42'),false);
  const errors=[], check=createAssetReferenceChecker(f.root,x=>errors.push(x));
  check('clip.glb#Custom Peace Clip 42','valid');check('./clip.glb#Сесть_новая','valid2');
  assert.deepEqual(errors,[]);
  check('clip.glb#unknown','bad');check('clip.glb#idle_anim2','node');check('clip.glb#run_anim2','bin');
  assert.equal(errors.length,3);assert.ok(errors.every(x=>x.includes('не найдена')));
});

test('validates GLB magic/version/declared length/JSON type/alignment/range and real JSON',t=>{
  const f=fixture(t), valid=glb(doc());
  const cases=[
    ['short',valid.subarray(0,19),/truncated/],
    ['magic',patch(valid,0,0),/magic/],
    ['version',patch(valid,4,1),/version/],
    ['declared',patch(valid,8,valid.length+4),/length/],
    ['truncated',valid.subarray(0,valid.length-4),/length/],
    ['wrongchunk',patch(valid,16,0x004e4942),/JSON/],
    ['unaligned',patch(valid,12,3),/length/],
    ['outofrange',patch(valid,12,valid.length),/length/],
    ['excessive',patch(valid,12,16*1024*1024+4),/length/],
    ['invalid-json',glb('{"animations":'),/JSON|Unexpected|position/],
    ['invalid-animation',glb(doc([{name:42}])),/invalid animation/],
    ['invalid-array',glb({asset:{version:'2.0'},animations:{name:'x'}}),/array/],
  ];
  for(const [name,bytes,pattern] of cases)assert.throws(()=>parseAnimationNames(f.put(name+'.glb',bytes)),pattern,name);
  function patch(b,offset,value){const copy=Buffer.from(b);copy.writeUInt32LE(value,offset);return copy;}
});

test('a plain glTF JSON parses without external buffers; empty animation list is valid metadata',t=>{
  const f=fixture(t),p=f.put('model.gltf',JSON.stringify({...doc([{name:'external clip'}]),buffers:[{uri:'not-opened.bin',byteLength:64}]}));
  assert.deepEqual([...parseAnimationNames(p)],['external clip']);
  const no=f.put('empty.glb',glb({asset:{version:'2.0'},nodes:[{name:'idle_anim2'}]}));
  assert.deepEqual([...parseAnimationNames(no)],[]);
  const errors=[],check=createAssetReferenceChecker(f.root,x=>errors.push(x));
  check('model.gltf#external clip','valid');check('empty.glb#idle_anim2','empty');
  assert.equal(errors.length,1);assert.match(errors[0],/не найдена/);
});

test('reference checker caches successful and malformed metadata per normalized base URI, preserves file checks',t=>{
  const f=fixture(t);f.put('clip.glb',glb(doc()));f.put('bad.glb',Buffer.from('broken'));f.put('ordinary.png',Buffer.from([1]));
  let count=0;const errors=[],check=createAssetReferenceChecker(f.root,x=>errors.push(x),p=>{count++;return parseAnimationNames(p);});
  check('clip.glb#Custom Peace Clip 42','a');check('./clip.glb#idle:custom','b');check('/clip.glb#unknown','c');
  check('bad.glb#x','d');check('./bad.glb#y','e');
  check('ordinary.png','f');check('missing.png','g');check('missing.glb#x','h');check('https://example.invalid/model.glb#foo','i');
  assert.equal(count,2);assert.equal(errors.length,5);
  assert.match(errors[0],/не найдена/);assert.match(errors[1],/не удалось разобрать/);assert.match(errors[2],/не удалось разобрать/);
  assert.match(errors[3],/файл не найден/);assert.match(errors[4],/базовый файл/);
});
