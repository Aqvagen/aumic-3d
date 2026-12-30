import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {t} from '../src/i18n.js';
const source=readFileSync(new URL('../src/engine.js',import.meta.url),'utf8').replace(/\r\n/g,'\n');
const start=source.indexOf('function battleFieldAt('),end=source.indexOf('\n}',start);
const fn=source.slice(start,end+2);
test('actual field tooltip reports every visible active distinct type without disclosing hidden or expired fields',()=>{
 const cell={i:1,j:1},hazards=[
  {...cell,type:'electric',turns:2},{...cell,type:'electric',turns:1},
  {...cell,type:'steam',turns:2},{...cell,type:'fire',turns:0},
  {i:2,j:1,type:'acid',turns:2}
 ];
 const smoke=[{...cell,turns:2}],vents=[{...cell}];
 let visible=Uint8Array.of(1,1,1,1,1,1);
 const battle={grid:{w:3,h:2},visibilityCells:()=>({visible}),hazardCells:()=>hazards,smokeCells:()=>smoke,ventCells:()=>vents};
 const ctx={battle};runInNewContext(fn,ctx);
 const keys=()=>Array.from(ctx.battleFieldAt(cell));
 assert.deepEqual(keys(),['combat.field_electric','combat.field_steam','combat.field_smoke','combat.field_vent']);
 assert.equal(t(keys()[0]),'Электрическое поле: перегрузка');assert.equal(t(keys()[1]),'Пар: дезориентация');
 visible[4]=0;assert.deepEqual(keys(),[]);
 visible[4]=1;hazards[0].turns=0;hazards[1].turns=0;smoke[0].turns=0;
 assert.deepEqual(keys(),['combat.field_steam','combat.field_vent']);
 hazards[2].type='unknown';assert.deepEqual(keys(),['combat.field_hazard','combat.field_vent']);
 hazards[2].type='toString';assert.deepEqual(keys(),['combat.field_hazard','combat.field_vent']);
 hazards[2].type='acid';assert.deepEqual(keys(),['combat.field_acid','combat.field_vent']);
 hazards[2].type='fire';assert.deepEqual(keys(),['combat.field_fire','combat.field_vent']);
 assert.deepEqual(Array.from(ctx.battleFieldAt({i:-1,j:1})),[]);
 assert.match(source,/label: \[cover,\.\.\.fieldKeys\.map\(key=>t\(key\)\)\]\.filter\(Boolean\)\.join\(' · '\)/);
});
