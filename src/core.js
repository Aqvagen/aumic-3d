/* ══════════════════════════════════════════════════════════════════════════
   src/core.js · правки под лор-редакцию (access, мост кодекса)
   Замени предыдущий core.js на этот. Всё остальное из прошлой части остаётся.
   ══════════════════════════════════════════════════════════════════════════ */

import { CONFIG, ITEMS, QUESTS, DIALOGUES, CHARACTERS, COMBAT_ACTIONS, COMBAT_RULES, ENEMIES, ACTS, SEED_LOG, HEROES } from './data.js';

export const Store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { } }
};

const handlers = new Map();
export const Bus = {
  on(evt, fn) { if (!handlers.has(evt)) handlers.set(evt, new Set()); handlers.get(evt).add(fn); return () => Bus.off(evt, fn); },
  off(evt, fn) { handlers.get(evt)?.delete(fn); },
  emit(evt, payload) { handlers.get(evt)?.forEach(fn => { try { fn(payload); } catch (e) { console.error('[bus]', evt, e); } }); }
};

const freshPlayer = () => ({
  name: CONFIG.player.name,
  hero: CONFIG.player.hero,
  access: CONFIG.player.access,
  hp: CONFIG.player.hp, hpMax: CONFIG.player.hp,
  energy: CONFIG.player.energy, energyMax: CONFIG.player.energy,
  xp: 0, level: 1, points: 0, credits: CONFIG.player.credits,
  attrs: { ...HEROES[CONFIG.player.hero]?.attrs || CONFIG.player.attrs },
  gear: { handR: 'cf_sting', body: 'cf_vest', implant: null, head: null, handL: null, belt: null, pocket1: null, pocket2: null },
  pos: { ...CONFIG.player.spawn }, facing: CONFIG.player.spawn.facing,
  location: CONFIG.player.spawn.location
});

export const State = {
  version: 3, started: false, act: 1,
  player: freshPlayer(),
  inv: { medkit: 1, battery: 1, coffee: 0 },
  quests: {}, flags: {},
  world: { night: false, droneDown: false },
  stats: { wins: 0, losses: 0, dialogs: 0, checks: 0 },
  log: SEED_LOG.map(e => ({ ...e })),
  dialogue: null, combat: null
};

let touchQueued = false;
export function touch() {
  if (touchQueued) return;
  touchQueued = true;
  queueMicrotask(() => { touchQueued = false; Bus.emit('state', State); });
}

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const die = n => 1 + Math.floor(Math.random() * n);
const nowHM = () => { const d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };

export function log(tag, text) {
  State.log.unshift({ t: nowHM(), tag, text });
  if (State.log.length > 80) State.log.pop();
  Bus.emit('log', State.log);
}
export function toast(text, kind = 'info') { Bus.emit('toast', { text, kind }); }
export function sfx(name) { Bus.emit('sfx', name); }

export const Progress = {
  xp(n) {
    if (!n) return;
    State.player.xp += n;
    let leveled = false;
    while (State.player.xp >= CONFIG.player.levelXp(State.player.level)) {
      State.player.xp -= CONFIG.player.levelXp(State.player.level);
      State.player.level++;
      State.player.hpMax += CONFIG.player.hpPerLevel;
      State.player.points = (State.player.points || 0) + 1;
      State.player.hp = State.player.hpMax;
      leveled = true;
    }
    if (leveled) { toast('Уровень ' + State.player.level + '! Максимум HP +10', 'ok'); log('OK', 'ECHO-7: уровень ' + State.player.level); sfx('arpeggio'); }
    touch();
  },
  hp(delta) { State.player.hp = clamp(State.player.hp + delta, 0, State.player.hpMax); touch(); return State.player.hp; },
  energy(delta) { State.player.energy = clamp(State.player.energy + delta, 0, State.player.energyMax); touch(); return State.player.energy; },
  credits(n) { State.player.credits = Math.max(0, State.player.credits + n); touch(); },
  access(level) {
    if (level > (State.player.access || 1)) {
      State.player.access = level;
      log('OK', 'MaskLink: допуск повышен до уровня ' + level);
      toast('Допуск повышен: уровень ' + level, 'ok');
      sfx('arpeggio');
      Bus.emit('access', level);
      touch();
    }
  },
  spend(attr) {
    const p = State.player;
    if (!p.points || p.points <= 0) return false;
    if (!p.attrs || p.attrs[attr] === undefined) return false;
    p.attrs[attr] += 1; p.points -= 1;
    toast('Развитие: ' + attr + ' → ' + p.attrs[attr], 'ok'); sfx('beep');
    touch(); return true;
  },
  needXp() { return CONFIG.player.levelXp(State.player.level); }
};

export const Items = {
  count(id) { return State.inv[id] || 0; },
  equipped(slot) { return (State.player.gear || {})[slot] || null; },
  equip(id) {
    const it = ITEMS[id]; if (!it || !it.slot) return false;
    State.player.gear = State.player.gear || {};
    State.player.gear[it.slot] = id;
    Items.remove(id, 1);
    Bus.emit('items', State.inv); touch();
    toast(it.name + ' надето', 'ok');
    return true;
  },
  damage() {
    const g = State.player.gear || {};
    let d = 2 + ((State.player.attrs || {}).body || 0);
    Object.values(g).forEach(id => { const it = ITEMS[id]; if (it && it.dmg) d += it.dmg; });
    return d;
  },
  defense() {
    const g = State.player.gear || {};
    let v = 10 + ((State.player.attrs || {}).body || 0) + ((State.player.attrs || {}).reflex || 0);
    Object.values(g).forEach(id => { const it = ITEMS[id]; if (it && it.def) v += it.def; });
    return v;
  },
  add(id, n = 1) {
    if (!ITEMS[id]) return;
    State.inv[id] = (State.inv[id] || 0) + n;
    Bus.emit('items', State.inv); touch();
    if (n > 0) Game.notify('item:' + id);
  },
  remove(id, n = 1) {
    if ((State.inv[id] || 0) < n) return false;
    State.inv[id] -= n;
    if (State.inv[id] <= 0) delete State.inv[id];
    Bus.emit('items', State.inv); touch();
    return true;
  },
  use(id) {
    const it = ITEMS[id];
    if (!it || !it.use || Items.count(id) <= 0) return false;
    Items.remove(id, 1);
    if (it.use.hp) Progress.hp(it.use.hp);
    if (it.use.energy) Progress.energy(it.use.energy);
    if (it.use.xp) Progress.xp(it.use.xp);
    if (it.use.access) Progress.access(it.use.access);
    log('OK', 'Использован: ' + it.name);
    toast(it.name + ' использован', 'ok'); sfx('chord');
    return true;
  },
  list() { return Object.keys(State.inv).filter(k => State.inv[k] > 0).map(k => ({ id: k, count: State.inv[k], ...ITEMS[k] })); }
};

export function testCond(cond) {
  if (!cond) return { ok: true };
  if (cond.always) return { ok: true };
  if (cond.hero && State.player.hero !== cond.hero) return { ok: false, reason: 'недоступно герою' };
  if (cond.flag) {
    const neg = String(cond.flag).startsWith('!');
    const key = neg ? String(cond.flag).slice(1) : cond.flag;
    if (neg === !!State.flags[key]) return { ok: false, reason: 'недоступно' };
  }
  if (cond.flags && !cond.flags.every(f => !!State.flags[f])) return { ok: false, reason: 'недоступно' };
  if (cond.item && Items.count(cond.item) <= 0) return { ok: false, reason: 'нет предмета' };
  if (cond.quest) {
    const [id, want] = cond.quest.split(':');
    const st = Quests.status(id);
    if (want === 'active' && st !== 'active') return { ok: false, reason: 'квест не активен' };
    if (want === 'done' && st !== 'done') return { ok: false, reason: 'квест не завершён' };
    if (want === 'stage') {
      const stg = parseInt(cond.quest.split(':')[2] || '0', 10);
      if (Quests.stage(id) < stg) return { ok: false, reason: 'рано' };
    }
  }
  if (cond.attr) { const [a, v] = cond.attr; if ((State.player.attrs[a] || 0) < v) return { ok: false, reason: a + ' < ' + v }; }
  if (cond.location && State.player.location !== cond.location) return { ok: false, reason: 'не здесь' };
  if (cond.access && (State.player.access || 1) < cond.access) return { ok: false, reason: 'допуск ' + cond.access };
  if (cond.any) { const ok = cond.any.some(c => testCond(c).ok); return ok ? { ok: true } : { ok: false, reason: 'одно из условий не выполнено' }; }
  if (cond.all) { for (const c of cond.all) { const r = testCond(c); if (!r.ok) return r; } return { ok: true }; }
  return { ok: true };
}

export function applyEffect(effect) {
  if (!effect) return;
  if (effect.flag) State.flags[effect.flag] = true;
  if (effect.flags) Object.assign(State.flags, effect.flags);
  if (effect.item) { const [op, id, nRaw] = effect.item.split(':'); const n = parseInt(nRaw || '1', 10); op === 'add' ? Items.add(id, n) : Items.remove(id, n); }
  if (effect.items) for (const [id, n] of Object.entries(effect.items)) Items.add(id, n);
  if (effect.xp) Progress.xp(effect.xp);
  if (effect.credits) Progress.credits(effect.credits);
  if (effect.hp) Progress.hp(effect.hp);
  if (effect.energy) Progress.energy(effect.energy);
  if (effect.access) Progress.access(effect.access);
  if (effect.quest) {
    const [op, id] = effect.quest.split(':');
    if (op === 'start') Quests.start(id);
    else if (op === 'advance') Quests.advance(id);
    else if (op === 'complete') Quests.complete(id);
    else if (op === 'event') Game.notify(effect.quest.slice(6));
  }
  if (effect.event) Game.notify(effect.event);
  if (effect.sfx) sfx(effect.sfx);
  touch();
}

export const Skill = {
  check(attr, dc) {
    const roll = die(20), mod = State.player.attrs[attr] || 0, total = roll + mod;
    const res = { attr, dc, roll, mod, total, crit: roll === 20, fumble: roll === 1, success: roll === 20 || (roll !== 1 && total >= dc) };
    State.stats.checks++;
    Bus.emit('dice', res);
    log(res.success ? 'OK' : 'WARN', `Проверка ${attr}: d20=${roll}+${mod}=${total} vs ${dc} → ${res.success ? 'успех' : 'провал'}`);
    sfx(res.success ? 'chord' : 'hit');
    touch();
    return res;
  }
};

export const Quests = {
  status(id) { return State.quests[id]?.status || 'inactive'; },
  stage(id) { return State.quests[id]?.stage ?? 0; },
  isActive(id) { return Quests.status(id) === 'active'; },
  start(id) {
    const q = QUESTS[id]; if (!q || State.quests[id]) return false;
    State.quests[id] = { status: 'active', stage: 0 };
    log('QUEST', 'Задание принято: «' + q.title + '»');
    toast('Новое задание: ' + q.title, 'info'); sfx('beep');
    Bus.emit('quest', { id, status: 'active', stage: 0 });
    touch(); return true;
  },
  advance(id) {
    const q = QUESTS[id], st = State.quests[id];
    if (!q || !st || st.status !== 'active') return false;
    st.stage++;
    if (st.stage >= q.stages.length) return Quests.complete(id);
    log('QUEST', '«' + q.title + '»: ' + q.stages[st.stage].text);
    Bus.emit('quest', { id, status: 'active', stage: st.stage });
    touch(); return true;
  },
  complete(id) {
    const q = QUESTS[id], st = State.quests[id];
    if (!q || !st || st.status === 'done') return false;
    st.status = 'done'; st.stage = q.stages.length;
    if (q.rewards) applyEffect(q.rewards);
    log('QUEST', 'Выполнено: «' + q.title + '»');
    toast('Задание выполнено: ' + q.title, 'ok'); sfx('arpeggio');
    Bus.emit('quest', { id, status: 'done', stage: st.stage });
    touch(); return true;
  },
  notify(event) {
    let changed = false;
    for (const id of Object.keys(State.quests)) {
      const st = State.quests[id]; if (st.status !== 'active') continue;
      const stage = QUESTS[id]?.stages[st.stage];
      if (stage && stage.event === event) { Quests.advance(id); changed = true; }
    }
    return changed;
  },
  list() { return Object.keys(State.quests).map(id => ({ id, ...QUESTS[id], status: State.quests[id].status, stage: State.quests[id].stage })); },
  current() {
    const active = Quests.list().filter(q => q.status === 'active');
    if (!active.length) return null;
    const main = active.find(q => !q.optional) || active[0];
    return { ...main, step: main.stages[main.stage]?.text || '' };
  }
};

export const Dialogue = {
  get active() { return !!State.dialogue; },
  start(nodeId) {
    const node = DIALOGUES[nodeId];
    if (!node) { console.warn('[dialogue] нет узла', nodeId); return false; }
    State.dialogue = { id: nodeId, history: [] };
    State.stats.dialogs++;
    if (node.act) { State.act = node.act; Bus.emit('act', { id: node.act, title: node.actTitle }); }
    this._enter(nodeId); return true;
  },
  _enter(nodeId) {
    const node = DIALOGUES[nodeId];
    if (!node) { this.end(); return; }
    State.dialogue.id = nodeId;
    State.dialogue.history.push(nodeId);
    if (node.onEnter) applyEffect(node.onEnter);
    const char = CHARACTERS[node.speaker];
    const view = {
      id: nodeId, speaker: node.speaker,
      name: node.name || char?.name || 'СИСТЕМА',
      role: node.role || char?.role || '',
      color: char?.color || char?.tint || (node.speaker === 'system' ? '#37e6ff' : '#ff2d95'),
      text: node.text, end: !!node.end, next: node.next || null,
      depth: State.dialogue.history.length,
      choices: (node.choices || []).map((c, i) => {
        const t = testCond(c.cond);
        return { i, text: c.text, enabled: t.ok, reason: t.reason || '', check: c.check ? { attr: c.check.attr, dc: c.check.dc } : null };
      })
    };
    Bus.emit('dialogue', view);
    if (node.speaker && node.speaker !== 'system') Game.notify('dialogue:' + node.speaker);
    touch();
  },
  node() { return State.dialogue ? DIALOGUES[State.dialogue.id] : null; },
  choose(index) {
    const node = this.node();
    if (!node || !node.choices) return false;
    const c = node.choices[index];
    if (!c || !testCond(c.cond).ok) return false;
    if (c.effect) applyEffect(c.effect);
    if (c.check) {
      const res = Skill.check(c.check.attr, c.check.dc);
      const target = res.success ? c.check.success : c.check.fail;
      setTimeout(() => this._enter(target), 900);
      return true;
    }
    if (c.end) { this.end(); return true; }
    if (c.next) { this._enter(c.next); return true; }
    this.end(); return true;
  },
  advance() {
    const node = this.node(); if (!node) return false;
    if (node.choices?.length) return false;
    if (node.end || !node.next) { this.end(); return true; }
    this._enter(node.next); return true;
  },
  end() {
    if (!State.dialogue) return;
    const last = State.dialogue.id;
    State.dialogue = null;
    Bus.emit('dialogue:end', { id: last });
    touch();
  }
};

export const Combat = {
  get active() { return !!State.combat && !State.combat.over; },
  get state() { return State.combat; },
  start(enemyId) {
    const e = ENEMIES[enemyId]; if (!e) return false;
    State.combat = { enemyId, name: e.name, hp: e.hp, hpMax: e.hp, turn: 1, lastP: null, lastE: null, over: false, result: null, lines: [] };
    this._line('⚠ ' + e.name + ' активирован.', 'bad');
    this._line(e.intro, 'dice');
    Game.notify('combat:' + enemyId + '_start');
    Bus.emit('combat:start', State.combat);
    log('COMBAT', 'Бой начат: ' + e.name); sfx('siren'); touch();
    return true;
  },
  _line(text, cls = '') { const line = { text, cls }; State.combat?.lines.push(line); Bus.emit('combat:line', line); },
  _resolve(act, opp) {
    const A = COMBAT_ACTIONS[act], R = COMBAT_RULES;
    const roll = die(20); let dmg = die(A.die) + A.bonus, note = '', self = 0, heal = 0;
    if (roll === R.fumbleRoll) { dmg = 0; self = R.fumbleSelf; note = 'ПРОВАЛ (1)'; }
    else if (roll === R.critRoll) { dmg *= 2; note = 'КРИТ ×2'; }
    else if (roll < R.hitDC) { dmg = Math.max(1, Math.floor(dmg * R.grazeMul)); note = 'скользящий'; }
    if (A.beats === opp) { dmg = Math.round(dmg * R.advantageMul); note += (note ? ' · ' : '') + 'преимущество ×1.5'; }
    else if (COMBAT_ACTIONS[opp].beats === act) { dmg = Math.max(1, Math.round(dmg * R.counterMul)); note += (note ? ' · ' : '') + 'контрприём ×0.5'; }
    if (A.healDie) heal = die(A.healDie);
    return { act, roll, dmg, note, self, heal };
  },
  _enemyPick() {
    const e = ENEMIES[State.combat.enemyId], c = State.combat;
    const opts = e.actions.filter(a => a !== c.lastE);
    const w = opts.map(a => { let x = 1;
      if (a === 'heal' && c.hp < e.ai.healBelow) x = e.ai.healWeight;
      if (c.lastP && COMBAT_ACTIONS[a].beats === c.lastP) x = e.ai.counterWeight;
      return x; });
    let r = Math.random() * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < opts.length; i++) { r -= w[i]; if (r <= 0) return opts[i]; }
    return opts[opts.length - 1];
  },
  act(playerAct) {
    const c = State.combat;
    if (!c || c.over || !COMBAT_ACTIONS[playerAct] || playerAct === c.lastP) return null;
    const enemyAct = this._enemyPick();
    const P = this._resolve(playerAct, enemyAct), E = this._resolve(enemyAct, playerAct);
    this._line('— ХОД ' + c.turn + ' —', 'dice');
    this._line(`${COMBAT_ACTIONS[playerAct].ico} Вы: <b>${COMBAT_ACTIONS[playerAct].name}</b> · 🎲d20=${P.roll}${P.note ? ' (' + P.note + ')' : ''}`);
    this._line(`${COMBAT_ACTIONS[enemyAct].ico} Враг: <b>${COMBAT_ACTIONS[enemyAct].name}</b> · 🎲d20=${E.roll}${E.note ? ' (' + E.note + ')' : ''}`);
    let toEnemy = P.dmg, toPlayer = E.dmg;
    if (playerAct === 'defend') toPlayer = Math.max(1, toPlayer - COMBAT_ACTIONS.defend.reduce);
    if (enemyAct === 'defend') toEnemy = Math.max(1, toEnemy - COMBAT_ACTIONS.defend.reduce);
    if (playerAct === 'parry' && enemyAct === 'attack') { const refl = Math.floor(E.dmg * COMBAT_ACTIONS.parry.reflect); toEnemy += refl; this._line('🪃 Парирование: отражено ' + refl + ' урона', 'good'); }
    if (enemyAct === 'parry' && playerAct === 'attack') { const refl = Math.floor(P.dmg * COMBAT_ACTIONS.parry.reflect); toPlayer += refl; this._line('🪃 Враг парирует: +' + refl + ' урона вам', 'bad'); }
    c.hp -= toEnemy; Progress.hp(-toPlayer);
    if (P.heal) { Progress.hp(P.heal); this._line('💉 Вы восстановили ' + P.heal + ' HP', 'good'); }
    if (E.heal) { c.hp = Math.min(c.hpMax, c.hp + E.heal); this._line('💉 Враг восстановил ' + E.heal + ' HP', 'bad'); }
    if (P.self) { Progress.hp(-P.self); this._line('💥 Осечка: −' + P.self + ' HP вам', 'bad'); }
    if (E.self) { c.hp -= E.self; this._line('💥 Осечка врага: −' + E.self + ' HP ему', 'good'); }
    this._line(`Урон: вы → врагу <b>${toEnemy}</b> · враг → вам <b>${toPlayer}</b>`, toEnemy >= toPlayer ? 'good' : 'bad');
    c.lastP = playerAct; c.lastE = enemyAct; c.turn++; sfx('hit');
    if (c.hp <= 0) return this._finish('win');
    if (State.player.hp <= 0) return this._finish('lose');
    Bus.emit('combat:state', c); touch();
    return { player: P, enemy: E, toEnemy, toPlayer };
  },
  _finish(result) {
    const c = State.combat, e = ENEMIES[c.enemyId];
    c.over = true; c.result = result;
    if (result === 'win') {
      State.stats.wins++;
      if (c.enemyId === 'security_drone') State.world.droneDown = true;
      const loot = e.rewards.loot[Math.floor(Math.random() * e.rewards.loot.length)];
      Items.add(loot, 1); Progress.credits(e.rewards.credits); Progress.xp(e.rewards.xp);
      this._line(`🏆 ЦЕЛЬ ОБЕСТОЧЕНА. +${e.rewards.xp} XP · +${e.rewards.credits}₡ · лут: ${ITEMS[loot].name}`, 'good');
      Game.notify(e.rewards.event);
      log('COMBAT', 'Победа: ' + e.name); sfx('arpeggio');
    } else if (result === 'lose') {
      State.stats.losses++;
      State.player.hp = Math.ceil(State.player.hpMax / 2);
      State.player.pos = { ...CONFIG.player.spawn };
      this._line('☠ ECHO-7 выведен из строя. Эвакуация в приёмный отсек…', 'bad');
      log('COMBAT', 'Поражение: эвакуация, HP 50%');
    }
    Bus.emit('combat:end', { result, enemyId: c.enemyId });
    Bus.emit('combat:state', c); touch(); Save.auto();
    return { result };
  },
  flee() {
    const c = State.combat; if (!c || c.over) return false;
    Progress.energy(-COMBAT_RULES.fleeEnergy);
    c.over = true; c.result = 'flee';
    this._line('🏃 Отступление. −' + COMBAT_RULES.fleeEnergy + ' энергии.', 'dice');
    log('COMBAT', 'Отступление');
    Bus.emit('combat:end', { result: 'flee', enemyId: c.enemyId }); touch();
    return true;
  },
  close() { State.combat = null; touch(); }
};

export const Save = {
  serialize() {
    return JSON.stringify({
      v: 3, t: Date.now(), act: State.act,
      player: State.player, inv: State.inv,
      quests: State.quests, flags: State.flags, world: State.world,
      stats: State.stats, log: State.log.slice(0, 30)
    });
  },
  save(silent) {
    Store.set(CONFIG.saveKey, Save.serialize());
    if (!silent) { toast('Игра сохранена', 'ok'); sfx('beep'); }
    log('SYS', 'Состояние сохранено');
    Bus.emit('saved', Date.now());
  },
  auto() { if (State.started) Save.save(true); },
  has() { return !!Store.get(CONFIG.saveKey); },
  info() {
    const raw = Store.get(CONFIG.saveKey); if (!raw) return null;
    try { const d = JSON.parse(raw);
      const done = Object.values(d.quests || {}).filter(q => q.status === 'done').length;
      return { time: new Date(d.t), level: d.player?.level || 1, act: d.act || 1, quests: done };
    } catch (e) { return null; }
  },
  apply(data) {
    if (!data || data.v !== 3) return false;
    State.started = true;
    State.act = data.act || 1;
    Object.assign(State.player, freshPlayer(), data.player || {});
    State.player.attrs = { ...HEROES[State.player.hero || CONFIG.player.hero]?.attrs || CONFIG.player.attrs, ...(data.player?.attrs || {}) };
    State.inv = { ...(data.inv || {}) };
    State.quests = { ...(data.quests || {}) };
    State.flags = { ...(data.flags || {}) };
    State.world = { ...State.world, ...(data.world || {}) };
    State.stats = { ...State.stats, ...(data.stats || {}) };
    if (Array.isArray(data.log) && data.log.length) State.log = data.log;
    State.dialogue = null; State.combat = null;
    Bus.emit('loaded', State); Bus.emit('quest', { id: null }); Bus.emit('log', State.log);
    touch(); return true;
  },
  load(silent) {
    const raw = Store.get(CONFIG.saveKey);
    if (!raw) { if (!silent) toast('Сохранение не найдено', 'warn'); return false; }
    try { const ok = Save.apply(JSON.parse(raw));
      if (ok && !silent) { toast('Игра загружена', 'ok'); log('SYS', 'Состояние восстановлено'); sfx('beep'); }
      return ok;
    } catch (e) { console.error('[save]', e); return false; }
  },
  exportJSON() { return Save.serialize(); },
  importJSON(text) {
    try { const ok = Save.apply(JSON.parse(text));
      if (ok) { Save.save(true); toast('Прогресс импортирован', 'ok'); } return ok;
    } catch (e) { toast('Файл повреждения', 'bad'); return false; }
  },
  clear() { Store.del(CONFIG.saveKey); }
};

export const Game = {
  newGame(actId = 1) {
    State.started = true; State.act = actId;
    State.player = freshPlayer();
    State.inv = { medkit: 1, battery: 1, coffee: 0 };
    State.quests = {}; State.flags = {};
    State.world = { night: false, droneDown: false };
    State.stats = { wins: 0, losses: 0, dialogs: 0, checks: 0 };
    State.log = SEED_LOG.map(e => ({ ...e }));
    State.dialogue = null; State.combat = null;
    Save.clear();
    Bus.emit('loaded', State); Bus.emit('quest', { id: null }); Bus.emit('log', State.log);
    const act = ACTS.find(a => a.id === actId) || ACTS[0];
    Bus.emit('act', { id: act.id, title: act.title });
    if (actId === 1 && QUESTS.q_arrival) Quests.start('q_arrival');  /* первое дело активно с прибытия */
    log('SYS', 'Новая сессия · Акт ' + act.id); touch();
    setTimeout(() => Dialogue.start(act.entry), 400);
  },
  continueGame() {
    const ok = Save.load(false);
    if (ok) Bus.emit('act', { id: State.act, title: ACTS.find(a => a.id === State.act)?.title || '' });
    return ok;
  },
  setHero(id) {
    /* Герой один — Ноа. Раньше искали в CHARACTERS, где героев нет. */
    const hero = HEROES[id]; if (!hero) return;
    State.player.hero = id;
    State.player.attrs = { ...hero.attrs };
    log('SYS', 'Профиль героя: ' + hero.name);
    touch();
  },
  notify(event) { if (!event) return; const changed = Quests.notify(event); Bus.emit('world:event', event); if (changed) Save.auto(); },
  acts() { return ACTS.map(a => ({ ...a, unlocked: a.unlocked || (a.requires && State.flags[a.requires]) })); }
};

export default { Bus, State, Game, Dialogue, Quests, Combat, Items, Progress, Skill, Save, Store, touch, log, toast, sfx, clamp, die };