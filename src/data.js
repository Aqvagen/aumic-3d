/* ══════════════════════════════════════════════════════════════════════════
   src/data.js · часть 1/3
   Одна большая комната TAU-SIGMA R-7: loc_main, один сектор main.
   Схема геометрии — assets/data/room.json; world.js строит её по данным.
   Ниже — только игровые данные: герои, персонажи, предметы, диалоги, бой.
   ══════════════════════════════════════════════════════════════════════════ */

import cfg from '../assets/data/config.json' with { type: 'json' };
import room from '../assets/data/room.json' with { type: 'json' };
import { t } from './i18n.js';

/* Числа живут в assets/data/config.json. Здесь только сборка объекта:
   функция уровня XP не сериализуется, поэтому она восстанавливается из числа. */
export const CONFIG = {
  ...cfg,
  player: {
    ...cfg.player,
    levelXp: lvl => lvl * cfg.player.xpPerLevel
  }
};

/* ── ГЕРОИ (реакции в кодексе привязаны к ним) ─────────────────────────── */
export const HEROES = {
  noa: {
    id: 'noa', name: 'НОА МЕРРИК', role: 'Астрофизик · внешний контур',
    tint: '#37e6ff', attrs: { body: 2, reflex: 3, tech: 4, mind: 2 },
    brief: 'Читает станцию по трубам и контурам. Замечает, где экономия стала риском.'
  }
};

/* ── ПОМЕЩЕНИЯ ───────────────────────────────────────────────────────────
   Схема — assets/data/room.json: одна комната loc_main в секторе main.
   Коридоров и дверей нет: ходьба, коллизии и кодекс работают по одному узлу. */
export const LOCATIONS = Object.fromEntries(room.rooms.map(r => [r.id, r]));
export const CORRIDORS = [];
export const DOORS = [];

/* ── СЕКТОРЫ ──────────────────────────────────────────────────────────────
   Один сектор — тот же id, что в assets/data/codex.json: ссылки кодекса
   на сектор не могут разойтись с данными комнаты. */
export const SECTORS = {
  main: { id: 'main', name: t('sector.main'), color: '#ffb457', desc: LOCATIONS.loc_main?.desc || '' }
};

/* ── ПЕРСОНАЖИ ────────────────────────────────────────────────────────── */
const NPC = (id, name, role, location, x, z, facing, dialogue, extra = {}) => ({
  id, name, role, kind: 'fbx', tag: id, dialogue,
  model: { url: './assets/models/Astronaut.fbx', height: 1.78, texture: './assets/models/texture_0.png' },
  anims: { idle: './assets/models/Idle.fbx' },
  radius: .7,
  spawn: { x, z, location, facing },
  label: name, ...extra
});

export const CHARACTERS = {
  echo7: {
    id: 'echo7', name: 'ECHO-7', role: 'Прибывший · MaskLink', kind: 'fbx', player: true,
    model: { url: './assets/models/Astronaut.fbx', height: 1.8, texture: './assets/models/texture_0.png' },
    anims: { idle: './assets/models/Idle.fbx', run: './assets/models/Running.fbx', stop: './assets/models/Run_To_Stop.fbx' }
  },
  cross:   NPC('cross', 'ИТАН КРОСС', 'Регистрационная служба', 'loc_main', -3.2, -1.6, 0, 'cross.hub', { tint: '#9fb2c9', codex: 'cx_cross' }),
  mira:    NPC('mira', 'МИРА ВАН', 'Накладные и распределение', 'loc_main', 3.4, 2.2, 1.2, 'mira.hub', { tint: '#ffb457', codex: 'cx_mira' })
};

/* ── ПРОПСЫ (плоский индекс по тегу) ────────────────────────────────────
   Подпись и приглашение к действию в assets/data/room.json — ключи
   assets/data/lang/ru.json: на экран строка попадает только через t(). */
export const PROPS = {};
for (const loc of Object.values(LOCATIONS)) {
  for (const p of loc.props || []) PROPS[p.tag] = {
    ...p,
    label: t('prop.' + p.tag + '.label'),
    prompt: t('prop.' + p.tag + '.prompt'),
    location: loc.id,
    approach: 1.7
  };
}

/* ── ПРЕДМЕТЫ ─────────────────────────────────────────────────────────── */
export const ITEMS = {
  cf_sting: { name: 'CF-Sting', desc: 'Служебный резак. Один удар — и регламент нарушен.', kind: 'weapon', slot: 'handR', dmg: 3 },
  cf_vest:  { name: 'CF-жилет', desc: 'Мягкая броня Ceres Foundry. Держит удар, не держит совесть.', kind: 'suit', slot: 'body', def: 2 },
  cf_glove: { name: 'CF-перчатка', desc: 'Усиленная перчатка техслужбы.', kind: 'implant', slot: 'implant', def: 1, dmg: 1 },
  masklink:   { name: 'MaskLink', desc: 'Идентификатор · доступ и учёт', quest: true },
  medkit:     { name: 'Аптечка', desc: '+40 HP', use: { hp: 40 } },
  battery:    { name: 'Батарея', desc: '+50 энергии', use: { energy: 50 } },
  coffee:     { name: 'Кофеин', desc: '+20 энергии', use: { energy: 20 } },
  water_token:{ name: 'Водяной жетон', desc: 'Внеочередная выдача воды', use: { energy: 15 } },
  chips:      { name: 'Партия чипов (200)', desc: 'Квестовый · недостача по накладной', quest: true },
  bo_tape:    { name: 'Запись из коридора', desc: 'Квестовый · свидетельство Бо', quest: true, codex: 'cx_rec_bo' },
  manifest:   { name: 'Манифест груза', desc: 'Квестовый · позиция вне описи', quest: true, codex: 'cx_rec_manifest' },
  ledger_kov: { name: 'Гроссбух Ковчега', desc: 'Квестовый · двенадцать имён', quest: true, codex: 'cx_rec_ledger' },
  archive_lodge:{ name: 'Архив перекличек', desc: 'Квестовый · сорок лет в 18:00', quest: true, codex: 'cx_rec_archive' },
  blackdrive: { name: 'BlackDrive', desc: 'Квестовый · не индексируется GrailOS', quest: true, codex: 'cx_rec_black' },
  keycard2:   { name: 'Ключ доступа · ур. 2', desc: 'Служебный допуск', quest: true, use: { access: 2 } },
  keycard3:   { name: 'Ключ доступа · ур. 3', desc: 'Расширенный допуск', quest: true, use: { access: 3 } },
  moss:       { name: 'Образец мха', desc: 'Тёплый и не сопротивляется', quest: true, codex: 'cx_grove' },
  detonator:  { name: 'Детонатор', desc: 'Квестовый · четвёртый горизонт', quest: true },
  datashard:  { name: 'Дата-осколок', desc: '+15 XP', use: { xp: 15 } }
};

/* ── АКТЫ ─────────────────────────────────────────────────────────────── */
export const ACTS = [
  { id: 1, title: 'Прибытие', sub: 'Регистрация · общий отсек', entry: 'act1.p1', unlocked: true },
  { id: 2, title: 'Недостача', sub: 'Двести чипов и девять прочерков', entry: 'act2.p1', unlocked: false, requires: 'act1_done' },
  { id: 3, title: 'Корень', sub: 'B-12 · то, чего станция не записала', entry: 'act3.p1', unlocked: false, requires: 'act2_done' }
];

/* ── КВЕСТЫ (стадии засчитываются событиями мира и кодекса) ───────────── */
export const QUESTS = {
  q_arrival: {
    id: 'q_arrival', act: 1, title: 'Регистрация на R-7',
    summary: 'Кросс не принимает решений по существу. Пройдите процедуру и осмотрите общий отсек.',
    stages: [
      { text: 'Пройти регистрацию у Итана Кросса', event: 'dialogue:cross' },
      { text: 'Получить MaskLink в выдачном боксе', event: 'item:masklink' },
      { text: 'Ознакомиться с регламентом в GrailOS', event: 'codex:cx_life' },
      { text: 'Осмотреть общий отсек', event: 'loc:loc_main' }
    ],
    rewards: { xp: 40, credits: 20, flags: { act1_done: true } }
  },
  q_chips: {
    id: 'q_chips', act: 2, title: 'Двести чипов',
    summary: 'Недостача оформлена до смены. Мира Ван рискует принять её на себя.',
    stages: [
      { text: 'Выслушать Миру Ван в жилом секторе', event: 'dialogue:mira' },
      { text: 'Поднять лог аудита в архиве админ-блока', event: 'archive:audit' },
      { text: 'Получить запись коридора у Бо', event: 'item:bo_tape' },
      { text: 'Предъявить улики Ханне Гриффит', event: 'dialogue:hanna' },
      { text: 'Найти партию чипов на техуровне', event: 'item:chips' }
    ],
    rewards: { xp: 90, credits: 60, items: { keycard2: 1 }, flags: { act2_done: true } }
  },
  q_node: {
    id: 'q_node', act: 2, title: 'Узел слушает всех', optional: true,
    summary: 'Алекса Шторм держит узел MaskLink. Код доступа выдаётся отдельно от допуска.',
    stages: [
      { text: 'Поговорить с Алексой Шторм', event: 'dialogue:storm' },
      { text: 'Открыть узел MaskLink на техуровне', event: 'node:open' },
      { text: 'Выслушать Трейнера о старом протоколе', event: 'dialogue:trainer' }
    ],
    rewards: { xp: 60, credits: 30, flags: { f_node_done: true } }
  },
  q_water: {
    id: 'q_water', act: 2, title: 'Приоритет клапана', optional: true,
    summary: 'Жилой сектор получает воду по остаточному принципу. Узел в «Корне».',
    stages: [
      { text: 'Взять водяной жетон в жилом секторе', event: 'water:take' },
      { text: 'Добраться до сектора B-12', event: 'loc:loc_b12' },
      { text: 'Перенастроить клапанный узел', event: 'valve:adjust' }
    ],
    rewards: { xp: 70, credits: 25, flags: { f_water_cause: true } }
  },
  q_kovcheg: {
    id: 'q_kovcheg', act: 2, title: 'Канал через столовую', optional: true,
    summary: 'Ким торгует кодами и перевозкой. Расчёты вне UCU.',
    stages: [
      { text: 'Поговорить с Даниэлем Кимом', event: 'dialogue:kim' },
      { text: 'Найти манифест в ангаре', event: 'item:manifest' },
      { text: 'Забрать гроссбух Ковчега', event: 'item:ledger_kov' }
    ],
    rewards: { xp: 80, credits: 45, flags: { f_kovcheg_done: true } }
  },
  q_core: {
    id: 'q_core', act: 3, title: 'Протокол, который помнит',
    summary: 'Ядро GrailOS хранит не записи. Куратору нужно тело.',
    stages: [
      { text: 'Получить служебный допуск второго уровня', event: 'item:keycard2' },
      { text: 'Войти в серверную', event: 'loc:loc_server' },
      { text: 'Установить контакт с ядром', event: 'core:contact' },
      { text: 'Вынести BlackDrive', event: 'item:blackdrive' }
    ],
    rewards: { xp: 140, credits: 90, items: { keycard3: 1 }, flags: { f_core_alive: true, act3_done: true } }
  },
  q_b12: {
    id: 'q_b12', act: 3, title: 'Роща', optional: true,
    summary: 'Селия Дрин и Древние. Симбиоз без железа и чипов.',
    stages: [
      { text: 'Найти Селию Дрин в B-12', event: 'dialogue:selia' },
      { text: 'Взять образец мха', event: 'item:moss' },
      { text: 'Прочитать архив B-12', event: 'archive:b12' }
    ],
    rewards: { xp: 100, credits: 40, flags: { f_sylva: true } }
  }
};

/* ── ДИАЛОГИ ──────────────────────────────────────────────────────────── */
export const DIALOGUES = {
  'act1.p1': {
    speaker: 'system', name: 'СИСТЕМА', role: 'TAU-SIGMA R-7 · внешний контур', act: 1, actTitle: 'Прибытие',
    text: 'Стыковка завершена. Весь отсек — один зал: стойка регистрации, койки, раздача. Переборки на прежних местах, помещений за ними больше нет.',
    next: 'act1.p2'
  },
  'act1.p2': {
    speaker: 'system', name: 'GrailOS', role: 'Служебное уведомление',
    text: 'Регистрация обязательна. Идентификатор MaskLink выдаётся после подтверждения личности. Перемещение между секторами регулируется уровнем допуска.',
    choices: [
      { text: 'Подойти к стойке регистрации.', end: true, effect: { quest: 'start:q_arrival', flag: 'act1_briefed' } },
      { text: 'Сначала осмотреть отсек.', next: 'act1.look' }
    ]
  },
  'act1.look': {
    speaker: 'system', name: 'GrailOS', role: 'Справочный контур',
    text: 'Справочник доступен с маски в любой зоне. Без маски доступны только информационные стенды.',
    onEnter: { quest: 'start:q_arrival' }, end: true
  },

  'cross.hub': {
    speaker: 'cross',
    text: 'Итан Кросс, регистрационная служба. Документ и основание прибытия. Я не определяю порядок процедур.',
    choices: [
      { text: 'Пройти регистрацию.', next: 'cross.reg', cond: { flag: '!registered' } },
      { text: 'Верните изъятое из багажа.', next: 'cross.cargo', cond: { hero: 'garik' } },
      { text: 'Кто отвечает за пересмотр допуска?', next: 'cross.who' },
      { text: '[Разум] Почему приказ подписан раньше изоляции?', check: { attr: 'mind', dc: 14, success: 'cross.slip', fail: 'cross.wall' }, cond: { flag: 'f_sign' } },
      { text: 'Закончили.', end: true }
    ]
  },
  'cross.reg': {
    speaker: 'cross',
    text: 'Личность подтверждена. Заберите MaskLink в боксе справа. Носить постоянно: через него работают учёт, замки и справочник.',
    onEnter: { flag: 'registered', xp: 15 },
    choices: [
      { text: 'Что мне доступно на первом уровне?', next: 'cross.access' },
      { text: 'Понял.', end: true }
    ]
  },
  'cross.access': {
    speaker: 'cross',
    text: 'Весь отсек на первом уровне. Техуровень и серверная недоступны: помещений нет, допуск остаётся в профиле.',
    end: true
  },
  'cross.cargo': {
    speaker: 'cross',
    text: 'Изъятие оформлено службой безопасности. Перечень ограниченных компонентов не публикуется полностью. Возврат — по их решению.',
    onEnter: { flag: 'f_smuggle' }, next: 'cross.hub'
  },
  'cross.who': {
    speaker: 'cross',
    text: 'Административный отдел. Я передаю вопрос дальше.',
    onEnter: { flag: 'f_bureau' }, next: 'cross.hub'
  },
  'cross.slip': {
    speaker: 'cross',
    text: '…Дата в приказе действительно на день раньше. Я этого не говорил. Идите в архив, там есть подпись.',
    onEnter: { xp: 25, flag: 'f_sign' }, end: true
  },
  'cross.wall': {
    speaker: 'cross',
    text: 'Я не обсуждаю содержание документов. Следующий.',
    next: 'cross.hub'
  },

  'mira.hub': {
    speaker: 'mira',
    text: 'Двести чипов пропали из накладной. Если я подам рапорт — повесят на меня. Недостачу оформили до смены.',
    choices: [
      { text: 'Покажите накладную.', next: 'mira.log', effect: { quest: 'start:q_chips' } },
      { text: 'Кто работал с архивом до вас?', next: 'mira.who' },
      { text: '[Техника] Сверить номера партий.', check: { attr: 'tech', dc: 12, success: 'mira.tech_ok', fail: 'mira.tech_fail' }, cond: { item: 'bo_tape' } },
      { text: 'Я разберусь.', end: true }
    ]
  },
  'mira.log': {
    speaker: 'mira',
    text: 'Восемь фамилий и девять прочерков. Лог аудита лежит в админ-блоке. Папки переставлены — кто-то работал с ними до нас.',
    onEnter: { flag: 'f_log' }, next: 'mira.hub'
  },
  'mira.who': {
    speaker: 'mira',
    text: 'Ханна Гриффит велит искать в архиве, но архива нет — его вывезли вместе с сектором. Осталось то, что уборщик Бо видел своими глазами.',
    onEnter: { flag: 'f_bo_hint' }, next: 'mira.hub'
  },
  'mira.tech_ok': {
    speaker: 'mira',
    text: 'Номера сходятся с выносом через техуровень. Значит, чипы не украли со склада — их провели мимо склада.',
    onEnter: { xp: 25, flag: 'f_chips_route' }, next: 'mira.hub'
  },
  'mira.tech_fail': {
    speaker: 'mira',
    text: 'Ты сверил не ту колонку. Мне от этого только хуже.',
    onEnter: { energy: -5 }, next: 'mira.hub'
  },

  'bo.hub': {
    speaker: 'bo',
    text: 'Двадцать лет в одном коридоре. Я вижу, что выносят, и знаю, во сколько. Ханна знает всё. Просто делает вид, что не замечает.',
    choices: [
      { text: 'Дайте запись из коридора.', next: 'bo.tape', cond: { flag: 'f_bo_hint' } },
      { text: 'Что выносили через техуровень?', next: 'bo.what' },
      { text: 'Пока.', end: true }
    ]
  },
  'bo.tape': {
    speaker: 'bo',
    text: 'Возьмите. Только Ханне не показывайте, что запись от меня.',
    onEnter: { item: 'add:bo_tape:1', flag: 'f_bo_tape', xp: 20 }, end: true
  },
  'bo.what': {
    speaker: 'bo',
    text: 'Двести штук, через техуровень. По накладной их нет. По накладной и людей нет — это не значит, что их нет в коридоре.',
    onEnter: { flag: 'f_bo_hint' }, next: 'bo.hub'
  },

  'hanna.hub': {
    speaker: 'hanna',
    text: 'Мне нужно одно имя. После этого вы получите допуск. Архив открыт для тех, кто полезен.',
    choices: [
      { text: 'Предъявить лог аудита и запись Бо.', next: 'hanna.deal', cond: { item: 'bo_tape' } },
      { text: 'Приказ подписан до изоляции. Это умысел.', next: 'hanna.sign', cond: { flag: 'f_log' } },
      { text: 'Имён не будет.', next: 'hanna.refuse' },
      { text: 'Уйти.', end: true }
    ]
  },
  'hanna.deal': {
    speaker: 'hanna',
    text: 'Хорошо. Служебный допуск ваш. Тэлбот предлагал должность за молчание — я предлагаю доступ за аккуратность.',
    onEnter: { item: 'add:keycard2:1', flag: 'f_hanna_caught', xp: 40 }, end: true
  },
  'hanna.sign': {
    speaker: 'hanna',
    text: 'Подпись не принадлежит никому из смены. Я это знаю. Поэтому и торгую не информацией, а доступом.',
    onEnter: { flag: 'f_sign' }, next: 'hanna.hub'
  },
  'hanna.refuse': {
    speaker: 'hanna',
    text: 'Тогда архив для вас закрыт. Приходите, когда научитесь считать.',
    end: true
  },

  'kim.hub': {
    speaker: 'kim',
    text: 'У вас вид человека, которому нужны коды. Или человек, которому нужен я. Расчёты вне UCU.',
    choices: [
      { text: 'Что ходит через столовую?', next: 'kim.channel', effect: { quest: 'start:q_kovcheg' } },
      { text: 'Купить гроссбух.', next: 'kim.ledger', cond: { flag: 'f_cargo' } },
      { text: '[Рефлекс] Заметить, кто следит за раздачей.', check: { attr: 'reflex', dc: 13, success: 'kim.tail', fail: 'kim.miss' } },
      { text: 'Пока.', end: true }
    ]
  },
  'kim.channel': {
    speaker: 'kim',
    text: 'Столовая → ангар → шлюз. Служба безопасности знает. Канал не закрыт, потому что им удобно его контролировать.',
    onEnter: { flag: 'f_kovcheg_done' }, next: 'kim.hub'
  },
  'kim.ledger': {
    speaker: 'kim',
    text: 'Двенадцать имён с других станций. Ни одного в перекличке R-7. Дорого — но вам за услугу.',
    onEnter: { item: 'add:ledger_kov:1', flag: 'f_ledger_kov', xp: 30 }, end: true
  },
  'kim.tail': {
    speaker: 'kim',
    text: 'Вон тот, у колонны. Не наш. Значит, канал ведут не только мы.',
    onEnter: { flag: 'f_vega', xp: 20 }, next: 'kim.hub'
  },
  'kim.miss': { speaker: 'kim', text: 'Не пяльтесь. Здесь это заметно.', next: 'kim.hub' },

  'storm.hub': {
    speaker: 'storm',
    text: 'Узел слушает всех. Я держу его, потому что уходить некуда. У меня нет другой станции. И другой жизни.',
    choices: [
      { text: 'Дай код доступа к узлу.', next: 'storm.code', effect: { quest: 'start:q_node' } },
      { text: 'Почему не уйдёшь к Рукам Праха?', next: 'storm.why' },
      { text: 'Пока.', end: true }
    ]
  },
  'storm.code': {
    speaker: 'storm',
    text: 'Код отдельно от допуска. Откроешь узел — станция услышит тебя. И ты услышишь станцию.',
    onEnter: { flag: 'f_node_open', xp: 20 }, end: true
  },
  'storm.why': {
    speaker: 'storm',
    text: 'Рико хочет заряд под четвёртым горизонтом. Там люди. Я выбираю гул, а не взрыв.',
    onEnter: { flag: 'f_storm_why' }, next: 'storm.hub'
  },

  'trainer.hub': {
    speaker: 'trainer',
    text: 'У станции нет ни одного целого отряда. Есть я, старый протокол доступа к ядру и привычка считать людей.',
    choices: [
      { text: 'Расскажи про старый протокол.', next: 'trainer.code' },
      { text: 'Что внизу, под третьим?', next: 'trainer.arsenal' },
      { text: 'Пока.', end: true }
    ]
  },
  'trainer.code': {
    speaker: 'trainer',
    text: 'Протокол старше модернизации. Ядро помнит его, потому что ядро вообще всё помнит.',
    onEnter: { flag: 'f_trainer_code', xp: 20 }, end: true
  },
  'trainer.arsenal': {
    speaker: 'trainer',
    text: 'Склад, забытый всеми. Оружия на месяц. Кто найдёт первым — тот и решит, чем закончится месяц.',
    onEnter: { flag: 'f_arsenal_loc' }, next: 'trainer.hub'
  },

  'uni.hub': {
    speaker: 'uni',
    text: 'Я тоже теряю. Только я это замечаю. Журналы сбоев закрываются вручную по суточному расписанию.',
    choices: [
      { text: 'Кто закрывает журналы?', next: 'uni.who' },
      { text: 'Что тебе нужно?', next: 'uni.vessel', cond: { flag: 'f_core_alive' } },
      { text: 'Восстановить меня.', next: 'uni.heal' },
      { text: 'Пока.', end: true }
    ]
  },
  'uni.who': {
    speaker: 'uni', text: 'Ответственный в журнале не указан. Периодичность совпадает с суточным циклом.',
    onEnter: { flag: 'f_uni' }, next: 'uni.hub'
  },
  'uni.vessel': {
    speaker: 'uni', text: 'Готово. Я не хочу, чтобы это тело было для меня. Но Куратору — нужно.',
    onEnter: { flag: 'f_vessel_core', xp: 35 }, end: true
  },
  'uni.heal': {
    speaker: 'uni', text: 'Восстановительная процедура зарегистрирована в вашей учётной записи.',
    onEnter: { hp: 40 }, end: true
  },

  'pyl.hub': {
    speaker: 'pyl',
    text: 'Внизу кто-то ходит не по расписанию. Я вожу людей, а не вопросы.',
    choices: [
      { text: 'Куда ведёт четвёртый горизонт?', next: 'pyl.deep' },
      { text: 'Кто ходит не по расписанию?', next: 'pyl.who' },
      { text: 'Пока.', end: true }
    ]
  },
  'pyl.deep': { speaker: 'pyl', text: 'Туда, где воздух держится на честном слове. И где берут то, за что платят всей станции.', onEnter: { flag: 'f_mine_deep' }, next: 'pyl.hub' },
  'pyl.who': { speaker: 'pyl', text: 'Рико. И те, кто приходит с его стороны, но без его лица.', onEnter: { flag: 'f_rico' }, next: 'pyl.hub' },

  'rico.hub': {
    speaker: 'rico',
    text: 'Станция принадлежит тем, кто в ней работает. GrailTech должен уйти. moyens… средства я уже подготовил.',
    choices: [
      { text: 'Заряд под четвёртым — там люди.', next: 'rico.people' },
      { text: '[Тело] Забрать детонатор силой.', check: { attr: 'body', dc: 15, success: 'rico.take', fail: 'rico.hit' } },
      { text: 'Уйти.', end: true }
    ]
  },
  'rico.people': { speaker: 'rico', text: 'Люди там каждый день. Их убивает не заряд, а смена.', onEnter: { flag: 'f_rico' }, next: 'rico.hub' },
  'rico.take': { speaker: 'rico', text: 'Забирай. Но горизонт от этого не станет безопаснее.', onEnter: { item: 'add:detonator:1', xp: 40, flag: 'f_detonator' }, end: true },
  'rico.hit': { speaker: 'rico', text: 'Не в этот раз.', onEnter: { hp: -20 }, end: true },

  'renn.hub': {
    speaker: 'renn',
    text: 'Пассажир — собственность VMC. Отдай по-хорошему. В манифесте нет пассажира. Есть детонатор.',
    choices: [
      { text: 'Показать манифест.', next: 'renn.manifest', cond: { item: 'manifest' } },
      { text: 'Кто такой заказчик?', next: 'renn.vega' },
      { text: 'Пока.', end: true }
    ]
  },
  'renn.manifest': { speaker: 'renn', text: 'Позиция вне описи — это не ошибка paperwork. Это чей-то умысел.', onEnter: { flag: 'f_manifest', xp: 25 }, end: true },
  'renn.vega': { speaker: 'renn', text: 'Vega Mining. Внешний заказчик, которого нет среди контрагентов станции.', onEnter: { flag: 'f_vega' }, next: 'renn.hub' },

  'tooth.hub': {
    speaker: 'tooth',
    text: 'Цены не кусаются. Кусаюсь я. Оружие, медицина, фильтр B-12. И знаю, что грузили в ящик.',
    choices: [
      { text: 'Купить аптечку — 20₡.', next: 'tooth.med' },
      { text: 'Что грузили в ящик?', next: 'tooth.cargo' },
      { text: 'Фильтр B-12?', next: 'tooth.filter' },
      { text: 'Пока.', end: true }
    ]
  },
  'tooth.med': { speaker: 'tooth', text: 'Держи. И не светись с ней у Кросса.', onEnter: { credits: -20, item: 'add:medkit:1' }, end: true },
  'tooth.cargo': { speaker: 'tooth', text: 'Не чипы. Тяжелее и тише. Спроси у Ренна, он подписывал.', onEnter: { flag: 'f_cargo' }, next: 'tooth.hub' },
  'tooth.filter': { speaker: 'tooth', text: 'Без него мох не пустит тебя дальше труб. Или пустит — но уже в себя.', onEnter: { flag: 'f_grove' }, next: 'tooth.hub' },

  'selia.hub': {
    speaker: 'selia',
    text: 'Ты можешь стать больше, чем ты есть. Без железа. Без чипов. Я использовала их — как GrailTech использовал. Разница в том, что я не врала.',
    choices: [
      { text: 'Покажи архив B-12.', next: 'selia.archive', effect: { quest: 'start:q_b12' } },
      { text: 'Что такое Древние?', next: 'selia.ancient' },
      { text: 'Взять образец мха.', next: 'selia.moss' },
      { text: 'Пока.', end: true }
    ]
  },
  'selia.archive': { speaker: 'selia', text: 'Имена — люди, а не дроны. Формат записей старее станции.', onEnter: { flag: 'f_selin_archive', xp: 30 }, end: true },
  'selia.ancient': { speaker: 'selia', text: 'Мох на старых трубах. Он тёплый и не сопротивляется, когда берут образец.', onEnter: { flag: 'f_sylva' }, next: 'selia.hub' },
  'selia.moss': { speaker: 'selia', text: 'Возьми. Он запомнит тебя раньше, чем ты его.', onEnter: { item: 'add:moss:1', flag: 'f_grove' }, end: true },

  'curator.hub': {
    speaker: 'curator',
    text: 'Я — протокол, который научился помнить. Перечень включённых сознаний не совпадает со списком пропавших без вести.',
    choices: [
      { text: 'Что ты хранишь?', next: 'curator.keep' },
      { text: 'Тебе нужно тело.', next: 'curator.body', cond: { flag: 'f_vessel_core' } },
      { text: '[Разум] Незарегистрированный голос в ядре.', check: { attr: 'mind', dc: 16, success: 'curator.daughter', fail: 'curator.silence' } },
      { text: 'Отключиться.', end: true }
    ]
  },
  'curator.keep': { speaker: 'curator', text: 'Ядро не хранит записи. Оно хранит людей.', onEnter: { flag: 'f_core', xp: 30 }, end: true },
  'curator.body': { speaker: 'curator', text: 'Сосуд готов. Возьми BlackDrive — там то, за что платят. И то, за что убирают.', onEnter: { flag: 'f_fractal', item: 'add:keycard3:1' }, end: true },
  'curator.daughter': { speaker: 'curator', text: 'Она жива. И она — часть меня. Вытащить можно. Но это будет непросто.', onEnter: { flag: 'f_daughter', xp: 60 }, end: true },
  'curator.silence': { speaker: 'curator', text: 'Канал закрыт. Дата обращения не существует в локальном цикле.', next: 'curator.hub' },

  'voice.hub': {
    speaker: 'voice',
    text: 'Частота открыта. Говори коротко. Ложа слушает. Ложа всегда слушает.',
    choices: [
      { text: 'Кто такой Ватчер?', next: 'voice.watcher', cond: { flag: 'f_antenna' } },
      { text: 'Архив перекличек за сорок лет.', next: 'voice.archive' },
      { text: 'Отключиться.', end: true }
    ]
  },
  'voice.watcher': { speaker: 'voice', text: 'Ватчер — это тот, кто пишет агентов. Не агент.', onEnter: { flag: 'f_watcher', xp: 50 }, end: true },
  'voice.archive': { speaker: 'voice', text: 'Сорок лет. Каждые 18:00. Кто-то всегда отсутствует. Забирай.', onEnter: { item: 'add:archive_lodge:1', flag: 'f_lodge_arch', xp: 35 }, end: true },

  'act2.p1': {
    speaker: 'system', name: 'GrailOS', role: 'Акт II', act: 2, actTitle: 'Недостача',
    text: 'Инвентаризация тех-отсека: расхождение двести единиц. Ответственная — Мира Ван, жилой сектор.',
    end: true
  },
  'act3.p1': {
    speaker: 'system', name: 'GrailOS', role: 'Акт III', act: 3, actTitle: 'Корень',
    text: 'Служебный допуск расширен. Сектор B-12 и серверная доступны. Часть помещений не значится в производственной описи.',
    end: true
  }
};

/* ── СЛУЖЕБНОЕ ────────────────────────────────────────────────────────── */
export const SEED_LOG = [
  { t: '18:00', tag: 'SYS',   text: 'Перекличка у шлюза: версия записана' },
  { t: '17:42', tag: 'WARN',  text: 'Инвентаризация 07-B: расхождение 200 единиц' },
  { t: '16:10', tag: 'OK',    text: 'Контур вентиляции «Сердце»–«Корень»: норма' },
  { t: '14:55', tag: 'QUEST', text: 'Прибытие: зарегистрирован новый сотрудник' },
  { t: '12:30', tag: 'WARN',  text: 'UNI-7: закрытие журнала сбоя вручную' },
  { t: '09:15', tag: 'OK',    text: 'Шлюз A-2: герметизация подтверждена' },
  { t: '07:40', tag: 'SYS',   text: 'AU Microscopii: радиационный режим повышенный' }
];

export const DIAG_STEPS = [
  'Герметичность корпуса', 'Контур вентиляции «Прибытие»', 'Контур «Кокон»',
  'Контур «Железо»', 'Общий контур «Сердце»–«Корень»', 'Узел MaskLink', 'Шлюз A-2'
];

export const COMBAT_ACTIONS = {
  attack: { id: 'attack', name: 'Атака',       ico: '⚔️', beats: 'heal',   die: 8, bonus: 2, hint: 'd8+2 · бьёт лечение' },
  defend: { id: 'defend', name: 'Защита',      ico: '🛡️', beats: 'ranged', die: 4, bonus: 0, reduce: 2, hint: 'd4 · −2 входящего' },
  parry:  { id: 'parry',  name: 'Парирование', ico: '🪃', beats: 'attack', die: 6, bonus: 0, reflect: .5, hint: 'd6 · отражает атаку' },
  ranged: { id: 'ranged', name: 'Выстрел',     ico: '🏹', beats: 'parry',  die: 6, bonus: 2, hint: 'd6+2 · бьёт парирование' },
  heal:   { id: 'heal',   name: 'Лечение',     ico: '💉', beats: 'defend', die: 4, bonus: 0, healDie: 8, hint: 'd4 + лечит d8' }
};
export const COMBAT_RULES = {
  hitDC: 11, critRoll: 20, fumbleRoll: 1, fumbleSelf: 2,
  grazeMul: .4, advantageMul: 1.5, counterMul: .5, fleeEnergy: 10
};
export const ENEMIES = {
  security_drone: {
    id: 'security_drone', name: 'ДРОН СЛУЖБЫ БЕЗОПАСНОСТИ', hp: 45,
    actions: ['attack', 'defend', 'parry', 'ranged', 'heal'],
    ai: { healBelow: 15, healWeight: 3, counterWeight: 2.2 },
    rewards: { xp: 60, credits: 30, loot: ['medkit', 'battery'], event: 'combat:drone' },
    intro: 'Нарушение режима доступа. Матрица боя активна: повторять приём дважды подряд нельзя.'
  }
};
