import test from 'node:test';
import assert from 'node:assert/strict';
import {growthHtml} from '../src/ui2/growth.js';
import {emptyProgression,chooseClassSkill} from '../src/core/progression.js';

const hint=({level,progression=emptyProgression(),canChooseClass=true})=>{
 const html=growthHtml({player:{level,progression,attrs:{body:2,reflex:2,tech:2,perception:2,charisma:2,will:2},access:0},canGrow:true,canChooseClass});
 assert.match(html,/data-open-classes/); // inspect remains available in every state
 return html.match(/<div class="gr-class-link"><span>([^<]+)<\/span>/)?.[1];
};
test('development class hint follows actual unspent milestones, not just level>=3',()=>{
 assert.equal(hint({level:2}),'Специализация открывается на уровне 3');
 assert.equal(hint({level:3}),'Выбор специализации доступен с этого уровня');
 const first=chooseClassSkill(emptyProgression(),3,'tank','tank_taunt').progression;
 for(const level of [3,4,5])assert.equal(hint({level,progression:first}),'Следующий выбор специализации на уровне 6');
 assert.equal(hint({level:6,progression:first}),'Выбор специализации доступен с этого уровня');
 assert.equal(hint({level:6,progression:first,canChooseClass:false}),'Выбор специализации доступен активному герою вне боя');
 const second=chooseClassSkill(first,6,'engineer','engineer_hack').progression;
 for(const level of [6,7,8])assert.equal(hint({level,progression:second}),'Оба выбора специализации использованы');
 assert.equal(hint({level:8,progression:emptyProgression()}),'Выбор специализации доступен с этого уровня','delayed level3 choice remains valid');
});
