import test from 'node:test';
import assert from 'node:assert/strict';
import {createFromCode} from '../src/world/fabrics/jscode.js';
import {readFile} from 'node:fs/promises';
import * as THREE from '../vendor/three/three.module.js';
const {Group}=THREE;

const source='return new THREE.Group();';
const success=()=>({ok:true,status:200,text:async()=>source});
const missing=()=>({ok:false,status:404});
const packaged=name=>new URL('../assets/props-code/'+name+'.js',import.meta.url).href;
function fixture(t,search,handler){
  const location=Object.getOwnPropertyDescriptor(globalThis,'location');
  Object.defineProperty(globalThis,'location',{value:{search},configurable:true,writable:true});
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    calls.push({url:String(url),options});
    return handler(String(url),options);
  });
  t.mock.method(console,'warn',()=>{});
  t.mock.method(console,'error',()=>{});
  t.after(()=>{if(location)Object.defineProperty(globalThis,'location',location);else delete globalThis.location;});
  return calls;
}
const ctx={THREE};

test('Public demo executes packaged relative prop code without editor API',async t=>{
  const calls=fixture(t,'?room=loc_arena_ares&demo=1',url=>{
    assert.equal(url,packaged('enemy-guard'));return success();
  });
  const built=await createFromCode('enemy-guard',ctx);
  assert.ok(built.group instanceof Group);
  assert.deepEqual(calls.map(c=>c.url),[packaged('enemy-guard')]);
});

test('Public demo assembles a real shipped animated prop from its package file',async t=>{
  const calls=fixture(t,'?demo=1',url=>{
    assert.equal(url,packaged('enemy-drone'));
    return {ok:true,status:200,text:()=>readFile(new URL(url),'utf8')};
  });
  const built=await createFromCode('enemy-drone',ctx);
  assert.ok(built.group instanceof Group && built.group.children.length>0);
  assert.equal(typeof built.update,'function');
  assert.doesNotThrow(()=>built.update(.016));
  assert.deepEqual(calls.map(c=>c.url),[packaged('enemy-drone')]);
});

test('Missing or inaccessible packaged prop in public demo never calls editor API',async t=>{
  const calls=fixture(t,'?demo=1',url=>{
    if(url===packaged('enemy-boss'))return missing();
    throw new Error('network failure');
  });
  assert.equal(await createFromCode('enemy-boss',ctx),null);
  assert.equal(await createFromCode('enemy-drone',ctx),null);
  assert.deepEqual(calls.map(c=>c.url),[packaged('enemy-boss'),packaged('enemy-drone')]);
});

test('Public demo rejects traversal, URL, encoded separators and non-code names before fetch',async t=>{
  const calls=fixture(t,'?demo=1',()=>{throw new Error('unexpected fetch');});
  for(const name of ['../secret','..\\secret','%2e%2e%2fsecret','https://example.com/x','enemy-guard.js','a?b','a/b','雪','']){
    assert.equal(await createFromCode(name,ctx),null,name);
  }
  assert.deepEqual(calls,[]);
});

for(const search of ['', '?dev', '?coop', '?demo=1&dev', '?demo=1&coop']){
  test('Ordinary/editor/co-op route retains live API first: '+(search||'(normal)'),async t=>{
    const calls=fixture(t,search,url=>{
      assert.equal(url,'/__code?id=enemy-guard'); return success();
    });
    const built=await createFromCode('enemy-guard',ctx);
    assert.ok(built.group instanceof Group);
    assert.deepEqual(calls,[{url:'/__code?id=enemy-guard',options:{cache:'no-store'}}]);
  });
}

test('Ordinary static fallback still uses packaged file after API returns 404',async t=>{
  const calls=fixture(t,'',url=>url.startsWith('/__code')?missing():success());
  assert.ok((await createFromCode('enemy-drone',ctx)).group instanceof Group);
  assert.deepEqual(calls,[{url:'/__code?id=enemy-drone',options:{cache:'no-store'}},
    {url:packaged('enemy-drone'),options:{cache:'no-store'}}]);
});
