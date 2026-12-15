/* =========================================================
   ui2 · экран боя поверх готового ядра src/combat/core.js.
   Слой только показывает и передаёт нажатия: ни одного числа боя здесь нет
   (они в assets/data/combat.json через ядро), ни одной видимой строки
   (они в assets/data/lang/ru.json через t()).

   Что на экране:
   - полоса очереди ходов сверху: инициалы юнитов по порядку инициативы,
     текущий подсвечен, враги красным, герои бирюзовым; клик по юниту — то же
     действие, что клик по нему на поле, наведение — краткая подсказка,
     ПКМ — полная карточка (враг — прогноз, свой — карточка юнита);
   - панель способностей снизу, как в DOS2: восемь слотов, первый — «Атака»
     (цена rules.attackAp), дальше способности класса активного героя;
     на кнопке имя, цена AP и перезарядка, горячие клавиши 1–8;
   - справа «Конец хода» (Space) и кружки очков действия;
   - прогноз по наведению на врага: имя, HP, шанс попадания, урон
     мин–макс (средний), укрытие;
   - журнал боя справа: строки ядра — технические токены, здесь они
     переводятся на русский (translateLog);
   - легенда цветов клеток боя под подсказкой (combat.legend);
   - полоски HP и числа над юнитами (setUnitHp): рамка с градиентной заливкой
     и «hp / maxHp»; экранные px приносит движок, свой — бирюзовый, враг —
     красный, павший — серый;
   - экран итога: победа с трофеями или поражение с загрузкой сохранения.

   Модуль чистый до mountCombat: DOM трогается только внутри функции монтажа,
   поэтому translateLog и slotReason проверяются тестами в Node
   (tests/combat-ui.test.js) без браузера.
   ========================================================= */
import { t } from '../i18n.js';
/* Подписи способностей и статусов для журнала: ядро называет их id, а имя
   лежит там же полем name («t.combat.drone_mark.name»). */
import COMBAT from '../../assets/data/combat.json' with { type: 'json' };

/* Восемь слотов — раскладка экрана (DOS2), а не настройка мира: первый слот
   всегда атака, остальные приходят из данных классов. */
const SLOT_COUNT = 8;
/* начало отчёта горячих клавиш: Digit1 — первый слот */
const HOTKEY_FIRST = 1;
/* отступ панели прогноза от курсора и от края экрана, px — раскладка, не бой */
const TIP_GAP = 14;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

/* ── имена и подписи ────────────────────────────────────────────────────────
   Подпись юнита боя — либо готовая строка героя, либо ключ словаря из
   assets/data/combat.json («t.combat.enemy.drone.name»). Одно правило:
   сначала ключ словаря, потом строка как есть. */
export function textOfKey(value) {
  if (typeof value !== 'string' || value === '') return '';
  if (value.indexOf('t.') === 0) return t(value) || value;
  return value;
}

export function labelOf(value) {
  if (typeof value !== 'string' || value === '') return '';
  return t(value) || textOfKey(value);
}

/* Карта id способности → её подпись из assets/data/combat.json. Оба раздела:
   способности героев и врагов — журнал читает любой из них. */
const ABILITY_DEFS = (() => {
  const out = {};
  for (const section of [COMBAT.enemyAbilities, COMBAT.abilities]) {
    if (!section || typeof section !== 'object') continue;
    for (const id of Object.keys(section)) {
      const def = section[id];
      if (def && typeof def.name === 'string' && def.name) out[id] = def.name;
    }
  }
  return out;
})();
const STATUS_DEFS = COMBAT.statuses && typeof COMBAT.statuses === 'object' ? COMBAT.statuses : {};

function nameOf(units, id) {
  const unit = units && typeof units === 'object' ? units[id] : null;
  const name = unit ? labelOf(unit.name) : '';
  return name || String(id || '');
}

/* Журнал ядра пишет id способности; на экран идёт её имя. Нет имени в данных —
   остаётся id: пустая дыра в журнале хуже технического ключа. */
export function abilityOf(id) {
  return textOfKey(ABILITY_DEFS[id]) || String(id || '');
}

/* Ключ эффекта статуса в словаре: имя статуса в combat.json — тот же ключ. */
function statusOf(units, id, value) {
  const def = STATUS_DEFS[id];
  const key = def && typeof def.name === 'string' && def.name ? def.name : `t.combat.status.${id}`;
  /* имя без ключа («метка» прямо в данных) берётся как есть */
  const bare = key.indexOf('t.') === 0 ? '' : key;
  const name = t(key) || bare || String(id || '');
  return Number.isFinite(value) ? `${name} +${value}` : name;
}

/* ОД на экране — с одним знаком после запятой: цена хода дробная (метры ×
   rules.apPerMeter), и «4.3» честнее округлённого «5». */
export function apNumber(value) {
  const n = Number.isFinite(value) ? value : 0;
  return (Math.round(n * 10) / 10).toFixed(1);
}

/* Подпись слота: у атаки своим оружием в vars — имя оружия (ключ словаря) и
   дальность; сама подпись — ключ словаря «Атака · {name} ({n} м)». */
export function slotLabel(slot) {
  if (!slot) return '';
  if (slot.vars && typeof slot.vars === 'object') {
    return t(slot.label, { name: labelOf(slot.vars.name), n: slot.vars.n }) || labelOf(slot.label);
  }
  return labelOf(slot.label);
}

/* ── разбивка DC ──────────────────────────────────────────────────────────
   Ядро пишет слагаемые сложности отдельной строкой
   «dc: hitBase 12 armor 1 cover 5 flank 0 -> 18». На экран идёт не голое
   число, а из чего оно сложилось: «против 18 (12 база + 5 укрытие + 1 броня)». */
const RE_DC_LINE = /^dc: hitBase (-?\d+) armor (-?\d+) cover (-?\d+) flank (-?\d+) -> (-?\d+)$/;
const DC_PARTS = [
  ['combat.dc_base', 'base'],
  ['combat.dc_cover', 'cover'],
  ['combat.dc_armor', 'armor'],
  ['combat.dc_flank', 'flank']
];

/** Разобрать строку DC ядра в слагаемые; null — строка не того формата. */
export function dcPartsOf(raw) {
  const m = RE_DC_LINE.exec(String(raw || ''));
  if (!m) return null;
  return {
    base: Number(m[1]),
    armor: Number(m[2]),
    cover: Number(m[3]),
    flank: Number(m[4]),
    dc: Number(m[5])
  };
}

/** Сложность словами: число и его слагаемые; без разбивки — голое число. */
export function dcText(number, parts) {
  const dc = Number(number) || 0;
  if (!parts) return String(dc);
  const plus = [];
  const minus = [];
  for (const [key, field] of DC_PARTS) {
    const n = Number(parts[field]) || 0;
    if (!n) continue;
    if (n > 0) plus.push(t(key, { n }));
    else minus.push(t(key, { n: -n }));
  }
  if (!plus.length && !minus.length) return String(dc);
  let list = plus.join(' + ');
  if (minus.length) list += (list ? ' − ' : '− ') + minus.join(' − ');
  return t('combat.log_dc', { dc: String(dc), parts: list }) || String(dc);
}

/* ── строки ядра → русский ─────────────────────────────────────────────────
   Ядро пишет технические токены (docs/COMBAT.md, шапка core.js): «d20=14
   acc=+4 dc=13 hit». Одна атака — это пачка строк подряд (бросок, точность,
   сложность, итог, урон, HP), поэтому переводчик идёт по списку с состоянием
   и склеивает пачку в одну фразу:
   «Ноа атакует Дрона: 14 + 4 = 18 против 13 — попадание, 7 урона (2d6=5 + 2, броня −0)».
   Строки, у которых нет смысла для игрока (слагаемые точности), поглощаются
   фразой и на экран не попадают; урон уходит в скобку разбивки, а не в
   отдельную строку. */
const RE_ATTACK = [
  ['d20', /^d20=(\d+)( fumble)?( crit)?$/],
  ['acc', /^acc: .*-> (-?\d+)$/],
  ['dc', /^dc: .*-> (-?\d+)$/],
  ['total', /^total=(-?\d+) (crit-hit|hit|miss|fumble-miss)$/],
  /* урон с разбивкой: кости, выпавшее значение, плоский бонус и броня.
     «dmg: dice 1d8=6, flat 2, dr 0 -> 8» либо без костей:
     «dmg: flat 2, dr 1 -> 1». Строка показывается не голым числом:
     «8 урона (1d8=6 + 2, броня −0)». */
  ['dmg', /^dmg: (?:dice (\S+)=(\d+), )?flat (-?\d+), dr (-?\d+) -> (-?\d+)$/],
  /* крит: множитель и итог. Идёт в ту же разбивку: «…, крит ×2» */
  ['crit', /^crit x([\d.]+) -> (-?\d+)$/]
];
const RE = {
  initiative: /^initiative (.+)$/,
  /* ОД в журнале дробные: «ap 4.3» — число читается с точкой, а не только целое */
  turn: /^([\w.:-]+): turn round (\d+) ap (-?[\d.]+)$/,
  statusEnd: /^([\w.:-]+): status ([\w.:-]+) ends$/,
  downedLeft: /^([\w.:-]+): downed, (\d+) turns left$/,
  downed: /^([\w.:-]+): downed (\d+) turns$/,
  stillDowned: /^([\w.:-]+): still downed, (\d+) turns left$/,
  dead: /^([\w.:-]+): dead$/,
  endTurn: /^([\w.:-]+): end turn$/,
  move: /^([\w.:-]+): move ([\d.]+) m, ap (-?[\d.]+)$/,
  hp: /^([\w.:-]+): hp (-?\d+) -> (-?\d+)$/,
  hpPercent: /^([\w.:-]+): hp (\d+) \((\d+)% of (\d+)\)$/,
  status: /^([\w.:-]+): status ([\w.:-]+)(?: \+(\d+))?$/,
  ability: /^([\w.:-]+): ability ([\w.:-]+) -> ([\w.:-]+) \(ap (-?[\d.]+) -> (-?[\d.]+)\)$/,
  area: /^area ([\w.:-]+): dmg (\d+)$/,
  heal: /^([\w.:-]+): heal (\d+) hp (-?\d+) -> (-?\d+)$/,
  healSkipped: /^([\w.:-]+): heal skipped/,
  dash: /^([\w.:-]+): dash ([\d.]+) m$/,
  dashSkipped: /^([\w.:-]+): dash skipped/,
  revive: /^([\w.:-]+): revive ([\w.:-]+) \(ap (-?[\d.]+)\)$/
};
/* строки, которые нужны были расчёту, но игроку ничего не говорят */
const RE_DROP = [
  /^acc: /, /^dc: /, /^dmg: /, /^crit x/, /^ap: /
];

const RESULT_KEY = {
  hit: 'combat.log_result_hit',
  'crit-hit': 'combat.log_result_crit',
  miss: 'combat.log_result_miss',
  'fumble-miss': 'combat.log_result_fumble'
};

function matchAttack(raw) {
  for (const [kind, re] of RE_ATTACK) {
    const m = re.exec(raw);
    if (m) return [kind, m];
  }
  return null;
}

/* Разбивка урона словами: «1d8=6 + 2, броня −0» и «крит ×2» при крите.
   Слагаемые ядро пишет строкой «dmg: dice 1d8=6, flat 2, dr 0 -> 8»; здесь
   они собираются в человеческую скобку, сами строки — из словаря. Пусто —
   строки урона не было (урон взялся из разницы HP, например). */
function damageDetailText(detail) {
  if (!detail || typeof detail !== 'object') return '';
  const flat = Number(detail.flat) || 0;
  const parts = [];
  /* кости и плоский бонус — одно слагаемое: «1d8=6 + 2» (знак — из словаря) */
  if (detail.dice) {
    parts.push(t(flat < 0 ? 'combat.log_damage_dice_penalty' : 'combat.log_damage_dice_bonus',
      { dice: detail.dice, rolled: detail.rolled, n: Math.abs(flat) }));
  } else {
    parts.push(t(flat < 0 ? 'combat.log_damage_penalty' : 'combat.log_damage_bonus', { n: Math.abs(flat) }));
  }
  parts.push(t('combat.log_damage_dr', { n: Number(detail.dr) || 0 }));
  if (detail.crit) parts.push(t('combat.log_damage_crit', { n: detail.crit }));
  const list = parts.filter((part) => typeof part === 'string' && part !== '').join(', ');
  if (!list) return '';
  return t('combat.log_damage_detail', { parts: list }) || '';
}

function attackSentence(attack, units, killed) {
  if (!attack) return '';
  const attacker = nameOf(units, attack.attacker);
  const target = nameOf(units, attack.target);
  const result = t(RESULT_KEY[attack.result] || RESULT_KEY.hit) || attack.result;
  const miss = attack.result === 'miss' || attack.result === 'fumble-miss';
  /* модификатор входит в сумму со знаком: 14 + 4 либо 14 − 2 */
  const mod = Number(attack.mod) || 0;
  const sum = mod < 0 ? `${attack.roll} − ${-mod}` : `${attack.roll} + ${mod}`;
  const base = {
    attacker,
    target,
    sum,
    total: attack.total,
    /* DC не голым числом: «18 (12 база + 5 укрытие + 1 броня)» */
    dc: dcText(attack.dc, attack.dcParts),
    result,
    damage: attack.damage,
    /* урон с разбивкой: кости, бонус, броня, крит — «8 урона (1d8=6 + 2, броня −0)» */
    detail: damageDetailText(attack.damageDetail)
  };
  if (miss) return t('combat.log_attack_miss', base) || '';
  return t(killed ? 'combat.log_attack_kill' : 'combat.log_attack', base) || '';
}

/**
 * Перевести журнал боя с технических токенов ядра на русский.
 * @param {Array<{round:number,text:string}>} entries battle.log()
 * @param {Object<string,{name:string}>} units карта id → юнит боя
 * @returns {Array<{round:number,text:string}>} строки для экрана
 */
export function translateLog(entries, units) {
  const out = [];
  const list = Array.isArray(entries) ? entries : [];
  let actor = null;
  let attack = null;

  /* пачка атаки закрывается строкой HP, гибелью цели или концом пачки */
  const flush = (round, killed) => {
    const text = attackSentence(attack, units, killed);
    if (text) out.push({ round, text });
    attack = null;
  };

  for (let i = 0; i < list.length; i++) {
    const entry = list[i] || {};
    const raw = String(entry.text !== undefined ? entry.text : '');
    const round = Number.isFinite(entry.round) ? entry.round : 0;
    if (raw === '') continue;

    /* ── пачка атаки ── */
    const hit = matchAttack(raw);
    if (hit) {
      const [kind, m] = hit;
      if (kind === 'd20') {
        if (attack) flush(round, false);
        attack = {
          attacker: actor, target: null, roll: Number(m[1]),
          fumble: !!m[2], crit: !!m[3], mod: 0, dc: 0, dcParts: null,
          total: 0, result: 'hit', damage: 0, damageDetail: null
        };
        continue;
      }
      if (!attack) continue;   /* слагаемое без броска — показывать нечего */
      if (kind === 'acc') attack.mod = Number(m[1]);
      else if (kind === 'dc') { attack.dc = Number(m[1]); attack.dcParts = dcPartsOf(raw); }
      else if (kind === 'total') { attack.total = Number(m[1]); attack.result = m[2]; }
      else if (kind === 'dmg') {
        attack.damage = Number(m[5]);
        attack.damageDetail = {
          dice: m[1] || null,
          rolled: m[1] ? Number(m[2]) : 0,
          flat: Number(m[3]),
          dr: Number(m[4]),
          crit: 0
        };
      } else if (kind === 'crit') {
        attack.damage = Number(m[2]);
        if (attack.damageDetail) attack.damageDetail.crit = Number(m[1]);
      }
      continue;
    }

    /* «ap: a -> b» — последняя строка пачки атаки: у промаха строки HP нет,
       и без этого фраза о промахе ждала бы следующего броска */
    if (RE_DROP.some((re) => re.test(raw))) {
      if (attack && /^ap: /.test(raw)) flush(round, false);
      continue;
    }

    /* HP цели закрывает пачку атаки: урон берётся из разницы HP, а гибель
       следующей строкой вклеивается в ту же фразу */
    const hp = RE.hp.exec(raw);
    if (hp) {
      const id = hp[1];
      const from = Number(hp[2]);
      const to = Number(hp[3]);
      if (attack && attack.target === null) {
        attack.target = id;
        attack.damage = Math.max(0, from - to);
        const next = list[i + 1] && String(list[i + 1].text || '');
        const kill = RE.dead.exec(next || '');
        const killed = to <= 0 && kill && kill[1] === id;
        flush(round, !!killed);
        if (killed) i += 1;
        continue;
      }
      out.push({ round, text: t('combat.log_hp', { name: nameOf(units, id), from, to }) || '' });
      continue;
    }

    let m = RE.hpPercent.exec(raw);
    if (m) {
      out.push({
        round,
        text: t('combat.log_hp_revived', {
          name: nameOf(units, m[1]), to: Number(m[2]), percent: Number(m[3]), max: Number(m[4])
        }) || ''
      });
      continue;
    }

    m = RE.initiative.exec(raw);
    if (m) {
      const order = m[1].split(' > ').map((id) => nameOf(units, id.trim())).join(' > ');
      out.push({ round, text: t('combat.log_initiative', { order }) || '' });
      continue;
    }

    m = RE.turn.exec(raw);
    if (m) {
      actor = m[1];
      out.push({
        round,
        text: t('combat.log_turn', { name: nameOf(units, m[1]), round: Number(m[2]), ap: Number(m[3]) }) || ''
      });
      continue;
    }

    m = RE.statusEnd.exec(raw);
    if (m) {
      out.push({ round, text: t('combat.log_status_end', { name: nameOf(units, m[1]), status: statusOf(units, m[2]) }) || '' });
      continue;
    }

    m = RE.downedLeft.exec(raw) || RE.stillDowned.exec(raw) || RE.downed.exec(raw);
    if (m) {
      out.push({ round, text: t('combat.log_downed', { name: nameOf(units, m[1]), n: Number(m[2]) }) || '' });
      continue;
    }

    m = RE.dead.exec(raw);
    if (m) {
      out.push({ round, text: t('combat.log_dead', { name: nameOf(units, m[1]) }) || '' });
      continue;
    }

    m = RE.endTurn.exec(raw);
    if (m) {
      out.push({ round, text: t('combat.log_end_turn', { name: nameOf(units, m[1]) }) || '' });
      continue;
    }

    m = RE.move.exec(raw);
    if (m) {
      actor = m[1];
      out.push({ round, text: t('combat.log_move', { name: nameOf(units, m[1]), m: m[2], ap: Number(m[3]) }) || '' });
      continue;
    }

    m = RE.status.exec(raw);
    if (m) {
      out.push({
        round,
        text: t('combat.log_status', {
          name: nameOf(units, m[1]),
          status: statusOf(units, m[2], m[3] === undefined ? null : Number(m[3]))
        }) || ''
      });
      continue;
    }

    m = RE.ability.exec(raw);
    if (m) {
      actor = m[1];
      out.push({
        round,
        text: t('combat.log_ability', {
          name: nameOf(units, m[1]),
          ability: abilityOf(m[2]),
          target: nameOf(units, m[3])
        }) || ''
      });
      continue;
    }

    m = RE.area.exec(raw);
    if (m) {
      out.push({ round, text: t('combat.log_area', { name: nameOf(units, m[1]), damage: Number(m[2]) }) || '' });
      continue;
    }

    m = RE.heal.exec(raw);
    if (m) {
      out.push({
        round,
        text: t('combat.log_heal', { name: nameOf(units, m[1]), n: Number(m[2]), to: Number(m[4]) }) || ''
      });
      continue;
    }

    m = RE.healSkipped.exec(raw);
    if (m) {
      out.push({ round, text: t('combat.log_heal_skipped', { name: nameOf(units, m[1]) }) || '' });
      continue;
    }

    m = RE.dash.exec(raw);
    if (m) {
      out.push({ round, text: t('combat.log_dash', { name: nameOf(units, m[1]), m: m[2] }) || '' });
      continue;
    }
    if (RE.dashSkipped.test(raw)) continue;

    m = RE.revive.exec(raw);
    if (m) {
      out.push({ round, text: t('combat.log_revive', { name: nameOf(units, m[1]), target: nameOf(units, m[2]) }) || '' });
      continue;
    }

    /* строка, которой переводчик не знает: показываем как есть — пустая
       дыра в журнале хуже технической строки */
    out.push({ round, text: t('combat.log_raw', { text: raw }) || raw });
  }

  if (attack) flush(list.length > 0 ? list[list.length - 1].round : 0, false);
  return out;
}

/* ── доступность слота ──────────────────────────────────────────────────────
   Одно правило на кнопку панели: доступна или причина, почему нет. Причину
   видно во всплывающей подсказке, сама кнопка серая (CSS). */
export function slotReason(slot, state) {
  if (!slot || slot.kind === 'empty') return null;
  const view = state || {};
  if (slot.noWeapon) return { key: 'combat.reason_no_weapon', vars: {} };
  if (view.busy) return { key: 'combat.reason_busy', vars: {} };
  if (!view.canAct) return { key: 'combat.reason_not_turn', vars: {} };
  /* подъём павшего требует аптечку: её количество приходит в модели экрана
     (view.medkits), а не считается здесь — склад у отряда один, в движке */
  if (slot.needsMedkit && !(Number(view.medkits) > 0)) return { key: 'combat.reason_no_medkit', vars: {} };
  if (Number(slot.cooldown) > 0) return { key: 'combat.reason_cooldown', vars: { n: Number(slot.cooldown) } };
  if (slot.oncePerBattle && slot.usedOnce) return { key: 'combat.reason_once', vars: {} };
  if (slot.requiresStill && view.movedThisTurn) return { key: 'combat.reason_moved', vars: {} };
  if (Number(slot.ap) > Number(view.apLeft)) return { key: 'combat.reason_no_ap', vars: { n: Number(slot.ap) } };
  return null;
}

/* ── модель прогноза ────────────────────────────────────────────────────────
   Данные считает ядро (battle.forecast), здесь только подписи и формат. */
/* Метры и дальность в строке причины — одним знаком: 7.3 честнее 7 */
function metricOf(value) {
  const n = Number(value);
  return String(Math.round((Number.isFinite(n) ? n : 0) * 10) / 10);
}
/* допуск на сложение координат: цель ровно на границе дальности в дальности,
   а не «чуть за» из-за плавающей запятой */
const REACH_EPS = 1e-6;

/* Причина, почему удар не пройдёт, — одна строка над прогнозом. Ядро даёт
   cover (полное укрытие) и dc; движок — расстояние до цели, дальность
   выбранного оружия и цену действия; здесь только выбор ключа словаря.
   Порядок: дальность → видимость → ОД: ближайшее к игроку действие сверху. */
export function forecastReason(data) {
  if (!data || data.ok === false) return null;
  const distance = Number(data.dist);
  const range = Number(data.range);
  if (Number.isFinite(distance) && Number.isFinite(range) && distance > range + REACH_EPS) {
    return { key: 'combat.forecast_out_of_range', vars: { n: metricOf(distance), m: metricOf(range) } };
  }
  if (data.cover === 'full') return { key: 'combat.forecast_no_los', vars: {} };
  const cost = Number(data.apCost);
  const left = Number(data.apLeft);
  if (Number.isFinite(cost) && Number.isFinite(left) && left < cost) {
    return { key: 'combat.forecast_no_ap', vars: {} };
  }
  return null;
}

export function forecastView(data) {
  if (!data || data.ok === false) {
    const reason = data && data.error === 'no-weapon' ? 'combat.forecast_no_weapon' : 'combat.forecast_empty';
    return { empty: true, text: t(reason) || '' };
  }
  const cover = data.flanked ? 'combat.cover_flank' : 'combat.cover_' + (data.cover || 'none');
  return {
    empty: false,
    name: labelOf(data.name),
    hp: data.hp,
    maxHp: data.maxHp,
    hit: Math.round(Number(data.hitChance) || 0),
    damage: t('combat.damage_range', {
      min: Math.round(Number(data.damageMin) || 0),
      max: Math.round(Number(data.damageMax) || 0),
      avg: Math.round(Number(data.damageAvg) || 0)
    }) || '',
    cover: t(cover) || '',
    reason: forecastReason(data)
  };
}

/* ── очередь ходов: подписи наведения и карточки ───────────────────────────
   Данные строит движок (battleQueueView / battleQueueHover / battleQueueInfo),
   здесь только перевод ключей и формат. */
/* Укрытие одной строкой: фланг важнее укрытия, как в прогнозе */
export function coverText(cover, flanked) {
  if (flanked) return t('combat.cover_flank') || '';
  if (!cover) return '';
  return t('combat.cover_' + cover) || '';
}

/* Состояние юнита (лежит/мёртв) — ключ словаря из движка */
function stateText(data) {
  return data && data.state ? (t(data.state) || '') : '';
}

/* Краткая инфа наведения на юнита в очереди: имя, HP числом, состояние,
   укрытие/фланг. null — данных нет, подсказку не показывать. */
export function queueTipView(data) {
  if (!data || typeof data !== 'object') return null;
  const hp = Number.isFinite(Number(data.hp)) ? Math.max(0, Math.round(Number(data.hp))) : 0;
  const maxHp = Number.isFinite(Number(data.maxHp)) ? Math.max(0, Math.round(Number(data.maxHp))) : 0;
  return {
    name: labelOf(data.name) || String(data.id || ''),
    hp,
    maxHp,
    state: stateText(data),
    cover: coverText(data.cover, data.flanked)
  };
}

/* Карточка своего юнита (ПКМ по очереди): имя, HP, состояние, укрытие/фланг */
export function unitCardView(data) {
  if (!data || typeof data !== 'object') return { empty: true, kind: 'unit' };
  const hp = Number.isFinite(Number(data.hp)) ? Math.max(0, Math.round(Number(data.hp))) : 0;
  const maxHp = Number.isFinite(Number(data.maxHp)) ? Math.max(0, Math.round(Number(data.maxHp))) : 0;
  return {
    empty: false,
    kind: 'unit',
    name: labelOf(data.name) || String(data.id || ''),
    hp,
    maxHp,
    state: stateText(data),
    cover: coverText(data.cover, data.flanked),
    side: data.side === 'party' ? 'party' : 'enemy'
  };
}

/* ── экран ────────────────────────────────────────────────────────────────── */
export function mountCombat(host, ctx = {}) {
  const root = el('div', 'b2d');
  root.id = 'combat2d';
  root.hidden = true;

  /* очередь ходов */
  const top = el('div', 'b2d-top');
  const roundBadge = el('div', 'b2d-round');
  top.appendChild(roundBadge);
  const queue = el('div', 'b2d-queue');
  top.appendChild(queue);
  root.appendChild(top);

  /* журнал боя */
  const logBox = el('div', 'b2d-log');
  logBox.appendChild(el('div', 'b2d-log__head', t('combat.log_title') || ''));
  const logList = el('div', 'b2d-log__list');
  logBox.appendChild(logList);
  root.appendChild(logBox);

  /* прогноз по наведению */
  const forecast = el('div', 'b2d-forecast');
  forecast.hidden = true;
  root.appendChild(forecast);

  /* цена хода под курсором: «ход = 4.3 ОД» */
  const cellTip = el('div', 'b2d-celltip');
  cellTip.hidden = true;
  root.appendChild(cellTip);

  /* краткая подсказка очереди ходов (наведение на юнита) */
  const qtip = el('div', 'b2d-qtip');
  qtip.hidden = true;
  root.appendChild(qtip);

  /* подсказка слота способности (наведение на кнопку панели) */
  const slotTip = el('div', 'b2d-qtip b2d-qtip--slot');
  slotTip.hidden = true;
  root.appendChild(slotTip);

  /* слой полосок и чисел HP над юнитами: мышь не ловит, лежит под числами
     урона (z-index в combat.css) */
  const hpLayer = el('div', 'b2d-hpnums');
  root.appendChild(hpLayer);

  /* слой всплывающих чисел урона над юнитами: мышь не ловит */
  const dmgLayer = el('div', 'b2d-dmg');
  root.appendChild(dmgLayer);

  /* панель способностей */
  const bar = el('div', 'b2d-bar');
  const slots = el('div', 'b2d-slots');
  bar.appendChild(slots);
  const side = el('div', 'b2d-side');
  const pips = el('div', 'b2d-pips');
  side.appendChild(pips);
  const endBtn = el('button', 'b2d-end');
  endBtn.type = 'button';
  endBtn.appendChild(el('span', 'b2d-end__t', t('combat.end_turn') || ''));
  endBtn.appendChild(el('span', 'b2d-end__k', 'Space'));
  endBtn.addEventListener('click', () => ctx.onEndTurn?.());
  side.appendChild(endBtn);
  bar.appendChild(side);
  root.appendChild(bar);

  /* подсказка внизу */
  const hint = el('div', 'b2d-hint', t('combat.hint') || '');
  root.appendChild(hint);

  /* легенда цветов клеток боя: короткая строка под подсказкой, текст —
     combat.legend из assets/data/lang/ru.json */
  const legend = el('div', 'b2d-legend', t('combat.legend') || '');
  root.appendChild(legend);

  /* итог боя */
  const result = el('div', 'b2d-result');
  result.hidden = true;
  const resCard = el('div', 'b2d-result__card');
  const resTitle = el('div', 'b2d-result__title');
  const resBody = el('div', 'b2d-result__body');
  const resFoot = el('div', 'b2d-result__foot');
  const resMain = el('button', 'btn btn--primary');
  resMain.type = 'button';
  const resAlt = el('button', 'btn');
  resAlt.type = 'button';
  resFoot.appendChild(resMain);
  resFoot.appendChild(resAlt);
  resCard.appendChild(resTitle);
  resCard.appendChild(resBody);
  resCard.appendChild(resFoot);
  result.appendChild(resCard);
  root.appendChild(result);

  host.appendChild(root);

  let open = false;
  let view = null;
  let logSig = '';
  let resultKind = null;
  /* очередь: юнит под курсором и точка курсора для краткой подсказки */
  let queueHoverId = null;
  let queueHoverX = 0;
  let queueHoverY = 0;
  /* юнит, чья полная карточка открыта ПКМ: пока курсор на нём, подсказку
     поверх карточки не лепим; перешли на другого — карточка гаснет */
  let queueCardId = null;
  /* слот под курсором для подсказки способности: индекс в view.slots */
  let slotHoverIdx = -1;
  /* полоски HP: id юнита → { root, num, fill, cls, text, width } — DOM-узлы
     переиспользуются между кадрами (setUnitHp), а не пересоздаются */
  const hpNodes = new Map();

  /* ── очередь ходов ── */
  function renderQueue() {
    const list = view && Array.isArray(view.queue) ? view.queue : [];
    queue.innerHTML = list.map((u) => {
      const cls = 'b2d-q' + (u.side === 'party' ? ' is-hero' : ' is-enemy')
        + (u.current ? ' is-current' : '') + (u.dead || u.downed ? ' is-down' : '');
      const hp = Number.isFinite(u.maxHp) && u.maxHp > 0
        ? Math.max(0, Math.min(1, (Number(u.hp) || 0) / u.maxHp)) : 0;
      return '<div class="' + cls + '" data-id="' + esc(u.id || '') + '">'
        + '<span class="b2d-q__face">' + esc(u.initial || '·') + '</span>'
        + '<span class="b2d-q__hp"><i style="width:' + Math.round(hp * 100) + '%"></i></span>'
        + '</div>';
    }).join('');
    const title = view && view.busy ? t('combat.turn_enemy') : t('combat.turn_of');
    roundBadge.innerHTML = '<span class="b2d-round__r">' + esc(t('combat.round', { n: view ? view.round : 1 }) || '')
      + '</span><span class="b2d-round__t">' + esc(title || '') + '</span>'
      + (view && view.currentName ? '<span class="b2d-round__n">' + esc(view.currentName) + '</span>' : '');
    /* перерисовка не гасит подсказку: если курсор всё ещё на юните, данные
       обновляются (HP, состояние) */
    renderQueueTip();
  }

  /* ── очередь: клик, наведение, карточка ──────────────────────────────────
     Клик — то же действие, что клик по юниту на поле (решает движок);
     наведение — краткая подсказка; ПКМ — полная карточка тем же setForecast,
     что и прогноз по врагу на поле. */
  function queueNodeOf(ev) {
    const node = ev.target && ev.target.closest ? ev.target.closest('.b2d-q') : null;
    return node && queue.contains(node) ? node : null;
  }

  function hideQueueTip() {
    const was = queueHoverId;
    queueHoverId = null;
    qtip.hidden = true;
    /* ушли с портрета — снять подсветку юнита (как при наведении на модель) */
    if (was) ctx.onQueueHover?.(null);
  }

  /* краткая подсказка наведения: данные строит движок (onQueueHover) */
  function renderQueueTip() {
    if (!open || !queueHoverId) { qtip.hidden = true; return; }
    const info = ctx.onQueueHover ? ctx.onQueueHover(queueHoverId) : null;
    const infoView = queueTipView(info);
    if (!infoView) { qtip.hidden = true; return; }
    qtip.innerHTML = '<div class="b2d-qt__name">' + esc(infoView.name) + '</div>'
      + '<div class="b2d-qt__hp"><span>' + esc(t('combat.forecast_hp') || '') + '</span><b>'
      + esc(String(infoView.hp)) + ' / ' + esc(String(infoView.maxHp)) + '</b></div>'
      + (infoView.state ? '<div class="b2d-qt__state">' + esc(infoView.state) + '</div>' : '')
      + (infoView.cover ? '<div class="b2d-qt__row"><span>'
        + esc(t('combat.forecast_cover') || '') + '</span><b>' + esc(infoView.cover) + '</b></div>' : '');
    qtip.hidden = false;
    const w = qtip.offsetWidth || 150;
    const h = qtip.offsetHeight || 54;
    qtip.style.left = Math.max(TIP_GAP, Math.min(queueHoverX + TIP_GAP, window.innerWidth - w - TIP_GAP)) + 'px';
    qtip.style.top = Math.max(TIP_GAP, Math.min(queueHoverY + TIP_GAP, window.innerHeight - h - TIP_GAP)) + 'px';
  }

  queue.addEventListener('mousemove', (ev) => {
    const node = queueNodeOf(ev);
    if (!node) { hideQueueTip(); return; }
    const id = node.getAttribute('data-id') || null;
    if (queueCardId && queueCardId !== id) { queueCardId = null; setForecast(null); }
    if (queueCardId) { queueHoverId = null; qtip.hidden = true; return; }
    queueHoverId = id;
    queueHoverX = ev.clientX;
    queueHoverY = ev.clientY;
    renderQueueTip();
  });
  queue.addEventListener('mouseleave', hideQueueTip);
  queue.addEventListener('click', (ev) => {
    const node = queueNodeOf(ev);
    if (!node) return;
    hideQueueTip();
    ctx.onQueueClick?.(node.getAttribute('data-id') || '');
  });
  queue.addEventListener('contextmenu', (ev) => {
    const node = queueNodeOf(ev);
    if (!node) return;
    ev.preventDefault();
    hideQueueTip();
    const id = node.getAttribute('data-id') || '';
    const data = ctx.onQueueInfo ? ctx.onQueueInfo(id) : null;
    if (!data) return;
    queueCardId = id;
    setForecast(Object.assign({ x: ev.clientX, y: ev.clientY }, data));
  });

  /* ── панель способностей ── */
  /* состояние, из которого slotReason решает, доступна ли кнопка */
  function slotStateNow() {
    return { busy: !!(view && view.busy), canAct: !!(view && view.canAct), apLeft: view ? view.apLeft : 0, movedThisTurn: !!(view && view.movedThisTurn), medkits: view ? view.medkits : 0 };
  }

  function renderSlots() {
    const list = view && Array.isArray(view.slots) ? view.slots : [];
    const state = slotStateNow();
    slots.innerHTML = '';
    for (let i = 0; i < SLOT_COUNT; i += 1) {
      const slot = list[i] || { kind: 'empty' };
      const cell = el('div', 'b2d-slot' + (slot.kind === 'empty' ? ' is-empty' : ''));
      cell.appendChild(el('span', 'b2d-slot__key', String(i + HOTKEY_FIRST)));
      if (slot.kind !== 'empty') {
        const reason = slotReason(slot, state);
        const b = el('button', 'b2d-slot__btn' + (slot.selected ? ' is-selected' : '') + (reason ? ' is-off' : ''));
        b.type = 'button';
        b.setAttribute('aria-disabled', reason ? 'true' : 'false');
        /* индекс слота: по нему подсказка наведения находит его в view.slots */
        b.setAttribute('data-slot', String(i));
        b.appendChild(el('span', 'b2d-slot__name', slotLabel(slot) || slot.id || ''));
        const ap = el('span', 'b2d-slot__ap');
        ap.appendChild(el('b', null, String(slot.ap ?? 0)));
        ap.appendChild(el('span', null, t('combat.ap') || ''));
        b.appendChild(ap);
        if (Number(slot.cooldown) > 0) {
          b.appendChild(el('span', 'b2d-slot__cd', String(slot.cooldown)));
        }
        if (!reason) b.addEventListener('click', () => ctx.onSlot?.(i));
        cell.appendChild(b);
      }
      slots.appendChild(cell);
    }
    /* очки действия: число с одним знаком и кружки по apMax — кружок за
       целое ОД, дробный остаток виден числом («4.3») */
    const total = Math.max(0, Number(view ? view.apMax : 0) || 0);
    const left = Math.max(0, Number(view ? view.apLeft : 0) || 0);
    let html = '';
    const circles = Math.round(total);
    const filled = Math.floor(left + 1e-9);
    for (let i = 0; i < circles; i += 1) html += '<i class="' + (i < filled ? 'on' : '') + '"></i>';
    pips.innerHTML = html + '<span class="b2d-pips__num">' + esc(apNumber(left)) + '</span>';
    pips.title = t('combat.ap_left', { n: apNumber(left), m: apNumber(total) }) || '';
    endBtn.disabled = !(view && view.canAct) || !!(view && view.busy);
    /* перерисовка не гасит подсказку: если курсор на кнопке, её содержимое
       обновляется вместе с панелью */
    renderSlotTip();
  }

  /* ── подсказка способности при наведении ──────────────────────────────────
     Рядом со слотом: имя, цена ОД, перезарядка (если >0), причина
     недоступности и краткое описание. Данные — из объекта слота движка,
     здесь только подписи из словаря и раскладка. */
  function hideSlotTip() {
    slotHoverIdx = -1;
    slotTip.hidden = true;
  }

  function renderSlotTip() {
    if (!open || slotHoverIdx < 0) { slotTip.hidden = true; return; }
    const list = view && Array.isArray(view.slots) ? view.slots : [];
    const slot = list[slotHoverIdx];
    const btn = slots.querySelector('[data-slot="' + slotHoverIdx + '"]');
    if (!slot || slot.kind === 'empty' || !btn) { slotTip.hidden = true; return; }
    const name = labelOf(slot.name) || slotLabel(slot) || String(slot.id || '');
    const reason = slotReason(slot, slotStateNow());
    const desc = labelOf(slot.desc) || labelOf(slot.hint) || '';
    const cooldown = Number(slot.cooldown) > 0 ? Number(slot.cooldown) : 0;
    slotTip.innerHTML = '<div class="b2d-qt__name">' + esc(name) + '</div>'
      + '<div class="b2d-qt__row"><span>' + esc(t('combat.ap') || '') + '</span><b>'
      + esc(metricOf(slot.ap)) + '</b></div>'
      + (cooldown ? '<div class="b2d-st__cd">' + esc(t('combat.reason_cooldown', { n: cooldown }) || '') + '</div>' : '')
      + (reason ? '<div class="b2d-qt__state">' + esc(t(reason.key, reason.vars) || '') + '</div>' : '')
      + (desc ? '<div class="b2d-st__desc">' + esc(desc) + '</div>' : '');
    slotTip.hidden = false;
    /* над слотом, по центру кнопки; у краёв экрана — с отступом TIP_GAP */
    const r = btn.getBoundingClientRect();
    const w = slotTip.offsetWidth || 180;
    const h = slotTip.offsetHeight || 60;
    const left = Math.max(TIP_GAP, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - TIP_GAP));
    const top = Math.max(TIP_GAP, r.top - h - TIP_GAP);
    slotTip.style.left = left + 'px';
    slotTip.style.top = top + 'px';
  }

  /* наведение на кнопку панели: кнопки перерисовываются, поэтому слушаем
     контейнер и находим слот по data-slot */
  slots.addEventListener('mouseover', (ev) => {
    const btn = ev.target && ev.target.closest ? ev.target.closest('.b2d-slot__btn') : null;
    if (!btn || !slots.contains(btn)) return;
    const idx = Number(btn.getAttribute('data-slot'));
    if (!Number.isFinite(idx)) return;
    slotHoverIdx = idx;
    renderSlotTip();
  });
  slots.addEventListener('mouseleave', hideSlotTip);
  /* выбор способности (клик по слоту) и недоступная кнопка подсказку гасят */
  slots.addEventListener('click', hideSlotTip);

  function renderHint() {
    const text = (view && view.hint) || t('combat.hint') || '';
    if (hint.textContent !== text) hint.textContent = text;
  }

  function render() {
    if (!view) return;
    /* мирный вид (вне боя): очереди и раунда нет — только слоты, ОД и подсказка */
    if (!view.idle) renderQueue();
    renderSlots();
    renderHint();
  }

  /* ── журнал ── */
  function setLog(entries, units) {
    const rows = translateLog(entries, units || {});
    const sig = rows.length + ':' + (rows.length ? rows[rows.length - 1].text : '');
    if (sig === logSig) return;
    logSig = sig;
    logList.innerHTML = rows.length
      ? rows.map((row) => '<div class="b2d-row"><span class="b2d-row__r">' + esc(row.round)
        + '</span><span class="b2d-row__t">' + esc(row.text) + '</span></div>').join('')
      : '<div class="b2d-row b2d-row--empty"><span class="b2d-row__t">'
        + esc(t('combat.log_empty') || '') + '</span></div>';
    logList.scrollTop = logList.scrollHeight;
  }

  /* ── прогноз ── */
  function setForecast(data) {
    if (!open) return;
    if (!data) { forecast.hidden = true; queueCardId = null; return; }
    /* прогноз с поля (без kind) — не карточка очереди */
    if (!data.kind) queueCardId = null;
    const state = stateText(data);
    if (data.kind === 'unit') {
      /* карточка своего юнита (ПКМ по очереди): имя, HP, состояние, укрытие */
      const u = unitCardView(data);
      if (u.empty) {
        forecast.hidden = true;
        return;
      }
      forecast.className = 'b2d-forecast is-unit' + (u.side === 'party' ? ' is-party' : ' is-enemy');
      forecast.innerHTML = '<div class="b2d-fc__name">' + esc(u.name) + '</div>'
        + (u.state ? '<div class="b2d-fc__state">' + esc(u.state) + '</div>' : '')
        + '<div class="b2d-fc__hp"><span>' + esc(t('combat.forecast_hp') || '') + '</span><b>'
        + esc(String(u.hp)) + ' / ' + esc(String(u.maxHp)) + '</b></div>'
        + (u.cover ? '<div class="b2d-fc__row"><span>' + esc(t('combat.forecast_cover') || '')
          + '</span><b>' + esc(u.cover) + '</b></div>' : '');
    } else {
      const f = forecastView(data);
      if (f.empty) {
        forecast.hidden = true;
        return;
      }
      forecast.className = 'b2d-forecast';
      forecast.innerHTML = '<div class="b2d-fc__name">' + esc(f.name) + '</div>'
        + (state ? '<div class="b2d-fc__state">' + esc(state) + '</div>' : '')
        + (f.reason ? '<div class="b2d-fc__reason">' + esc(t(f.reason.key, f.reason.vars) || '') + '</div>' : '')
        + '<div class="b2d-fc__hp"><span>' + esc(t('combat.forecast_hp') || '') + '</span><b>'
        + esc(String(f.hp)) + ' / ' + esc(String(f.maxHp)) + '</b></div>'
        + '<div class="b2d-fc__row"><span>' + esc(t('combat.forecast_hit') || '') + '</span><b>' + esc(String(f.hit)) + '%</b></div>'
        + '<div class="b2d-fc__row"><span>' + esc(t('combat.forecast_damage') || '') + '</span><b>' + esc(f.damage) + '</b></div>'
        + '<div class="b2d-fc__row"><span>' + esc(t('combat.forecast_cover') || '') + '</span><b>' + esc(f.cover) + '</b></div>';
    }
    forecast.hidden = false;
    const w = forecast.offsetWidth || 220;
    const h = forecast.offsetHeight || 140;
    const x = Number.isFinite(data.x) ? data.x : 0;
    const y = Number.isFinite(data.y) ? data.y : 0;
    forecast.style.left = Math.max(TIP_GAP, Math.min(x + TIP_GAP, window.innerWidth - w - TIP_GAP)) + 'px';
    forecast.style.top = Math.max(TIP_GAP, Math.min(y + TIP_GAP, window.innerHeight - h - TIP_GAP)) + 'px';
  }

  /* ── цена хода под курсором ───────────────────────────────────────────────
     Данные считает ядро (battle.moveCost / цена способности), здесь только
     подпись: «ход = 4.3 ОД». Ключ строки тоже приходит из движка — у рывка
     своя («рывок = …»), у шага своя. */
  function setCellTip(data) {
    if (!open) return;
    if (!data || !Number.isFinite(data.cost)) { cellTip.hidden = true; return; }
    const text = t(data.key || 'combat.cell_move', { n: apNumber(data.cost) }) || '';
    if (text === '') { cellTip.hidden = true; return; }
    cellTip.textContent = text;
    cellTip.hidden = false;
    const w = cellTip.offsetWidth || 120;
    const h = cellTip.offsetHeight || 26;
    const x = Number.isFinite(data.x) ? data.x : 0;
    const y = Number.isFinite(data.y) ? data.y : 0;
    cellTip.style.left = Math.max(TIP_GAP, Math.min(x + TIP_GAP, window.innerWidth - w - TIP_GAP)) + 'px';
    cellTip.style.top = Math.max(TIP_GAP, Math.min(y + TIP_GAP, window.innerHeight - h - TIP_GAP)) + 'px';
  }

  /* ── полоски HP и числа над юнитами ───────────────────────────────────────
     Экранные px приносит движок (проекция точки над узлом, updateBattleBars);
     здесь только DOM: рамка с градиентной заливкой и число «hp / maxHp».
     Узел на юнита один и тот же между кадрами — меняются только transform,
     ширина заливки, текст и классы, и только когда значение изменилось.
     Мёртвых в списке нет; id, которых в списке не осталось, снимаются с
     экрана. Свои — бирюзовые (is-hero), враги — красные (is-enemy), павший —
     серый (is-down) и мигает (is-dim — фаза мигания посчитана движком по dt). */
  function hpNodeOf(id) {
    let node = hpNodes.get(id);
    if (node) return node;
    const box = el('div', 'b2d-hpu');
    box.setAttribute('data-id', id);
    const num = el('div', 'b2d-hpu__n', '');
    const bar = el('div', 'b2d-hpu__bar');
    const fill = el('i');
    bar.appendChild(fill);
    box.appendChild(num);
    box.appendChild(bar);
    node = { root: box, num, fill, cls: '', text: '', width: -1 };
    hpNodes.set(id, node);
    hpLayer.appendChild(box);
    return node;
  }

  function clearHp() {
    hpNodes.clear();
    hpLayer.textContent = '';
  }

  /**
   * Полоски HP и числа над юнитами: список строит движок (updateBattleBars).
   * @param {Array<{id:string,x:number,y:number,hp:number,maxHp:number,side:string,downed:boolean,dead:boolean,dim:boolean}>} list
   */
  function setUnitHp(list) {
    if (!open) { clearHp(); return; }
    const rows = Array.isArray(list) ? list : [];
    const seen = new Set();
    for (const row of rows) {
      if (!row || row.dead) continue;
      const id = String(row.id ?? '');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const node = hpNodeOf(id);
      const hp = Math.max(0, Math.round(Number(row.hp) || 0));
      const maxHp = Math.max(0, Math.round(Number(row.maxHp) || 0));
      /* павший (downed): hp уже 0, но полоска видна целиком и серая — как
         раньше, только без жёлтого порога; заливка тогда полная */
      const pct = row.downed ? 100 : (maxHp > 0 ? Math.max(0, Math.min(100, (hp / maxHp) * 100)) : 0);
      const text = hp + ' / ' + maxHp;
      if (node.text !== text) { node.text = text; node.num.textContent = text; }
      const width = Math.round(pct * 10) / 10;
      if (node.width !== width) { node.width = width; node.fill.style.width = width + '%'; }
      const cls = 'b2d-hpu ' + (row.side === 'party' ? 'is-hero' : 'is-enemy')
        + (row.downed ? ' is-down' : '') + (row.dim ? ' is-dim' : '');
      if (node.cls !== cls) { node.cls = cls; node.root.className = cls; }
      const x = Number.isFinite(row.x) ? row.x : 0;
      const y = Number.isFinite(row.y) ? row.y : 0;
      /* позиция — transform, а не left/top: смещение в px без пересборки
         раскладки на каждый кадр; якорь — середина нижнего края (низ — точка
         над головой юнита, выше — полоска и число) */
      node.root.style.transform = 'translate(' + x + 'px,' + y + 'px) translate(-50%,-100%)';
    }
    for (const [id, node] of hpNodes) {
      if (seen.has(id)) continue;
      node.root.remove();
      hpNodes.delete(id);
    }
  }

  /* ── всплывающие числа урона ──────────────────────────────────────────────
     Экранные px приносит движок (проекция точки над юнитом), здесь только
     показ: целое «-N», сторона — CSS-классом (враг красный, свой бирюзовый),
     подъём и затухание — CSS-анимация. Элемент удаляется по animationend. */
  function hitNumber(data) {
    if (!open || !data) return;
    const amount = Math.round(Number(data.amount) || 0);
    if (!(amount > 0)) return;
    const node = el('div', 'b2d-dmg__n ' + (data.kind === 'hero' ? 'is-hero' : 'is-enemy'), '-' + amount);
    node.style.left = (Number.isFinite(data.x) ? data.x : 0) + 'px';
    node.style.top = (Number.isFinite(data.y) ? data.y : 0) + 'px';
    node.addEventListener('animationend', () => node.remove(), { once: true });
    dmgLayer.appendChild(node);
  }

  /* ── итог боя ── */
  function showResult(kind, data) {
    resultKind = kind;
    const win = kind === 'victory';
    result.classList.toggle('is-win', win);
    result.classList.toggle('is-lose', !win);
    resTitle.textContent = t(win ? 'combat.victory_title' : 'combat.defeat_title') || '';
    const info = data || {};
    if (win) {
      const loot = Array.isArray(info.loot) && info.loot.length
        ? info.loot.map((row) => '<div class="b2d-loot">' + esc(t('combat.loot_row', { name: row.name, n: row.count }) || '') + '</div>').join('')
        : '<div class="b2d-loot b2d-loot--none">' + esc(t('combat.victory_no_loot') || '') + '</div>';
      resBody.innerHTML = '<div class="b2d-result__sec">' + esc(t('combat.victory_loot') || '') + '</div>'
        + loot
        + '<div class="b2d-result__sec">' + esc(t('combat.victory_xp', { n: info.xp || 0 }) || '') + '</div>'
        + '<div class="b2d-result__sec">' + esc(t('combat.victory_credits', { n: info.credits || 0 }) || '') + '</div>';
      resMain.textContent = t('combat.continue') || '';
      resMain.hidden = false;
      resMain.disabled = false;
      resMain.onclick = () => ctx.onResultContinue?.();
      resAlt.hidden = true;
      resAlt.onclick = null;
    } else {
      resBody.innerHTML = '<p class="b2d-result__text">' + esc(t('combat.defeat_body') || '') + '</p>';
      resMain.textContent = t('combat.load_save') || '';
      resMain.hidden = false;
      resMain.disabled = !info.canLoad;
      resMain.onclick = () => ctx.onResultLoad?.();
      /* «Начать заново» есть всегда: это новый забег, сохранение для него не
         нужно, поэтому кнопка не гаснет вместе с «Загрузить сохранение» */
      resAlt.textContent = t('combat.restart') || '';
      resAlt.hidden = false;
      resAlt.disabled = false;
      resAlt.onclick = () => ctx.onResultRestart?.();
      if (!info.canLoad) resBody.innerHTML += '<p class="b2d-result__text b2d-result__text--dim">'
        + esc(t('combat.no_save') || '') + '</p>';
    }
    result.hidden = false;
  }

  function hideResult() {
    result.hidden = true;
    resultKind = null;
  }

  /* Вид панели: бой (очередь, журнал, ОД, конец хода) или мирный вид вне боя
     (только слоты, ОД и подсказка — класс is-idle гасит остальное в CSS).
     Тело combat-on получает только бой: этот класс гасит подсказку мира и
     тач-кнопки, а мирный вид панели их не забирает. combat-idle — для CSS
     подсказки мира: она поднимается над панелью. */
  function syncMode() {
    const idle = !!(view && view.idle);
    root.classList.toggle('is-idle', idle);
    document.body.classList.toggle('combat-on', open && !idle);
    document.body.classList.toggle('combat-idle', open && idle);
  }

  function show(state) {
    view = state || {};
    open = true;
    root.hidden = false;
    syncMode();
    render();
  }

  function close() {
    open = false;
    view = null;
    logSig = '';
    root.hidden = true;
    root.classList.remove('is-idle');
    forecast.hidden = true;
    forecast.className = 'b2d-forecast';
    cellTip.hidden = true;
    queueCardId = null;
    /* недоигравшие числа урона и полоски HP не остаются поверх следующего боя */
    dmgLayer.textContent = '';
    clearHp();
    hideQueueTip();
    hideSlotTip();
    hideResult();
    document.body.classList.remove('combat-on');
    document.body.classList.remove('combat-idle');
  }

  return {
    root,
    show,
    close,
    isOpen: () => open,
    /* идёт ли бой: мирный вид панели (is-idle) мир не запирает — по этому
       признаку UI.isBlocked отличает бой от панели вне боя */
    isBattle: () => open && !(view && view.idle),
    get resultShown() { return resultKind; },
    setView(state) { view = state || {}; if (open) { syncMode(); render(); } },
    setLog,
    setForecast,
    setCellTip,
    setUnitHp,
    hitNumber,
    showResult,
    hideResult,
    render
  };
}

export default mountCombat;
