import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {loadModule} from '../src/world/loader.js';
import {LOCATIONS,PROPS} from '../src/data.js';
const source=readFileSync(new URL('../src/world/builder.js',import.meta.url),'utf8').replace(/\r\n/g,'\n');
function fn(name){const a=source.indexOf('function '+name+'('),b=source.indexOf('\n}',a);assert.ok(a>=0&&b>a);return source.slice(a,b+2);}
test('actual authored medbay bench is decorative but real dispenser/air/locker/doors stay selectable',async()=>{
 await loadModule('arrival');
 const room=LOCATIONS.loc_medbay;
 const ctx={INTERACTIVE_FIELD:'interactive',INTERACTIVE_TEXT_FIELDS:['event','gives'],ANIM_ACTIONS_FIELD:'actions',ANIM_FIELD:'anim',MOTION_FIELD:'motion',DOOR_TYPES:new Set(['door','airlock','lift']),isId:x=>typeof x==='string'&&x.trim().length>0,isPlainObject:x=>!!x&&typeof x==='object'&&!Array.isArray(x)};
 runInNewContext(['hasAnimActions','applyInteractiveFlag','isInteractiveObject','isInteractiveNode','markInteractive','markInteractives'].map(fn).join('\n'),ctx);
 ctx.interactiveData=r=>Object.fromEntries(r.objects.map(p=>[p.id,p]));ctx.textOf=x=>typeof x==='string'?x:'';
 const props=Object.fromEntries(room.objects.map(p=>[p.id,{position:p.position||{},userData:{}}]));
 for(const o of room.objects)ctx.applyInteractiveFlag(props[o.id],o);
 ctx.markInteractives({traverse(cb){Object.values(props).forEach(cb);}},props,room);
 const bench=PROPS.med_work_bench;
 assert.equal(bench.model,'assets/models/props/grailtool-mp2-bench.glb');
 assert.deepEqual(bench.position,{x:22,y:0,z:22.5});assert.equal(bench.interactive,false);
 assert.equal(ctx.isInteractiveObject(bench),false);assert.equal(ctx.isInteractiveNode(props.med_work_bench),false);
 assert.equal(props.med_work_bench.userData.tag,undefined,'no world interaction tag means no click/Save.auto');
 for(const id of ['med_dispenser','med_air_1','med_locker','medbay_corridor_door'])assert.equal(props[id].userData.tag,id);
});
