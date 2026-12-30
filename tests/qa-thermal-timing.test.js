import test from 'node:test';
import assert from 'node:assert/strict';
import {attachThermalTiming} from '../tools/qa-thermal-timing.js';

test('QA timing records actual nested GL CPU span, separate draw and wall events, preserves native this and return',()=>{
  let t=100;const tick=n=>{t+=n;};
  const gl={LINK_STATUS:35714,COMPILE_STATUS:35713,
    compileShader(){assert.equal(this,gl);tick(7);},linkProgram(){tick(4);},
    getProgramParameter(p,param){assert.equal(param,gl.LINK_STATUS);tick(4321);return true;},
    drawElementsInstanced(){tick(2);}};
  const renderer={info:{reset(){tick(1);}},getContext(){return gl;},
    renderBufferDirect(c,s,g,material,object){gl.compileShader({});gl.linkProgram({});assert.equal(gl.getProgramParameter({},gl.LINK_STATUS),true);gl.drawElementsInstanced();},
    render(){this.renderBufferDirect(null,null,null,{uniforms:{clock:{value:.05}}},{name:'battle:fx:fire'});}};
  const overlay={add(o){tick(2);return o;}};
  const ctl={act(n){tick(3);return n;}};
  const items={remove(){tick(2);return 1;}};
  const original=gl.getProgramParameter;const probe=attachThermalTiming({renderer,overlay,items,ctl,now:()=>t});
  renderer.info.reset();assert.equal(probe.snapshot().rows.length,0);
  probe.begin();probe.mark('pointerup.capture');
  assert.equal(items.remove('grenade_thermal'),1);assert.equal(ctl.act('grenade'),'grenade');
  overlay.add({geometry:{attributes:{layerKind:{}}}});renderer.info.reset();renderer.render();
  probe.mark('raf.callback',{wallInterval:4400});probe.detach();
  const s=probe.snapshot(),r=s.rows;
  assert.equal(r.find(x=>x.kind==='gl.getProgramParameter').ms,4321);
  assert.equal(r.find(x=>x.kind==='gl.getProgramParameter').category,'fire');
  assert.equal(r.find(x=>x.kind==='render.draw').ms,4334);
  assert.equal(r.find(x=>x.kind==='render.draw').clock,.05);
  assert.equal(r.find(x=>x.kind==='overlay.add').ms,2);
  assert.equal(r.find(x=>x.kind==='frame.reset').frame,1);
  assert.equal(gl.getProgramParameter,original);assert.ok(s.restoration.every(x=>x.restored));
  assert.equal(s.active,false);assert.equal(s.overflow,0);
});

test('bounded QA rows and unavailable hooks remain explicit; never clobber later wrapper',()=>{
  let t=1;const gl={compileShader(){t++;}};const renderer={getContext(){return gl;},info:{reset(){}}};
  const ctl={act(){}},overlay={add(){}},items={remove(){}};
  const p=attachThermalTiming({renderer,overlay,items,ctl,now:()=>t,maxRows:3});p.begin();
  for(let i=0;i<5;i++)gl.compileShader();const later=()=>0;gl.compileShader=later;p.detach();
  const s=p.snapshot();assert.equal(s.rows.length,3);assert.equal(s.overflow,3);
  assert.equal(s.available['gl.getProgramParameter'],false);assert.equal(gl.compileShader,later);
  assert.equal(s.restoration.find(x=>x.label==='gl.compileShader').restored,false);
});
