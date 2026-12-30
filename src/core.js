/* ══════════════════════════════════════════════════════════════════════════
   src/core.js · правки под лор-редакцию (access, мост кодекса)
   Замени предыдущий core.js на этот. Всё остальное из прошлой части остаётся.
   ══════════════════════════════════════════════════════════════════════════ */

import { CONFIG, ITEMS, QUESTS, DIALOGUES, KNOWLEDGE, CHARACTERS, ACTS, SEED_LOG, HEROES, PROPS, TERMINAL_CHECKS, LOCATIONS, SECTORS, publicNpcIdentity } from './data.js';
import COMBAT from '../assets/data/combat.json' with { type: 'json' };
import MERCHANT_CATALOG from '../assets/data/merchants.json' with { type: 'json' };
import { readMerchant,applyMerchantTrade,applyMerchantExchange,merchantDialogueAllowed } from './core/merchant-service.js';
import {maxHeroHp} from './combat/hero-health.js';
import {isAttr,normalizeAttributes,initialAllocation} from './combat/attributes.js';
import {emptyProgression,normalizeProgression,chooseClassSkill,chooseTalent} from './core/progression.js';
import {talentIds,talentCheckBonus,consumableHealing} from './core/talent-effects.js';
import {emptyDroneBay,normalizeDroneBay,droneOf,droneAction} from './core/drone-system.js';
import CODEX_DATA from '../assets/data/codex.json' with { type: 'json' };
import { codexStatus, codexStateFromGame, codexVisibleFragments, codexFragmentRead } from './core/codex-visibility.js';
const CODEX_SPEAKERS = Object.fromEntries(Object.entries(CODEX_DATA.entries).filter(([,entry])=>!entry.draft&&entry.speaker).map(([id,entry])=>[entry.speaker,id]));
import { t } from './i18n.js';
import { createState, createStateProxy, patchState, stateBus } from './core/state.js';
import { makeMapState, grantMap, visitRoom } from './core/station-map.js';
import { normalizePartyGroups, setMemberPose } from './core/party-groups.js';
import { reconcilePartyInfo, projectPartyCodexFlags } from './core/party-info.js';
import { CAMP_MAP_SOURCES, isCampaignMapRoom } from './core/station-map-catalog.js';
import { registerIntent, applyIntent, dispatch, listIntents } from './core/intents.js';
import {isBaggageLocker,baggageRows,planBaggageTransfer,planBaggageBulkTransfer} from './core/baggage-storage.js';
import { createLocalHost, createNetHost } from './core/host.js';
import {
  emptyKnowledge, knowledgeEntry, isKnowledgeId, knowledgeIds,
  normalizeKnowledge, isKnowledgeFound, isKnowledgeRead,
  learnKnowledge, markKnowledgeRead, projectKnowledge
} from './core/knowledge.js';
import { arrivalRoomFacts } from './core/arrival-world.js';
import { createSaveSlots } from './core/save-slots.js';
import { normalizeSkillbarOrder, orderSkillbarSlots } from './core/skillbar-order.js';
import { computeEquipment, defaultGear, normalizeGear, syncGearHealth, isEquipmentId, itemFitsSlot, EQUIP_SLOTS, equipmentLoadout, planSetEquip } from './core/equipment.js';

export const Store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
  del(k) { try { localStorage.removeItem(k); return true; } catch (e) { return false; } }
};

const handlers = new Map();
export const Bus = {
  on(evt, fn) { if (!handlers.has(evt)) handlers.set(evt, new Set()); handlers.get(evt).add(fn); return () => Bus.off(evt, fn); },
  off(evt, fn) { handlers.get(evt)?.delete(fn); },
  emit(evt, payload, detail) { handlers.get(evt)?.forEach(fn => { try { fn(payload, detail); } catch (e) { console.error('[bus]', evt, e); } }); }
};

/* Здоровье героя — формула боя, а не число в конфиге:
   maxHp = база + тело × коэффициент + максимум атрибутов × коэффициент + уровень.
   Пишется в состояние трижды не случайно: hp и maxHp — поля боя (их читают
   engine.js → battleMemberOf и ядро), hpMax — та же величина под прежним
   именем, его читают HUD, сумка и повышение уровня. */
export function heroMaxHp(attrs,level=1) { return maxHeroHp(attrs,COMBAT.hero,level); }

const RESERVED_SKILLBAR_MEMBER_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

/* Персональный порядок слотов: карта «id участника → массив стабильных
   ключей». Сейв без поля и повреждённые значения дают пустую карту; массивы
   копируются, чтобы порядок одного героя не заражал другого и исходные данные. */
export function normalizeSkillbarOrders(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [memberId, list] of Object.entries(raw)) {
    if (!memberId || RESERVED_SKILLBAR_MEMBER_KEYS.has(memberId) || !Array.isArray(list)) continue;
    const keys = normalizeSkillbarOrder(list);
    if (keys.length) out[memberId] = keys;
  }
  return out;
}

export function skillbarOrderOf(orders, memberId) {
  if (!orders || typeof orders !== 'object' || Array.isArray(orders)) return [];
  if (typeof memberId !== 'string' || !memberId || RESERVED_SKILLBAR_MEMBER_KEYS.has(memberId)) return [];
  if (!Object.prototype.hasOwnProperty.call(orders, memberId)) return [];
  return normalizeSkillbarOrder(orders[memberId]);
}

export function skillbarSlotsForMember(orders, memberId, slots) {
  return orderSkillbarSlots(slots, skillbarOrderOf(orders, memberId));
}

const freshPlayer = (allocation) => {
  const attrs = allocation?.attrs || normalizeAttributes(CONFIG.player.attrs);
  const gear = defaultGear();
  const maxHp = computeEquipment(gear, attrs,1,COMBAT.hero).hpMax;
  return {
    name: CONFIG.player.name,
    hero: CONFIG.player.hero,
    access: CONFIG.player.access,
    hp: maxHp, hpMax: maxHp, maxHp,
    xp: 0, level: 1, points: allocation?.points ?? CONFIG.player.startAttributePoints, credits: CONFIG.player.credits,
    attrs, progression:emptyProgression(),
    gear,
    pos: { ...CONFIG.player.spawn }, facing: CONFIG.player.spawn.facing,
    location: CONFIG.player.spawn.location,
    partyGroups: null, partyInfo: null,
    skillbarOrders: {}
  };
};

/* Состояние живёт в контейнере src/core/state.js: правила читают getState(),
   меняют через patchState. State — прокси поверх него, чтобы ui2/** и engine.js
   не знали о контейнере и продолжали писать State.player, State.flags и т.д. */
/* Сюжетные проверки: результат броска и открытие ветки хранятся в
   State.storyChecks под устойчивым ключом. Без storyId проверка остаётся
   прежней и сюда не пишет. */
export function emptyStoryChecks() { return {}; }
function validStoryPart(value) {
  return typeof value === 'string' && value.length > 0 && !value.includes(':');
}
function optionalStoryPart(value) {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== 'string') return { ok: false, value: null };
  return { ok: true, value: value || null };
}
function parseStoryCheck(story) {
  if (!story || typeof story !== 'object' || Array.isArray(story)) return null;
  if (!validStoryPart(story.storyId)) return null;
  let context = null;
  if (story.context !== undefined && story.context !== null) {
    if (typeof story.context !== 'string' || !story.context || story.context.includes(':')) return null;
    context = story.context;
  }
  if (typeof story.success !== 'string' || !story.success) return null;
  if (typeof story.fail !== 'string' || !story.fail) return null;
  const source = optionalStoryPart(story.source);
  const choice = optionalStoryPart(story.choice);
  if (!source.ok || !choice.ok) return null;
  return {
    storyId: story.storyId, context,
    success: story.success, fail: story.fail,
    source: source.value, choice: choice.value
  };
}
export function storyCheckKey(storyId, context) {
  const id = typeof storyId === 'string' ? storyId : '';
  const ctx = typeof context === 'string' && context ? context : null;
  return ctx ? id + ':' + ctx : id;
}
function normalizeStoryBranch(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const status = raw.status === 'pending' || raw.status === 'completed' ? raw.status : null;
  const target = typeof raw.target === 'string' && raw.target ? raw.target : null;
  if (!status || !target) return null;
  return {
    source: typeof raw.source === 'string' && raw.source ? raw.source : null,
    choice: typeof raw.choice === 'string' && raw.choice ? raw.choice : null,
    target,
    status
  };
}
export function normalizeStoryChecks(raw) {
  const out = emptyStoryChecks();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [mapKey, rec] of Object.entries(raw)) {
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) continue;
    const storyId = validStoryPart(rec.storyId) ? rec.storyId : null;
    let context = null;
    if (rec.context !== undefined && rec.context !== null) {
      if (typeof rec.context !== 'string' || !rec.context || rec.context.includes(':')) continue;
      context = rec.context;
    }
    const key = storyCheckKey(storyId, context);
    if (!storyId || mapKey !== key) continue;
    const outcome = rec.outcome === 'success' || rec.outcome === 'failure' ? rec.outcome : null;
    const attr = typeof rec.attr === 'string' && rec.attr ? rec.attr : null;
    const dc = Number(rec.dc), roll = Number(rec.roll), mod = Number(rec.mod), total = Number(rec.total);
    if (!outcome || !attr || ![dc, roll, mod, total].every(Number.isFinite)) continue;
    const branch = normalizeStoryBranch(rec.branch);
    if (!branch) continue;
    out[key] = {
      storyId, context, attr, dc, roll, mod, total,
      crit: !!rec.crit, fumble: !!rec.fumble,
      outcome, branch
    };
  }
  return out;
}
function storyCheckResult(rec) {
  return {
    attr: rec.attr, dc: rec.dc, roll: rec.roll, mod: rec.mod, total: rec.total,
    crit: !!rec.crit, fumble: !!rec.fumble,
    success: rec.outcome === 'success', outcome: rec.outcome,
    storyId: rec.storyId, context: rec.context || null,
    key: storyCheckKey(rec.storyId, rec.context)
  };
}

createState({
  version: 3, started: false, act: 1,
  player: freshPlayer(),
  inv: { medkit: 1 }, droneBay:emptyDroneBay(),
  quests: {}, flags: {},
  knowledge: emptyKnowledge(),
  storyChecks: emptyStoryChecks(),
  world: { night: false, stationMap:makeMapState() },
  stats: { dialogs: 0, checks: 0 },
  log: SEED_LOG.map(e => ({ ...e })),
  dialogue: null
});
export const State = createStateProxy();

export const StoryChecks = {
  key(storyId, context) { return storyCheckKey(storyId, context); },
  get(storyId, context) {
    const key = storyCheckKey(storyId, context);
    return State.storyChecks?.[key] || null;
  }
};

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

// Knowledge is a local projection of the controlling group's acquired sources.
// World facts remain global, with separate once-only discovery/read events.
const scopedInfoFlag=id=>typeof id==='string'&&/^(found:|read:|loc:)/.test(id);
export const PartyInformation = {
  record(group=State.player.partyGroups) {
    if(host().mode!=='local'||!group)return null;
    return State.player.partyInfo?.byMember?.[group.activeMember]||null;
  },
  flags() { return projectPartyCodexFlags(State.flags,PartyInformation.record()); },
  flag(id) { const rec=PartyInformation.record();return rec&&scopedInfoFlag(id)?rec.flags?.[id]:State.flags[id]; },
  transition(previous,next) {
    if(host().mode!=='local'||!next||!next.activeMember)return;
    const p=State.player,raw=p.partyInfo?.byMember?p.partyInfo:null;
    const liveFlags=raw?.byMember?.[(previous||next).activeMember]?.flags||(!raw?State.flags:{});
    p.partyInfo=reconcilePartyInfo(raw,previous,next,{knowledge:State.knowledge,flags:liveFlags});
    State.knowledge=normalizeKnowledge(p.partyInfo.byMember[next.activeMember]?.knowledge);
    if(previous&&previous.activeMember!==next.activeMember)Bus.emit('knowledge',{scope:true});
  },
  markFlag(id) {
    if(!scopedInfoFlag(id))return false;
    const scoped=PartyInformation.record();
    const fresh=scoped?!scoped.flags[id]:!State.flags[id];
    State.flags[id]=true;
    if(scoped)scoped.flags[id]=true;
    return fresh;
  },
  notify(kind,id) {
    const raw=host().mode==='local'&&State.player.partyGroups?State.player.partyInfo:null;
    if(!raw){Game.notify(kind+':'+id);return;}
    const ledger=kind==='knowledgeRead'?'notifiedRead':'notifiedFound';
    const seen=raw[ledger]||(raw[ledger]={});
    if(!seen[id]){seen[id]=true;Game.notify(kind+':'+id);}
    else if(State.started)Save.auto(); // new to this group; not a second world event
  }
};

/* PARTY-SPLIT-01: the local campaign stores physical membership independently
   of Stats/gear. Until the scene integration sets it, null means legacy
   unsplit party. Co-op keeps its existing network authority. */
export const PartyGroups = {
  roster() {
    const p=State.player;
    // The test roster is only an automatic roster in isolated arena demos.
    // Older campaign saves may explicitly contain a test member: retain those
    // saved participants without introducing one into a fresh campaign.
    const ids=[CONFIG.player.hero,p.hero||CONFIG.player.hero];
    const configured=Array.isArray(CONFIG.party?.members)?CONFIG.party.members:[];
    for(const id of configured) {
      if(id===CONFIG.player.hero||id==='uni7')continue;
      const saved=p.activeMember===id||Object.hasOwn(p.members||{},id)||
        Object.hasOwn(p.gears||{},id)||Object.hasOwn(p.partyGroups?.participants||{},id);
      if(activeDemoArena||saved)ids.push(id);
    }
    if(State.flags?.uni7_joined)ids.push('uni7');
    return [...new Set(ids)].filter(id=>typeof id==='string'&&CHARACTERS[id]);
  },
  pose() {
    const p=State.player, spawn=CONFIG.player.spawn;
    return {roomId:p.location||spawn.location,x:Number.isFinite(p.pos?.x)?p.pos.x:spawn.x,
      z:Number.isFinite(p.pos?.z)?p.pos.z:spawn.z,facing:Number.isFinite(p.facing)?p.facing:spawn.facing};
  },
  sync({initialize=false,roster}={}) {
    const p=State.player;
    if(host().mode!=='local'||(!p.partyGroups&&!initialize))return null;
    const ids=roster||PartyGroups.roster(), pose=PartyGroups.pose();
    const active=p.activeMember||p.hero||CONFIG.player.hero;
    const previous=p.partyGroups;
    let next=normalizePartyGroups(previous,ids,pose,active);
    // Legacy player fields are mirrored by scene movement. Never silently
    // relocate a remote group from a stale active position.
    if(next.activeMember===active&&next.participants[active]?.roomId===pose.roomId)
      next=setMemberPose(next,active,pose);
    p.partyGroups=next;
    PartyInformation.transition(previous,next);
    return next;
  }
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
  xp(n, memberId) {
    const p=Items.member(memberId);
    if (!n || !p) return;
    p.xp = (Number(p.xp)||0)+n;
    let leveled = false;
    while (p.xp >= CONFIG.player.levelXp(p.level)) {
      p.xp -= CONFIG.player.levelXp(p.level);
      p.level++;
      p.hpMax = syncGearHealth(p, Items.gearOf(memberId) || {}, COMBAT.hero, 'equip');
      /* maxHp — то же значение под именем, которое читает бой */
      p.maxHp = p.hpMax;
      p.points = (p.points || 0) + 1;
      p.hp = p.hpMax;
      leveled = true;
    }
    if (leveled) { toast(t('toast.level_up', { level: p.level }), 'ok'); log('OK', t('log.level_up', { level: p.level })); sfx('arpeggio'); }
    touch();
  },
  partyXp(n){
    const active=Items.activeMemberId();const ids=new Set([active,...PartyGroups.roster(),...Object.keys(State.player.members||{}).filter(id=>id!=='uni7'||State.flags?.uni7_joined)]);
    for(const id of ids){const p=Items.member(id);if(p&&(p.hp??1)>0)Progress.xp(n,id);}
  },
  hp(delta) { State.player.hp = clamp(State.player.hp + delta, 0, State.player.hpMax); touch(); return State.player.hp; },
  credits(n) { State.player.credits = Math.max(0, State.player.credits + n); touch(); },
  access(level) {
    const next = clamp(level, 0, 5);
    const cur = State.player.access ?? 1;
    if (next > cur) {
      State.player.access = next;
      log('OK', t('log.access_up', { level }));
      toast(t('toast.access_up', { level }), 'ok');
      sfx('arpeggio');
      Bus.emit('access', level);
      touch();
    }
  },
  spend(attr,memberId=Items.activeMemberId()) {
    const p = Items.member(memberId);
    if (!p || !p.points || p.points <= 0) return false;
    if (!isAttr(attr) || !p.attrs || p.attrs[attr] === undefined) return false;
    p.attrs[attr] += 1; p.points -= 1;
    syncGearHealth(p,Items.gearOf(memberId)||p.gear||{},COMBAT.hero,'wounds');
    Bus.emit('progress:attr',{id:memberId,attr,value:p.attrs[attr]});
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
  drone(memberId=Items.activeMemberId()){return droneOf(State.droneBay,memberId);},
  activeMemberId() { return State.player.activeMember || State.player.hero || CONFIG.player.hero; },
  member(memberId = Items.activeMemberId()) {
    const p=State.player;
    if(memberId===Items.activeMemberId())return p;
    return typeof memberId==='string'&&Object.prototype.hasOwnProperty.call(p.members||{},memberId) ? p.members[memberId] : null;
  },
  gearOf(memberId = Items.activeMemberId()) {
    if(!Items.member(memberId))return null;
    return memberId===Items.activeMemberId() ? (State.player.gear||{}) : (State.player.gears?.[memberId]||{});
  },
  equipped(slot, memberId) { return Items.gearOf(memberId)?.[slot] || null; },
  equipment(memberId = Items.activeMemberId()) {
    const member = Items.member(memberId);
    return computeEquipment(Items.gearOf(memberId) || {}, member?.attrs || {}, member?.level, COMBAT.hero);
  },
  loadout(memberId) {
    return equipmentLoadout(Items.gearOf(memberId)||{},Items.member(memberId)?.attrs||{},ITEMS,Items.member(memberId)?.level,COMBAT.hero);
  },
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
  equip(id, slot, memberId = Items.activeMemberId()) {
    const it = ITEMS[id]; if (!it || !Items.member(memberId) || Items.count(id)<=0) return false;
    const declared = it.slot;
    const hands = Combat.hands(id);
    const handSlot = HAND_SLOTS.includes(slot) ? slot : null;
    const inHands = hands > 0 || HAND_SLOTS.includes(declared);
    if (!inHands && !declared) return false;
    const isAccessory = it.kind === 'accessory' || declared === 'accessory';
    if (!inHands) {
      if (isAccessory) {
        if (slot && !['accessory', 'accessory1', 'accessory2'].includes(slot)) return false;
      } else if (slot && slot !== declared) return false;
      if (isEquipmentId(id) && !isAccessory && !itemFitsSlot(id, declared)) return false;
    }
    if(inHands&&!partyActionGuard(memberId,'weaponEquip'))return false;
    const p=State.player;
    p.gears=p.gears||{};
    const raw=memberId===Items.activeMemberId() ? (p.gear=p.gear||{}) : (p.gears[memberId]=p.gears[memberId]||{});
    const existing=raw&&typeof raw==='object'?raw:{};
    /* Какие слоты освобождаются и что в них встанет. Двуручное занимает обе
       руки и вытесняет обе; одноручное — только выбранную (по умолчанию
       объявленную в данных, иначе правую). «Двуручное + одноручное» в руках не
       бывает: одноручное снимает двуручное из другой руки, и та остаётся
       пустой, а не «занятой половиной двуручного». */
    const slots = [];
    const place = {};
    if (!inHands) {
      let target = declared;
      if (isAccessory) {
        if (slot === 'accessory1' || slot === 'accessory2') target = slot;
        else target = !existing.accessory1 ? 'accessory1' : !existing.accessory2 ? 'accessory2' : 'accessory1';
        if(existing[target==='accessory1'?'accessory2':'accessory1']===id)return false;
      }
      slots.push(target);
      place[target] = id;
    } else {
      // Inventory slots: handR is active, handL is reserve. One item occupies one slot.
      const hand=handSlot||SLOT_HAND,other=hand==='handR'?'handL':'handR';
      if(existing[other]===id&&existing[hand]!==id)return false;
      slots.push(hand);place[hand]=id;
    }
    if (slots.every(name => existing[name] === place[name])) return true;
    const gear=normalizeGear(existing);
    if(memberId===Items.activeMemberId())p.gear=gear;
    p.gears[memberId]=gear;
    for (const name of slots) {
      const old=gear[name];
      if(!old)continue;
      const other=name==='handR'?'handL':'handR';
      if(HAND_SLOTS.includes(name)&&gear[other]===old)continue; // old two-hand save: no duplicate refund
      Items.add(old,1,{silent:true});log('OK',t('log.unequipped',{name:ITEMS[old]?.name||old}));
    }
    for (const name of slots) gear[name] = place[name];
    Items.remove(id, 1);
    const member=Items.member(memberId);
    if(member)syncGearHealth(member,gear,COMBAT.hero,'equip');
    Bus.emit('items', State.inv);
    /* Смена снаряжения — отдельное событие: бой обновляет оружие и броню
       боевого юнита сразу, а не берёт их один раз при старте (engine.js →
       battle.setLoadout), поэтому смена в рюкзаке во время боя работает */
    Bus.emit('gear', gear, memberId);
    touch();
    toast(t('toast.equipped', { name: it.name }), 'ok');
    return true;
  },
  unequip(slot, memberId=Items.activeMemberId()) {
    if(!EQUIP_SLOTS.includes(slot)||!Items.member(memberId)||!partyActionGuard(memberId,HAND_SLOTS.includes(slot)?'weaponEquip':'equip'))return false;
    const existing=Items.gearOf(memberId),id=existing?.[slot];
    if(!id||!ITEMS[id])return false;
    const p=State.player,gear=normalizeGear(existing);
    gear[slot]=null;
    if(HAND_SLOTS.includes(slot)){const other=slot==='handR'?'handL':'handR';if(gear[other]===id)gear[other]=null;}
    p.gears=p.gears||{};p.gears[memberId]=gear;
    if(memberId===Items.activeMemberId())p.gear=gear;
    syncGearHealth(Items.member(memberId),gear,COMBAT.hero,'equip');
    Items.add(id,1,{silent:true});
    Bus.emit('gear',gear,memberId);touch();return true;
  },
  swapWeapons(memberId=Items.activeMemberId()) {
    const gear=Items.gearOf(memberId);if(!gear?.handL||gear.handL===gear.handR)return false;
    [gear.handR,gear.handL]=[gear.handL,gear.handR||null];Bus.emit('gear',gear,memberId);touch();return true;
  },
  weapons(memberId) {
    const right = Items.equipped('handR',memberId), left = Items.equipped('handL',memberId);
    if (right === left && Combat.hands(right) >= 2) return [right];
    return [right, left].filter(id => Combat.hands(id) > 0);
  },
  damage(memberId) {
    /* Каждый ствол стреляет отдельно. Здесь базовый бросок из карточки,
       сопротивления и эффекты конкретной цели учитывает прогноз боя. */
    const spec=Combat.spec(Items.equipped('handR',memberId));return spec?.kind==='weapon'?Combat.damageLabel(spec):'—';
  },
  defense(memberId) {
    const gear=Items.gearOf(memberId)||{};
    const member=Items.member(memberId);
    const equipment=computeEquipment(gear,member?.attrs||{});
    const legacy=Combat.spec(gear.body);
    return COMBAT.rules.hitBase + (!equipment.legacyArmorReplaced && legacy?.kind==='armor'?legacy.def||0:0) + (equipment.def||0);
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
  _use(id, ctx, memberId = Items.activeMemberId()) {
    const it = ITEMS[id], p=Items.member(memberId);
    if (!it || !it.use || !p || Items.count(id) <= 0) return false;
    const conserve=Items.equipment(memberId).effects.find(e=>e.id==='consumable_chance_not_spent');
    const spent=!(conserve&&!it.quest&&Math.random()<conserve.percent/100);
    if(spent)Items.remove(id,1);
    if (it.use.hp) {
      const delta=consumableHealing({talents:talentIds(p.progression)},it.use.hp);
      p.hp=clamp(p.hp+delta,0,p.hpMax);
      Bus.emit('item:heal',p.hp,{memberId,delta,id,spent});
    }
    if (it.use.xp) Progress.xp(it.use.xp,memberId);
    touch();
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
  if (cond.member && host().mode==='local' && Items.activeMemberId()!==cond.member) return {ok:false,reason:'cond.hero'};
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
  if (cond.attr) { const [a, v] = cond.attr; if ((Items.equipment().attrs[a] || 0) < v) return { ok: false, reason: 'cond.attr', reasonVars: { attr: a, n: v } }; }
  if (cond.location && State.player.location !== cond.location) return { ok: false, reason: 'cond.location' };
  if (cond.access && (State.player.access ?? 1) < cond.access) return { ok: false, reason: 'cond.access', reasonVars: { n: cond.access } };
  if (cond.knowledge !== undefined) {
    const ids = knowledgeIds(cond.knowledge);
    if (!ids.length || !ids.every(id => isKnowledgeFound(State.knowledge, id))) return { ok: false, reason: 'cond.knowledge' };
  }
  if (cond.knowledgeMissing !== undefined) {
    const ids=knowledgeIds(cond.knowledgeMissing);
    if(!ids.length||ids.some(id=>isKnowledgeFound(State.knowledge,id)))return {ok:false,reason:'cond.knowledge'};
  }
  if (cond.knowledgeRead !== undefined) {
    const ids = knowledgeIds(cond.knowledgeRead);
    if (!ids.length || !ids.every(id => isKnowledgeRead(State.knowledge, id))) return { ok: false, reason: 'cond.knowledge_read' };
  }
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
  if (effect.flags) for (const [id,value] of Object.entries(effect.flags)) {
    if (value && scopedInfoFlag(id)) PartyInformation.markFlag(id);
    else {
      if (value && !State.flags[id]) rememberJournalFact(id);
      State.flags[id] = value;
    }
  }
  if (effect.once) State.flags[effect.once] = true;
  if (effect.item) { const [op, id, nRaw] = effect.item.split(':'); const n = parseInt(nRaw || '1', 10); op === 'add' ? Items.add(id, n) : Items.remove(id, n); }
  if (effect.items) for (const [id, n] of Object.entries(effect.items)) Items.add(id, n);
  if (effect.xp) Progress.partyXp(effect.xp);
  if (effect.creditsAll === true) Progress.credits(-State.player.credits);
  else if (effect.credits) Progress.credits(effect.credits);
  if (effect.hp) Progress.hp(effect.hp);
  if (effect.access) Progress.access(effect.access);
  /* codex: запись открыта и прочитана — иначе в кодексе она «новая» вечно,
     и её нельзя найти через источник. */
  if (effect.codex) PartyInformation.markFlag('read:' + effect.codex);
  /* codexFound: запись становится доступной в кодексе, но остаётся «новой»,
     пока игрок сам её не откроет. */
  if (effect.codexFound) {
    const ids = Array.isArray(effect.codexFound) ? effect.codexFound : [effect.codexFound];
    for (const id of ids) if (id) PartyInformation.markFlag('found:' + id);
  }
  /* knowledgeFound: доверенный эффект сюжета (диалог/документ/награда) открывает
     показание. Не отмечает прочитанным и не принимает неизвестные id. */
  if (effect.knowledgeFound) {
    for (const id of knowledgeIds(effect.knowledgeFound)) {
      if (learnKnowledge(State.knowledge, id)) {
        Bus.emit('knowledge', { id, read: false });
        PartyInformation.notify('knowledge',id);
      }
    }
  }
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

// Only a completed, actual SQ11 encounter can grant the combat evidence.
export function resolveKordaVictory(roomId, units) {
  if (roomId !== 'loc_korda_service' || State.player.location !== roomId ||
      !State.flags.f_sq11_route_lev || !State.flags.f_sq11_korda_hostile ||
      State.flags.f_sq11_korda_resolved || Quests.status('q_sq11_side_effects') !== 'active') return false;
  const ids = ['lev_korda_hostile','korda_maks_hostile','korda_igor_hostile'];
  if (!ids.every(id => units?.some(unit => unit.id === id && unit.kind === 'enemy' && unit.dead))) return false;
  applyEffect({ once: 'f_sq11_korda_victory_once', flags: { f_sq11_korda_resolved: true, f_sq11_korda_victory: true, f_sq11_lev_contact_found: true }, knowledgeFound: 'sq11_korda_manifest', event: 'fact:f_sq11_lev_contact_found' });
  return true;
}

export function resolveWarehouseVictory(roomId, units) {
  if (roomId !== 'loc_cargo_warehouse' || State.player.location !== roomId || State.flags.f_sq01_resolved || Quests.status('q_sq01_shortage') !== 'active') return false;
  const group = State.flags.f_sq01_fight_workers ? 'workers' : State.flags.f_sq01_fight_manager ? 'manager' : null;
  if (!group) return false;
  const ids = group === 'workers' ? ['rashid_najjar_hostile','anton_lem_hostile'] : ['martin_wexler_hostile','lucas_ferreira_hostile'];
  if (!ids.every(id=>units?.some(u=>u.id===id && u.kind==='enemy' && u.dead))) return false;
  const flag = group === 'workers' ? 'f_sq01_workers_killed' : 'f_sq01_manager_killed';
  applyEffect({ once: flag+'_once', flags: { f_sq01_resolved: true, [flag]: true, ['f_sq01_'+group+'_removed']: true }, quest: 'complete:q_sq01_shortage', event: 'fact:'+flag });
  return true;
}

export const Skill = {
  /* Проверка навыка идёт намерением checkSkill: отказ по правилам (герой
     выведен из строя) возвращает нейтральный провал, чтобы экран не падал. */
  check(attr, dc, terminal, story) {
    const payload = { attr, dc, terminal };
    if (story && typeof story === 'object') payload.story = story;
    const r = host().dispatch({ name: 'checkSkill', payload });
    if (r.ok) return r.result;
    /* Не ведущий: бросок считает ведущий, ответ придёт из канала. Пока его
       нет, экран честно говорит «итога нет» (pending), а не выдумывает
       провал: иначе у одной проверки было бы два исхода. */
    const pending = r.ok === undefined || r.error === 'not_leader';
    return {
      attr, dc, roll: 0, mod: 0, total: 0, crit: false, fumble: false, success: false,
      error: r.error, pending, ...(pending && (terminal || story) ? { reply: r } : {})
    };
  },
  _check(attr, dc, context='outOfCombat') {
    const equipment=Items.equipment();
    const gearBonus=equipment.effects.reduce((total,e)=>{
      const applies=(attr==='tech'&&context!=='combat'&&e.id==='skill_out_of_combat_tech')||
                    (attr==='charisma'&&context==='dialogue'&&e.id==='dialog_check_charisma');
      return total+(applies?Number(e.value)||0:0);
    },0);
    const roll = die(20), mod = (equipment.attrs[attr] || 0)+talentCheckBonus(talentIds(State.player.progression),attr,context)+gearBonus, total = roll + mod;
    const res = { attr, dc, roll, mod, total, crit: roll === 20, fumble: roll === 1, success: roll === 20 || (roll !== 1 && total >= dc) };
    State.stats.checks++;
    Bus.emit('dice', res);
    log(res.success ? 'OK' : 'WARN', t(res.success ? 'log.check_ok' : 'log.check_fail', { attr, roll, mod, total, dc }));
    sfx(res.success ? 'chord' : 'hit');
    touch();
    return res;
  }
};

function isGraphQuest(q) {
  return !!(q && q.graph && typeof q.graph === 'object' && !Array.isArray(q.graph));
}
function usesGraphSyntax(q) {
  if (isGraphQuest(q)) return true;
  if (!q || !Array.isArray(q.stages)) return false;
  return q.stages.some(s => s && (s.id !== undefined || s.next !== undefined || s.goto !== undefined || s.branches !== undefined));
}
function graphStageIndex(q, id) {
  if (!q || !Array.isArray(q.stages) || typeof id !== 'string' || !id) return -1;
  return q.stages.findIndex(s => s && s.id === id);
}
function graphEntryIndex(q) {
  const entry = q?.graph?.entry;
  if (entry !== undefined) return typeof entry === 'string' ? graphStageIndex(q, entry) : -1;
  return q?.stages?.length ? 0 : -1;
}
function graphValidate(q) {
  if (!q || !Array.isArray(q.stages) || !q.stages.length) return false;
  const ids = new Set();
  for (const stage of q.stages) {
    if (!stage || typeof stage !== 'object' || Array.isArray(stage)) return false;
    if (typeof stage.id !== 'string' || !stage.id || ids.has(stage.id)) return false;
    ids.add(stage.id);
  }
  if (q?.graph?.entry !== undefined && graphEntryIndex(q) < 0) return false;
  const targetOk = id => typeof id === 'string' && !!id && ids.has(id);
  for (const stage of q.stages) {
    if (stage.next !== undefined && stage.next !== null && !targetOk(stage.next)) return false;
    if (stage.goto !== undefined && stage.goto !== null && !targetOk(stage.goto)) return false;
    if (stage.branches !== undefined) {
      if (!Array.isArray(stage.branches)) return false;
      for (const br of stage.branches) {
        if (!br || typeof br !== 'object' || Array.isArray(br)) return false;
        const target = br.goto !== undefined && br.goto !== null ? br.goto : br.next;
        if (!targetOk(target)) return false;
      }
    }
  }
  return true;
}
function stageEventTokens(stage) {
  if (!stage) return [];
  const tokens = [];
  if (typeof stage.any === 'string' && stage.any) {
    for (const tkn of stage.any.split('|')) if (tkn) tokens.push(tkn);
  }
  if (typeof stage.event === 'string' && stage.event) {
    if (stage.event.indexOf('any:') === 0) {
      for (const tkn of stage.event.slice(4).split('|')) if (tkn) tokens.push(tkn);
    } else tokens.push(stage.event);
  }
  return tokens;
}
function stageEventHolds(token) {
  if (typeof token !== 'string' || !token) return false;
  if (token.indexOf('knowledgeRead:') === 0) {
    return isKnowledgeRead(State.knowledge, token.slice('knowledgeRead:'.length));
  }
  if (token.indexOf('knowledge:') === 0) {
    return isKnowledgeFound(State.knowledge, token.slice('knowledge:'.length));
  }
  return !!State.flags[token.replace(/^fact:/, '')];
}
function stageHasCompletion(stage) {
  return !!(stage && ((stage.cond !== undefined && stage.cond !== null) || stageEventTokens(stage).length));
}
function stageDone(stage) {
  if (!stage) return false;
  if (stage.cond !== undefined && stage.cond !== null) return testCond(stage.cond).ok;
  return stageEventTokens(stage).some(stageEventHolds);
}
function uniqueKnownIds(q, list) {
  const out = [];
  if (!Array.isArray(list)) return out;
  for (const id of list) {
    if (typeof id !== 'string' || !id) continue;
    if (graphStageIndex(q, id) < 0) continue;
    if (!out.includes(id)) out.push(id);
  }
  return out;
}
function ensureGraphState(q, st) {
  if (!st || typeof st !== 'object') return;
  st.visited = uniqueKnownIds(q, st.visited);
  st.completed = uniqueKnownIds(q, st.completed);
  if (st.status === 'active' && (typeof st.current !== 'string' || graphStageIndex(q, st.current) < 0)) {
    let idx = Number.isInteger(st.stage) ? st.stage : -1;
    if (idx < 0 || idx >= (q?.stages?.length || 0)) {
      const last = st.visited[st.visited.length - 1];
      idx = last ? graphStageIndex(q, last) : graphEntryIndex(q);
    }
    const stage = q?.stages?.[idx];
    st.current = stage && typeof stage.id === 'string' ? stage.id : null;
    if (st.current && !st.visited.includes(st.current)) st.visited.push(st.current);
    st.stage = graphStageIndex(q, st.current);
  } else if (st.status === 'active' && !st.visited.includes(st.current)) {
    st.visited.push(st.current);
  }
}
function graphNextTarget(q, st, stage) {
  const resolve = id => {
    if (typeof id !== 'string' || !id) return { invalid: 'missing' };
    const idx = graphStageIndex(q, id);
    if (idx < 0) return { invalid: 'unknown' };
    if (st.visited.includes(id)) return { invalid: 'repeat' };
    return { stage: { id, idx } };
  };
  const branches = Array.isArray(stage.branches) ? stage.branches : [];
  for (const br of branches) {
    if (!br || typeof br !== 'object') continue;
    if (!testCond(br.cond).ok) continue;
    const target = br.goto !== undefined && br.goto !== null ? br.goto : br.next;
    const res = resolve(target);
    if (res.invalid) { console.warn('[Quests] graph: transition rejected', res.invalid, target); return res; }
    return res;
  }
  const direct = stage.next !== undefined && stage.next !== null ? stage.next : stage.goto;
  if (direct === undefined || direct === null) return { end: true };
  const res = resolve(direct);
  if (res.invalid) { console.warn('[Quests] graph: transition rejected', res.invalid, direct); return res; }
  return res;
}
function graphAdvance(id, q, st) {
  ensureGraphState(q, st);
  const curId = st.current;
  const curIdx = graphStageIndex(q, curId);
  if (curIdx < 0) return false;
  const cur = q.stages[curIdx];
  const next = graphNextTarget(q, st, cur);
  if (next.invalid) return false;
  if (!st.completed.includes(curId)) st.completed.push(curId);
  if (next.end) return Quests.complete(id);
  st.stage = next.stage.idx;
  st.current = next.stage.id;
  if (!st.visited.includes(next.stage.id)) st.visited.push(next.stage.id);
  const stage = q.stages[next.stage.idx];
  if (!stage.hidden && stage.text) {
    log('QUEST', t('quest.log_stage', { title: q.title, text: stage.text }));
  }
  Bus.emit('quest', { id, status: 'active', stage: st.stage, current: st.current });
  touch();
  return true;
}

// Only authored consequences belong here. The quest, location and dossier
// are presentation context, never evidence that an event actually happened.
const journalSources = [
  {room:'loc_main', articles:['cx_cross'], facts:[
    'f_cross_contact','f_cross_met','f_arrival_directions','f_shift_open','f_order_done','f_order_rework']},
  {room:'loc_main', articles:['cx_mira'], facts:[
    'f_mira_contact','f_mira_met','f_arrival_assignment_done','f_noa_arrival_archive_lead','f_order_taken']},
  {room:'loc_main', articles:['cx_sec_main'], facts:['f_arrival_onboarding_complete']},
  {room:'loc_main', quest:'q_order', facts:['f_battery','f_regwall','f_circuit_named']},
  {room:'loc_main', quest:'q_med', facts:['f_medkit']},
  {label:'prop.main_term.label', quest:'q_order', facts:['f_term_ok','f_term_power','f_term_fail']},
  {quest:'q_noa_daughter', label:'journal.personal', facts:['f_noa_arrival_archive_access']},
  {room:'loc_baggage_terminal', quest:'q_sq07_hidden_route', articles:['cx_elias_reed'], facts:['f_sq07_talked_elias']},
  // Several conversations and the warehouse ledger can reveal the same lead.
  {quest:'q_sq09_off_contract', label:'journal.leads', articles:['cx_tarek_haddad'], facts:['f_sq09_instruments_found','f_sq09_told_tarek']},
  {room:'loc_baggage_terminal', quest:'q_sq10_last_filter', articles:['cx_lin_zhao','cx_samir_bek'], facts:['f_sq10_issued','f_sq10_refused']},
];
const journalFacts = new Set(journalSources.flatMap(source=>source.facts));
// Both Cross flags describe the same introduction, including migrated saves.
const journalKey = id => id==='f_cross_met' ? 'f_cross_contact' : id;
function journalOrder() {
  const order=State.world?.journalOrder;
  return Array.isArray(order) && order.length<=journalFacts.size &&
    order.every(id=>journalFacts.has(id) && journalKey(id)===id) && new Set(order).size===order.length ? order : [];
}
function rememberJournalFact(id) {
  if (!journalFacts.has(id)) return;
  const key=journalKey(id);
  if (key==='f_cross_contact' && (State.flags.f_cross_met || State.flags.f_cross_contact)) return;
  const order=journalOrder();
  if (!order.includes(key)) State.world.journalOrder=[...order,key];
}

export const Quests = {
  changes(quests=Quests.list()) {
    const state=codexStateFromGame(State);
    const order=journalOrder();
    const separated=State.player.partyGroups?.groups?.length>1 && PartyInformation.record();
    const groups=[];
    for (const source of journalSources) {
      const entries=new Map();
      for (const id of source.facts) {
        if (!Facts.has(id)) continue;
        // World flags are shared. A separated member may not have heard the lead.
        if (separated && id==='f_noa_arrival_archive_lead' && !isKnowledgeFound(State.knowledge,'mira_archive')) continue;
        if (separated && id==='f_sq09_instruments_found' && !Quests.knownLeads(QUESTS.q_sq09_off_contract).length) continue;
        const key=journalKey(id), text=t('fact.'+id);
        if (text && !entries.has(key)) entries.set(key,{text,rank:order.indexOf(key)});
      }
      if (!entries.size) continue;
      const articles=[];
      for (const id of source.articles || []) {
        const entry=CODEX_DATA.entries[id];
        if (!['new','read'].includes(codexStatus(entry,id,state))) continue;
        const title=t(entry.title);
        if (title) articles.push({id,title});
      }
      const quest=quests.find(q=>q.id===source.quest);
      const label=source.room ? t('room.'+source.room+'.name') : t(source.label);
      const rows=[...entries.values()].sort((a,b)=>b.rank-a.rank);
      groups.push({label, title:quest?.title, questId:quest?.id, articles, rows});
    }
    // Legacy facts stay visible but never compete for the last five positions.
    const recent=groups.flatMap(g=>g.rows).filter(row=>row.rank>=0).sort((a,b)=>b.rank-a.rank).slice(0,5);
    for (const row of recent) row.recent=true;
    return groups.sort((a,b)=>b.rows[0].rank-a.rows[0].rank);
  },
  // Contextual presentation only: never creates a quest or opens a dossier.
  contextFacts({questId, articleId, existingTexts=[]}={}) {
    if ((!questId && !articleId) || (questId && articleId)) return [];
    const normalize = text => String(text??'').replace(/\s+/g,' ').trim().toLowerCase();
    const shown = existingTexts.map(normalize).filter(Boolean);
    const out=[];
    for (const group of Quests.changes()) {
      if (questId ? group.questId!==questId : !group.articles.some(a=>a.id===articleId)) continue;
      for (const row of group.rows) {
        const text=normalize(row.text);
        if (!text || shown.some(value=>value.includes(text))) continue;
        shown.push(text);
        out.push(row);
      }
    }
    return out.sort((a,b)=>a.rank-b.rank);
  },
  status(id) { return State.quests[id]?.status || 'inactive'; },
  stage(id) { return State.quests[id]?.stage ?? 0; },
  isActive(id) { return Quests.status(id) === 'active'; },
  /* Взять наряд — намерение questStart. Проверка «есть ли наряд и не взят ли
     он» живёт в обработчике, а исполняет намерение текущий host. */
  start(id) { return host().dispatch({ name: 'questStart', payload: { id } }).ok; },
  _start(id) {
    const q = QUESTS[id];
    if (!q) { console.warn('[Quests] _start: неизвестный квест', id); return false; }
    if (State.quests[id]) { console.warn('[Quests] _start: квест уже взят', id); return false; }
    if (q.requires && !State.flags[q.requires]) { console.warn('[Quests] _start: условие не выполнено', id, 'requires', q.requires); return false; }
    if (usesGraphSyntax(q) && !graphValidate(q)) {
      console.warn('[Quests] _start: некорректный граф', id);
      return false;
    }
    if (isGraphQuest(q)) {
      const entryIdx = graphEntryIndex(q);
      const entry = entryIdx >= 0 ? q.stages[entryIdx] : null;
      if (!entry) return false;
      State.quests[id] = {
        status: 'active', stage: entryIdx, current: entry.id,
        visited: [entry.id], completed: []
      };
    } else {
      State.quests[id] = { status: 'active', stage: 0 };
    }
    log('QUEST', t('quest.log_take', { title: q.title }));
    toast(t('quest.take', { title: q.title }), 'info'); sfx('beep');
    Bus.emit('quest', { id, status: 'active', stage: Quests.stage(id) });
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
    if (isGraphQuest(q)) return graphAdvance(id, q, st);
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
    if (isGraphQuest(q)) {
      ensureGraphState(q, st);
      if (st.current && !st.completed.includes(st.current)) st.completed.push(st.current);
      st.current = null;
    }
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
      if (isGraphQuest(QUESTS[id])) {
        if (Quests.sync(id)) changed = true;
        continue;
      }
      const stage = QUESTS[id]?.stages[st.stage];
      if (!stage || !stage.event) continue;
      /* any:a|b — стадия принимает несколько равнозначных фактов
         (терминал, отмеченный навыком или батареей). any : '<f>' —
         прямой факт без приставки fact:. */
      const ev = stage.event;
      const tokens = ev.indexOf('any:') === 0
        ? ev.slice(4).split('|').map(f => f.replace(/^fact:/, ''))
        : [ev.replace(/^fact:/, '')];
      const hit = tokens.some(f => event === f || event === 'fact:' + f);
      if (hit) { Quests.advance(id); changed = true; }
    }
    return changed;
  },
  list() { return Object.keys(State.quests).map(id => ({ id, ...QUESTS[id], status: State.quests[id].status, stage: State.quests[id].stage })); },
  visibleStages(q) {
    if (isGraphQuest(q)) {
      const st = State.quests[q.id];
      if (!st) return [];
      const visited = Array.isArray(st.visited) ? st.visited : [];
      const completed = Array.isArray(st.completed) ? st.completed : [];
      const current = st.status === 'active' ? st.current : null;
      const out = [];
      for (const id of visited) {
        const stage = (q.stages || []).find(s => s && s.id === id);
        if (!stage || stage.hidden) continue;
        const done = completed.includes(id);
        if (!done && id !== current) continue;
        out.push({ ...stage, completed: done, current: !done && id === current });
      }
      return out;
    }
    return q?.stages?.slice(0, q.status === 'done' ? q.stages.length : (q.stage ?? 0) + 1) || [];
  },
  knownLeads(q) {
    const out = [];
    for (const lead of q?.leads || []) {
      /* Зацепка-ссылка на реестр сведений: id, источник и текст берутся из
         knowledge.json; условие видимости — сведение найдено. Старый формат
         с готовым текстом и cond продолжает работать. */
      const ref = typeof lead.knowledge === 'string' && lead.knowledge
        ? lead.knowledge
        : (!lead.cond && !lead.source && !lead.text && isKnowledgeId(lead.id) ? lead.id : null);
      if (ref) {
        if (!isKnowledgeId(ref) || !isKnowledgeFound(State.knowledge, ref)) continue;
        const entry = knowledgeEntry(ref);
        out.push({
          ...lead,
          id: lead.id || ref,
          knowledge: ref,
          topicId: entry.topicId || '',
          source: entry.source || (entry.sourceKey ? t(entry.sourceKey) : ''),
          text: entry.text || (entry.textKey ? t(entry.textKey) : ''),
        });
        continue;
      }
      if (lead.knowledge !== undefined) continue;
      if (testCond(lead.cond).ok) out.push(lead);
    }
    return out;
  },
  current() {
    const active = Quests.list().filter(q => q.status === 'active');
    if (!active.length) return null;
    const main = active.find(q => q.category === 'main') || active.find(q => !q.optional) || active[0];
    if (isGraphQuest(main)) {
      const cur = Quests.visibleStages(main).find(s => s.current);
      return { ...main, step: cur?.text || '' };
    }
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
const storyTransitions = new Map();  /* key -> { timer, dialogue, sourceId } */
const DIALOGUE_ROLL_WAIT_MS=650;
let legacyCheckTimer=null;
const storyChoiceInFlight = new Set(); /* key -> ожидание ответа ведущего */
function cancelStoryTransitions(ref) {
  if(legacyCheckTimer&&(ref===undefined||legacyCheckTimer.ref===ref)){clearTimeout(legacyCheckTimer.timer);legacyCheckTimer=null;}
  for (const [key, entry] of [...storyTransitions]) {
    if (ref === undefined || entry.dialogue === ref) {
      clearTimeout(entry.timer);
      storyTransitions.delete(key);
    }
  }
}
function resetStoryRuntime() {
  cancelStoryTransitions();
  storyChoiceInFlight.clear();
}
function storyChoiceExhausted(c) {
  if (!c || !c.check || typeof c.check.storyId !== 'string' || !c.check.storyId) return false;
  const key = storyCheckKey(c.check.storyId, c.check.context);
  return State.storyChecks?.[key]?.branch?.status === 'completed';
}

// Trade is a repeatable local action, not a story node or quest effect. The
// existing choices retain their stable raw indexes; the optional choice is appended.
function dialogueChoices(nodeId,node){
  const choices=node.choices||[];
  const vendorId=node.speaker;
  if(!merchantDialogueAllowed(State,MERCHANT_CATALOG,vendorId,nodeId)||!Merchant.info(vendorId).ok)return choices;
  return [...choices,{id:'merchant_trade',text:'merchant.dialogue_choice',merchantVendor:vendorId}];
}

export const Dialogue = {
  get active() { return !!State.dialogue; },
  /* Начать разговор — намерение talk: обработчик проверяет узел и героя,
     ниже — только применение реплики. */
  start(nodeId) { return host().dispatch({ name: 'talk', payload: { nodeId } }).ok; },
  _start(nodeId) {
    let node = DIALOGUES[nodeId];
    if (!node) { console.warn('[dialogue] нет узла', nodeId); return false; }
    if (node.cond && !testCond(node.cond).ok) return false;
    // Entry-only redirect for an encounter scene shared by different NPCs.
    const entry = node.entryRedirect;
    if (entry && typeof entry.next === 'string' && testCond(entry.cond).ok) {
      const target = DIALOGUES[entry.next];
      if (target && (!target.cond || testCond(target.cond).ok)) {
        nodeId = entry.next;
        node = target;
      }
    }
    cancelStoryTransitions();
    /* actor — кто начал разговор: ведущий транслирует узел с этим полем, и
       экран начавшего остаётся управляемым, а у остальных — просмотр */
    State.dialogue = { id: nodeId, history: [], actor: host().actor() };
    State.stats.dialogs++;
    if (node.act) { State.act = node.act; Bus.emit('act', { id: node.act, title: node.actTitle }); }
    this._enter(nodeId); return true;
  },
  _enter(nodeId) {
    const node = DIALOGUES[nodeId];
    if (!node) { this._endLocal(); return false; }
    if (node.cond && !testCond(node.cond).ok) { this._endLocal(); return false; }
    State.dialogue.id = nodeId;
    State.dialogue.history.push(nodeId);
    State.flags['picked:node:'+nodeId]=true;
    let storyCompleted = false;
    for (const rec of Object.values(State.storyChecks || {})) {
      if (rec?.branch?.status === 'pending' && rec.branch.target === nodeId) {
        rec.branch.status = 'completed';
        storyCompleted = true;
      }
    }
    /* эффект принадлежит факту «вошёл в этот узел»: так награда и переход
       квеста срабатывают от реплики, а не от выбора, который привёл в неё. */
    if (node.onEnter) applyEffect(node.onEnter);
    if (node.effect) applyEffect(node.effect);
    const dossier=CODEX_SPEAKERS[node.speaker];
    if(dossier)PartyInformation.markFlag('found:'+dossier);
    if(node.speaker==='elias_reed')PartyInformation.markFlag('found:cx_soltrans');
    /* Милестоун диалога: узел объявляет факт, квест ловит его событием.
       Повторный заход в ту же реплику ничего не двигает (used:node:*). */
    if (node.fact) Games.factOnce('node:' + nodeId, node.fact);
    this._view(nodeId);
    /* Догоняем стадии по всем уже случившимся фактам: событие могло прийти
       до того, как квест подошёл к своей стадии. */
    for (const qid of Object.keys(State.quests)) Quests.sync(qid);
    touch();
    this._resumeStoryChecks(nodeId);
    if (storyCompleted && State.started) Save.auto();
    return true;
  },
  _scheduleStoryCheck(key, dialogueRef) {
    const rec = State.storyChecks?.[key];
    if (!rec || rec.branch?.status !== 'pending') return false;
    const sourceId = rec.branch.source || dialogueRef?.id || null;
    const prev = storyTransitions.get(key);
    if (prev) {
      if (prev.dialogue === dialogueRef && prev.sourceId === sourceId) return true;
      clearTimeout(prev.timer);
      storyTransitions.delete(key);
    }
    const target = rec.branch.target;
    if (!DIALOGUES[target]) return false;
    const dialogue = this;
    const timer = setTimeout(() => {
      const cur = storyTransitions.get(key);
      if (!cur || cur.timer !== timer) return;
      storyTransitions.delete(key);
      if (State.dialogue !== dialogueRef) return;
      if (sourceId && State.dialogue.id !== sourceId) return;
      const fresh = State.storyChecks?.[key];
      if (!fresh || fresh.branch?.status !== 'pending' || fresh.branch.target !== target) return;
      const ok = dialogue._enter(target);
      if (ok) host().shareState?.();
    }, DIALOGUE_ROLL_WAIT_MS);
    storyTransitions.set(key, { timer, dialogue: dialogueRef, sourceId });
    return true;
  },
  _resumeStoryChecks(nodeId) {
    if (!State.dialogue) return;
    const dialogueRef = State.dialogue;
    for (const [key, rec] of Object.entries(State.storyChecks || {})) {
      if (!rec || rec.branch?.status !== 'pending') continue;
      if (rec.branch.source !== nodeId || rec.branch.target === nodeId) continue;
      this._scheduleStoryCheck(key, dialogueRef);
    }
  },
  /* Вид узла для экрана: тексты, варианты, условия. Считается по живому
     State, поэтому годится и ведущему (правила уже исполнены), и тому, кто
     смотрит чужой разговор. */
  _view(nodeId) {
    const node = DIALOGUES[nodeId];
    if (!node) return null;
    const char = publicNpcIdentity(node.speaker,State.flags);
    const system = !node.speaker || node.speaker==='system';
    const view = {
      id: nodeId, speaker: node.speaker,
      name: (node.name && (t(node.name)||node.name)) || char?.name || t(system?'dlg.system_name':'dlg.unknown_speaker'),
      role: (node.role && (t(node.role)||node.role)) || char?.role || '',
      color: char?.color || (system?'#37e6ff':'#ffb457'),
      text: node.text, end: !!node.end, next: node.next || null,
      depth: State.dialogue.history.length,
      pendingCheck:legacyCheckTimer?.ref===State.dialogue||Object.values(State.storyChecks||{}).some(r=>r?.branch?.status==='pending'&&r.branch.source===nodeId&&!!DIALOGUES[r.branch.target]),
      /* вариант с once, которым уже пользовались, в списке не показывается.
         index — позиция в ДАННЫХ узла: экран показывает отфильтрованный
         список, поэтому позиция на экране после фильтра уже не равна индексу,
         и обратно в choose уходит именно index, а не место в списке. */
      choices: dialogueChoices(nodeId,node)
        .map((c, index) => ({ c, index }))
        .filter(({ c, index }) => {
          if (c.once && State.flags['used:' + (c.id || (nodeId + '#' + index))]) return false;
          if (storyChoiceExhausted(c)) return false;
          return true;
        })
        .map(({ c, index }) => {
          const cond = testCond(c.cond);
          const id = c.id || (nodeId + '#' + index);
          const pickKey = 'picked:' + nodeId + ':' + (c.id || ('#' + index));
          return {
            index, id,
            text: c.text, enabled: cond.ok, reason: cond.reason || '',
            topic: c.topic?.id&&c.topic.label?{id:c.topic.id,label:t(c.topic.label)||c.topic.label}:null,
            reasonVars: cond.reasonVars || null,
            picked: !!State.flags[pickKey] || !!(c.topic && c.next && State.flags['picked:node:'+c.next]) || !!(node.pickGroup && State.flags['picked:group:' + node.pickGroup + ':' + (c.id || ('#' + index))]),
            check: c.check ? { attr: c.check.attr, dc: c.check.dc } : null
          };
        })
        .filter(c => c.enabled)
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
    cancelStoryTransitions();
    State.dialogue = null;
    Bus.emit('dialogue:end', { id: msg.id || null });
    touch();
    return true;
  },
  node() { return State.dialogue ? DIALOGUES[State.dialogue.id] : null; },
  /* выбор в разговоре: узел открыт, вариант есть в данных, условия выполнены.
     Просмотр не выбирает — разговор ведёт начавший его либо ведущий. */
  chooseRequest(choice) {
    if(dialogueViewing)return {ok:false,error:'view_only'};
    return host().dispatch({ name:'talkChoose',payload:{choice} });
  },
  choose(choice) {return this.chooseRequest(choice).ok===true;},
  _chooseStoryCheck(c, index) {
    const check = c.check;
    if(!DIALOGUES[check.success]||!DIALOGUES[check.fail])return false;
    const dialogueRef = State.dialogue;
    const source = dialogueRef?.id || null;
    const pickId = c.id || ('#' + index);
    const choiceId = c.id || (source + '#' + index);
    const key = storyCheckKey(check.storyId, check.context);
    const existing = State.storyChecks?.[key];
    if (existing) {
      if (existing.branch?.status === 'completed') return false;
      if (existing.branch?.status === 'pending') return this._scheduleStoryCheck(key, dialogueRef);
      return false;
    }
    if (storyChoiceInFlight.has(key)) return true;
    storyChoiceInFlight.add(key);
    let res;
    try {
      res = Skill.check(check.attr, check.dc, undefined, {
        storyId: check.storyId, context: check.context,
        source, choice: choiceId, success: check.success, fail: check.fail
      });
    } catch (e) {
      storyChoiceInFlight.delete(key);
      return false;
    }
    const accept = result => {
      if (!result || result.error || !result.outcome) return false;
      if (!State.storyChecks?.[key]) return false;
      State.flags['picked:' + source + ':' + pickId] = true;
      const group=DIALOGUES[source]?.pickGroup;
      if(group)State.flags['picked:group:' + group + ':' + pickId]=true;
      if (c.effect) applyEffect(c.effect);
      if (State.dialogue === dialogueRef && dialogueRef?.id === source) {
        return this._scheduleStoryCheck(key, dialogueRef);
      }
      return true;
    };
    if (res && res.pending) {
      if (res.reply && typeof res.reply.then === 'function') {
        res.reply.then(reply => {
          storyChoiceInFlight.delete(key);
          if (!reply || !reply.ok) return;
          accept(reply.result);
        }).catch(() => { storyChoiceInFlight.delete(key); });
      } else {
        storyChoiceInFlight.delete(key);
      }
      return true;
    }
    storyChoiceInFlight.delete(key);
    if (!res || res.error || !res.outcome) return false;
    return accept(res);
  },
  /* choice — число (индекс в ДАННЫХ узла, он же choice.index из view) или
     строка (id варианта: c.id, а без него «узел#индекс»). Позиция в
     отфильтрованном списке экрана не годится: скрытые once-варианты
     смещают выбор на соседний узел. */
  _choose(choice) {
    const node = this.node();
    if (!node || !node.choices) return false;
    if(legacyCheckTimer?.ref===State.dialogue)return false;
    const list = dialogueChoices(State.dialogue.id,node);
    const index = typeof choice === 'string'
      ? list.findIndex((c, i) => (c.id || (State.dialogue.id + '#' + i)) === choice)
      : Number(choice);
    if (!Number.isInteger(index) || index < 0 || index >= list.length) return false;
    const c = list[index];
    if (!testCond(c.cond).ok) return false;
    if(c.merchantVendor){
      if(!Merchant.info(c.merchantVendor).ok)return false;
      const vendorId=c.merchantVendor;
      const label=publicNpcIdentity(vendorId,State.flags)?.name||vendorId;
      this._endLocal();
      Bus.emit('merchant:open',{vendorId,label});
      return true;
    }
    if (c.check && typeof c.check.storyId === 'string' && c.check.storyId) {
      return this._chooseStoryCheck(c, index);
    }
    /* A refused check must not consume a choice or grant its effects. */
    const onceKey=c.once?'used:'+(c.id||(State.dialogue.id+'#'+index)):null;
    if(onceKey&&State.flags[onceKey])return false;
    let target=null;
    if(c.check){
      if(!DIALOGUES[c.check.success]||!DIALOGUES[c.check.fail])return false;
      const res=Skill.check(c.check.attr,c.check.dc);
      if(!res||res.error||res.pending||!res.roll)return false;
      target=res.success?c.check.success:c.check.fail;
    }
    const firstMaskLinkScan=State.player.location==='loc_main'&&State.dialogue.id==='vonom.medcheck.start'&&c.id==='scan'&&c.next==='vonom.medcheck.core'&&!State.flags['picked:vonom.medcheck.start:scan'];
    if(onceKey)State.flags[onceKey]=true;
    State.flags['picked:' + State.dialogue.id + ':' + (c.id || ('#' + index))] = true;
    if (node.pickGroup) State.flags['picked:group:' + node.pickGroup + ':' + (c.id || ('#' + index))] = true;
    if(c.effect)applyEffect(c.effect);
    if(target){
      const ref=State.dialogue,source=ref.id;
      const timer=setTimeout(()=>{
        if(legacyCheckTimer?.timer!==timer)return;
        legacyCheckTimer=null;
        if(State.dialogue===ref&&ref.id===source)this._enter(target);
      },DIALOGUE_ROLL_WAIT_MS);
      legacyCheckTimer={timer,ref};
      return true;
    }
    /* Выбор, ведущий в реплику, ВСЕГДА доходит до неё: тост и шапка HUD
       перехватывают keyboard focus, и «Далее» может не дождаться нажатия.
       Если целевая реплика — одиночная (без выбора), она не задерживает
       игрока: её читают в шапке, дальше идёт следующая. */
    if (c.next) {
      const entered=this._enter(c.next);
      if(firstMaskLinkScan&&entered&&State.dialogue?.id===c.next)sfx('masklink_handshake');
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
    const hasAvailableChoice = dialogueChoices(State.dialogue.id,node).some((c, i) => {
      if (c.once && State.flags['used:' + (c.id || (State.dialogue.id + '#' + i))]) return false;
      if (storyChoiceExhausted(c)) return false;
      return testCond(c.cond).ok;
    });
    if (hasAvailableChoice) return false;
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
    cancelStoryTransitions(State.dialogue);
    if (!State.dialogue) return false;
    const last = State.dialogue.id;
    State.dialogue = null;
    Bus.emit('dialogue:end', { id: last });
    touch();
    return true;
  }
};

function validSave(data) {
  return data?.v === 3 && data.player && typeof data.player === 'object' && !Array.isArray(data.player)
    && ['quests','flags','inv','knowledge','storyChecks','world','stats'].every(k=>data[k]===undefined || (data[k] && typeof data[k]==='object' && !Array.isArray(data[k])))
    && (data.log===undefined || Array.isArray(data.log));
}

/* Завершение оформления: регистрация (Q01), осмотр (Q02) и назначение (Q03).
   После регистрации осмотр и назначение доступны в любом порядке. */
function arrivalOnboardingReady() {
  const flags = State.flags || {}, quests = State.quests || {};
  const registered = !!flags.registered;
  const medDone = !!flags.f_arrival_medcheck_done || quests.q_arrival_medcheck?.status === 'done';
  const assignmentDone = !!flags.f_arrival_assignment_done || quests.q_arrival_assignment?.status === 'done';
  return registered && medDone && assignmentDone;
}
function completeArrivalOnboarding() {
  if (State.flags.f_arrival_onboarding_complete) return false;
  if (!arrivalOnboardingReady()) return false;
  Games.fact('f_arrival_onboarding_complete');
  return true;
}

/* Старые сохранения до Q01: регистрация уже была пройдена, а записи кодекса
   открывались сразу (discover.always). Переносим их в новую схему без
   повторной выдачи MaskLink и без потери доступа к кодексу. */
function migrateArrivalSave({scopedInformation=false}={}) {
  const flags = State.flags;
  const quests = State.quests;
  const hasMask = (State.inv.masklink || 0) > 0;
  const registered = !!flags.registered || hasMask;
  if (registered) {
    flags.registered = true;
    flags.f_arrival_mask_issued = true;
    flags.f_cross_contact = true;
    flags.f_cross_met = true;
  } else if (flags.f_cross_met) {
    flags.f_cross_contact = true;
  }
  // Registration is not discovery of optional Codex topics. Preserve saved found/read flags as-is.
  // Один видимый этап регистрации, прежние стадии 0–3 сведены по факту.
  const cur = quests.q_arrival_registration;
  quests.q_arrival_registration = registered || cur?.status === 'done'
    ? { status: 'done', stage: 1 }
    : { status: 'active', stage: 0 };

  // Q02: первичный осмотр Вонома (старые сохранения / частично выставленные флаги).
  const medDone = !!flags.f_arrival_medcheck_done || quests.q_arrival_medcheck?.status === 'done';
  const medContact = !!flags.f_vonom_contact || medDone;
  if (medContact) flags.f_vonom_contact = true;
  if (medDone) {
    flags.f_arrival_medcheck_done = true;
    for (const id of ['cx_vonom', 'cx_med', 'cx_masklink', 'cx_access', 'cx_ucu']) flags['found:' + id] = true;
  }
  if (medDone) quests.q_arrival_medcheck = { status: 'done', stage: 1 };
  else if (registered || medContact) quests.q_arrival_medcheck = { status: 'active', stage: 0 };

  // Допквест Вонома: приглашение/отложенная стадия, без фиктивного завершения.
  if (flags.f_vonom_followup_accepted) {
    const fu = quests.q_vonom_followup;
    if (!fu) quests.q_vonom_followup = { status: 'active', stage: 0 };
  }

  // Q03: распределение у Миры (назначение в отдел связи).
  const assignmentDone = !!flags.f_arrival_assignment_done || quests.q_arrival_assignment?.status === 'done';
  if (assignmentDone) {
    flags.f_arrival_assignment_done = true;
    quests.q_arrival_assignment = { status: 'done', stage: 1 };
  } else if (registered || flags.f_mira_contact) {
    quests.q_arrival_assignment = { status: 'active', stage: 0 };
  }

  // Личный квест Ноа: активен с самого начала, независимо от вводных квестов.
  if ((State.player?.hero || 'noa') === 'noa') {
    // Старый этап архива — лишь известная зацепка. Он больше не закрывает поиск.
    quests.q_noa_daughter = flags.f_noa_daughter_resolution
      ? { status: 'done', stage: 1 }
      : { status: 'active', stage: 0 };
  }
  // Старые сохранения с зацепками: флаги остаются, сведения получают
  // устойчивые id в том же порядке, что и в списке зацепок.
  for (const [flag, id] of [
    ['f_noa_admin_lead', 'cross_admin'],
    ['f_noa_medical_lead', 'vonom_medical'],
    ['f_noa_arrival_archive_lead', 'mira_archive'],
  ]) {
    if (!scopedInformation&&flags[flag]) learnKnowledge(State.knowledge, id);
  }

  // Recover exact previously selected, non-roll topic replies, not general article visibility.
  for(const [source,node] of Object.entries(DIALOGUES)){
    for(const [i,c] of (node?.choices||[]).entries()){
      const choice=c.id||('#'+i);
      const exact=!!flags['picked:'+source+':'+choice];
      if(exact&&node.pickGroup)flags['picked:group:'+node.pickGroup+':'+choice]=true;
      if(!c.next||c.check)continue;
      if(exact)flags['picked:node:'+c.next]=true;
      const dst=DIALOGUES[c.next];
      if(!dst?.codexSourceOnly)continue;
      if(!exact&&!flags['picked:group:'+node.pickGroup+':'+choice])continue;
      for(const kid of knowledgeIds(dst.effect?.knowledgeFound))if(!scopedInformation&&kid.startsWith('cxlearn_'))learnKnowledge(State.knowledge,kid);
    }
  }
  for(const [flag,kid] of [
    ['f_arrival_assignment_done','cxlearn_mira_assignment'],
    ['f_sq11_started','cxlearn_vonom_implants'],
    ['uni7_joined','cxlearn_uni_joined'],
    ['f_sq09_started','cxlearn_tarek_assignment']
  ])if(!scopedInformation&&flags[flag])learnKnowledge(State.knowledge,kid);
  // Оформление завершено: поддерживаем старые сохранения и принятый follow-up Q02.
  if (arrivalOnboardingReady()) {
    flags.f_arrival_onboarding_complete = true;
    const fu = quests.q_vonom_followup;
    if (fu && fu.status === 'active' && (fu.stage || 0) === 0) fu.stage = 1;
  }
}

// Keep network and single-player slots separate. Save/load/delete remain local intents.
let netSaveScope;
function saveScope() {
  if(host().mode !== 'net') return 'solo';
  if(!netSaveScope) {
    try {
      const k=CONFIG.saveKey+':coop-tab';
      netSaveScope=sessionStorage.getItem(k);
      if(!netSaveScope){netSaveScope=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);sessionStorage.setItem(k,netSaveScope);}
    } catch { netSaveScope=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2); }
  }
  return 'coop-'+netSaveScope;
}
const DEMO_ROOM_IDS = new Set(['loc_main', 'loc_arena_ares', 'loc_arena_builds']);
const DEMO_ARENA_ROOM_IDS = new Set(['loc_arena_ares', 'loc_arena_builds']);
const DEMO_REQUESTED = (() => { try { return new URLSearchParams(location.search).has('demo'); } catch (e) { return false; } })();
const DEMO_ROOM = (() => {
  try {
    if (!DEMO_REQUESTED) return null;
    const room = new URLSearchParams(location.search).get('room') || 'loc_main';
    return DEMO_ROOM_IDS.has(room) ? room : null;
  } catch (e) { return null; }
})();
const DEMO_MODE = DEMO_REQUESTED && DEMO_ROOM !== null;
let activeDemoArena = DEMO_MODE && DEMO_ARENA_ROOM_IDS.has(DEMO_ROOM);
// Any ?demo request isolates storage, even if room id is invalid.
const DEMO_SAVE_ISOLATED = DEMO_REQUESTED;

function applyDemoArenaPreset(roomId) {
  if (!DEMO_SAVE_ISOLATED) return false;
  const room = typeof roomId === 'string' ? roomId : (DEMO_ROOM || '');
  if (!DEMO_ARENA_ROOM_IDS.has(room)) return false;
  const noa = State.player;
  const baseAttrs = normalizeAttributes({ ...(CONFIG.player.attrs || {}) });

  // Demo-only combat preset: level 3 (same tier as arena foes), legal attr budget (4 points),
  // one rank-1 talent and one class skill. No made-up IDs; enemy data stays authored.
  // Noah: mobile assault — can suppress/pressure from cover and contest initiative.
  noa.level = 3;
  noa.xp = 0;
  noa.points = 0;
  noa.attrs = normalizeAttributes({ ...baseAttrs, body: 3, reflex: 4, perception: 3 });
  {
    let p = emptyProgression();
    const talent = chooseTalent(p, noa.level, noa.attrs, 'alert');
    if (talent.ok) p = talent.progression;
    const skill = chooseClassSkill(p, noa.level, 'assault', 'assault_suppress');
    if (skill.ok) p = skill.progression;
    noa.progression = p;
  }
  noa.gear = normalizeGear({
    ...(noa.gear || {}),
    handR: 'pulse_rifle',
    body: 'suit_evam4',
    layer: 'layer_ap6',
    head: 'head_ap',
    handL: null,
    implant: null,
    belt: null,
    accessory1: null,
    accessory2: null
  });
  noa.gears = noa.gears && typeof noa.gears === 'object' ? noa.gears : {};
  noa.gears[noa.activeMember || 'noa'] = noa.gear;
  syncGearHealth(noa, noa.gear, COMBAT.hero, 'equip');
  noa.hp = noa.hpMax;

  // Demo-only companion: existing party member with support loadout (heal + ranged weapon).
  // Display name overrides "тестовый напарник" in battle labels only.
  const mateId = 'test_mate';
  noa.members = noa.members && typeof noa.members === 'object' ? noa.members : {};
  const prev = noa.members[mateId] && typeof noa.members[mateId] === 'object' ? noa.members[mateId] : {};
  const mate = {
    ...prev,
    xp: 0,
    level: 3,
    points: 0,
    attrs: normalizeAttributes({ ...baseAttrs, body: 3, reflex: 3, tech: 3, will: 3 }),
    displayName: t('demo.companion_name')
  };
  {
    let p = emptyProgression();
    const talent = chooseTalent(p, mate.level, mate.attrs, 'sanitary');
    if (talent.ok) p = talent.progression;
    const skill = chooseClassSkill(p, mate.level, 'medic', 'medic_heal');
    if (skill.ok) p = skill.progression;
    mate.progression = p;
  }
  noa.members[mateId] = mate;
  noa.gears[mateId] = normalizeGear({
    ...(noa.gears[mateId] || {}),
    handR: 'arc_emitter',
    body: 'suit_evam4',
    layer: 'layer_ap6',
    head: 'head_ap',
    handL: null,
    implant: null,
    belt: null,
    accessory1: null,
    accessory2: null
  });
  syncGearHealth(mate, noa.gears[mateId], COMBAT.hero, 'equip');
  mate.hp = mate.hpMax;

  // Demo arena inventory: small, playable selection only. No dev stash / full armor sets / drone upgrades.
  // Equipped gear is set directly on members (not via Items.equip), so no duplicate inv copies needed.
  State.inv = {
    medkit: 4,
    scattergun: 1,
    grenade_frag: 2,
    grenade_flash: 2,
    grenade_thermal: 1
  };
  touch();
  return true;
}
const memoryStore = (() => { const m = new Map(); return { get:k=>m.has(k)?m.get(k):null, set:(k,v)=>{m.set(k,String(v));return true;}, del:k=>{m.delete(k);return true;} }; })();
const saveSlots=createSaveSlots(DEMO_SAVE_ISOLATED ? memoryStore : Store,CONFIG.saveKey,validSave,saveScope);

export const Save = {
  snapshot() {
    Bus.emit('save:before');
    StationMap.sync();
    PartyGroups.sync();
    return {
      v: 3, t: Date.now(), act: State.act,
      player: State.player, inv: State.inv, droneBay:normalizeDroneBay(State.droneBay),
      quests: State.quests, flags: State.flags, knowledge: State.knowledge,
      storyChecks: normalizeStoryChecks(State.storyChecks),
      world: State.world, stats: State.stats, log: State.log.slice(0, 30)
    };
  },
  serialize() { return JSON.stringify(Save.snapshot()); },
  slots() { return saveSlots.list(); },
  isDemo() { return DEMO_SAVE_ISOLATED; },
  demoRoom() { return DEMO_ROOM; },
  arrivalSaveBlocked() {
    return State.player.location==='loc_main' && !!State.flags.f_arrival_security_alert && !State.flags.f_arrival_security_resolved;
  },
  save(silent=false, slot, overwrite=false) {
    if (DEMO_SAVE_ISOLATED) {
      if (!silent) toast(t('demo.save_blocked'), 'warn');
      return false;
    }
    // Unresolved Arrival combat has no exact round/participant save format yet.
    if (Save.arrivalSaveBlocked()) {
      if (!silent) toast(t('pause.arrival_save_blocked'), 'warn');
      return false;
    }
    const target=slot ?? (silent ? saveSlots.autoTarget() : 'quick');
    const saved=saveSlots.put(target,Save.snapshot(),{overwrite});
    if (!saved) {
      if (!silent) toast(t('toast.save_failed'), 'bad');
      return false;
    }
    if (!silent) { toast(t('toast.saved'), 'ok'); sfx('beep'); log('SYS', t('log.saved')); }
    Bus.emit('saved', saved.t);
    return true;
  },
  auto() { if (State.started) Save.save(true); },
  has() { return !!saveSlots.latest(); },
  info() { return saveSlots.latest(); },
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
      members:player.members||{},gears:player.gears||{},activeMember:player.activeMember||player.hero||CONFIG.player.hero,
      location: roomId, pos: pose ? { x: pose.x, z: pose.z } : { ...CONFIG.player.spawn },
      facing: pose ? pose.facing : CONFIG.player.spawn.facing
    });
    // Legacy stamina was never part of the supported campaign. Drop it from loaded state only.
    delete State.player.energy; delete State.player.energyMax;
    const activeId=State.player.activeMember;
    const activeGear=normalizeGear(player.gear ?? player.gears?.[activeId] ?? defaultGear());
    const rawGears=player.gears&&typeof player.gears==='object'?player.gears:{};
    State.player.gears=Object.fromEntries(Object.entries(rawGears).map(([id,g])=>[id,normalizeGear(g)]));
    State.player.gear=activeGear;
    State.player.gears[activeId]=activeGear;
    State.player.members=Object.fromEntries(Object.entries(State.player.members||{}).map(([id,m])=>{
      if(!m||typeof m!=='object')return [id,m];
      const {energy,energyMax,...rest}=m;
      rest.attrs=normalizeAttributes({...CONFIG.player.attrs,...(rest.attrs||{})});
       rest.progression=normalizeProgression(rest.progression);
      syncGearHealth(rest,id===activeId?activeGear:(State.player.gears[id]||{}),COMBAT.hero,'ratio');return [id,rest];
    }));
    State.player.attrs = normalizeAttributes({...CONFIG.player.attrs,...(data.player?.attrs||{})});
    State.player.progression=normalizeProgression(data.player?.progression);
    State.player.skillbarOrders=normalizeSkillbarOrders(State.player.skillbarOrders);
    // Old saves may contain flat level-up HP. Derive the new cap and preserve injury fraction.
    const savedMax=player.hpMax??player.maxHp??State.player.hpMax;
    State.player.hpMax=savedMax;
    State.player.maxHp=player.maxHp??savedMax;
    State.player.hp=Number.isFinite(player.hp)?player.hp:State.player.hp;
    syncGearHealth(State.player,State.player.gear,COMBAT.hero,'ratio');
    State.inv = { ...(data.inv || {}) };
    State.droneBay=normalizeDroneBay(data.droneBay);
    delete State.inv.coffee; delete State.inv.water_token;
    State.quests = { ...(data.quests || {}) };
    State.flags = { ...(data.flags || {}) };
    State.knowledge = normalizeKnowledge(data.knowledge);
    State.storyChecks = normalizeStoryChecks(data.storyChecks);
    State.world = { night:false, ...(data.world || {}), stationMap:makeMapState(data.world?.stationMap) };
    State.stats = { dialogs:0, checks:0, ...(data.stats || {}) };
    State.log = Array.isArray(data.log) ? data.log : SEED_LOG.map(e=>({...e}));
    if(host().mode!=='local'||!State.player.partyGroups)State.player.partyInfo=null;
    migrateArrivalSave({scopedInformation:!!State.player.partyInfo?.byMember});
    PartyGroups.sync();
    dialogueViewing = false;
    resetStoryRuntime();
    State.dialogue = null;
    Bus.emit('dialogue:end', { id:null });
    Bus.emit('loaded', State, { roomId, pose }); Bus.emit('quest', { id: null }); Bus.emit('log', State.log);
    touch(); return true;
  },
  load(silent=false, slot) {
    if (DEMO_SAVE_ISOLATED) { if (!silent) toast(t('demo.save_blocked'), 'warn'); return false; }
    const target=slot ?? saveSlots.latest()?.id;
    const r=saveSlots.read(target);
    if (r.status==='empty') { if (!silent) toast(t('toast.load_missing'), 'warn'); return false; }
    try {
      const ok=r.status==='ready' && Save.apply(r.data);
      if (ok && !silent) { toast(t('toast.loaded'), 'ok'); log('SYS', t('log.restored')); sfx('beep'); }
      if (ok) return true;
    } catch(e) { console.error('[save]',e); }
    if (!silent) toast(t('toast.import_bad'), 'bad');
    return false;
  },
  exportJSON() { return Save.serialize(); },
  importJSON(text,slot,overwrite=false) {
    if (DEMO_SAVE_ISOLATED) { toast(t('demo.save_blocked'), 'warn'); return false; }
    let data;
    try { data=JSON.parse(text); } catch {}
    if (!validSave(data)) { toast(t('toast.import_bad'), 'bad'); return false; }
    const target=slot ?? saveSlots.firstManual();
    if (!target || !target.startsWith('manual-')) { toast(t('toast.save_failed'), 'bad'); return false; }
    const saved=saveSlots.put(target,data,{overwrite});
    if (!saved) { toast(t('toast.save_failed'), 'bad'); return false; }
    Save.apply(saved);
    Bus.emit('saved',saved.t);
    toast(t('toast.imported'), 'ok');
    return true;
  },
  remove(slot) {
    if (DEMO_SAVE_ISOLATED) return false;
    if(!saveSlots.remove(slot)) return false;
    Bus.emit('saved',Date.now());
    return true;
  },
  // Legacy helper: only a specified slot (or latest) is deleted, never all slots.
  clear(slot) { if (DEMO_SAVE_ISOLATED) return false; return Save.remove(slot ?? saveSlots.latest()?.id); }

};

export const Game = {
  applyDemoArenaPreset,
  newGame(actId = 1, opts) {
    const explicitDemoRoom = opts?.demoRoom;
    if (explicitDemoRoom !== undefined &&
        (!DEMO_MODE || !DEMO_ROOM_IDS.has(explicitDemoRoom))) {
      return false;
    }
    const initialRoom = explicitDemoRoom !== undefined
      ? explicitDemoRoom
      : (DEMO_MODE ? DEMO_ROOM : null);
    const allocation=initialAllocation(CONFIG.player.attrs,CONFIG.player.startAttributePoints,CONFIG.player.startAttributeMax,opts?.startingAttrs);
    if(!allocation)return false;
    State.started = true; State.act = actId;
    activeDemoArena = DEMO_MODE && DEMO_ARENA_ROOM_IDS.has(initialRoom);
    State.player = freshPlayer(allocation);
    /* тестовый набор, перед релизом урезать: состав и количества —
       assets/data/config.json (player.startInv), здесь только копия */
    State.inv = { ...(CONFIG.player.startInv || {}) };
    State.droneBay=emptyDroneBay();
    State.quests = {}; State.flags = {};
    State.knowledge = emptyKnowledge();
    State.storyChecks = emptyStoryChecks();
    resetStoryRuntime();
    State.world = { night: false, stationMap:makeMapState() };
    State.stats = { dialogs: 0, checks: 0 };
    State.log = SEED_LOG.map(e => ({ ...e }));
    // Demo room and preset must be applied before any new-game/room-mount observers.
    if (initialRoom) State.player.location = initialRoom;
    if (initialRoom) applyDemoArenaPreset(initialRoom);
    /* закрываем окно прошлой игры событием, а не только сбросом поля:
       UI живёт по событиям и без него остаётся с открытым диалогом. */
    Bus.emit('dialogue:end', { id: null });
    State.dialogue = null;
    Bus.emit('loaded', State); Bus.emit('quest', { id: null }); Bus.emit('log', State.log);
    const act = ACTS.find(a => a.id === actId) || ACTS[0];
    Bus.emit('act', { id: act.id, title: act.title });
    if (act.quest && QUESTS[act.quest] && !QUESTS[act.quest].requires) Quests.start(act.quest);
    if (QUESTS.q_noa_daughter) Quests.start('q_noa_daughter');
    log('SYS', t('log.new_session', { act: act.id })); touch();
    /* входной диалог акта: открывается на старте из меню. Отладочный запуск
       (?play=1) просит opts.intro === false — тогда диалог не открывается. */
    if (!opts || opts.intro !== false) setTimeout(() => Dialogue.start(act.entry), 400);
    return true;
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
    State.player.attrs = normalizeAttributes(hero.attrs);
    syncGearHealth(State.player, Items.gearOf(Items.activeMemberId()) || State.player.gear || {}, COMBAT.hero, 'wounds');
    log('SYS', t('log.hero_profile', { name: hero.name }));
    touch();
  },
  notify(event) {
    if (!event) return;
    Quests.notify(event);
    // Регистрация сразу открывает обе самостоятельные цели, а не выбор маршрута.
    if (State.flags.registered) {
      for (const id of ['q_arrival_medcheck', 'q_arrival_assignment']) {
        if (!State.quests[id]) Quests._start(id);
      }
    }
    for (const id of Object.keys(State.quests)) Quests.sync(id);
    completeArrivalOnboarding();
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
  if (isGraphQuest(q)) {
    ensureGraphState(q, st);
    let changed = false;
    const maxSteps = Math.max(1, (q.stages?.length || 0) * 2 + 4);
    for (let guard = 0; guard < maxSteps && st.status === 'active'; guard++) {
      const idx = graphStageIndex(q, st.current);
      if (idx < 0) break;
      const stage = q.stages[idx];
      const auto = !stageHasCompletion(stage) && (stage.hidden || stage.optional);
      if (!auto && !stageDone(stage)) break;
      if (!Quests.advance(id)) break;
      changed = true;
    }
    return changed;
  }
  let changed = false;
  for (let guard = 0; guard < q.stages.length && st.status === 'active'; guard++) {
    const ev = q.stages[st.stage]?.event;
    if (!ev) break;
    /* any:a|b — стадия принимает несколько равнозначных фактов.
       fact: prefix drop: флаги ставятся без префикса fact:.
       knowledge:* и knowledgeRead:* проверяются по State.knowledge, не по флагам. */
    const facts = ev.indexOf('any:') === 0
      ? ev.slice(4).split('|').map(f => f.replace(/^fact:/, ''))
      : [ev.replace(/^fact:/, '')];
    const holds = f => {
      if (f.indexOf('knowledgeRead:') === 0) return isKnowledgeRead(State.knowledge, f.slice('knowledgeRead:'.length));
      if (f.indexOf('knowledge:') === 0) return isKnowledgeFound(State.knowledge, f.slice('knowledge:'.length));
      return !!State.flags[f];
    };
    if (!facts.some(holds)) break;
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
    if (fresh) rememberJournalFact(id);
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

  /* Содержимое контейнера не меняется при осмотре. Старые сейвы с флагом
     полного обыска остаются пустыми; частичный остаток хранится в world. */
  propContents(tag) {
    const p = Object.prototype.hasOwnProperty.call(PROPS,tag) ? PROPS[tag] : null;
    if (!p?.item || !ITEMS[p.item] || (p.once && p.fact && State.flags[p.fact])) return [];
    const saved = State.world.propLoot;
    const ids = saved && Object.prototype.hasOwnProperty.call(saved,tag) && Array.isArray(saved[tag])
      ? saved[tag] : [p.item, ...(Array.isArray(p.extraItems) ? p.extraItems.filter(id=>ITEMS[id]&&!ITEMS[id].quest) : [])];
    const counts = new Map();
    for (const id of ids) if (Object.prototype.hasOwnProperty.call(ITEMS,id)) counts.set(id,(counts.get(id)||0)+1);
    return Array.from(counts,([id,count])=>({id,count}));
  },
  propTaken(tag) {
    return !!PROPS[tag]?.item && Games.propContents(tag).length===0;
  },
  /* Без itemId — взять всё (совместимость с прежним API). Одно нажатие
     переносит только одну единицу выбранного предмета; запись остатка предшествует событиям. */
  takeProp(tag,itemId=null) {
    const p = PROPS[tag], rows = Games.propContents(tag);
    if (!p || !rows.length) return false;
    if (itemId === null) {
      const remaining = [];
      State.world.propLoot = { ...(State.world.propLoot || {}), [tag]: remaining };
      for (const row of rows) Items.add(row.id, row.count);
      if (p.fact) Games.fact(p.fact);
      touch();
      return true;
    }
    const idx = rows.findIndex(row => row.id === itemId);
    if (idx < 0) return false;
    const remaining = rows.flatMap((row, i) => {
      const take = i === idx ? 1 : 0;
      return Array(row.count - take).fill(row.id);
    });
    State.world.propLoot = { ...(State.world.propLoot || {}), [tag]: remaining };
    Items.add(itemId, 1);
    if (!remaining.length && p.fact) Games.fact(p.fact);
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

  /* проверка навыка на терминале через Skill.check без дополнительного ресурса.
     Успех и провал пишут РАЗНЫЕ факты, поэтому дальше идёт разная ветка. */
  terminalCheck(tag) {
    const chk = TERMINAL_CHECKS[tag], p = PROPS[tag];
    if (!chk || !p) return null;
    const player = State.player, session = host();
    if (terminalPending.get(session) === player) return { error: 'terminal_pending' };
    const res = Skill.check(chk.attr, chk.dc, tag);
    /* Сохранение после принятого броска. */
    const settle = reply => {
      if (terminalPending.get(session) === player) terminalPending.delete(session);
      if (!reply.ok || State.player !== player || host() !== session) return;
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
    if(!id)return false;
    if(scopedInfoFlag(id)){if(!PartyInformation.markFlag(id))return false;}
    else {if(State.flags[id])return false;rememberJournalFact(id);State.flags[id]=true;}
    if (!silent) log('SYS', t('log.fact_fixed') + id);
    touch();
    return true;
  },
  has(id) { return !!State.flags?.[id]; }
};

export const StationMap = {
  sync(){
    if(!State.started)return makeMapState();
    const map=State.world.stationMap||makeMapState();
    if(State.flags.f_arrival_assignment_done&&!map.sources.includes('official_work')){
      State.world.stationMap=grantMap(map,'official_work',CAMP_MAP_SOURCES);
    }
    return State.world.stationMap||map;
  },
  grant(source){
    if(!State.started)return false;
    if(!Object.hasOwn(CAMP_MAP_SOURCES,source))return false;
    State.world.stationMap=grantMap(StationMap.sync(),source,CAMP_MAP_SOURCES);
    touch();return true;
  },
  visit(id){
    if(!State.started||!isCampaignMapRoom(id)||!LOCATIONS[id])return;
    const map=StationMap.sync();
    if(!map.visited.includes(id)) State.world.stationMap=visitRoom(map,id,[id]);
  }
};
export const Codex = {
  init() { /* данные читаются при открытии: assets/data/codex.json */ },
  refresh() { /* раскрытие вычисляется при открытии по живому State */ },
  enterLocation(locId) {
    if (!locId) return;
    State.player.location = locId;
    StationMap.visit(locId);
    if (State.started && arrivalRoomFacts(locId, State.flags).length) host().dispatch({ name: 'arrivalRoomEntered', payload: { roomId: locId } });
    const first = !State.flags['loc:' + locId];
    PartyInformation.markFlag('loc:' + locId);
    const loc = LOCATIONS[locId];
    if (loc) {
      Bus.emit('location', { id: locId, name: loc.name, sector: loc.sector, first });
      if (first) { const sector = SECTORS[loc.sector]; log('SYS', t('hud.location') + ': ' + loc.name + (sector ? ' · «' + sector.name + '»' : '')); }
    }
    touch();
  },
  linkItem(itemId) {
    const it = ITEMS[itemId];
    if (it && it.codex) { PartyInformation.markFlag('found:' + it.codex); touch(); }
  }
};

/* ── СВЕДЕНИЯ: чтение и проекция ────────────────────────────────────────────
   Найденное меняет только доверенный эффект knowledgeFound; прочитанность —
   намерение readKnowledge. Публично здесь нет learn: обойти сюжетный источник
   нельзя. */
export const Knowledge = {
  entry(id) {
    const en = knowledgeEntry(id);
    if (!en) return null;
    return { ...en };
  },
  isFound(id) { return isKnowledgeFound(State.knowledge, id); },
  isRead(id) { return isKnowledgeRead(State.knowledge, id); },
  project() { return projectKnowledge(State.knowledge); },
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
  if (DIALOGUES[nodeId].codexSourceOnly===true||DIALOGUES[nodeId].choiceOnly===true) return deny('choice_required');
  if (/^(emil_sato|uni7|vonom\.office|vonom\.sq11)\./.test(nodeId) && !['emil_sato.hub','uni7.hub','vonom.office.hub'].includes(nodeId)) return deny('choice_required');
  if (nodeId === 'vonom.office.hub' && State.player.location !== 'loc_medbay') return deny('no_location');
  if (nodeId === 'uni7.hub' && (State.player.location !== 'loc_medbay' || State.flags.uni7_joined)) return deny('no_location');
  if (nodeId === 'emil_sato.hub' && State.player.location !== 'loc_main') return deny('no_location');
  if (nodeId.startsWith('lev_korda.') && !['lev_korda.hub','lev_korda.maks_entry','lev_korda.igor_entry'].includes(nodeId)) return deny('choice_required');
  if (nodeId.startsWith('lev_korda.') && State.player.location !== 'loc_korda_service') return deny('no_location');
  if (nodeId.startsWith('cross.sq12.')) return deny('choice_required');
  if (nodeId.startsWith('vonom.sq12.') || /^(mira|samir_bek|elias_reed)\.links\./.test(nodeId)) return deny('choice_required');
  if (/^(owen_price|security_case_terminal|luis_costa)\./.test(nodeId)) {
    if (!['owen_price.hub','security_case_terminal.hub','luis_costa.hub','luis_costa.intercom','luis_costa.released'].includes(nodeId)) return deny('choice_required');
    if (State.player.location !== (nodeId === 'luis_costa.released' ? 'loc_baggage_terminal' : 'loc_security_post')) return deny('no_location');
  }
  const explorationRooms = { wh_dispatch_tag: 'loc_cargo_warehouse', wh_service_copy: 'loc_cargo_warehouse', dock_maintenance_tag: 'loc_dock_technical', soltrans_notice: 'loc_baggage_terminal' };
  const explorationRoom = explorationRooms[nodeId.split('.')[0]];
  if (explorationRoom) {
    if (!nodeId.endsWith('.hub')) return deny('choice_required');
    if (State.player.location !== explorationRoom) return deny('no_location');
  }
  if (/^(dock_main_panel|dock_intercom|dock_reserve_panel|miguel_ortiz|anna_zhang|yusuf_rahman)\./.test(nodeId)) {
    if (!nodeId.endsWith('.hub')) return deny('choice_required');
    if (State.player.location !== 'loc_dock_technical') return deny('no_location');
  }
  if (/^(martin_wexler|rashid_najjar|anton_lem|lucas_ferreira|warehouse_ledger)\./.test(nodeId)) {
    if (!nodeId.endsWith('.hub')) return deny('choice_required');
    if (State.player.location !== 'loc_cargo_warehouse') return deny('no_location');
  }
  if (/^(elias_reed|lin_zhao|tarek_haddad|ines_moreno|grace|samir_bek|samir_worker)\./.test(nodeId) && !nodeId.endsWith('.hub') && nodeId !== 'lin_zhao.iron') return deny('choice_required');
  if ([
    'cross.reg', 'cross.reg.done', 'cross.work', 'mira.order', 'cross.turnin',
    'mira.assignment.start', 'mira.assignment.confirm', 'mira.personal.lead',
    'cross.personal.arrivals', 'vonom.personal.arrivals',
    'cross.registration.issue', 'cross.registration.route_vonom', 'cross.registration.route_mira',
    'vonom.medcheck.start', 'vonom.medcheck.core', 'vonom.medcheck.complete',
    'vonom.followup.accept', 'vonom.followup.decline', 'vonom.followup.postpone'
  ].includes(nodeId)) return deny('choice_required');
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
  if ((p.access ?? 1) > (State.player.access ?? 1)) return deny('access_denied');
  return { ok: true, events: [{ type: 'interact', payload: { tag } }] };
});

/* применение предмета: предмет есть, у него есть смысл применения, он в сумке */
let partyActionGuard=()=>true;
export function setPartyActionGuard(fn){partyActionGuard=typeof fn==='function'?fn:()=>true;}
export function canSpendProgress(memberId=Items.activeMemberId()){
  const p=Items.member(memberId);return !!p&&(p.hp??1)>0&&partyActionGuard(memberId,'spend');
}
let partyBattleItemUse=()=>null;
export function setPartyBattleItemUseHandler(fn){partyBattleItemUse=typeof fn==='function'?fn:()=>null;}
registerIntent('useItem', ({ id, ctx, memberId = Items.activeMemberId() }) => {
  if(!partyActionGuard(memberId,'use'))return deny('not_member_turn');
  const recipient=Items.member(memberId);
  if(!recipient)return deny('no_member');
  if((recipient.hp??1)<=0)return deny('hero_down');
  const it = ITEMS[id];
  if (!it || !it.use) return deny('no_use');
  if (Items.count(id) <= 0) return deny('no_item');
  const routed=partyBattleItemUse(id,ctx,memberId);
  if(routed!==null){if(!routed.ok)return deny(routed.error||'use_failed');}
  else if (!Items._use(id, ctx,memberId)) return deny('use_failed');
  if (State.started) Save.save(true);
  return { ok: true, events: [{ type: 'useItem', payload: { id } }] };
});

/* экипировка предмета: он есть в сумке и имеет слот */
let droneMutationGuard=()=>true;
export function setDroneMutationGuard(fn){droneMutationGuard=typeof fn==='function'?fn:()=>true;}
// This local interaction is authoritative, not a price/permission supplied by UI.
function merchantAllowed(){
  const memberId=Items.activeMemberId();
  return host().mode==='local'&&heroAlive()&&(Items.member(memberId)?.hp??0)>0&&droneMutationGuard()&&partyActionGuard(memberId,'merchant');
}
export const Merchant={
  info(vendorId){return merchantAllowed()?readMerchant(State,MERCHANT_CATALOG,ITEMS,vendorId):deny('vendor_unavailable');},
  trade(request){return host().dispatch({name:'merchantTrade',payload:request});},
  exchange(request){return host().dispatch({name:'merchantExchange',payload:request});}
};
registerIntent('merchantTrade', request => {
  if(!merchantAllowed())return deny('vendor_unavailable');
  const result=patchState(state=>applyMerchantTrade(state,MERCHANT_CATALOG,ITEMS,request));
  if(!result.ok)return deny(result.error);
  Bus.emit('items',State.inv);touch();if(State.started)Save.auto();
  return {ok:true,result:result.receipt,events:[{type:'merchantTrade',payload:result.receipt}]};
});
registerIntent('merchantExchange', request => {
  if(!merchantAllowed())return deny('vendor_unavailable');
  const result=patchState(state=>applyMerchantExchange(state,MERCHANT_CATALOG,ITEMS,request));
  if(!result.ok)return deny(result.error);
  Bus.emit('items',State.inv);touch();if(State.started)Save.auto();
  return {ok:true,result:result.receipt,events:[{type:'merchantExchange',payload:result.receipt}]};
});
registerIntent('droneAction', ({memberId=Items.activeMemberId(),action}) => {
 const p=Items.member(memberId);if(!p)return deny('no_member');if((p.hp??1)<=0)return deny('hero_down');if(!droneMutationGuard()||!partyActionGuard(memberId,'drone'))return deny('in_battle');
 const result=droneAction(State.droneBay,State.inv,memberId,action);if(!result.ok)return deny(result.error);
 patchState(state=>{state.droneBay=result.bay;state.inv=result.inv;});
 Bus.emit('items',State.inv);Bus.emit('drone',memberId);touch();if(State.started)Save.auto();
 return {ok:true,events:[]};
});
registerIntent('itemEquip', ({ id, slot, memberId = Items.activeMemberId() }) => {
  if(!partyActionGuard(memberId,ITEMS[id]?.kind==='weapon'?'weaponEquip':'equip'))return deny('not_member_turn');
  const recipient=Items.member(memberId);
  if(!recipient)return deny('no_member');
  if((recipient.hp??1)<=0)return deny('hero_down');
  if (!id || !ITEMS[id]) return deny('no_such_item');
  if (Items.count(id) <= 0) return deny('no_item');
  if (!Items.equip(id, slot, memberId)) return deny('equip_failed');
  if (State.started) Save.save(true);
  return { ok: true, events: [] };
});

registerIntent('itemEquipSet', ({setId,memberId=Items.activeMemberId()}) => {
  if(!partyActionGuard(memberId,'equip'))return deny('not_member_turn');
  const recipient=Items.member(memberId);
  if(!recipient)return deny('no_member');
  if((recipient.hp??0)<=0)return deny('hero_down');
  const plan=planSetEquip(setId,Items.gearOf(memberId),State.inv);
  if(!plan.length)return deny('no_item');
  for(const {id,slot} of plan)if(!Items.equip(id,slot,memberId))return deny('equip_failed');
  if(State.started)Save.save(true);
  return {ok:true,events:[]};
});

registerIntent('itemUnequip', ({slot,memberId=Items.activeMemberId()})=>{
  if((Items.member(memberId)?.hp??0)<=0||!Items.unequip(slot,memberId))return deny('unequip_failed');
  if(State.started)Save.save(true);
  return {ok:true,events:[]};
});
let groundMutationGuard=()=>true;
export function setGroundMutationGuard(fn){groundMutationGuard=typeof fn==='function'?fn:()=>true;}
registerIntent('itemDrop',({id,memberId=Items.activeMemberId(),roomId,x,y,z})=>{
  if(!groundMutationGuard('drop',{memberId,roomId,x,y,z})||!partyActionGuard(memberId,'drop')||(Items.member(memberId)?.hp??0)<=0||ITEMS[id]?.quest||!ITEMS[id]||Items.count(id)<1)return deny('drop_failed');
  if(roomId!==State.player.location||![x,y,z].every(Number.isFinite))return deny('drop_location');
  const world=State.world,ground={...(world.groundItems||{})};
  let n=Number.isSafeInteger(world.groundNext)&&world.groundNext>0&&world.groundNext<Number.MAX_SAFE_INTEGER?world.groundNext:1;while(ground['drop_'+n])n++;
  const tag='drop_'+n;
  ground[tag]={id,count:1,roomId,x,y,z};world.groundNext=n+1;world.groundItems=ground;
  Items.remove(id,1);Bus.emit('groundItems',tag);touch();if(State.started)Save.save(true);
  return {ok:true,events:[],tag};
});
registerIntent('itemPickup',({tag,roomId})=>{
  const world=State.world,ground={...(world.groundItems||{})},item=Object.prototype.hasOwnProperty.call(ground,tag)?ground[tag]:null;
  if(!groundMutationGuard('pickup',item)||!heroAlive()||!item||item.roomId!==roomId||roomId!==State.player.location||!ITEMS[item.id]||!Number.isInteger(item.count)||item.count<=0)return deny('pickup_failed');
  delete ground[tag];world.groundItems=ground;Items.add(item.id,item.count,{silent:true});Bus.emit('groundItems',tag);touch();if(State.started)Save.save(true);
  return {ok:true,events:[]};
});
// The baggage cabinet owns only items explicitly transferred from the bag.
// A live interaction session must authorize each operation; raw intents
// cannot remotely withdraw from a room or silently unequip an item.
let baggageMutationGuard=()=>false;
export function setBaggageMutationGuard(fn){baggageMutationGuard=typeof fn==='function'?fn:()=>false;}
export const Baggage={
 rows(){return baggageRows(State.inv,State.world?.arrivalBaggage,ITEMS);}
};
registerIntent('baggageTransfer',({tag,roomId,id,direction,count=1,all=false,memberId=Items.activeMemberId()})=>{
 if(!State.started||!isBaggageLocker(roomId,tag)||State.player.location!==roomId||
    host().mode!=='local'||memberId!==Items.activeMemberId()||!heroAlive()||
    !partyActionGuard(memberId,'baggage')||!PROPS[tag]||
    (PROPS[tag].access??1)>(State.player.access??1)||
    (State.flags.f_arrival_security_alert&&!State.flags.f_arrival_security_resolved)||
    !baggageMutationGuard({tag,roomId,memberId}))return deny('baggage_unavailable');
 if(typeof all!=='boolean'||(all&&(id!==undefined||count!==1)))return deny('baggage_invalid');
 const result=all?planBaggageBulkTransfer(State.inv,State.world?.arrivalBaggage,ITEMS,direction):
   planBaggageTransfer(State.inv,State.world?.arrivalBaggage,ITEMS,{id,direction,count});
 if(!result.ok)return deny(result.error);
 // Commit both destinations before any state observers, inventory event or save.
 // No Item.add notification (this is a transfer, not a new quest reward).
 patchState(state=>{state.inv=result.inventory;state.world={...state.world,arrivalBaggage:result.stored};});
 Bus.emit('items',State.inv);touch();Save.auto();
 return {ok:true,events:[]};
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
registerIntent('spendProgress', ({ attr,memberId=Items.activeMemberId() }) => {
  const p=Items.member(memberId);
  if(!p||!partyActionGuard(memberId,'spend'))return deny('progress_member');
  if ((p.hp??1)<=0) return deny('hero_down');
  if (!isAttr(attr) || !p.attrs || p.attrs[attr] === undefined) return deny('no_such_attr');
  if (!Progress.spend(attr,memberId)) return deny('spend_failed');
  if (State.started) Save.save(true);
  return { ok: true, events: [] };
});

/* Progression choices are authoritative, irreversible within the current
   milestone and stored on the participant, never in a view-only selection. */
registerIntent('chooseClassSkill', ({classId,skillId,memberId=Items.activeMemberId()})=>{
  if(!partyActionGuard(memberId,'choose'))return deny('progress_member');
  if(!heroAlive())return deny('hero_down');
  if(memberId!==Items.activeMemberId())return deny('progress_member');
  const p=Items.member(memberId);
  if(!p)return deny('no_member');
  const result=chooseClassSkill(p.progression,p.level,classId,skillId);
  if(!result.ok)return deny(result.error);
  p.progression=result.progression;touch();
  Bus.emit('progress:choice',{id:memberId,progression:p.progression});
  if(State.started)Save.auto();
  return {ok:true,result,events:[]};
});
registerIntent('chooseTalent', ({talentId,memberId=Items.activeMemberId()})=>{
  if(!partyActionGuard(memberId,'choose'))return deny('progress_member');
  if(!heroAlive())return deny('hero_down');
  if(memberId!==Items.activeMemberId())return deny('progress_member');
  const p=Items.member(memberId);
  if(!p)return deny('no_member');
  const result=chooseTalent(p.progression,p.level,p.attrs,talentId);
  if(!result.ok)return deny(result.error);
  p.progression=result.progression;touch();
  Bus.emit('progress:choice',{id:memberId,progression:p.progression});
  if(State.started)Save.auto();
  return {ok:true,result,events:[]};
});

/* сохранение (silent — по умолчанию false) */
registerIntent('saveGame', ({ silent, slot, overwrite }) => {
  if (!Save.save(silent === true, slot, overwrite === true)) return deny('save_failed');
  return { ok: true, events: [] };
});

/* загрузка сохранения (silent — по умолчанию false) */
registerIntent('loadGame', ({ silent, slot }) => {
  const ok = Save.load(silent === true,slot);
  return ok ? { ok: true, events: [] } : { ok: false, error: 'load_failed', events: [] };
});

/* импорт сохранения из JSON */
registerIntent('importSave', ({ text, slot, overwrite }) => {
  if (typeof text !== 'string') return deny('no_save');
  if (!Save.importJSON(text,slot,overwrite === true)) return { ok: false, error: 'import_failed', events: [] };
  return { ok: true, events: [] };
});

registerIntent('deleteSave', ({ slot, confirmed }) => {
  if (!slot || confirmed !== true) return deny('confirmation_required');
  return Save.remove(slot) ? {ok:true,events:[]} : deny('delete_failed');
});

/* факт: ставится через Facts.set, повторный set — no-op */
registerIntent('setFact', ({ id, silent }) => {
  if (!id) return deny('no_fact');
  if(typeof id==='string'&&(id.startsWith('found:cx_')||id.startsWith('read:cx_')||id.startsWith('picked:')))return deny('codex_source_required');
  if (typeof id === 'string' && (id.startsWith('f_noa_vonom_') || id.startsWith('f_noa_mira_') || id.startsWith('f_sq01_') || id.startsWith('f_sq04_') || id.startsWith('f_sq07_') || id.startsWith('f_sq09_') || id.startsWith('f_sq10_') || id.startsWith('f_sq11_') || id.startsWith('f_sq12_') || id === 'uni7_joined' || ['f_samir_hands_once', 'f_noa_carrier_list_once', 'f_noa_special_permit_once', 'f_noa_carrier_list_lead', 'f_noa_special_permit_lead'].includes(id))) return deny('story_fact');
  if ([
    'registered', 'f_shift_open', 'f_order_taken', 'f_term_ok', 'f_term_power', 'f_term_fail', 'f_order_done',
    'f_cross_contact', 'f_cross_met', 'f_arrival_mask_issued', 'f_arrival_directions',
    'f_arrival_route_vonom', 'f_arrival_route_mira', 'f_arrival_route_chosen',
    'f_vonom_contact', 'f_vonom_contact_once', 'f_arrival_medcheck_core', 'f_arrival_medcheck_done', 'f_arrival_medcheck_done_once',
    'f_vonom_followup_started', 'f_vonom_followup_accepted', 'f_vonom_followup_declined',
    'f_arrival_onboarding_complete', 'f_vonom_office_visit',
    'f_mira_contact', 'f_arrival_assignment_done',
    'f_noa_arrival_archive_lead', 'f_noa_arrival_archive_access', 'f_noa_daughter_resolution',
    'f_noa_manifest_lead', 'f_noa_admin_lead', 'f_noa_medical_lead'
  ].includes(id)) return deny('story_fact');
  Facts.set(id, silent);
  return { ok: true, events: [] };
});

/* прочитать найденное сведение (открытие записи в Кодексе). До находки
   читать нечего; неизвестный id — отказ; повтор — no-op без событий. */
registerIntent('readCodex', ({ id, fragment }) => {
  const entry=CODEX_DATA.entries[id],state=codexStateFromGame(State);
  const status=codexStatus(entry,id,state);
  if(status!=='new'&&status!=='read')return deny('codex_not_open');
  if(fragment!==undefined){
    const part=codexVisibleFragments(entry,state).find(f=>f.id===fragment);
    if(!part)return deny('codex_fragment_not_open');
    if(codexFragmentRead(id,part,state))return {ok:true,events:[]};
    if(part.knowledge){
      const res=markKnowledgeRead(State.knowledge,part.knowledge);
      if(!res.ok)return deny('knowledge_not_found');
      if(res.fresh){Bus.emit('knowledge',{id:part.knowledge,read:true});PartyInformation.notify('knowledgeRead',part.knowledge);touch();}
    }else{Facts.set('read:'+id+'#'+part.id,true);Save.auto();}
  }else if(Facts.set('read:'+id,true))Save.auto();
  return {ok:true,events:[]};
});
registerIntent('readKnowledge', ({ id }) => {
  if (!isKnowledgeId(id)) return deny('no_such_knowledge');
  if (!isKnowledgeFound(State.knowledge, id)) return deny('knowledge_not_found');
  const res = markKnowledgeRead(State.knowledge, id);
  if (!res.ok) return deny(res.error || 'read_failed');
  if (res.fresh) {
    Bus.emit('knowledge', { id, read: true });
    PartyInformation.notify('knowledgeRead',id);
    touch();
  }
  return { ok: true, events: [] };
});

/* Deferred story consequence: enter the actual Iron room, never a real-time timer. */
registerIntent('arrivalRoomEntered', ({ roomId }) => {
  if (roomId !== 'loc_iron_hub' || !State.started) return deny('no_location');
  const facts = arrivalRoomFacts(roomId, State.flags);
  for (const id of facts) Games.fact(id);
  if (facts.length) Save.auto();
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
  if (['q_sq11_side_effects','q_sq01_shortage','q_sq04_closed_airlock','q_sq12_double_record'].includes(id)) return deny('choice_required');
  if (State.quests[id]) return deny('quest_taken');
  return Quests._start(id)
    ? { ok: true, events: [{ type: 'quest', payload: { id, status: 'active', stage: 0 } }] }
    : deny('quest_start_failed');
});

/* стадия наряда: наряд активен */
registerIntent('questAdvance', ({ id }) => {
  if (!heroAlive()) return deny('hero_down');
  if (Quests.status(id) !== 'active') return deny('quest_not_active');
  if (['q_sq01_shortage','q_sq04_closed_airlock','q_sq12_double_record'].includes(id)) return deny('quest_event_required');
  const q = QUESTS[id];
  const activeStage = q?.stages?.[Quests.stage(id)];
  if (q?.requires || (isGraphQuest(q) ? stageHasCompletion(activeStage) : !!activeStage?.event)) {
    return deny('quest_event_required');
  }
  return Quests.advance(id)
    ? { ok: true, events: [{ type: 'quest', payload: { id, status: Quests.status(id), stage: Quests.stage(id) } }] }
    : deny('advance_failed');
});

/* проверка навыка: атрибут существует, сложность задана числом */
registerIntent('checkSkill', ({ attr, dc, terminal, story }) => {
  if (!heroAlive()) return deny('hero_down');
  if (!isAttr(attr) || (State.player.attrs || {})[attr] === undefined) return deny('no_such_attr');
  const need = Number(dc);
  if (!Number.isFinite(need)) return deny('bad_dc');
  if (story !== undefined && story !== null) {
    if (terminal) return deny('bad_story');
    const spec = parseStoryCheck(story);
    if (!spec) return deny('bad_story');
    const key = storyCheckKey(spec.storyId, spec.context);
    const existing = State.storyChecks?.[key];
    if (existing) return { ok: true, result: storyCheckResult(existing), events: [] };
    if (!State.storyChecks || typeof State.storyChecks !== 'object' || Array.isArray(State.storyChecks)) {
      State.storyChecks = emptyStoryChecks();
    }
    const result = Skill._check(attr, need,'dialogue');
    const outcome = result.success ? 'success' : 'failure';
    State.storyChecks[key] = {
      storyId: spec.storyId, context: spec.context,
      attr: result.attr, dc: result.dc, roll: result.roll, mod: result.mod, total: result.total,
      crit: result.crit, fumble: result.fumble, outcome,
      branch: {
        source: spec.source, choice: spec.choice,
        target: result.success ? spec.success : spec.fail,
        status: 'pending'
      }
    };
    touch();
    if (State.started) Save.auto();
    return {
      ok: true,
      result: storyCheckResult(State.storyChecks[key]),
      events: [{ type: 'check', payload: result }]
    };
  }
  const check = terminal && TERMINAL_CHECKS[terminal];
  if (terminal && (!check || !PROPS[terminal] || check.attr !== attr || check.dc !== need)) return deny('bad_terminal');
  if (check && !Games.factDone('f_order_taken')) return deny('order_required');
  if (check && (Games.factDone('f_term_ok') || Games.factDone('f_order_done'))) return deny('terminal_done');
  const result = Skill._check(attr, need,State.dialogue?.id&&!terminal?'dialogue':'outOfCombat');
  /* Факт терминала фиксирует то же окно, которое бросило кубик. Иначе при
     проверке со второго клиента итог броска не попадал в общий сюжет. */
  if (check) {
    Games.fact(result.success ? 'f_term_ok' : 'f_term_fail');
    terminalNotice(result);
    const codex = PROPS[terminal].codex;
    if (result.success && codex) PartyInformation.markFlag('read:' + codex);
  }
  return { ok: true, result, events: [{ type: 'check', payload: result }] };
});

export default { Bus, State, Game, Games, Dialogue, Quests, Items, Combat, Progress, Skill, Save, Store, Knowledge, StoryChecks, touch, log, toast, sfx, clamp, die, applyIntent, dispatch, host, setHostMode, mirrorDiff, mirrorTerminal };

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
  if (keys.includes('droneBay')) Bus.emit('drone');
  if (keys.includes('inv')) Bus.emit('items', State.inv);
  if (keys.includes('log')) Bus.emit('log', State.log);
  if (keys.includes('knowledge')) Bus.emit('knowledge', { remote: true });
  Bus.emit('state', State);
}

/* Точка входа клиента коопа: применить намерение и разослать события. */
export { applyIntent, dispatch, stateBus };

/* Публичное API правил для UI (через getter, не затираемое присвоением в ui2):
   текущее состояние, квесты, проверки, Ereignisse, применение предмета. */
const RulesApi = {
  get state() { return State; },
  get player() { return State.player; },
  get access() { return State.player.access ?? 1; },
  get quests() { return Quests.list(); },
  get quest() { return Quests.current(); },
  knowledge: Knowledge,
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
