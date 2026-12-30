import test from 'node:test';
import assert from 'node:assert/strict';
import {mountBaggage} from '../src/ui2/baggage.js';
class Node{
 constructor(tag){this.tag=tag;this.children=[];this.events={};this.attrs={};this.hidden=false;this.scrollTop=0;this.textContent='';}
 append(...children){this.children.push(...children);for(const c of children)c.parentNode=this}
 replaceChildren(...children){this.children=[];this.append(...children)}
 addEventListener(name,fn){this.events[name]=fn}
 setAttribute(k,v){this.attrs[k]=v}
 focus(){}
}
const all=(node,cls)=>[...(node.className===cls?[node]:[]),...node.children.flatMap(c=>all(c,cls))];
test('actual baggage window starts empty, supports both directions and whole stack, failure stays open, closes cleanly',()=>{
 const previous=globalThis.document;globalThis.document={createElement:tag=>new Node(tag)};
 try{
  const host=new Node('main');let changes=0,closed=0,inv=3,stored=0,fail=false;const calls=[];
  const ui=mountBaggage(host,{onOpenChange:()=>changes++});
  ui.open(()=>({inventory:inv?[{id:'medkit',count:inv}]:[],stored:stored?[{id:'medkit',count:stored}]:[]}),arg=>{
   calls.push(arg);if(fail)return {ok:false,error:'baggage_missing'};
   if(arg.direction==='deposit'){inv-=arg.count;stored+=arg.count}else{stored-=arg.count;inv+=arg.count}
   return {ok:true};
  },()=>closed++);
  assert.equal(ui.isOpen(),true);assert.equal(calls.length,0);
  assert.equal(all(host,'baggage-one').length,0); // combined CSS class looked up below
  const rows=()=>all(host,'loot-item baggage-one');
  const stacks=()=>all(host,'baggage-stack');
  assert.equal(rows().length,1);assert.equal(stacks().length,1);
  rows()[0].events.click();assert.deepEqual(calls.at(-1),{id:'medkit',direction:'deposit',count:1});
  assert.equal(inv,2);assert.equal(stored,1);assert.equal(rows().length,2);
  stacks()[0].events.click();assert.deepEqual(calls.at(-1),{id:'medkit',direction:'deposit',count:2});
  assert.equal(inv,0);assert.equal(stored,3);assert.equal(rows().length,1);
  fail=true;rows()[0].events.click();assert.equal(ui.isOpen(),true);assert.equal(stored,3);
  assert.equal(all(host,'loot-hint')[0].textContent,'Предметов недостаточно.');
  fail=false;stacks()[0].events.click();assert.deepEqual(calls.at(-1),{id:'medkit',direction:'withdraw',count:3});
  assert.equal(inv,3);assert.equal(stored,0);assert.equal(ui.isOpen(),true);
  all(host,'loot-close')[0].events.click();assert.equal(ui.isOpen(),false);assert.equal(closed,1);assert.equal(changes,2);
 }finally{globalThis.document=previous}
});

test('bulk buttons act on their own columns, disable empty direction, and keep window open',()=>{
 const previous=globalThis.document;globalThis.document={createElement:tag=>new Node(tag)};
 try{
  const host=new Node('main');let changes=0,closed=0,transferred=0,fail=false;
  let inv=[{id:'medkit',count:3},{id:'stimulator',count:2}],stored=[];const calls=[];
  const ui=mountBaggage(host,{onOpenChange:()=>changes++,onTransfer:()=>transferred++});
  ui.open(()=>({inventory:[...inv,{id:'masklink',count:1}],stored}),arg=>{
   calls.push(arg);if(fail)return {ok:false,error:'baggage_no_space'};
   if(arg.direction==='deposit'){stored=inv;inv=[]}else{inv=stored;stored=[]}
   return {ok:true};
  },()=>closed++);
  const [deposit,withdraw]=all(host,'loot-all baggage-all');
  assert.equal(deposit.textContent,'Положить всё');assert.equal(withdraw.textContent,'Взять всё');
  assert.equal(deposit.disabled,false);assert.equal(withdraw.disabled,true);
  withdraw.events.click();assert.equal(calls.length,0);
  fail=true;deposit.events.click();assert.equal(transferred,0);assert.equal(deposit.disabled,false);assert.equal(ui.isOpen(),true);
  fail=false;deposit.events.click();assert.deepEqual(calls.at(-1),{direction:'deposit',all:true});
  assert.equal(transferred,1);assert.equal(deposit.disabled,true);assert.equal(withdraw.disabled,false);
  const n=calls.length;deposit.events.click();assert.equal(calls.length,n);
  withdraw.events.click();assert.deepEqual(calls.at(-1),{direction:'withdraw',all:true});
  assert.equal(transferred,2);assert.equal(deposit.disabled,false);assert.equal(withdraw.disabled,true);
  assert.equal(ui.isOpen(),true);assert.equal(closed,0);assert.equal(changes,1);
  ui.close();deposit.events.click();assert.equal(calls.length,n+1);assert.equal(closed,1);
 }finally{globalThis.document=previous}
});
