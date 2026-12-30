import test from 'node:test';
import assert from 'node:assert/strict';
import {fitArrivalTitle,stampOpening,unsupportedStencilCharacters,stencilUnits} from '../src/world/wayfinding-type.js';
import {t} from '../src/i18n.js';
import arrival from '../assets/data/world/arrival.json' with {type:'json'};

function ctx(){
 const c={font:'',calls:[],paths:[],path:[],state:[],fillStyle:'#d2b58c',
   save(){this.state.push({fillStyle:this.fillStyle,strokeStyle:this.strokeStyle});},
   restore(){Object.assign(this,this.state.pop());},
   beginPath(){this.path=[];},
   moveTo(x,y){this.path.push([x,y,'move']);},lineTo(x,y){this.path.push([x,y,'line']);},
   stroke(){this.paths.push({path:[...this.path],width:this.lineWidth,color:this.strokeStyle});},
   fillText(...args){this.calls.push(args);}
 };
 return c;
}
test('Arrival inscription is a fitted vector stencil, not standard white font or stretched text',()=>{
 const c=ctx(),r=fitArrivalTitle(c,'РЕГИСТРАЦИЯ',112,64,383,{color:'#d2b58c'});
 assert.deepEqual(r.lines,['РЕГИСТРАЦИЯ']);
 assert.equal(r.text,'РЕГИСТРАЦИЯ');assert.ok(r.width<=383&&r.height>=32);
 assert.equal(r.unsupported.length,0);assert.equal(c.calls.length,0);
 assert.ok(c.paths.length===11&&c.paths.every(p=>p.width>3&&p.color==='#d2b58c'));
 assert.ok(c.paths.some(p=>p.path.some(([x,y,kind],i)=>i&&kind==='line'&&x!==p.path[i-1][0]&&y!==p.path[i-1][1])),'diagonal vector strokes, not pixel letters');
});
test('long label fits by balancing two lines without losing the canonical text',()=>{
 const c=ctx(),label='ТЕХНИЧЕСКИЙ ОБСЛУЖИВАЮЩИЙ ОТСЕК';
 const r=fitArrivalTitle(c,label,112,64,383,{maxHeight:80});
 assert.equal(r.lines.join(' '),label);assert.equal(r.lines.length,2);assert.ok(r.width<=383);
 assert.equal(c.calls.length,0);assert.equal(r.unsupported.length,0);
});
test('ARR-ART-FINAL-01: three local dies preserve the labels and leave space between stems at gameplay scale',()=>{
 for(const opening of arrival.rooms.find(r=>r.id==='loc_main').arrivalOpenings){
   const label=t(opening.purpose||opening.label),c=ctx();
   const r=stampOpening(c,label,292,opening.purpose?50:63,403,opening.purpose?75:99,'#d6c49f');
   assert.equal(r.text,label.toUpperCase());
   assert.equal(c.calls.length,0);
   assert.equal(c.paths.length,label.replaceAll(' ','').length);
   assert.ok(r.height>42&&r.width<=403);
   let last=0;
   for(const {path,width} of c.paths){
     const xs=path.map(([x])=>x),ys=path.map(([,y])=>y);
     assert.ok(width>5&&Math.min(...xs)-width/2>last+3,label+' tracking');
     last=Math.max(...xs)+width/2;
     assert.ok(last<504&&Math.min(...ys)-width/2>7&&Math.max(...ys)+width/2<119);
   }
 }
});
test('every real Arrival wall/floor/opening label and subtitle uses the stencil glyph set',()=>{
 const labels=['R-7','REG','MED','ADM','COR','ARR','BAG','SEC','CAR','DCK','SVC','COC'];
 for(const room of arrival.rooms){
   for(const sign of room.signage||[])for(const key of ['label','short','subtitle'])if(sign[key])labels.push(t(sign[key]));
   for(const opening of room.arrivalOpenings||[])for(const key of ['label','purpose'])if(opening[key])labels.push(t(opening[key]));
 }
 for(const label of labels){
   assert.ok(label, 'translation exists');
   assert.deepEqual(unsupportedStencilCharacters(label),[],label);
   assert.ok(stencilUnits(label)>0,label);
   const c=ctx(),r=fitArrivalTitle(c,label,112,55,383,{maxHeight:70});
   assert.ok(r.width<=383+1e-6 && r.lines.join(' ')===label.toUpperCase().replace(/\s+/g,' ').trim());
   assert.equal(c.calls.length,0,label);
 }
});



test('Arrival corridor signs bind every real doorway and distinguish the return route without colour',()=>{
 const main=arrival.rooms.find(r=>r.id==='loc_main'),corridor=arrival.rooms.find(r=>r.id==='loc_corridor');
 const doors=corridor.objects.filter(o=>o.type==='door');
 assert.equal(doors.length,5);
 assert.equal(corridor.signage.length,doors.length);
 assert.deepEqual(corridor.signage.map(s=>s.door).sort(),doors.map(o=>o.id).sort());
 const titles=corridor.signage.map(s=>t(s.label)),shorts=corridor.signage.map(s=>t(s.short));
 assert.equal(new Set(titles).size,5);assert.equal(new Set(shorts).size,5);
 assert.ok(titles.every(Boolean)&&shorts.every(Boolean));
 const back=corridor.signage.find(s=>s.destination==='loc_main');
 assert.equal(back.door,'corridor_door');assert.equal(t(back.label),'ЗАЛ ПРИБЫТИЯ');
 assert.equal(t(back.short),'РЕГИСТРАЦИЯ');
 const out=main.signage.find(s=>s.destination==='loc_corridor');
 assert.equal(out.door,'main_door');assert.equal(t(out.label),'КОРИДОР');
 assert.ok(main.objects.some(o=>o.type==='door'&&o.id===out.door));
});
