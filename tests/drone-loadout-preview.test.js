import test from 'node:test';
import assert from 'node:assert/strict';
import {droneSlotHtml,droneChassisArt,droneLoadoutHtml,mountDroneLoadout,droneModuleSlots} from '../src/ui2/drone-loadout.js';
test('basic and advanced chassis expose AI and universal skill module slots',()=>{
 assert.match(droneSlotHtml(),/data-open-drone/);
 assert.deepEqual(droneModuleSlots('base').map(s=>s.kind),['ai','skill','skill']);
 assert.deepEqual(droneModuleSlots('advanced').map(s=>s.kind),['ai','ai','skill','skill','skill','skill']);
 const basic=droneLoadoutHtml({owner:'Ноа',selected:'skill2'});
 assert.match(basic,/Ноа/);assert.equal((basic.match(/data-dr-module=/g)||[]).length,3);
 assert.match(basic,/Модуль навыка II/);assert.match(basic,/активную или пассивную способность/);
 const advanced=droneLoadoutHtml({chassis:'advanced',selected:'ai2'});
 assert.equal((advanced.match(/data-dr-module=/g)||[]).length,6);
 assert.equal((advanced.match(/data-dr-port=/g)||[]).length,6);
 assert.match(advanced,/ИИ-модуль II/);assert.match(advanced,/2 ИИ \/ 4 навыков/);
 assert.doesNotMatch(advanced,/Активный модуль|Пассивный модуль|data-equip|data-use|data-spend/);
});
test('chassis switch, module inspection and back action remain a visual preview',()=>{
 let listeners={},back=0;
 const mod={dataset:{drModule:'skill4'},addEventListener:(n,fn)=>listeners.module=fn};
 const model={dataset:{drChassis:'advanced'},addEventListener:(n,fn)=>listeners.chassis=fn};
 const port={dataset:{drPort:'ai2'},addEventListener:(n,fn)=>listeners['port'+n]=fn};
 const backBtn={addEventListener:(n,fn)=>listeners.back=fn};
 const container={innerHTML:'',querySelectorAll:s=>s==='[data-dr-module]'?[mod]:s==='[data-dr-port]'?[port]:[model],querySelector:s=>s==='[data-dr-back]'?backBtn:null};
 mountDroneLoadout(container,{onBack:()=>back++});listeners.chassis();listeners.module();
 assert.match(container.innerHTML,/Модуль навыка IV/);listeners.portclick();assert.match(container.innerHTML,/dr-port dr-port-active[^>]*data-dr-port="ai2"/);listeners.back();assert.equal(back,1);
});

test('physical schematic changes chassis and highlights exactly the selected bay',()=>{
 const base=droneChassisArt('base','skill2'),advanced=droneChassisArt('advanced','ai2');
 assert.match(base,/data-dr-model="base"/);assert.match(advanced,/data-dr-model="advanced"/);
 assert.notEqual(base,advanced);assert.equal((base.match(/data-dr-port=/g)||[]).length,3);assert.equal((advanced.match(/data-dr-port=/g)||[]).length,6);
 assert.equal((base.match(/dr-port-active/g)||[]).length,1);assert.match(base,/dr-port dr-port-active[^>]*data-dr-port="skill2"/);assert.match(advanced,/dr-port dr-port-active[^>]*data-dr-port="ai2"/);
});
