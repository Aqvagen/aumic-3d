import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const source=readFileSync(new URL('../src/engine.js',import.meta.url),'utf8').replace(/\r\n/g,'\n');
const start=source.indexOf('function normalizeEnemyDisplayMode('),end=source.indexOf('let gfx =',start);
assert.ok(start>=0&&end>start);
const boot=source.slice(start,end);
function load(savedRaw){
 const ctx={CONFIG:{defaults:{fastEnemyMode:1,aiProfile:'normal',fps:30},settingsKey:'settings'},Store:{get:()=>savedRaw}};
 runInNewContext(boot+'\nglobalThis.result={...params};',ctx);return ctx.result;
}
test('actual startup applies old boolean preference before default merge hides it',()=>{
 assert.equal(load(JSON.stringify({params:{fastEnemyTurns:true}})).fastEnemyMode,2);
 assert.equal(load(JSON.stringify({params:{fastEnemyTurns:false}})).fastEnemyMode,1);
 assert.equal(load(null).fastEnemyMode,1);
 assert.equal(load('invalid-json').fastEnemyMode,1);
 const old=load(JSON.stringify({params:{fastEnemyTurns:true,fps:45}}));
 assert.equal(Object.hasOwn(old,'fastEnemyTurns'),false);assert.equal(old.fps,45);
});
test('actual startup preserves every explicit numeric speed, including skip, and invalid values do not select skip',()=>{
 for(const mode of [0,1,2,3]){
  assert.equal(load(JSON.stringify({params:{fastEnemyMode:mode,fastEnemyTurns:true}})).fastEnemyMode,mode);
  assert.equal(load(JSON.stringify({params:{fastEnemyMode:String(mode)}})).fastEnemyMode,mode);
 }
 for(const value of [null,'',' ',true,false,-1,4,[],{},'fast']){
  assert.equal(load(JSON.stringify({params:{fastEnemyMode:value,fastEnemyTurns:true}})).fastEnemyMode,1);
 }
 for(const value of [0,1,2,'true','false',null]){
  assert.equal(load(JSON.stringify({params:{fastEnemyTurns:value}})).fastEnemyMode,1);
 }
});
