import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import { slotIdentity, moveSkillbarSlot, skillbarAbilityIds, peaceSkillbarSlotsOf } from '../src/core/skillbar-order.js';
import { mountCombat, slotReason } from '../src/ui2/combat.js';
import { battleSlotsOf } from '../src/combat/scene.js';
import { createSkillbarDrag } from '../src/ui2/skillbar-drag.js';
import {t} from '../src/i18n.js';

globalThis.window = globalThis.window || {};
globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem() {}, removeItem() {} };
const {
  State, Save, Game, normalizeSkillbarOrders, skillbarOrderOf, skillbarSlotsForMember
} = await import('../src/core.js');
const { getState, setState } = await import('../src/core/state.js');

const R = { kind: 'attack', id: 'attack', hand: 'handR' };
const L = { kind: 'attack', id: 'attack', hand: 'handL' };
const A = { kind: 'ability', id: 'skill_a' };
const B = { kind: 'ability', id: 'skill_b' };
const C = { kind: 'ability', id: 'skill_c' };
const M = { kind: 'ability', id: 'medkit' };
const keysOf = (slots) => slots.map(slotIdentity);

test('skillbar: персональный порядок, индексы и горячие клавиши', () => {
  const orders = {
    noa: ['ability:skill_b', 'attack:handR'],
    mira: ['ability:medkit', 'ability:skill_a']
  };
  const noa = skillbarSlotsForMember(orders, 'noa', [R, A, B]);
  assert.deepEqual(keysOf(noa), ['ability:skill_b', 'attack:handR', 'ability:skill_a']);
  /* Digit1..3 -> индексы 0..2 того же упорядоченного списка */
  const hotkeys = ['Digit1', 'Digit2', 'Digit3'].map((code) => +code.slice(5) - 1);
  assert.deepEqual(hotkeys.map((i) => slotIdentity(noa[i])),
    ['ability:skill_b', 'attack:handR', 'ability:skill_a']);

  const mira = skillbarSlotsForMember(orders, 'mira', [R, A, B, M]);
  assert.deepEqual(keysOf(mira), ['ability:medkit', 'ability:skill_a', 'attack:handR', 'ability:skill_b']);
  /* у героя без сохранённого порядка — прежний порядок данных */
  assert.deepEqual(keysOf(skillbarSlotsForMember(orders, 'lena', [R, A, B])),
    ['attack:handR', 'ability:skill_a', 'ability:skill_b']);
  /* новый навык дописывается в конец, старый порядок не пропадает */
  assert.deepEqual(keysOf(skillbarSlotsForMember(orders, 'noa', [R, A, B, C])),
    ['ability:skill_b', 'attack:handR', 'ability:skill_a', 'ability:skill_c']);

  /* перестановка по стабильным ID меняет только порядок своего героя */
  const moved = moveSkillbarSlot(skillbarOrderOf(orders, 'noa'), [R, A, B], 'attack:handR', 'ability:skill_a');
  assert.deepEqual(moved, ['ability:skill_b', 'ability:skill_a', 'attack:handR']);
  assert.deepEqual(skillbarOrderOf(orders, 'noa'), ['ability:skill_b', 'attack:handR']);
  assert.deepEqual(skillbarOrderOf(orders, 'mira'), ['ability:medkit', 'ability:skill_a']);
  assert.deepEqual(keysOf(skillbarSlotsForMember(orders, 'lena', [L, A])),
    ['attack:handL', 'ability:skill_a']);
});

test('skillbar: раздельное сохранение, старый сейв и очистка мусора', () => {
  const before = structuredClone(getState());
  try {
    Game.newGame(1, { intro: false });
    assert.deepEqual(State.player.skillbarOrders, {});

    /* старый сейв без поля работает */
    assert.equal(Save.apply({ v: 3, player: { hpMax: 40, hp: 40 } }), true);
    assert.deepEqual(State.player.skillbarOrders, {});

    const oldSave = JSON.parse(JSON.stringify({
      v: 3,
      player: {
        hero: 'noa', hp: 40, hpMax: 40, location: 'loc_main', pos: { x: 0, z: 0 }, facing: 0,
        skillbarOrders: {
          noa: ['ability:skill_b', 'junk', 'attack:handR', 'attack:handR', 7],
          mira: ['ability:medkit'],
          broken: 'not-array'
        }
      }
    }));
    assert.equal(Save.apply(oldSave), true);
    assert.deepEqual(State.player.skillbarOrders, {
      noa: ['ability:skill_b', 'attack:handR'],
      mira: ['ability:medkit']
    });
    /* массивы героев независимы */
    State.player.skillbarOrders.noa.push('ability:skill_a');
    assert.deepEqual(State.player.skillbarOrders.mira, ['ability:medkit']);

    const saved = JSON.parse(Save.exportJSON());
    assert.deepEqual(saved.player.skillbarOrders, {
      noa: ['ability:skill_b', 'attack:handR', 'ability:skill_a'],
      mira: ['ability:medkit']
    });
    State.player.skillbarOrders.noa.length = 0;
    assert.deepEqual(saved.player.skillbarOrders.noa, ['ability:skill_b', 'attack:handR', 'ability:skill_a']);

    assert.equal(Save.apply(saved), true);
    assert.deepEqual(State.player.skillbarOrders, {
      noa: ['ability:skill_b', 'attack:handR', 'ability:skill_a'],
      mira: ['ability:medkit']
    });
    State.player.skillbarOrders.noa.push('ability:skill_c');
    assert.deepEqual(State.player.skillbarOrders.mira, ['ability:medkit']);

    /* нормализация не мутирует вход и не пропускает служебные ключи */
    const raw = JSON.parse('{"noa":["attack:handR","ability:skill_a","attack:handR"],"__proto__":["attack:handL"],"constructor":["ability:skill_b"],"mira":42}');
    const snapshot = JSON.stringify(raw);
    const normalized = normalizeSkillbarOrders(raw);
    assert.deepEqual(normalized, { noa: ['attack:handR', 'ability:skill_a'] });
    assert.equal(JSON.stringify(raw), snapshot);
    assert.equal(Object.keys(normalized).includes('__proto__'), false);
    assert.equal(Object.keys(normalized).includes('constructor'), false);
  } finally {
    setState(before);
  }
});

class Element {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.dataset = {};
    this.handlers = {};
    this.className = '';
    this.style = { setProperty(name,value) { this[name] = value; }, removeProperty(name) { delete this[name]; } };
    const names = new Set();
    this.classList = {
      add: (x) => names.add(x),
      remove: (x) => names.delete(x),
      contains: (x) => names.has(x),
      toggle: (x, on) => on === undefined
        ? (names.has(x) ? names.delete(x) : names.add(x))
        : (on ? names.add(x) : names.delete(x))
    };
  }
  set innerHTML(value) { this._html = value; if (!value) this.children = []; }
  get innerHTML() { return this._html || ''; }
  appendChild(node) { node.parent=this;this.children.push(node); return node; }
  append(...nodes) { for (const node of nodes) this.appendChild(node); }
  setAttribute(name, value) { this[name] = value; }
  getAttribute(name) { return this[name]??(name.startsWith('data-')?this.dataset[name.slice(5).replace(/-([a-z])/g,(_,x)=>x.toUpperCase())]:null); }
  removeAttribute(name) { delete this[name]; }
  contains(node){for(let n=node;n;n=n.parent)if(n===this)return true;return false;}
  closest(selector){
    const m=selector.match(/^\.([\w-]+)(?:\[(data-[\w-]+)\])?$/);
    if(!m)return null;
    for(let n=this;n;n=n.parent)if(n.matches('.'+m[1])&&(!m[2]||n.getAttribute(m[2])!=null))return n;
    return null;
  }
  
  addEventListener(kind, fn) { this.handlers[kind] = fn; }
  matches(selector) {
    const attr=selector.match(/^\[([\w-]+)="([^"]+)"\]$/);
    if(attr)return this.getAttribute(attr[1])===attr[2];
    return selector.startsWith('.') && this.className.split(' ').includes(selector.slice(1));
  }
  getBoundingClientRect(){return {left:100,top:500,width:60,height:70}}
  querySelector(selector) {
    for (const child of this.children) {
      if (child.matches(selector)) return child;
      const nested = child.querySelector(selector);
      if (nested) return nested;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.matches(selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
}

function withDom(fn) {
  const saved = new Map(['document', 'location', 'ResizeObserver'].map((key) => [key, globalThis[key]]));
  const body = new Element('body');
  globalThis.document = { body, createElement: (tag) => new Element(tag), querySelectorAll: () => [] };
  globalThis.location = { search: '' };
  globalThis.ResizeObserver = class { observe() {} };
  try {
    return fn(body);
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
}

function peaceState(overrides = {}) {
  const slots = [
    { kind: 'attack', id: 'attack', hand: 'handR', ap: 1, label: 'combat.attack' },
    { kind: 'ability', id: 'skill_a', ap: 1, label: 'Skill A' },
    { kind: 'ability', id: 'skill_b', ap: 1, label: 'Skill B' }
  ];
  return {
    idle: true, busy: false, canAct: true, apLeft: 4, apMax: 4,
    movedThisTurn: false, medkits: 1, slotOwner: 'noa',
    slots, hint: 'peek', ...overrides
  };
}

test('skillbar: редактирование вне боя не запускает способности', () => {
  withDom(() => {
    const calls = [];
    const edits = [];
    const moves = [];
    let resets = 0;
    const screen = mountCombat(globalThis.document.body, {
      onSlot: (i) => calls.push(['slot', i]),
      onOrderMove: (from, to) => moves.push([from, to]),
      onOrderReset: () => { resets += 1; },
      onOrderEdit: (active) => edits.push(active)
    });
    screen.show(peaceState());
    const edit = screen.root.querySelector('.b2d-slot-edit');
    assert.ok(edit);
    assert.ok(edit.title);
    assert.ok(edit['aria-label']);
    assert.equal(edit['aria-pressed'], 'false');
    assert.equal(screen.isOrderEditing(), false);

    edit.handlers.click();
    assert.equal(screen.isOrderEditing(), true);
    assert.equal(screen.isOrderEditing('noa'), true);
    assert.equal(screen.isOrderEditing('mira'), false);
    assert.deepEqual(edits, [true]);
    assert.equal(edit['aria-pressed'], 'true');

    let buttons = screen.root.querySelectorAll('.b2d-slot__btn');
    assert.equal(buttons.length, 3);
    buttons[1].handlers.click();  /* источник — способность A */
    assert.deepEqual(calls, []);
    assert.deepEqual(moves, []);
    buttons = screen.root.querySelectorAll('.b2d-slot__btn');
    assert.match(buttons[1].className, /is-order-source/);
    assert.equal(buttons[1]['aria-pressed'], 'true');

    buttons[2].handlers.click();  /* цель — способность B */
    assert.deepEqual(moves, [['ability:skill_a', 'ability:skill_b']]);
    assert.deepEqual(calls, []);
    buttons = screen.root.querySelectorAll('.b2d-slot__btn');
    assert.equal(buttons.some((b) => /is-order-source/.test(b.className)), false);

    /* повторный клик по источнику снимает выбор, не вызывая навык */
    buttons[0].handlers.click();
    buttons = screen.root.querySelectorAll('.b2d-slot__btn');
    buttons[0].handlers.click();
    assert.deepEqual(moves, [['ability:skill_a', 'ability:skill_b']]);
    assert.deepEqual(calls, []);

    const reset = screen.root.querySelector('.b2d-order-reset');
    assert.ok(reset);
    assert.equal(reset.hidden, false);
    reset.handlers.click();
    assert.equal(resets, 1);
    assert.deepEqual(calls, []);

    edit.handlers.click();  /* явный выход */
    assert.equal(screen.isOrderEditing(), false);
    assert.deepEqual(edits, [true, false]);
    assert.equal(reset.hidden, true);
    buttons = screen.root.querySelectorAll('.b2d-slot__btn');
    buttons[0].handlers.click();
    assert.deepEqual(calls, [['slot', 0]]);

    /* в бою редактирование недоступно, слоты работают как раньше */
    screen.show(peaceState({ idle: false, queue: [], round: 1 }));
    assert.equal(screen.isOrderEditing(), false);
    const tools = screen.root.querySelector('.b2d-order-tools');
    assert.equal(tools.hidden, false);
    assert.equal(edit['aria-pressed'],'false');
    buttons = screen.root.querySelectorAll('.b2d-slot__btn');
    buttons[0].handlers.click();
    assert.deepEqual(calls, [['slot', 0], ['slot', 0]]);
    edit.handlers.click();
    assert.equal(screen.isOrderEditing('noa'), true);
    buttons = screen.root.querySelectorAll('.b2d-slot__btn');
    buttons[0].handlers.click();
    assert.deepEqual(calls, [['slot', 0], ['slot', 0]]);
    edit.handlers.click();
    assert.equal(screen.isOrderEditing(), false);
    assert.deepEqual(edits,[true,false,true,false]);
    screen.close();
  });
});

test('skillbar: перенос между страницами без активации способности', () => {
  withDom(() => {
    const calls = [];
    const moves = [];
    const screen = mountCombat(globalThis.document.body, {
      onSlot: (i) => calls.push(i),
      onOrderMove: (from, to) => moves.push([from, to])
    });
    const slots = Array.from({ length: 9 }, (_, i) => ({
      kind: 'ability', id: 'skill_' + i, ap: 1, label: 'Skill ' + i
    }));
    screen.show(peaceState({ slots }));
    screen.root.querySelector('.b2d-slot-edit').handlers.click();

    let buttons = screen.root.querySelectorAll('.b2d-slot__btn');
    assert.equal(buttons.length, 8);
    buttons[0].handlers.click();  /* источник на первой странице */
    const nav = screen.root.querySelectorAll('.b2d-rows__btn');
    assert.equal(nav.length, 3);
    nav[1].handlers.click();      /* следующая страница */
    assert.deepEqual(calls, []);
    buttons = screen.root.querySelectorAll('.b2d-slot__btn');
    assert.equal(buttons.length, 1);
    buttons[0].handlers.click();  /* цель — девятый слот */
    assert.deepEqual(moves, [['ability:skill_0', 'ability:skill_8']]);
    assert.deepEqual(calls, []);
    screen.close();
  });
});


test('skillbar: editing exposes learned combat-only and drone skills without expanding peaceful actions', () => {
  const ids = ['medkit', 'shove', 'buff', 'drone_adrenaline', 'stun'];
  const data = { abilities: {
    medkit: {effect:{heal:1}}, shove: {effect:{}}, buff: {effect:{buff:true}},
    drone_adrenaline: {drone:true,effect:{damage:1}}, stun: {effect:{damage:1,stunClass:'organic'}}
  }};
  assert.deepEqual(skillbarAbilityIds(ids,data,false), ['medkit','shove']);
  const all = skillbarAbilityIds(ids,data,true);
  assert.deepEqual(all,ids);
  assert.notEqual(all,ids);
  const skills = all.map(id=>({kind:'ability',id}));
  const next = moveSkillbarSlot([],skills,'ability:drone_adrenaline','ability:shove');
  assert.equal(next[1],'ability:drone_adrenaline');
  assert.deepEqual(skillbarAbilityIds(ids,data,false), ['medkit','shove']);
});

test('skillbar drag: mouse threshold, same-key/invalid/owner/battle cancel and click suppression',()=>{
 let actor='noa',peace=true,unlocked=true,clock=0;const changes=[],ends=[];
 const drag=createSkillbarDrag({canStart:()=>peace,canReorder:()=>unlocked,owner:()=>actor,canDrop:(a,b)=>b==='B',onDrop:(a,b)=>{assert.equal(drag.active,true);changes.push([a,b]);},onEnd:(g,cancelled)=>ends.push(cancelled),clock:()=>clock});
 const e=(x,overrides={})=>({pointerId:1,pointerType:'mouse',button:0,buttons:1,isPrimary:true,clientX:x,clientY:0,...overrides});
 assert.equal(drag.press(e(0,{pointerType:'touch'}),'A'),false);
 drag.press(e(0),'A');assert.equal(drag.move(e(4)),false);assert.equal(drag.release(e(4),'B'),false);assert.equal(drag.consumeClick({detail:1}),false);
 drag.press(e(0),'A');assert.equal(drag.move(e(7)),true);assert.equal(drag.release(e(7),'B'),true);
 assert.deepEqual(changes,[['A','B']]);assert.equal(drag.consumeClick({detail:0}),false);assert.equal(drag.consumeClick({detail:1}),true);
 drag.press(e(0),'A');drag.move(e(7));drag.release(e(7),'A');
 drag.press(e(0),'A');drag.move(e(7));drag.release(e(7),'unknown');
 drag.press(e(0),'A');drag.move(e(7));actor='mira';drag.validate();
 assert.equal(drag.active,false);assert.equal(drag.release(e(7),'B'),false);
 actor='noa';drag.press(e(0),'A');drag.move(e(7));peace=false;drag.validate();
 assert.equal(drag.active,false);assert.equal(drag.press(e(0),'A'),false);
 assert.deepEqual(changes,[['A','B']]);assert.equal(ends.length,5);
 peace=true;unlocked=false;drag.press(e(0),'A');assert.equal(drag.move(e(12)),true);
 assert.equal(drag.reordering,false);assert.equal(drag.release(e(0),'A'),true);assert.equal(drag.consumeClick({detail:1}),true);
 assert.deepEqual(changes,[['A','B']]);
});

test('skillbar lock: actual mounted peace/battle drag persists per actor, locked actions work, transitions lock',()=>{
 withDom(()=>{
  const saved=globalThis.window,handlers={};globalThis.window={...saved,innerWidth:1280,innerHeight:720,addEventListener:(kind,fn)=>handlers[kind]=fn};
  try{
   let target=null,member='noa',peace=true,canAct=true;
   document.elementFromPoint=()=>target;
   const orders={mira:['ability:skill_b']},calls=[],moves=[],edits=[];
   const base=peaceState().slots;
   const current=()=>peaceState({idle:peace,canAct,slotOwner:member,slots:skillbarSlotsForMember(orders,member,base)});
   let screen;screen=mountCombat(document.body,{
    onSlot:i=>calls.push(i),onOrderEdit:active=>{edits.push(active);screen.setView(current());},
    onOrderMove:(from,to)=>{assert.equal(screen.isOrderEditing(member),true);moves.push([member,from,to]);orders[member]=moveSkillbarSlot(skillbarOrderOf(orders,member),base,from,to);screen.setView(current());}
   });
   screen.show(current());const bar=screen.root.querySelector('.b2d-slots'),pips=screen.root.querySelector('.b2d-pips'),lock=screen.root.querySelector('.b2d-slot-edit');
   assert.equal(pips.hidden,true);assert.equal(pips.innerHTML,'');assert.equal(lock['aria-pressed'],'false');
   const buttons=()=>screen.root.querySelectorAll('.b2d-slot__btn');
   const e=(x,target,extra={})=>({pointerId:5,pointerType:'mouse',button:0,buttons:1,isPrimary:true,clientX:x,clientY:20,target,detail:1,preventDefault(){this.prevented=true},stopPropagation(){},stopImmediatePropagation(){},...extra});
   const begin=()=>{const source=buttons()[0];handlers.pointerdown(e(5,source));bar.handlers.pointerdown(e(5,source));target=buttons()[1];handlers.pointermove(e(30,target));};
   // A locked slot never reorders, even if a mouse sweeps across the bar.
   begin();target=buttons()[0];handlers.pointerup(e(5,target,{buttons:0}));assert.equal(moves.length,0);
   const lockedDragClick=e(5,target);handlers.click(lockedDragClick);assert.equal(lockedDragClick.prevented,true);assert.deepEqual(calls,[]);
   lock.handlers.click();assert.equal(screen.isOrderEditing('noa'),true);assert.equal(lock['aria-pressed'],'true');
   begin();target=buttons()[2];handlers.pointermove(e(120,target));assert.ok(target.classList.contains('is-drag-target'));
   const up=e(120,target,{buttons:0});handlers.pointerup(up);assert.equal(up.prevented,true);
   const click=e(120,target);handlers.click(click);assert.equal(click.prevented,true);
   assert.deepEqual(moves,[['noa','attack:handR','ability:skill_b']]);assert.deepEqual(calls,[]);
   assert.deepEqual(orders.noa,['ability:skill_a','ability:skill_b','attack:handR']);assert.deepEqual(orders.mira,['ability:skill_b']);
   assert.equal(screen.isOrderEditing('noa'),true);
   // A plain click while unlocked is not an activation.
   buttons()[0].handlers.click(e(5,buttons()[0]));assert.deepEqual(calls,[]);
   lock.handlers.click();assert.equal(screen.isOrderEditing(),false);
   const b=buttons()[0];handlers.pointerdown(e(5,b));bar.handlers.pointerdown(e(5,b));handlers.pointerup(e(5,b,{buttons:0}));b.handlers.click(e(5,b));
   assert.deepEqual(calls,[0]);assert.deepEqual(edits,[true,false]);
   // Entering combat locks automatically even if the peaceful lock was open.
   lock.handlers.click();peace=false;screen.setView(current());assert.equal(screen.isOrderEditing(),false);assert.equal(lock['aria-pressed'],'false');
   assert.equal(pips.hidden,false);assert.ok(pips.innerHTML.includes('ОД'));
   lock.handlers.click();assert.equal(screen.isOrderEditing('noa'),true);
   begin();target=buttons()[2];handlers.pointermove(e(120,target));handlers.pointerup(e(120,target,{buttons:0}));
   assert.equal(moves.length,2);assert.equal(moves[1][0],'noa');assert.equal(screen.isOrderEditing(),true);
   // Changing actor or losing actionable turn cancels and locks without saving.
   begin();member='mira';screen.setView(current());assert.equal(screen.isOrderEditing(),false);handlers.pointerup(e(30,target,{buttons:0}));
   assert.deepEqual(orders.mira,['ability:skill_b']);lock.handlers.click();
   begin();canAct=false;screen.setView(current());assert.equal(screen.isOrderEditing(),false);assert.equal(lock['aria-pressed'],'false');
   const stopped=e(30,target);handlers.click(stopped);assert.equal(stopped.prevented,true);assert.equal(moves.length,2);assert.deepEqual(calls,[0]);
   screen.close();
  }finally{globalThis.window=saved;}
 });
});

test('skillbar combat persistence guard is current hero only, hotkeys/world actions blocked during unlock, no midfight autosave',()=>{
 const engine=readFileSync(new URL('../src/engine.js',import.meta.url),'utf8');
 const helper=engine.slice(engine.indexOf('function skillbarEditingUnit()'),engine.indexOf('/* ── данные боя')>-1?engine.indexOf('/* ── данные боя'):engine.indexOf('function combatKeyOfItem'));
 assert.match(helper,/const cur=battle.current\(\)/);
 assert.match(helper,/cur.kind!=='hero'/);assert.match(helper,/Battle.screen\?\.isOrderEditing\?\.\(cur.id\)/);
 assert.match(helper,/if \(battle\) refreshBattle\(\);\s*else \{ if \(State.started\) Save.save\(true\)/);
 assert.match(engine,/function useBattleSlot\(index\) \{\s*if \(Battle.screen\?\.isOrderEditing\?\.\(\)\) return/);
 assert.match(engine,/function battleClick\(cx, cy\) \{\s*if \(!battle\) return false;\s*if \(Battle.screen\?\.isOrderEditing\?\.\(\)\) return true/);
 assert.match(engine,/slotOwner: cur\?\.kind==='hero' \? cur.id : ''/);
 assert.match(engine,/const slot = peaceSlotsFor\(hero\)\[index\]/);

});

test('skillbar lock never changes the real peace five-to-eight loadout or action indices',()=>{
 const COMBAT=JSON.parse(readFileSync(new URL('../assets/data/combat.json',import.meta.url),'utf8'));
 const abilities=['shove','medkit','grenade_thermal','grenade_frag','grenade_flash','grenade_paralytic','grenade_acid'];
 const hero={id:'noa',kind:'hero',side:'party',abilities,weapons:{handR:'cfsting'},attrs:{body:2,reflex:2},items:{
  medkit:1,grenade_thermal:1,grenade_frag:1,grenade_flash:1,grenade_paralytic:1,grenade_acid:1
 }};
 // Actual battleSlotsOf constructs the weapon + seven learned/item abilities.
 const opts={combatData:COMBAT,inBattle:false};
 const oldLocked=battleSlotsOf({...hero,abilities:skillbarAbilityIds(abilities,COMBAT,false)},opts);
 const full=battleSlotsOf(hero,opts);
 assert.equal(oldLocked.length,5);assert.equal(full.length,8);
 const locked=peaceSkillbarSlotsOf(full,abilities,COMBAT),unlocked=peaceSkillbarSlotsOf(full,abilities,COMBAT);
 assert.deepEqual(keysOf(locked),keysOf(unlocked));assert.equal(locked.length,8);
 assert.deepEqual(locked.filter(x=>x.peaceBlocked).map(x=>x.id),[]); // shared supported peaceful-area predicate
 assert.ok(peaceSkillbarSlotsOf([{kind:'ability',id:'assault_charge',picksCell:true}],['assault_charge'],COMBAT)[0].peaceBlocked);
 assert.ok(locked.find(x=>x.id==='shove')&&!locked.find(x=>x.id==='shove').peaceBlocked);
 const saved=moveSkillbarSlot([],full,'ability:grenade_flash','ability:shove');
 const reordered=peaceSkillbarSlotsOf(skillbarSlotsForMember({noa:saved},'noa',full),abilities,COMBAT);
 assert.equal(reordered[1].id,'grenade_flash');assert.notEqual(reordered[1].peaceBlocked,true);
 assert.deepEqual(keysOf(reordered),keysOf(skillbarSlotsForMember({noa:saved},'noa',full)));
 withDom(()=>{
  let calls=[];const screen=mountCombat(document.body,{onSlot:i=>calls.push(i)});
  screen.show(peaceState({slots:locked}));const lock=screen.root.querySelector('.b2d-slot-edit');
  const keys=()=>screen.root.querySelectorAll('.b2d-slot__btn').map(b=>b.getAttribute('data-order-key'));
  const before=keys();assert.equal(before.length,8);assert.equal(screen.root.querySelectorAll('.b2d-rows__btn').length,0);
  lock.handlers.click();assert.deepEqual(keys(),before);
  lock.handlers.click();assert.deepEqual(keys(),before);
  const unavailable=screen.root.querySelectorAll('.b2d-slot__btn').find(b=>b.getAttribute('data-order-key')==='ability:grenade_flash');
  assert.doesNotMatch(unavailable.className,/is-peace-unavailable/);assert.notEqual(unavailable['aria-disabled'],'true');
  assert.deepEqual(calls,[]);screen.close();
 });
});

test('skillbar lock preserves eight-slot width and page when more than eight skills are present',()=>{
 withDom(()=>{
  const slots=Array.from({length:10},(_,i)=>({kind:'ability',id:'skill_'+i,ap:1,label:'Skill '+i}));
  const used=[],screen=mountCombat(document.body,{onSlot:i=>used.push(i)});
  screen.show(peaceState({slots}));
  const bar=screen.root.querySelector('.b2d-slots'),lock=screen.root.querySelector('.b2d-slot-edit');
  const nav=()=>screen.root.querySelectorAll('.b2d-rows__btn');
  const visible=()=>screen.root.querySelectorAll('.b2d-slot__btn').map(b=>[b.getAttribute('data-slot'),b.getAttribute('data-order-key')]);
  const width=()=>bar.style['--peace-count'];
  assert.equal(width(),'8');assert.equal(visible().length,8);assert.equal(nav().length,3);
  assert.equal(nav()[1].disabled,false);nav()[1].handlers.click();
  const page=visible();assert.deepEqual(page,[['8','ability:skill_8'],['9','ability:skill_9']]);assert.equal(width(),'8');
  lock.handlers.click();assert.deepEqual(visible(),page);assert.equal(width(),'8');assert.equal(nav().length,3);assert.equal(nav()[0].disabled,false);
  lock.handlers.click();assert.deepEqual(visible(),page);assert.equal(width(),'8');
  screen.root.querySelectorAll('.b2d-slot__btn')[0].handlers.click();assert.deepEqual(used,[8]);
  nav()[0].handlers.click();assert.equal(visible().length,8);assert.equal(width(),'8');screen.close();
 });
});

test('ordinary skillbar hides persistent key instructions but retains contextual cue and full hover/focus popup when locked/unlocked',()=>{
  withDom(()=>{
    const screen=mountCombat(document.body,{onSlot:()=>assert.fail('hover/focus must not activate skills')});
    const label='Полное длинное название способности без сокращения',desc='Полное описание способности.';
    const long={kind:'ability',id:'skill_long',name:label,label,desc,ap:2};
    const state=peaceState({slots:[long],hint:t('combat.peace_hint')});
    screen.show(state);
    const hint=screen.root.querySelector('.b2d-hint'),tip=screen.root.querySelector('.b2d-qtip--slot'),slots=screen.root.querySelector('.b2d-slots');
    assert.ok(hint.hidden);assert.equal(hint.textContent,'');assert.equal(screen.root.classList.contains('has-command-notice'),false);
    assert.equal(tip['role'],'tooltip');assert(tip.hidden);
    let button=slots.querySelector('.b2d-slot__btn');
    slots.handlers.mouseover({target:button});
    assert.equal(tip.hidden,false);assert(tip.innerHTML.includes(label));assert(tip.innerHTML.includes(desc));
    slots.handlers.mouseout({target:button,relatedTarget:null});assert.equal(tip.hidden,true);
    slots.handlers.focusin({target:button});assert.equal(tip.hidden,false);slots.handlers.focusout();assert.equal(tip.hidden,true);
    const edit=screen.root.querySelector('.b2d-slot-edit');edit.handlers.click();assert(screen.isOrderEditing());assert(hint.hidden);
    button=slots.querySelector('.b2d-slot__btn');assert(!button.title,'no competing native edit tooltip');
    slots.handlers.mouseover({target:button});assert(!tip.hidden);assert(tip.innerHTML.includes(label));
    slots.handlers.mouseleave();assert(tip.hidden);
    slots.handlers.focusin({target:button});assert(!tip.hidden);assert(tip.innerHTML.includes(desc));
    slots.handlers.focusout();assert(tip.hidden);
    edit.handlers.click();assert(!screen.isOrderEditing());
    screen.setView({...state,hint:t('combat.peace_hint_aim')});assert(!hint.hidden);assert.equal(hint.textContent,t('combat.peace_hint_aim'));
    screen.setView({...state,idle:false,queue:[],hint:t('combat.hint')});assert(hint.hidden);assert.equal(hint.textContent,'');assert(!screen.root.classList.contains('has-command-notice'));
    screen.setView({...state,idle:false,queue:[],hint:t('combat.hint_ally')});assert(!hint.hidden);assert.equal(hint.textContent,t('combat.hint_ally'));
    screen.close();assert(tip.hidden);
  });
});

test('ARR-D30-HUD: all eight peace slots hide action-point badges, accessible costs and tooltip AP; battle restores them',()=>{
 const COMBAT=JSON.parse(readFileSync(new URL('../assets/data/combat.json',import.meta.url),'utf8'));
 const abilities=['shove','medkit','grenade_thermal','grenade_frag','grenade_flash','grenade_paralytic','grenade_acid'];
 const hero={id:'noa',kind:'hero',side:'party',abilities,weapons:{handR:'cfsting'},attrs:{body:2,reflex:2},items:{
  medkit:1,grenade_thermal:1,grenade_frag:1,grenade_flash:1,grenade_paralytic:1,grenade_acid:1
 }};
 const full=battleSlotsOf(hero,{combatData:COMBAT,inBattle:false});
 const slots=peaceSkillbarSlotsOf(full,abilities,COMBAT);
 const snapshot=JSON.stringify(slots),apRow='<span>'+t('combat.ap')+'</span>';
 withDom(()=>{
  const calls=[],screen=mountCombat(document.body,{onSlot:i=>calls.push(i)});
  const view=peaceState({slots});screen.show(view);
  const root=screen.root,area=root.querySelector('.b2d-slots'),tip=root.querySelector('.b2d-qtip--slot');
  const buttons=()=>area.querySelectorAll('.b2d-slot__btn');
  const find=id=>buttons().find(b=>b.getAttribute('data-order-key')===id);
  const costs=()=>root.querySelectorAll('.b2d-slot__ap');
  const grenade=()=>find('ability:grenade_frag');
  assert.equal(buttons().length,8);assert.equal(costs().length,0);
  assert(buttons().every(b=>!b.getAttribute('aria-label').endsWith(' '+t('combat.ap'))));
  area.handlers.focusin({target:grenade()});assert(!tip.hidden);assert(!tip.innerHTML.includes(apRow));
  assert(tip.innerHTML.includes(t('combat.range')));assert(tip.innerHTML.includes('b2d-st__desc'));
  area.handlers.focusout();
  const lock=root.querySelector('.b2d-slot-edit');lock.handlers.click();assert(screen.isOrderEditing());assert.equal(costs().length,0);
  area.handlers.mouseover({target:grenade()});assert(!tip.hidden);assert(!tip.innerHTML.includes(apRow));area.handlers.mouseleave();
  lock.handlers.click();assert(!screen.isOrderEditing());assert.notEqual(grenade().getAttribute('aria-disabled'),'true');
  grenade().handlers.click();assert.deepEqual(calls,[slots.findIndex(s=>s.id==='grenade_frag')]);
  screen.setView({...view,idle:false,queue:[],round:1});assert.equal(costs().length,8);
  assert(buttons().every(b=>b.getAttribute('aria-label').endsWith(' '+t('combat.ap'))));
  area.handlers.focusin({target:grenade()});assert(!tip.hidden);assert(tip.innerHTML.includes(apRow));
  screen.setView(view);assert.equal(costs().length,0);assert(!tip.innerHTML.includes(apRow)||tip.hidden);
  assert.equal(buttons().length,8);assert.equal(JSON.stringify(slots),snapshot);screen.close();
 });
});
