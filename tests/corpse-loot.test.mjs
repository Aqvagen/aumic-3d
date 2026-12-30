import test from 'node:test';
import assert from 'node:assert/strict';
import {rememberCorpse,corpseContents,takeCorpseLoot,isDefeated,corpseRecords,authoredDropId,corpseTag,projectCorpsePlacements} from '../src/core/corpse-loot.js';
const items={medkit:{},cf_vest:{combat:'cfvest'},blackdrive:{}};
const unit=(id,drop='medkit')=>({id,type:'guard',name:'Guard',kind:'enemy',dead:true,x:3,z:4,facing:1.2,drop});
test('authored drop only, one per exact body; opening reads without removal or inventory effects',()=>{
 const w={};rememberCorpse(w,'loc_main',unit('a'),items);rememberCorpse(w,'loc_main',unit('b','cfvest'),items);
 assert.deepEqual(corpseContents(w,'loc_main','a',items),[{id:'medkit',count:1}]);
 assert.deepEqual(corpseContents(w,'loc_main','b',items),[{id:'cf_vest',count:1}]);
 assert.equal(authoredDropId('missing',items),null);assert.equal(authoredDropId('__proto__',items),null);
 assert.deepEqual(corpseContents(w,'loc_main','a',items),[{id:'medkit',count:1}]);
});
test('exact body, take one/all and load roundtrip never duplicates; same unit id another room independent',()=>{
 let w={};rememberCorpse(w,'room1',unit('a'),items);rememberCorpse(w,'room2',unit('a'),items);
 assert.deepEqual(takeCorpseLoot(w,'room1','a','blackdrive',items),[]);
 assert.deepEqual(takeCorpseLoot(w,'room1','a','medkit',items),[{id:'medkit',count:1}]);
 w=JSON.parse(JSON.stringify(w));rememberCorpse(w,'room1',unit('a'),items);
 assert.deepEqual(takeCorpseLoot(w,'room1','a',null,items),[]);
 assert.deepEqual(takeCorpseLoot(w,'room2','a',null,items),[{id:'medkit',count:1}]);
 assert.equal(isDefeated(w,'room1','a'),true);assert.equal(corpseRecords(w,'room1')[0].facing,1.2);
 assert.equal(corpseTag('a'),'corpse:a');
});
test('empty defeated records persist, living/civilians/invalid ids rejected',()=>{
 const w={};rememberCorpse(w,'loc_main',unit('empty',null),items);
 rememberCorpse(w,'loc_main',{...unit('alive'),dead:false},items);
 rememberCorpse(w,'loc_main',{...unit('civil'),kind:'civilian'},items);
 rememberCorpse(w,'loc_main',unit('__proto__'),items);
 assert.deepEqual(corpseContents(w,'loc_main','empty',items),[]);
 assert.deepEqual(corpseRecords(w,'loc_main').map(x=>x.id),['empty']);
 assert.equal(isDefeated(w,'loc_main','empty'),true);
});

test('dead placement projection uses exact stored appearance and death coordinates after JSON load, no living duplicate or fake model',()=>{
 const w={};
 const raw={id:'a',enemy:'guard',model:'./assets/models/characters/guard.glb',modelHeight:1.8,npcId:'officer',arrivalActor:true,x:0,z:0,rot:0};
 rememberCorpse(w,'room1',unit('a'),items,raw);
 rememberCorpse(w,'room1',unit('bad'),items,{...raw,id:'bad',model:'https://example.com/alien.glb'});
 const [live,body]=projectCorpsePlacements(JSON.parse(JSON.stringify(w)),'room1',[raw,{id:'bad',enemy:'guard'},{id:'living',enemy:'guard'}]);
 assert.equal(live.id,'living');assert.equal(body.id,'a');assert.equal(body.x,3);assert.equal(body.z,4);
 assert.equal(body.rot,1.2);assert.equal(body.model,raw.model);assert.equal(body.modelHeight,1.8);assert.equal(body.npcId,'officer');
 assert.equal(body.corpse.id,'a');
 assert.equal(projectCorpsePlacements(w,'room2',[raw])[0],raw);
});
