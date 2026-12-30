import test from 'node:test';
import assert from 'node:assert/strict';
import tree from '../assets/data/class-tree-preview.json' with { type:'json' };
import {classPassiveScale,classSkillScale,classTreeHtml,classTreeSelection,mountClassTree} from '../src/ui2/class-tree.js';

test('six classes, six unique attributes, three independent abilities each',()=>{
 assert.equal(tree.unlockLevel,3);
 assert.equal(tree.classes.length,6);
 assert.equal(new Set(tree.classes.map(c=>c.attr)).size,6);
 assert.ok(tree.classes.every(c=>c.skills.length===3));
 const skills=tree.classes.flatMap(c=>c.skills);
 assert.equal(new Set(skills.map(s=>s.id)).size,18);
 assert.equal(skills.find(s=>s.id==='marksman_aim').cooldown,3);
 assert.equal(skills.find(s=>s.id==='engineer_holo').ap,2);
 assert.equal(skills.find(s=>s.id==='engineer_hack').ap,3);
 assert.equal(skills.find(s=>s.id==='officer_assist').ap,3);
 assert.ok(!skills.some(s=>/emp|adrenaline|scout|intimidate|stim/.test(s.id)));
});
test('all 18 choices rendered and locked level remains inspectable',()=>{
 const html=classTreeHtml({level:1});
 assert.equal((html.match(/data-ct-skill=/g)||[]).length,18);
 assert.equal((html.match(/data-ct-class=/g)||[]).length,6);
 assert.match(html,/Выбор открывается на 3-м уровне/);
 assert.match(html,/не тратит очки/);
 assert.ok(!html.includes('undefined'));
 for(const c of tree.classes) for(const s of c.skills) {
  const detail=classTreeHtml({level:3,selection:{classId:c.id,skillId:s.id}});
  assert.equal((detail.match(/ct-node ct-selected/g)||[]).length,1);
  assert.ok(!detail.includes('undefined'));
  assert.match(detail,/Уровень позволяет выбрать/);
 }
});
test('selection is exclusive and remains a non-persistent preview',()=>{
 assert.deepEqual(classTreeSelection('engineer','tank_taunt'),{classId:'engineer',skillId:null});
 assert.deepEqual(classTreeSelection('engineer','engineer_holo'),{classId:'engineer',skillId:'engineer_holo'});
 const events=[]; let listeners={};
 const button={dataset:{ctOwner:'engineer',ctSkill:'engineer_holo'},addEventListener:(n,fn)=>{listeners[n]=fn}};
 const container={innerHTML:'',querySelectorAll:sel=>sel==='[data-ct-skill]'?[button]:[],querySelector:()=>null};
 mountClassTree(container,{level:1,onSelect:v=>events.push(v)});
 listeners.click();
 assert.deepEqual(events,[{classId:'engineer',skillId:'engineer_holo'}]);
 assert.match(container.innerHTML,/До 6 м/);
 assert.match(container.innerHTML,/Голограмма/);
});

test('scales use actual attributes and explicit samples only when absent',()=>{
 const skill=id=>tree.classes.flatMap(c=>c.skills).find(v=>v.id===id);
 assert.equal(classSkillScale(skill('officer_order'),{charisma:4}).value,2);
 assert.equal(classSkillScale(skill('officer_order'),{charisma:5}).value,3);
 assert.equal(classSkillScale(skill('officer_order'),{charisma:9}).value,3);
 assert.equal(classSkillScale(skill('tank_taunt'),{will:10}).value,25);
 assert.equal(classSkillScale(skill('medic_heal'),{will:7}).value,13);
 assert.equal(classSkillScale(skill('assault_charge'),{reflex:3}).value,3);
 const html=classTreeHtml({attrs:{charisma:6},selection:{classId:'officer',skillId:'officer_order'}});
 assert.match(html,/получает \+3 ОД/);
 assert.doesNotMatch(html,/при Харизме|data-ct-scale/);
 assert.match(html,/Координация/);
 assert.match(html,/\+2 м к дальности/);
 const preview=classTreeHtml({samples:{charisma:5},selection:{classId:'officer',skillId:'officer_order'}});
 assert.match(preview,/Пример: Харизма/);
 assert.match(preview,/получает \+3 ОД/);
 for(const c of tree.classes) {
  assert.ok(c.passive.kind);
  for(const s of c.skills) {
   const h=classTreeHtml({selection:{classId:c.id,skillId:s.id}});
   assert.doesNotMatch(h,/\{value\}|укрытия работают обычно|Горение \+ отравление|отдельно от успеха/i);
  }
 }
});

import {growthHtml} from '../src/ui2/growth.js';
test('growth displays six planned attributes without enabling unimplemented purchases',()=>{
 const player={name:'Noah',level:2,xp:25,points:1,hp:14,hpMax:20,attrs:{body:2,reflex:3,tech:4,perception:2,charisma:2,will:2}};
 const h=growthHtml({player,canGrow:true,needXp:100,damage:'1d6',defense:12});
 assert.equal((h.match(/class="gr-card gr-future"/g)||[]).length,0);
 assert.deepEqual([...h.matchAll(/data-spend="([^"]+)"/g)].map(m=>m[1]),['body','reflex','perception','tech','charisma','will']);
 assert.match(h,/width:25%/);
 assert.match(h,/14 \/ 20/);
 assert.match(h,/data-open-classes/);
 assert.match(h,/gr-layout/);
 assert.match(h,/gr-aside/);
 assert.doesNotMatch(growthHtml({player,canGrow:false,needXp:100}),/data-spend/);
 const all={...player,attrs:{body:2,reflex:3,tech:4,perception:2,charisma:3,will:4}};
 assert.equal((growthHtml({player:all,canGrow:true,needXp:100}).match(/data-spend=/g)||[]).length,6);
 assert.doesNotMatch(growthHtml({player:all,canGrow:true,needXp:100}),/gr-future|gr-legacy/);
});

test('class passives scale at thresholds, with limited AP refund',()=>{
 for(const c of tree.classes){
  const values=[2,5,10].map(n=>classPassiveScale(c,{[c.attr]:n}).value);
  assert.deepEqual(values,['assault','medic'].includes(c.id)?[2,3,4]:[1,2,3]);
  assert.equal(classPassiveScale(c,{}, {[c.attr]:5}).sample,true);
 }
});
