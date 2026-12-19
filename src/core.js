/* ══════════════════════════════════════════════════════════════════════════
   src/core.js · правки под лор-редакцию (access, мост кодекса)
   Замени предыдущий core.js на этот. Всё остальное из прошлой части остаётся.
   ══════════════════════════════════════════════════════════════════════════ */

import { CONFIG, ITEMS, QUESTS, DIALOGUES, CHARACTERS, ACTS, SEED_LOG, HEROES, PROPS, TERMINAL_CHECKS, LOCATIONS, SECTORS } from './data.js';
import COMBAT from '../assets/data/combat.json' with { type: 'json' };
import { t } from './i18n.js';
import { createState, createStateProxy, patchState, stateBus } from './core/state.js';
import { registerIntent, applyIntent, dispatch, listIntents } from './core/intents.js';
import { createLocalHost, createNetHost } from './core/host.js';

export const Store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { } }
};

const handlers = new Map();
export const Bus = {
  on(evt, fn) { if (!handlers.has(evt)) handlers.set(evt, new Set()); handlers.get(evt).add(fn); return () => Bus.off(evt, fn); },
  off(evt, fn) { handlers.get(evt)?.delete(fn); },
  emit(evt, payload, detail) { handlers.get(evt)?.forEach(fn => { try { fn(payload, detail); } catch (e) { console.error('[bus]', evt, e); } }); }
};

/* Здоровье героя — формула боя, а не число в конфиге:
   maxHp = hero.hpBase + hero.hpPerBody × тело (assets/data/combat.json → hero).
   Пишется в состояние трижды не случайно: hp и maxHp — поля боя (их читают
   engine.js → battleMemberOf и ядро), hpMax — та же величина под прежним
   именем, его читают HUD, сумка и повышение уровня. */
function heroMaxHp(attrs) {
  const hero = COMBAT.hero && typeof COMBAT.hero === 'object' ? COMBAT.hero : {};
  const base = Number.isFinite(hero.hpBase) ? hero.hpBase : 0;
  const perBody = Number.isFinite(hero.hpPerBody) ? hero.hpPerBody : 0;
  const body = attrs && Number.isFinite(attrs.body) ? attrs.body : 0;
  return Math.max(1, Math.round(base + perBody * body));
}

const freshPlayer = () => {
  const attrs = { ...HEROES[CONFIG.player.hero]?.attrs || CONFIG.player.attrs };
  const maxHp = heroMaxHp(attrs);
  return {
    name: CONFIG.player.name,
    hero: CONFIG.player.hero,
    access: CONFIG.player.access,
    hp: maxHp, hpMax: maxHp, maxHp,
    energy: CONFIG.player.energy, energyMax: CONFIG.player.energy,
    xp: 0, level: 1, points: 0, credits: CONFIG.player.credits,
    attrs,
    gear: { handR: 'cf_sting', body: 'cf_vest', implant: null, head: null, handL: null, belt: null, pocket1: null, pocket2: null },
    pos: { ...CONFIG.player.spawn }, facing: CONFIG.player.spawn.facing,
    location: CONFIG.player.spawn.location
  };
};

/* Состояние живёт в контейнере src/core/state.js: правила читают getState(),
   меняют через patchState. State — прокси поверх него, чтобы ui2/** и engine.js
   не знали о контейнере и продолжали писать State.player, State.flags и т.д. */
createState({
  version: 3, started: false, act: 1,
  player: freshPlayer(),
  inv: { medkit: 1, coffee: 0 },
  quests: {}, flags: {},
  world: { night: false },
  stats: { dialogs: 0, checks: 0 },
  log: SEED_LOG.map(e => ({ ...e })),
  dialogue: null
});
export const State = createStateProxy();

/* ── слой исполнения правил ───────────────────────────────────────────────
   Действие игрока идёт через host (src/core/host.js): по умолчанию local —
   всё в этом окне. Кооп в engine.js собирает net host и передаёт его сюда,
   поэтому обёртки ниже (Quests.start, Items.use, Dialogue.start, Skill.check)
   не знают, локально исполняется намерение или по сети. */
let currentHost = createLocalHost();
let ownedHost = currentHost;

/**
 * Переключить слой исполнения правил.
 * @param {'local'|'net'} mode режим
 * @param {object} [nextHost] готовый host (engine.js собирает его в ?coop)
 * @returns {object} текущий host
 */
export function setHostMode(mode, nextHost) {
  if (mode !== 'local' && mode !== 'net') return currentHost;
  const prev = currentHost;
  const wasOwned = prev === ownedHost;
  if (nextHost && typeof nextHost.dispatch === 'function') {
    currentHost = nextHost; ownedHost = null;
  } else if (mode === 'local') {
    currentHost = createLocalHost(); ownedHost = currentHost;
  } else if (prev.mode !== 'net') {
    /* канала не передали — net host живёт без рассылки, правила те же */
    currentHost = createNetHost(); ownedHost = currentHost;
  }
  if (wasOwned && prev !== currentHost && typeof prev.dispose === 'function') prev.dispose();
  return currentHost;
}

/** Текущий host: через него исполняются намерения. */
export function host() { return currentHost; }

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
      /* maxHp — то же значение под именем, которое читает бой */
      State.player.maxHp = State.player.hpMax;
      State.player.points = (State.player.points || 0) + 1;
      State.player.hp = State.player.hpMax;
      leveled = true;
    }
    if (leveled) { toast(t('toast.level_up', { level: State.player.level }), 'ok'); log('OK', t('log.level_up', { level: State.player.level })); sfx('arpeggio'); }
    touch();
  },
  hp(delta) { State.player.hp = clamp(State.player.hp + delta, 0, State.player.hpMax); touch(); return State.player.hp; },
  energy(delta) { State.player.energy = clamp(State.player.energy + delta, 0, State.player.energyMax); touch(); return State.player.energy; },
  credits(n) { State.player.credits = Math.max(0, State.player.credits + n); touch(); },
  access(level) {
    const next = clamp(level, 0, 5);
    const cur = State.player.access || 1;
    if (next > cur) {
      State.player.access = next;
      log('OK', t('log.access_up', { level }));
      toast(t('toast.access_up', { level }), 'ok');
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
    toast(t('toast.spend', { attr, value: p.attrs[attr] }), 'ok'); sfx('beep');
    touch(); return true;
  },
  needXp() { return CONFIG.player.levelXp(State.player.level); }
};

/* ── БОЕВЫЕ ЧИСЛА ─────────────────────────────────────────────────────────
   assets/data/combat.json — единственное место урона, дальности, точности,
   числа рук и защиты. Предмет (src/data.js → ITEMS.combat) держит только
   ключ раздела, поэтому карточка и подсказка рюкзака читают числа отсюда,
   а не из своих копий. */
const HAND_SLOTS = ['handL', 'handR'];
const SLOT_HAND = 'handR';

export const Combat = {
  data: COMBAT,
  /** Запись оружия по ключу combat предмета (assets/data/combat.json → weapons). */
  weapon(key) { return (key && COMBAT.weapons[key]) || null; },
  /** Запись брони по ключу combat предмета (assets/data/combat.json → armors). */
  armor(key) { return (key && COMBAT.armors[key]) || null; },
  /**
   * Характеристики предмета для экрана: kind + запись combat.json.
   * @param {string} id id предмета из src/data.js → ITEMS
   * @returns {{kind: 'weapon'|'armor'}|null} null — боевого смысла нет
   *   (еда, ключ, квестовая улика)
   */
  spec(id) {
    const it = ITEMS[id];
    if (!it || !it.combat) return null;
    const w = Combat.weapon(it.combat);
    if (w) return { kind: 'weapon', ...w };
    const a = Combat.armor(it.combat);
    return a ? { kind: 'armor', ...a } : null;
  },
  /**
   * Сколько рук занимает предмет: 2 — двуручное, 1 — одноручное,
   * 0 — не в руки (броня, имплант, карман).
   * @param {string} id id предмета
   * @returns {number} число рук
   */
  hands(id) {
    const s = Combat.spec(id);
    if (!s || s.kind !== 'weapon') return 0;
    const n = Number(s.hands);
    return Number.isFinite(n) && n > 0 ? n : 1;
  },
  damageLabel(spec) {
    return spec.dice + (spec.bonus ? ' + ' + spec.bonus : '');
  }
};

export const Items = {
  count(id) { return State.inv[id] || 0; },
  equipped(slot) { return (State.player.gear || {})[slot] || null; },
  /**
   * Надеть предмет. Слот руки передаётся явно: оружие кладут в левую (handL)
   * или правую (handR). Двуручное (hands: 2 в assets/data/combat.json)
   * занимает обе руки и вытесняет всё, что было в обеих. Предмет без явного
   * слота идёт в свой слот из данных, поэтому вызов Items.equip(id) без слота
   * ведёт себя как раньше.
   * @param {string} id id предмета
   * @param {'handL'|'handR'|string} [slot] рука; для брони и прочего не нужен
   * @returns {boolean} надет ли предмет
   */
  equip(id, slot) {
    const it = ITEMS[id]; if (!it) return false;
    const declared = it.slot;
    const hands = Combat.hands(id);
    const handSlot = HAND_SLOTS.includes(slot) ? slot : null;
    const inHands = hands > 0 || HAND_SLOTS.includes(declared);
    if (!inHands && !declared) return false;
    State.player.gear = State.player.gear || {};
    const gear = State.player.gear;
    /* Какие слоты освобождаются и что в них встанет. Двуручное занимает обе
       руки и вытесняет обе; одноручное — только выбранную (по умолчанию
       объявленную в данных, иначе правую). «Двуручное + одноручное» в руках не
       бывает: одноручное снимает двуручное из другой руки, и та остаётся
       пустой, а не «занятой половиной двуручного». */
    const slots = [];
    const place = {};
    if (!inHands) {
      slots.push(declared);
      place[declared] = id;
    } else if (hands >= 2) {
      for (const name of HAND_SLOTS) { slots.push(name); place[name] = id; }
    } else {
      const hand = handSlot || (HAND_SLOTS.includes(declared) ? declared : SLOT_HAND);
      const other = hand === 'handR' ? 'handL' : 'handR';
      slots.push(hand);
      place[hand] = id;
      if (Combat.hands(gear[other]) >= 2) {
        slots.push(other);
        place[other] = null;
      }
    }
    /* Запасная копия в сумке остаётся на месте при повторном выборе слота.
       Два одинаковых пистолета — две вещи, одно двуручное занимает оба слота. */
    if (slots.every(name => gear[name] === place[name])) return true;
    const freed = new Set();
    for (const name of slots) {
      const old = gear[name];
      if (!old || freed.has(old)) continue;
      if (Combat.hands(old) >= 2) freed.add(old);
      Items.add(old, 1, { silent: true });
      log('OK', t('log.unequipped', { name: ITEMS[old]?.name || old }));
    }
    for (const name of slots) gear[name] = place[name];
    Items.remove(id, 1);
    Bus.emit('items', State.inv);
    /* Смена снаряжения — отдельное событие: бой обновляет оружие и броню
       боевого юнита сразу, а не берёт их один раз при старте (engine.js →
       battle.setLoadout), поэтому смена в рюкзаке во время боя работает */
    Bus.emit('gear', gear);
    touch();
    toast(t('toast.equipped', { name: it.name }), 'ok');
    return true;
  },
  weapons() {
    const right = Items.equipped('handR'), left = Items.equipped('handL');
    if (right === left && Combat.hands(right) >= 2) return [right];
    return [right, left].filter(id => Combat.hands(id) > 0);
  },
  damage() {
    /* Каждый ствол стреляет отдельно. Здесь базовый бросок из карточки,
       сопротивления и эффекты конкретной цели учитывает прогноз боя. */
    return Items.weapons().map(id => Combat.damageLabel(Combat.spec(id))).join(' / ') || '—';
  },
  defense() {
    return COMBAT.rules.hitBase + (Combat.spec(Items.equipped('body'))?.def || 0);
  },
  add(id, n = 1, opts = {}) {
    if (!ITEMS[id]) return;
    State.inv[id] = (State.inv[id] || 0) + n;
    /* как в remove: количество 0 не хранится, запись удаляется —
       иначе в сумке остаётся предмет с нулём */
    if (!(State.inv[id] > 0)) delete State.inv[id];
    Bus.emit('items', State.inv); touch();
    if (n > 0 && !opts.silent) Game.notify('item:' + id);
  },
  remove(id, n = 1) {
    if ((State.inv[id] || 0) < n) return false;
    State.inv[id] -= n;
    if (State.inv[id] <= 0) delete State.inv[id];
    Bus.emit('items', State.inv); touch();
    return true;
  },
  /* Применение предмета. ctx — куда применён (например, терминал): по нему
     игра решает, что дальше, код сам этого не знает. Правила проверяет
     намерение useItem, исполняет его текущий host (локально или по сети). */
  use(id, ctx) { return host().dispatch({ name: 'useItem', payload: { id, ctx } }).ok; },
  _use(id, ctx) {
    const it = ITEMS[id];
    if (!it || !it.use || Items.count(id) <= 0) return false;
    Items.remove(id, 1);
    if (it.use.hp) Bus.emit('item:heal', Progress.hp(it.use.hp));
    if (it.use.energy) Progress.energy(it.use.energy);
    if (it.use.xp) Progress.xp(it.use.xp);
    if (it.use.access) Progress.access(it.use.access);
    log('OK', t('log.used', { name: it.name }));
    toast(t('toast.used', { name: it.name }), 'ok'); sfx('chord');
    Game.notify('itemuse:' + id, ctx);
    return true;
  },
  list() { return Object.keys(State.inv).filter(k => State.inv[k] > 0).map(k => ({ id: k, count: State.inv[k], ...ITEMS[k] })); }
};

export function testCond(cond) {
  if (!cond) return { ok: true };
  if (cond.always) return { ok: true };
  if (cond.hero && State.player.hero !== cond.hero) return { ok: false, reason: 'cond.hero' };
  if (cond.flag) {
    const neg = String(cond.flag).startsWith('!');
    const key = neg ? String(cond.flag).slice(1) : cond.flag;
    if (neg === !!State.flags[key]) return { ok: false, reason: 'cond.unavailable' };
  }
  if (cond.flags && !cond.flags.every(f => !!State.flags[f])) return { ok: false, reason: 'cond.unavailable' };
  if (cond.item && Items.count(cond.item) <= 0) return { ok: false, reason: 'cond.no_item' };
  if (cond.quest) {
    const [a, b] = cond.quest.split(':');
    const [id, want] = ['active', 'done', 'stage'].includes(a) ? [b, a] : [a, b];
    const st = Quests.status(id);
    if (want === 'active' && st !== 'active') return { ok: false, reason: 'cond.quest_active' };
    if (want === 'done' && st !== 'done') return { ok: false, reason: 'cond.quest_done' };
    if (want === 'stage') {
      const stg = parseInt(cond.quest.split(':')[2] || '0', 10);
      if (Quests.stage(id) < stg) return { ok: false, reason: 'cond.early' };
    }
  }
  if (cond.attr) { const [a, v] = cond.attr; if ((State.player.attrs[a] || 0) < v) return { ok: false, reason: 'cond.attr', reasonVars: { attr: a, n: v } }; }
  if (cond.location && State.player.location !== cond.location) return { ok: false, reason: 'cond.location' };
  if (cond.access && (State.player.access || 1) < cond.access) return { ok: false, reason: 'cond.access', reasonVars: { n: cond.access } };
  if (cond.any) { const ok = cond.any.some(c => testCond(c).ok); return ok ? { ok: true } : { ok: false, reason: 'cond.any' }; }
  if (cond.all) { for (const c of cond.all) { const r = testCond(c); if (!r.ok) return r; } return { ok: true }; }
  return { ok: true };
}

export function applyEffect(effect) {
  if (!effect) return;
  /* once: последствие срабатывает, пока флаг не стоит, и ставит его сам —
     так повторный вход в реплику не выдаёт награду второй раз. */
  if (effect.once && State.flags[effect.once]) return;
  /* Флаг — это факт: ставится через Games.fact, а не прямой записью, иначе
     событие fact: не уйдёт и стадия наряда с event 'fact:f_foo' не сработает. */
  if (effect.flag) Games.fact(effect.flag);
  if (effect.flags) Object.assign(State.flags, effect.flags);
  if (effect.once) State.flags[effect.once] = true;
  if (effect.item) { const [op, id, nRaw] = effect.item.split(':'); const n = parseInt(nRaw || '1', 10); op === 'add' ? Items.add(id, n) : Items.remove(id, n); }
  if (effect.items) for (const [id, n] of Object.entries(effect.items)) Items.add(id, n);
  if (effect.xp) Progress.xp(effect.xp);
  if (effect.credits) Progress.credits(effect.credits);
  if (effect.hp) Progress.hp(effect.hp);
  if (effect.energy) Progress.energy(effect.energy);
  if (effect.access) Progress.access(effect.access);
  /* codex: запись открыта и прочитана — иначе в кодексе она «новая» вечно,
     и её нельзя найти через источник. */
  if (effect.codex) State.flags['read:' + effect.codex] = true;
  if (effect.quest) {
    const [op, id] = effect.quest.split(':');
    if (op === 'start') Quests._start(id);
    else if (op === 'advance') Quests.advance(id);
    else if (op === 'complete') Quests.complete(id);
  }
  if (effect.event) Game.notify(effect.event);
  if (effect.sfx) sfx(effect.sfx);
  touch();
}

export const Skill = {
  /* Проверка навыка идёт намерением checkSkill: отказ по правилам (герой
     выведен из строя) возвращает нейтральный провал, чтобы экран не падал. */
  check(attr, dc, terminal) {
    const r = host().dispatch({ name: 'checkSkill', payload: { attr, dc, terminal } });
    if (r.ok) return r.result;
    /* Не ведущий: бросок считает ведущий, ответ придёт из канала. Пока его
       нет, экран честно говорит «итога нет» (pending), а не выдумывает
       провал: иначе у одной проверки было бы два исхода. */
    const pending = r.ok === undefined || r.error === 'not_leader';
    return {
      attr, dc, roll: 0, mod: 0, total: 0, crit: false, fumble: false, success: false,
      error: r.error, pending, ...(pending && terminal ? { reply: r } : {})
    };
  },
  _check(attr, dc) {
    const roll = die(20), mod = State.player.attrs[attr] || 0, total = roll + mod;
    const res = { attr, dc, roll, mod, total, crit: roll === 20, fumble: roll === 1, success: roll === 20 || (roll !== 1 && total >= dc) };
    State.stats.checks++;
    Bus.emit('dice', res);
    log(res.success ? 'OK' : 'WARN', t(res.success ? 'log.check_ok' : 'log.check_fail', { attr, roll, mod, total, dc }));
    sfx(res.success ? 'chord' : 'hit');
    touch();
    return res;
  }
};

export const Quests = {
  status(id) { return State.quests[id]?.status || 'inactive'; },
  stage(id) { return State.quests[id]?.stage ?? 0; },
  isActive(id) { return Quests.status(id) === 'active'; },
  /* Взять наряд — намерение questStart. Проверка «есть ли наряд и не взят ли
     он» живёт в обработчике, а исполняет намерение текущий host. */
  start(id) { return host().dispatch({ name: 'questStart', payload: { id } }).ok; },
  _start(id) {
    const q = QUESTS[id]; if (!q || State.quests[id]) return false;
    if (q.requires && !State.flags[q.requires]) return false;
    State.quests[id] = { status: 'active', stage: 0 };
    log('QUEST', t('quest.log_take', { title: q.title }));
    toast(t('quest.take', { title: q.title }), 'info'); sfx('beep');
    Bus.emit('quest', { id, status: 'active', stage: 0 });
    touch();
    /* Факты, добытые ДО наряда, засчитываются сразу: иначе игрок, поговоривший
       с Кроссом раньше, навсегда остаётся на первой стадии. */
    Quests.sync(id);
    return true;
  },
  advance(id) {
    /* Правило, а не точка входа: сюда приходят из notify/sync/эффектов, когда
       наряд двигает событие. Смена стадии исполняется там, где исполняются
       правила (у ведущего), а окна получают новый State.quests пакетом state;
       внешний вызов идёт намерением questAdvance (см. registerIntent ниже). */
    const q = QUESTS[id], st = State.quests[id];
    if (!q || !st || st.status !== 'active') return false;
    /* опциональные стадии без своего события не блокируют квест:
       продвигаемся сквозь них до первой обязательной или конца. */
    while (st.stage < q.stages.length && q.stages[st.stage]?.optional && !q.stages[st.stage].event) {
      st.stage++;
    }
    st.stage++;
    if (st.stage >= q.stages.length) return Quests.complete(id);
    log('QUEST', t('quest.log_stage', { title: q.title, text: q.stages[st.stage].text }));
    Bus.emit('quest', { id, status: 'active', stage: st.stage });
    touch(); return true;
  },
  complete(id) {
    const q = QUESTS[id], st = State.quests[id];
    if (!q || !st || st.status === 'done') return false;
    st.status = 'done'; st.stage = q.stages.length;
    if (q.rewards) applyEffect(q.rewards);
    log('QUEST', t('quest.log_done', { title: q.title }));
    toast(t('quest.done', { title: q.title }), 'ok'); sfx('arpeggio');
    Bus.emit('quest', { id, status: 'done', stage: st.stage });
    touch(); if (State.started) Save.save(true);
    return true;
  },
  notify(event) {
    let changed = false;
    for (const id of Object.keys(State.quests)) {
      const st = State.quests[id]; if (st.status !== 'active') continue;
      const stage = QUESTS[id]?.stages[st.stage];
      if (!stage || !stage.event) continue;
      /* any:a|b — стадия принимает несколько равнозначных фактов
         (терминал, отмеченный навыком или батареей). any : '<f>' —
         прямой факт без приставки fact:. */
      const ev = stage.event;
      const hit = ev.indexOf('any:') === 0
        ? ev.slice(4).split('|').map(f => f.replace(/^fact:/, '')).some(f => event === 'fact:' + f)
        : ev === event || event === ev.replace(/^fact:/, '');
      if (hit) { Quests.advance(id); changed = true; }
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

/* ── ДИАЛОГ ───────────────────────────────────────────────────────────────
   Разговор ведёт ведущий: узел исполняется там (эффекты, факты, наряды), а
   окна получают ТОТ ЖЕ узел пакетом dialogue и показывают его. Выбирает тот,
   кто начал разговор, либо ведущий; остальные смотрят — варианты видны, но не
   нажимаются. Поэтому выбор, «далее» и конец разговора — намерения
   (talkChoose/talkAdvance/talkEnd), а не прямые правки State: иначе у двух
   окон были бы две копии разговора. */
let dialogueViewing = false;    /* это окно смотрит чужой разговор */

export const Dialogue = {
  get active() { return !!State.dialogue; },
  /* Начать разговор — намерение talk: обработчик проверяет узел и героя,
     ниже — только применение реплики. */
  start(nodeId) { return host().dispatch({ name: 'talk', payload: { nodeId } }).ok; },
  _start(nodeId) {
    const node = DIALOGUES[nodeId];
    if (!node) { console.warn('[dialogue] нет узла', nodeId); return false; }
    /* actor — кто начал разговор: ведущий транслирует узел с этим полем, и
       экран начавшего остаётся управляемым, а у остальных — просмотр */
    State.dialogue = { id: nodeId, history: [], actor: host().actor() };
    State.stats.dialogs++;
    if (node.act) { State.act = node.act; Bus.emit('act', { id: node.act, title: node.actTitle }); }
    this._enter(nodeId); return true;
  },
  _enter(nodeId) {
    const node = DIALOGUES[nodeId];
    if (!node) { this._endLocal(); return; }
    State.dialogue.id = nodeId;
    State.dialogue.history.push(nodeId);
    /* эффект принадлежит факту «вошёл в этот узел»: так награда и переход
       квеста срабатывают от реплики, а не от выбора, который привёл в неё. */
    if (node.onEnter) applyEffect(node.onEnter);
    if (node.effect) applyEffect(node.effect);
    /* Милестоун диалога: узел объявляет факт, квест ловит его событием.
       Повторный заход в ту же реплику ничего не двигает (used:node:*). */
    if (node.fact) Games.factOnce('node:' + nodeId, node.fact);
    this._view(nodeId);
    /* Догоняем стадии по всем уже случившимся фактам: событие могло прийти
       до того, как квест подошёл к своей стадии. */
    for (const qid of Object.keys(State.quests)) Quests.sync(qid);
    touch();
  },
  /* Вид узла для экрана: тексты, варианты, условия. Считается по живому
     State, поэтому годится и ведущему (правила уже исполнены), и тому, кто
     смотрит чужой разговор. */
  _view(nodeId) {
    const node = DIALOGUES[nodeId];
    if (!node) return null;
    const char = CHARACTERS[node.speaker];
    const view = {
      id: nodeId, speaker: node.speaker,
      name: node.name || char?.name || t('dlg.system_name'),
      role: node.role || char?.role || '',
      color: char?.color || char?.tint || (node.speaker === 'system' ? '#37e6ff' : '#ff2d95'),
      text: node.text, end: !!node.end, next: node.next || null,
      depth: State.dialogue.history.length,
      /* вариант с once, которым уже пользовались, в списке не показывается.
         index — позиция в ДАННЫХ узла: экран показывает отфильтрованный
         список, поэтому позиция на экране после фильтра уже не равна индексу,
         и обратно в choose уходит именно index, а не место в списке. */
      choices: (node.choices || [])
        .map((c, index) => ({ c, index }))
        .filter(({ c, index }) => !(c.once && State.flags['used:' + (c.id || (nodeId + '#' + index))]))
        .map(({ c, index }) => {
          const cond = testCond(c.cond);
          return {
            index, id: c.id || (nodeId + '#' + index),
            text: c.text, enabled: cond.ok, reason: cond.reason || '',
            reasonVars: cond.reasonVars || null,
            check: c.check ? { attr: c.check.attr, dc: c.check.dc } : null
          };
        })
    };
    Bus.emit('dialogue', view);
    if (node.speaker && node.speaker !== 'system') Game.notify('dialogue:' + node.speaker);
    return view;
  },
  /* Узел пришёл от ведущего: показываем тот же разговор, правил не исполняем —
     они уже исполнены там, а состояние доехало diff'ом (варианты посчитаны
     по состоянию ведущего и приходят готовыми). */
  _remote(msg) {
    const view = msg && msg.view;
    if (!view || typeof view !== 'object') return false;
    const mine = typeof msg.from === 'string' && msg.from && msg.from === host().id;
    dialogueViewing = !mine;
    /* состояние могло прийти раньше пакета — держим разговор открытым, чтобы
       экран и правила не расходились */
    if (!State.dialogue || State.dialogue.id !== view.id) {
      State.dialogue = { id: view.id, history: [], actor: msg.from || null };
    }
    Bus.emit('dialogue', mine ? view : {
      ...view,
      /* просмотр: те же варианты, но нажать их нельзя — решает начавший */
      view: true,
      choices: (view.choices || []).map(c => ({ ...c, enabled: false, reason: '' }))
    });
    return true;
  },
  _remoteEnd(msg) {
    if (!msg || typeof msg !== 'object') return false;
    dialogueViewing = false;
    State.dialogue = null;
    Bus.emit('dialogue:end', { id: msg.id || null });
    touch();
    return true;
  },
  node() { return State.dialogue ? DIALOGUES[State.dialogue.id] : null; },
  /* выбор в разговоре: узел открыт, вариант есть в данных, условия выполнены.
     Просмотр не выбирает — разговор ведёт начавший его либо ведущий. */
  choose(choice) {
    if (dialogueViewing) return false;
    return host().dispatch({ name: 'talkChoose', payload: { choice } }).ok === true;
  },
  /* choice — число (индекс в ДАННЫХ узла, он же choice.index из view) или
     строка (id варианта: c.id, а без него «узел#индекс»). Позиция в
     отфильтрованном списке экрана не годится: скрытые once-варианты
     смещают выбор на соседний узел. */
  _choose(choice) {
    const node = this.node();
    if (!node || !node.choices) return false;
    const list = node.choices;
    const index = typeof choice === 'string'
      ? list.findIndex((c, i) => (c.id || (State.dialogue.id + '#' + i)) === choice)
      : Number(choice);
    if (!Number.isInteger(index) || index < 0 || index >= list.length) return false;
    const c = list[index];
    if (!testCond(c.cond).ok) return false;
    /* once: вариант исчезает после того, как им воспользовались —
       повторяемые варианты (справка, доклад) остаются в списке. */
    if (c.once) {
      const key = 'used:' + (c.id || (State.dialogue.id + '#' + index));
      if (State.flags[key]) return false;
      State.flags[key] = true;
    }
    if (c.effect) applyEffect(c.effect);
    if (c.check) {
      const res = Skill.check(c.check.attr, c.check.dc);
      const target = res.success ? c.check.success : c.check.fail;
      setTimeout(() => this._enter(target), 900);
      return true;
    }
    /* Выбор, ведущий в реплику, ВСЕГДА доходит до неё: тост и шапка HUD
       перехватывают keyboard focus, и «Далее» может не дождаться нажатия.
       Если целевая реплика — одиночная (без выбора), она не задерживает
       игрока: её читают в шапке, дальше идёт следующая. */
    if (c.next) {
      this._enter(c.next);
      return true;
    }
    this._endLocal();
    return true;
  },
  advance() {
    if (dialogueViewing) return false;
    return host().dispatch({ name: 'talkAdvance' }).ok === true;
  },
  _advance() {
    const node = this.node(); if (!node) return false;
    if (node.choices?.length) return false;
    if (node.end || !node.next) { this._endLocal(); return true; }
    this._enter(node.next); return true;
  },
  /* конец разговора: у ведущего закрывает его у всех окон (Bus-хук ниже
     рассылает dialogue:end), у смотрящего — только его экран */
  end() {
    if (dialogueViewing) return this._endLocal();
    return host().dispatch({ name: 'talkEnd' }).ok === true;
  },
  _endLocal() {
    dialogueViewing = false;
    if (!State.dialogue) return false;
    const last = State.dialogue.id;
    State.dialogue = null;
    Bus.emit('dialogue:end', { id: last });
    touch();
    return true;
  }
};

function validSave(data) {
  return data?.v === 3 && data.player && typeof data.player === 'object' && !Array.isArray(data.player);
}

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
    if (!Store.set(CONFIG.saveKey, Save.serialize())) {
      if (!silent) toast(t('toast.save_failed'), 'bad');
      return false;
    }
    if (!silent) { toast(t('toast.saved'), 'ok'); sfx('beep'); log('SYS', t('log.saved')); }
    Bus.emit('saved', Date.now());
    return true;
  },
  auto() { if (State.started) Save.save(true); },
  has() { return !!Store.get(CONFIG.saveKey); },
  info() {
    const raw = Store.get(CONFIG.saveKey); if (!raw) return null;
    try { const d = JSON.parse(raw);
      if (!validSave(d)) return null;
      const done = Object.values(d.quests || {}).filter(q => q.status === 'done').length;
      return { time: new Date(d.t), level: d.player?.level || 1, act: d.act || 1, quests: done };
    } catch (e) { return null; }
  },
  apply(data) {
    if (!validSave(data)) return false;
    State.started = true;
    State.act = data.act || 1;
    const player = data.player, pos = player.pos;
    const roomId = typeof player.location === 'string' && player.location || CONFIG.player.spawn.location;
    const pose = Number.isFinite(pos?.x) && Number.isFinite(pos?.z)
      ? { x: pos.x, z: pos.z, facing: Number.isFinite(player.facing) ? player.facing : 0 }
      : null;
    Object.assign(State.player, freshPlayer(), player, {
      location: roomId, pos: pose ? { x: pose.x, z: pose.z } : { ...CONFIG.player.spawn },
      facing: pose ? pose.facing : CONFIG.player.spawn.facing
    });
    State.player.attrs = { ...HEROES[State.player.hero || CONFIG.player.hero]?.attrs || CONFIG.player.attrs, ...(data.player?.attrs || {}) };
    /* максимум из сохранения — под оба имени: старый сейв знает только hpMax */
    const maxHp = player.hpMax ?? player.maxHp;
    State.player.maxHp = State.player.hpMax = Number.isFinite(maxHp) && maxHp > 0 ? maxHp : heroMaxHp(State.player.attrs);
    State.player.hp = Number.isFinite(player.hp) ? clamp(player.hp, 0, State.player.maxHp) : State.player.maxHp;
    State.inv = { ...(data.inv || {}) };
    State.quests = { ...(data.quests || {}) };
    State.flags = { ...(data.flags || {}) };
    State.world = { ...State.world, ...(data.world || {}) };
    State.stats = { ...State.stats, ...(data.stats || {}) };
    if (Array.isArray(data.log) && data.log.length) State.log = data.log;
    State.dialogue = null;
    Bus.emit('loaded', State, { roomId, pose }); Bus.emit('quest', { id: null }); Bus.emit('log', State.log);
    touch(); return true;
  },
  load(silent) {
    const raw = Store.get(CONFIG.saveKey);
    if (!raw) { if (!silent) toast(t('toast.load_missing'), 'warn'); return false; }
    try { const ok = Save.apply(JSON.parse(raw));
      if (ok && !silent) { toast(t('toast.loaded'), 'ok'); log('SYS', t('log.restored')); sfx('beep'); }
      if (ok) return true;
    } catch (e) { console.error('[save]', e); }
    if (!silent) toast(t('toast.import_bad'), 'bad');
    return false;
  },
  exportJSON() { return Save.serialize(); },
  importJSON(text) {
    let data;
    try { data = JSON.parse(text); } catch (e) { /* проверка ниже */ }
    if (!validSave(data)) { toast(t('toast.import_bad'), 'bad'); return false; }
    /* При нехватке места и слот, и уже запущенная игра должны остаться прежними. */
    data.t = Date.now();
    if (!Store.set(CONFIG.saveKey, JSON.stringify(data))) { toast(t('toast.save_failed'), 'bad'); return false; }
    Save.apply(data);
    Bus.emit('saved', data.t);
    toast(t('toast.imported'), 'ok');
    return true;
  },
  clear() { Store.del(CONFIG.saveKey); }
};

export const Game = {
  newGame(actId = 1, opts) {
    State.started = true; State.act = actId;
    State.player = freshPlayer();
    /* тестовый набор, перед релизом урезать: состав и количества —
       assets/data/config.json (player.startInv), здесь только копия */
    State.inv = { ...(CONFIG.player.startInv || {}) };
    State.quests = {}; State.flags = {};
    State.world = { night: false };
    State.stats = { dialogs: 0, checks: 0 };
    State.log = SEED_LOG.map(e => ({ ...e }));
    /* закрываем окно прошлой игры событием, а не только сбросом поля:
       UI живёт по событиям и без него остаётся с открытым диалогом. */
    Bus.emit('dialogue:end', { id: null });
    State.dialogue = null;
    Save.clear();
    Bus.emit('loaded', State); Bus.emit('quest', { id: null }); Bus.emit('log', State.log);
    const act = ACTS.find(a => a.id === actId) || ACTS[0];
    Bus.emit('act', { id: act.id, title: act.title });
    if (act.quest && QUESTS[act.quest] && !QUESTS[act.quest].requires) Quests.start(act.quest);
    log('SYS', t('log.new_session', { act: act.id })); touch();
    /* входной диалог акта: открывается на старте из меню. Отладочный запуск
       (?play=1) просит opts.intro === false — тогда диалог не открывается. */
    if (!opts || opts.intro !== false) setTimeout(() => Dialogue.start(act.entry), 400);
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
    log('SYS', t('log.hero_profile', { name: hero.name }));
    touch();
  },
  notify(event) {
    if (!event) return;
    Quests.notify(event);
    for (const id of Object.keys(State.quests)) Quests.sync(id);
    Bus.emit('world:event', event);
    /* Заключительная стадия закрывает квест прямо здесь; открытый диалог
       при этом не обрываем — игрок дочитывает реплику и закрывает сам. */
    if (State.started) Save.auto();
  },
  acts() { return ACTS.map(a => ({ ...a, unlocked: a.unlocked || (a.requires && State.flags[a.requires]) })); }
};

/* ══════════════════════════════════════════════════════════════════════════
   Games · рантайм игровых систем поверх реестра src/games.js.
   Здесь только правила игры: что даёт предмет, что делает пропс, чем
   заканчивается проверка на терминале. Состояние — целиком в State,
   поэтому всё перечисленное переживает сохранение без отдельной упаковки.
   ══════════════════════════════════════════════════════════════════════════ */

/* Правило развития квеста:
   1) notify(event) закрывает ТЕКУЩУЮ стадию, чьё событие совпало;
   2) затем вся история просматривается сначала: стадии, чьи факты уже есть
      и которые идут подряд, засчитываются. Так ранний факт (поговорил с
      Кроссом до наряда) не теряет квест и не перескакивает его.
   Повторный вход в реплику факт не добавляет — это свойство фактов. */
Quests.sync = function (id) {
  const q = QUESTS[id], st = State.quests[id];
  if (!q || !st || st.status !== 'active') return false;
  let changed = false;
  for (let guard = 0; guard < q.stages.length && st.status === 'active'; guard++) {
    const ev = q.stages[st.stage]?.event;
    if (!ev) break;
    /* any:a|b — стадия принимает несколько равнозначных фактов.
       fact: prefix drop: флаги ставятся без префикса fact:. */
    const facts = ev.indexOf('any:') === 0
      ? ev.slice(4).split('|').map(f => f.replace(/^fact:/, ''))
      : [ev.replace(/^fact:/, '')];
    if (!facts.some(f => State.flags[f])) break;
    if (!Quests.advance(id)) break;
    changed = true;
  }
  return changed;
};

const terminalPending = new WeakMap();
function terminalNotice(result) {
  toast(t(result.success ? 'prop.main_term.focus_ok' : 'prop.main_term.focus_bad'), result.success ? 'ok' : 'bad');
}
export function mirrorTerminal(result) {
  Bus.emit('dice', result);
  terminalNotice(result);
}

export const Games = {
  /* факт с уведомлением квестов: «произошло то-то» → стадия могла закрыться */
  fact(id) {
    if (!id) return false;
    const fresh = !State.flags[id];
    State.flags[id] = true;
    /* Событие уходит один раз за жизнь флага. Повторный вход в уже
       выполненный этап не должен протаскивать квест дальше его. */
    if (fresh) Game.notify('fact:' + id);
    touch();
    return fresh;
  },
  /* Факт из диалога: узел реплики может отмечать событие сам. Ref —
     идентификатор узла/выбора, чтобы повторный вход не выдавал награду. */
  factOnce(ref, id) {
    if (!id) return false;
    if (ref && State.flags['used:' + ref]) return false;
    if (ref) State.flags['used:' + ref] = true;
    return Games.fact(id);
  },
  factDone(id) { return !!State.flags[id]; },

  /* пропс с once уже забран: кнопка/подсказка знает об этом без таймера */
  propTaken(tag) {
    const p = PROPS[tag];
    return !!(p && p.once && State.flags[p.fact]);
  },

  /* подбор из пропса: одноразовый забор вместо бесконечной выдачи */
  takeProp(tag) {
    const p = PROPS[tag];
    if (!p || !p.item) return false;
    if (p.once && Games.propTaken(tag)) return false;
    Items.add(p.item, 1);
    if (p.fact) Games.fact(p.fact);
    touch();
    return true;
  },

  /* применение предмета НА цель. Цель решает, что значит применение;
     предмет без такого смысла тратится обычным путём. */
  useOn(itemId, targetTag) {
    if (Items.count(itemId) <= 0) return false;
    const p = PROPS[targetTag];
    if (p && p.useItem === itemId) return Games.terminalPower(targetTag, itemId);
    return Items.use(itemId);
  },

  /* Батарея в разъёме терминала: запуск контура без проверки.
     Ставит свой факт, а не f_term_ok — отметка в журнале даётся навыком. */
  terminalPower(tag, itemId) {
    const p = PROPS[tag];
    if (!p || p.useItem !== itemId) return false;
    if (!Items.remove(itemId, 1)) return false;
    if (p.powerFact) Games.fact(p.powerFact);
    log('OK', t('prop.main_term.apply.done'));
    toast(t('prop.main_term.apply.done'), 'ok'); sfx('chord');
    touch();
    return true;
  },

  /* проверка навыка на терминале — та же Skill.check, но с ценой фокуса.
     Успех и провал пишут РАЗНЫЕ факты, поэтому дальше идёт разная ветка. */
  terminalCheck(tag) {
    const chk = TERMINAL_CHECKS[tag], p = PROPS[tag];
    if (!chk || !p) return null;
    if (State.player.energy < chk.cost) { toast(t('prop.main_term.alarm'), 'warn'); return null; }
    const player = State.player, session = host();
    if (terminalPending.get(session) === player) return { error: 'terminal_pending' };
    const res = Skill.check(chk.attr, chk.dc, tag);
    /* Энергия личная. Платит только инициатор подтверждённого броска. */
    const settle = reply => {
      if (terminalPending.get(session) === player) terminalPending.delete(session);
      if (!reply.ok || State.player !== player || host() !== session) return;
      Progress.energy(-chk.cost);
      if (State.started) Save.save(true);
      touch();
    };
    if (res.pending) {
      terminalPending.set(session, player);
      res.reply.then(settle);
    } else if (!res.error) settle({ ok: true });
    return res;
  }
};

/* ── ФАКТЫ и КОДЕКС (ядро) ─────────────────────────────────────────────────
   Логика Facts (флаг факта) и Codex (переход по локации, привязка предмета
   к кодексу) перенесена из src/ui2/index.js: эти методы живут в ядре и
   вызываются напрямую (в engine.js) либо через намерения setFact,
   enterLocation, linkCodexItem. В ui2 остаётся только dispatch. */

export const Facts = {
  /* факт с уведомлением квестов; повторный set — no-op */
  set(id, silent) {
    if (!id || State.flags[id]) return false;
    State.flags[id] = true;
    if (!silent) log('SYS', t('log.fact_fixed') + id);
    touch();
    return true;
  },
  has(id) { return !!State.flags?.[id]; }
};

export const Codex = {
  init() { /* данные читаются при открытии: assets/data/codex.json */ },
  refresh() { /* раскрытие вычисляется при открытии по живому State */ },
  enterLocation(locId) {
    if (!locId) return;
    State.player.location = locId;
    const first = !State.flags['loc:' + locId];
    State.flags['loc:' + locId] = true;
    const loc = LOCATIONS[locId];
    if (loc) {
      Bus.emit('location', { id: locId, name: loc.name, sector: loc.sector, first });
      if (first) { const sector = SECTORS[loc.sector]; log('SYS', t('hud.location') + ': ' + loc.name + (sector ? ' · «' + sector.name + '»' : '')); }
    }
    touch();
  },
  linkItem(itemId) {
    const it = ITEMS[itemId];
    if (it && it.codex) { State.flags['found:' + it.codex] = true; touch(); }
  }
};

/* ── НАМЕРЕНИЯ ────────────────────────────────────────────────────────────
   Единственный вход для действий игрока: имя + payload, проверка правил,
   изменение состояния через функции выше. Клиент коопа шлёт намерение,
   мир применяет его у себя и рассылает вернувшиеся события. Отказ — это
   {ok:false, error}, а не исключение: сетевой партнёр не должен ронять игру. */
const heroAlive = () => !State.player || (State.player.hp ?? 1) > 0;
const deny = error => ({ ok: false, error, events: [] });

/* разговор: узел есть, герой в строю */
registerIntent('talk', ({ nodeId }) => {
  if (!heroAlive()) return deny('hero_down');
  if (!nodeId || !DIALOGUES[nodeId]) return deny('no_such_node');
  if (['cross.reg', 'cross.work', 'mira.order', 'cross.turnin'].includes(nodeId)) return deny('choice_required');
  return Dialogue._start(nodeId)
    ? { ok: true, events: [{ type: 'talk', payload: { nodeId } }] }
    : deny('talk_failed');
});

/* выбор в разговоре — намерение, а не правка состояния: его исполняет
   ведущий, поэтому выбранная ветка видна всем окнам, а не только нажавшему.
   Просмотр сюда не доходит (Dialogue.choose его не отправляет). */
registerIntent('talkChoose', ({ choice }) => {
  if (!heroAlive()) return deny('hero_down');
  if (!State.dialogue) return deny('no_dialogue');
  return Dialogue._choose(choice) ? { ok: true, events: [] } : deny('no_choice');
});

/* «далее» по реплике без вариантов */
registerIntent('talkAdvance', () => {
  if (!heroAlive()) return deny('hero_down');
  if (!State.dialogue) return deny('no_dialogue');
  return Dialogue._advance() ? { ok: true, events: [] } : deny('no_next');
});

/* конец разговора: разговор закрыт либо закрывается его узлом */
registerIntent('talkEnd', () => {
  if (!State.dialogue) return deny('no_dialogue');
  return Dialogue._endLocal() ? { ok: true, events: [] } : deny('end_failed');
});

/* взаимодействие с пропсом: пропс существует, допуск достаточный */
registerIntent('interact', ({ tag }) => {
  if (!heroAlive()) return deny('hero_down');
  const p = PROPS[tag];
  if (!p) return deny('no_such_prop');
  if ((p.access || 1) > (State.player.access || 1)) return deny('access_denied');
  return { ok: true, events: [{ type: 'interact', payload: { tag } }] };
});

/* применение предмета: предмет есть, у него есть смысл применения, он в сумке */
registerIntent('useItem', ({ id, ctx }) => {
  if (!heroAlive()) return deny('hero_down');
  const it = ITEMS[id];
  if (!it || !it.use) return deny('no_use');
  if (Items.count(id) <= 0) return deny('no_item');
  if (!Items._use(id, ctx)) return deny('use_failed');
  if (State.started) Save.save(true);
  return { ok: true, events: [{ type: 'useItem', payload: { id } }] };
});

/* экипировка предмета: он есть в сумке и имеет слот */
registerIntent('itemEquip', ({ id, slot }) => {
  if (!heroAlive()) return deny('hero_down');
  if (!id || !ITEMS[id]) return deny('no_such_item');
  if (Items.count(id) <= 0) return deny('no_item');
  if (!Items.equip(id, slot)) return deny('equip_failed');
  if (State.started) Save.save(true);
  return { ok: true, events: [] };
});

/* снятие предмета из сумки */
registerIntent('itemRemove', ({ id, n = 1 }) => {
  if (!heroAlive()) return deny('hero_down');
  if (!id || Items.count(id) < n) return deny('no_item');
  if (!Items.remove(id, n)) return deny('remove_failed');
  if (State.started) Save.save(true);
  return { ok: true, events: [] };
});

/* тратить очко развития на атрибут */
registerIntent('spendProgress', ({ attr }) => {
  if (!heroAlive()) return deny('hero_down');
  const p = State.player;
  if (!attr || !p.attrs || p.attrs[attr] === undefined) return deny('no_such_attr');
  if (!Progress.spend(attr)) return deny('spend_failed');
  if (State.started) Save.save(true);
  return { ok: true, events: [] };
});

/* сохранение (silent — по умолчанию false) */
registerIntent('saveGame', ({ silent }) => {
  if (!Save.save(silent === true)) return deny('save_failed');
  return { ok: true, events: [] };
});

/* загрузка сохранения (silent — по умолчанию false) */
registerIntent('loadGame', ({ silent }) => {
  const ok = Save.load(silent === true);
  return ok ? { ok: true, events: [] } : { ok: false, error: 'load_failed', events: [] };
});

/* импорт сохранения из JSON */
registerIntent('importSave', ({ text }) => {
  if (typeof text !== 'string') return deny('no_save');
  if (!Save.importJSON(text)) return { ok: false, error: 'import_failed', events: [] };
  return { ok: true, events: [] };
});

/* факт: ставится через Facts.set, повторный set — no-op */
registerIntent('setFact', ({ id, silent }) => {
  if (!id) return deny('no_fact');
  if (['registered', 'f_shift_open', 'f_order_taken', 'f_term_ok', 'f_term_power', 'f_term_fail', 'f_order_done'].includes(id)) return deny('story_fact');
  Facts.set(id, silent);
  return { ok: true, events: [] };
});

/* переход по локации */
registerIntent('enterLocation', ({ locId }) => {
  if (!locId) return deny('no_location');
  Codex.enterLocation(locId);
  return { ok: true, events: [] };
});

/* привязка предмета к кодексу */
registerIntent('linkCodexItem', ({ itemId }) => {
  if (!itemId) return deny('no_item');
  Codex.linkItem(itemId);
  return { ok: true, events: [] };
});

/* перемещение: только конечные координаты, позиция меняется через patchState */
registerIntent('move', ({ x, z, facing, location }) => {
  if (!heroAlive()) return deny('hero_down');
  const nx = Number(x), nz = Number(z);
  if (!Number.isFinite(nx) || !Number.isFinite(nz)) return deny('bad_position');
  patchState(s => {
    s.player.pos = { ...s.player.pos, x: nx, z: nz };
    if (Number.isFinite(Number(facing))) s.player.facing = Number(facing);
    if (typeof location === 'string' && location) s.player.location = location;
  });
  return { ok: true, events: [{ type: 'move', payload: { x: nx, z: nz } }] };
});

/* наряд: он есть в данных и ещё не взят */
registerIntent('questStart', ({ id }) => {
  if (!heroAlive()) return deny('hero_down');
  if (!QUESTS[id]) return deny('no_such_quest');
  if (State.quests[id]) return deny('quest_taken');
  return Quests._start(id)
    ? { ok: true, events: [{ type: 'quest', payload: { id, status: 'active', stage: 0 } }] }
    : deny('quest_start_failed');
});

/* стадия наряда: наряд активен */
registerIntent('questAdvance', ({ id }) => {
  if (!heroAlive()) return deny('hero_down');
  if (Quests.status(id) !== 'active') return deny('quest_not_active');
  if (QUESTS[id]?.requires) return deny('quest_event_required');
  return Quests.advance(id)
    ? { ok: true, events: [{ type: 'quest', payload: { id, status: Quests.status(id), stage: Quests.stage(id) } }] }
    : deny('advance_failed');
});

/* проверка навыка: атрибут существует, сложность задана числом */
registerIntent('checkSkill', ({ attr, dc, terminal }) => {
  if (!heroAlive()) return deny('hero_down');
  if (!attr || (State.player.attrs || {})[attr] === undefined) return deny('no_such_attr');
  const need = Number(dc);
  if (!Number.isFinite(need)) return deny('bad_dc');
  const check = terminal && TERMINAL_CHECKS[terminal];
  if (terminal && (!check || !PROPS[terminal] || check.attr !== attr || check.dc !== need)) return deny('bad_terminal');
  if (check && !Games.factDone('f_order_taken')) return deny('order_required');
  if (check && (Games.factDone('f_term_ok') || Games.factDone('f_order_done'))) return deny('terminal_done');
  const result = Skill._check(attr, need);
  /* Факт терминала фиксирует то же окно, которое бросило кубик. Иначе при
     проверке со второго клиента итог броска не попадал в общий сюжет. */
  if (check) {
    Games.fact(result.success ? 'f_term_ok' : 'f_term_fail');
    terminalNotice(result);
    const codex = PROPS[terminal].codex;
    if (result.success && codex) State.flags['read:' + codex] = true;
  }
  return { ok: true, result, events: [{ type: 'check', payload: result }] };
});

export default { Bus, State, Game, Games, Dialogue, Quests, Items, Combat, Progress, Skill, Save, Store, touch, log, toast, sfx, clamp, die, applyIntent, dispatch, host, setHostMode, mirrorDiff, mirrorTerminal };

/* ── кооп: общий сюжет ────────────────────────────────────────────────────
   Ведущий транслирует диалог: экран партнёра показывает тот же узел, а
   выбирает тот, кто начал разговор, либо ведущий. Рассылает только ведущий —
   у остальных окон делиться нечем (host.shareDialogue это и проверяет). */
Bus.on('dialogue', view => { host().shareDialogue?.(view); });
Bus.on('dialogue:end', info => { host().shareDialogueEnd?.(info); });

/**
 * Чужой diff состояния: правила уже исполнены ведущим, повторно их никто не
 * запускает — экран получает те же события, что и при своём действии.
 * @param {string[]} keys ключи корня состояния, пришедшие пакетом
 * @returns {void}
 */
export function mirrorDiff(keys) {
  if (!Array.isArray(keys) || !keys.length) return;
  if (keys.includes('quests')) Bus.emit('quest', { id: null });
  if (keys.includes('inv')) Bus.emit('items', State.inv);
  if (keys.includes('log')) Bus.emit('log', State.log);
  Bus.emit('state', State);
}

/* Точка входа клиента коопа: применить намерение и разослать события. */
export { applyIntent, dispatch, stateBus };

/* Публичное API правил для UI (через getter, не затираемое присвоением в ui2):
   текущее состояние, квесты, проверки, Ereignisse, применение предмета. */
const RulesApi = {
  get state() { return State; },
  get player() { return State.player; },
  get access() { return State.player.access || 1; },
  get quests() { return Quests.list(); },
  get quest() { return Quests.current(); },
  items: Items,
  skills: { check: Skill.check.bind(Skill) },
  games: Games,
  save: Save,
  intents: { list: listIntents, apply: applyIntent, dispatch },
  load() { return Save.load(true); },
  notify(ev) { Game.notify(ev); },
  fact(id) { return Games.fact(id); },
  useItem(id) { return Items.use(id); },
  takeProp(tag) { return Games.takeProp(tag); },
  terminalCheck(tag) { return Games.terminalCheck(tag); },
};
Object.defineProperty(window, '__AUMIC__', {
  get() { return RulesApi; },
  set() { /* ignored — у UI уже свой объект; мы не перезаписываем */ },
  configurable: true,
});
