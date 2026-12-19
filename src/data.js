/* ══════════════════════════════════════════════════════════════════════════
   src/data.js · часть 1/3
   Одна большая комната TAU-SIGMA R-7: loc_main, один сектор main.
   Схема геометрии — assets/data/world/<module>.json; комнату по ней собирает
   src/world. Список комнат отдаёт читатель мира (src/world/loader.js).
   Ниже — только игровые данные: герои, персонажи, предметы, диалоги.
   ══════════════════════════════════════════════════════════════════════════ */

import cfg from '../assets/data/config.json' with { type: 'json' };
import { ROOMS, onRoomsChange } from './world/loader.js';
import { keyOf } from './world/contracts.js';
import { t } from './i18n.js';
import { DIALOGUES, QUESTS, ITEM_USES, TERMINAL_CHECKS, factName } from './games.js';

/* Игровые таблицы собирает src/games.js — единственный реестр.
   Отсюда они только раздаются: data.js не дублирует их содержимое. */
export { DIALOGUES, QUESTS, TERMINAL_CHECKS, factName };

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
    id: 'noa', name: t('hero.noa.name'), role: t('hero.noa.role'),
    tint: '#37e6ff', attrs: { body: 2, reflex: 3, tech: 4, mind: 2 },
    brief: t('hero.noa.brief')
  }
};

/* ── ПОМЕЩЕНИЯ ───────────────────────────────────────────────────────────
   Схема — assets/data/world/*.json: модули → комнаты. Комнаты всех модулей
   собираются в плоский индекс; sector подставляется из module для src/world,
   объекты читаются через props (alias objects) без изменения мира.
   Модули грузятся лениво (src/world/loader.js: ROOMS), поэтому индекс живой:
   onRoomsChange дописывает комнаты прочитанных модулей, а сам объект LOCATIONS
   не подменяется — на него держат ссылки карта и движок. Карта станции
   показывает прочитанные модули и растёт по мере переходов. */
export const LOCATIONS = {};
export const CORRIDORS = [];
export const DOORS = [];

/* ── СЕКТОРЫ ──────────────────────────────────────────────────────────────
   Один сектор — тот же id, что в assets/data/codex.json: ссылки кодекса
   на сектор не могут разойтись с данными комнаты. desc подставляется по
   загрузке комнаты loc_main (см. syncRooms ниже). */
export const SECTORS = {
  main: { id: 'main', name: t('sector.main'), color: '#ffb457', desc: '' }
};

/* ── ПРОПСЫ (плоский индекс по тегу) ────────────────────────────────────
   Подпись и приглашение к действию в данных комнат — ключи
   assets/data/lang/ru.json: на экран строка попадает только через t(). */
export const PROPS = {};

export function isCheckTerminal(tag, prop = PROPS[tag]) {
  return !!(TERMINAL_CHECKS[tag] && prop &&
    (prop.terminal || (prop.type === 'terminal' && prop.event === 'terminal:' + tag)));
}

/* Индекс комнат и пропсов из прочитанных модулей: вызывается при импорте
   (пока модулей нет — индексы пустые) и на каждую загрузку модуля.
   Ключ пропса — одно правило с props сборки и интерактивными данными:
   src/world/contracts.js keyOf (id → tag → type#index). Иначе объект с одним и
   тем же полем лежал бы в props под одним ключом, а здесь — под другим (или
   не лежал вовсе). */
function syncRooms() {
  for (const r of ROOMS) {
    LOCATIONS[r.id] = { ...r, name: t(r.name) || r.name, sector: r.sector ?? r.module, props: r.objects || [], npcs: r.npcs || [] };
  }
  SECTORS.main.desc = LOCATIONS.loc_main?.desc || '';
  for (const loc of Object.values(LOCATIONS)) {
    /* индекс — место в том же массиве объектов, что читает сборка комнаты:
       последнее правило ключа (type#index) без него не посчитать */
    (loc.props || []).forEach((p, index) => {
      const key = keyOf(p, index);
      PROPS[key] = {
        ...p,
        tag: key,
        label: t('prop.' + key + '.label'),
        prompt: t('prop.' + key + '.prompt'),
        location: loc.id,
        approach: 1.7
      };
    });
  }
}
syncRooms();
onRoomsChange(syncRooms);

/**
 * Перечитать подписи объектов (?dev): словарь assets/data/lang/ru.json
 * обновлён (i18n.reloadDictionary), а PROPS держит уже переведённые label и
 * prompt. Индекс пропсов собирается заново по прочитанным комнатам; места
 * объектов (индексы) те же, поэтому ключи совпадают с прежними.
 */
export function refreshLabels() {
  for (const key of Object.keys(PROPS)) delete PROPS[key];
  syncRooms();
}

/* ── ПЕРСОНАЖИ ────────────────────────────────────────────────────────── */
const NPC = (id, name, role, location, x, z, facing, dialogue, extra = {}) => ({
  id, name, role, kind: 'fbx', tag: id, dialogue,
  model: { url: './assets/models/Astronaut.fbx', height: 1.78, texture: './assets/models/texture_0.png' },
  /* клипы те же, что у героя: персонаж из группы идёт (run) и останавливается (stop),
     а не скользит в idle. Без них второй участник отрисуется, но «поедет» стоя */
  anims: {
    idle: './assets/models/Idle.fbx',
    run: './assets/models/Running.fbx',
    stop: './assets/models/Run_To_Stop.fbx'
  },
  radius: .7,
  spawn: { x, z, location, facing },
  label: name, ...extra
});

export const CHARACTERS = {
  /* герой — Ноа Меррик: имя и роль берутся из тех же ключей t(), что и HUD
     (HEROES выше), чтобы подпись героя не разошлась с карточкой */
  noa: {
    id: 'noa', name: t('hero.noa.name'), role: t('hero.noa.role'), kind: 'fbx', player: true,
    /* один файл: модель, скелет, материал с текстурой (своя внутри GLB, внешний
       png не нужен) и все клипы. anims — «файл#имя клипа» (src/world/player.js:
       characterClip ищет клип по имени в animations файла). hit — попадание,
       death — падение (лежит до подъёма); имена — точные из GLB. Стойка aim и
       выстрел fire — из набора охранника: security/aim.fbx и security/fire.fbx
       сняты на его скелете (кисти на уровне груди, винтовка горизонтально
       вперёд), а не «rifle aiming idle»/«Firing Rifle» из GLB (там кисть у
       лица); поза переносится на скелет героя в retargetClip (src/world/player.js),
       посадка винтовки — materials.json → weaponAttach.byFile. */
    model: { url: './assets/models/GG_FULL_ANIM2.glb', height: 1.8 },
    /* вооружён: импульсная винтовка ARX7 — GLB крепится в правую кисть при
       загрузке модели (src/world/player.js: attachHandWeapon), посадка —
       assets/data/materials.json → weaponAttach.byFile */
    weapon: './assets/models/weapons/ares_arx7_sty003.glb',
    anims: {
      idle: './assets/models/GG_FULL_ANIM2.glb#Idle',
      run: './assets/models/GG_FULL_ANIM2.glb#Running',
      stop: './assets/models/GG_FULL_ANIM2.glb#Run_To_Stop',
      fire: './assets/models/security/fire.fbx',
      aim: './assets/models/security/aim.fbx',
      hit: './assets/models/GG_FULL_ANIM2.glb#hit reaction',
      death: './assets/models/GG_FULL_ANIM2.glb#Death',
      /* укрытие и присед — из набора охранника, как aim/fire: в GLB героя
         этих клипов нет, поза переносится retargetClip */
      cover: './assets/models/security/cover.fbx',
      crouch: './assets/models/security/crouch.fbx'
    }
  },
  /* тестовый напарник для проверки группы (config.party.members): модель и клипы
     те же, что у героя — шаблон и клипы берутся из кэша src/world/player.js
     (ключ — url модели), лишней загрузки нет. tint — цвет костюма у процедурной
     подмены и цвет имени в диалогах; FBX-модель tint не красит. */
  test_mate: {
    id: 'test_mate', name: t('npc.test_mate.name'), role: t('npc.test_mate.role'), kind: 'fbx', player: true,
    /* та же модель и клипы, что у героя (CHARACTERS.noa) — шаблон и клипы из
       его кэша src/world/player.js */
    model: { url: './assets/models/GG_FULL_ANIM2.glb', height: 1.8 },
    /* тот же ствол, что у героя: один файл — шаблон из кэша loadModel общий,
       в кисть идёт его клон (src/world/player.js: attachHandWeapon) */
    weapon: './assets/models/weapons/ares_arx7_sty003.glb',
    anims: {
      idle: './assets/models/GG_FULL_ANIM2.glb#Idle',
      run: './assets/models/GG_FULL_ANIM2.glb#Running',
      stop: './assets/models/GG_FULL_ANIM2.glb#Run_To_Stop',
      fire: './assets/models/security/fire.fbx',
      aim: './assets/models/security/aim.fbx',
      hit: './assets/models/GG_FULL_ANIM2.glb#hit reaction',
      death: './assets/models/GG_FULL_ANIM2.glb#Death',
      /* укрытие и присед — из набора охранника, как aim/fire: в GLB героя
         этих клипов нет, поза переносится retargetClip */
      cover: './assets/models/security/cover.fbx',
      crouch: './assets/models/security/crouch.fbx'
    },
    tint: '#37e6ff'
  },
  cross:   NPC('cross', t('npc.cross.name'), t('npc.cross.role'), 'loc_main', -3.2, -1.6, 0, 'cross.hub', { tint: '#9fb2c9', codex: 'cx_cross' }),
  mira:    NPC('mira', t('npc.mira.name'), t('npc.mira.role'), 'loc_main', 3.4, 2.2, 1.2, 'mira.hub', { tint: '#ffb457', codex: 'cx_mira' }),
  /* охранник периметра GrailTech Security: своя модель со скелетом Mixamo,
     клипы и PBR-текстуры — assets/models/security. Диалога нет: персонаж
     просто стоит, поэтому tag не проставлен — нажатие ничего не начинает.
     В комнате модель поднимается по id из этой записи (src/world/builder.js:
     своя модель персонажа, не модель героя). tint — цвет металла для
     процедурной подмены, если модель не загрузится. */
  guard: {
    id: 'guard', name: t('npc.guard.name'), role: t('npc.guard.role'), kind: 'fbx',
    /* вооружён: баллистическая винтовка MK7 — GLB крепится в правую кисть при
       загрузке модели (src/world/player.js: attachHandWeapon), посадка —
       assets/data/materials.json → weaponAttach.byFile; в бою бег идёт клипом
       rifleRun. Кодовая винтовка assets/props-code/weapon-rifle.js больше не
       используется (ветка createFromCode в player.js оставлена) */
    weapon: './assets/models/weapons/hardsci_fi_rifle_mk7.glb',
    model: {
      url: './assets/models/security/security.fbx', height: 1.85,
      texture: './assets/models/security/security_albedo.png',
      normal: './assets/models/security/security_normal.png',
      roughness: './assets/models/security/security_roughness.png',
      metallic: './assets/models/security/security_metallic.png'
    },
    /* клипы: idle — стойка (играет сразу), walk/run — локомоция без оружия,
       aim/fire — прицел и выстрел, rifleRun/rifleWalk/rifleBack — бег, шаг и
       возврат с винтовкой, hit/death — реакции,
       grenade — граната, cover/crouch/crouchIn/crouchOut — укрытие и присед,
       nod/caseIdle — разговор и стойка у терминала. Все в микшере персонажа
       (src/world/player.js: actions[k]): при загрузке играет idle, бой
       переключает fire/hit/death (src/engine.js: enemyClip), бег — rifleRun, а
       стойка на месте в бою — aim (src/world/player.js: setLocomotion/setCombat,
       src/engine.js: syncBattleNodes/updateBattleNodes). */
    anims: {
      idle: './assets/models/security/idle.fbx',
      walk: './assets/models/security/walk.fbx',
      run: './assets/models/security/run.fbx',
      fire: './assets/models/security/fire.fbx',
      aim: './assets/models/security/aim.fbx',
      hit: './assets/models/security/hit.fbx',
      death: './assets/models/security/death.fbx',
      rifleRun: './assets/models/security/rifle_run.fbx',
      rifleWalk: './assets/models/security/rifle_walk.fbx',
      grenade: './assets/models/security/grenade.fbx',
      rifleBack: './assets/models/security/rifle_back.fbx',
      cover: './assets/models/security/cover.fbx',
      crouch: './assets/models/security/crouch.fbx',
      crouchIn: './assets/models/security/crouch_in.fbx',
      crouchOut: './assets/models/security/crouch_out.fbx',
      nod: './assets/models/security/nod.fbx',
      caseIdle: './assets/models/security/case_idle.fbx'
    },
    tint: '#9fb2c9'
  }
};

/* ── ОБЛИКИ ГЕРОЯ ─────────────────────────────────────────────────────────
   Внешность героя по надетой броне: предмет слота body с полем look (ITEMS)
   меняет модель и клипы, а не только боевые числа. Облик — те же поля, что у
   персонажа CHARACTERS: model (url, height) и anims («файл#имя клипа» или
   отдельный файл, см. src/world/player.js: characterClip). Остальное (id,
   weapon, tint) герой берёт из своего CHARACTERS: облик только надевается
   поверх (engine.js: heroLookDef). soltrans — комбез сварщика: свой скелет
   Mixamo (шаблон и клипы — из собственного GLB), PBR-материал внутри файла;
   aim/fire — те же файлы охранника, что у базового облика (поза переносится
   на скелет шаблона, retargetClip). Нет облика у брони — базовый облик
   героя (CHARACTERS.noa). */
export const LOOKS = {
  soltrans: {
    model: { url: './assets/models/characters/soltrans/soltrans_autorig.glb', height: 1.8 },
    anims: {
      idle: './assets/models/characters/soltrans/soltrans_autorig.glb#Idle',
      run: './assets/models/characters/soltrans/soltrans_autorig.glb#Running',
      stop: './assets/models/characters/soltrans/soltrans_autorig.glb#Run_To_Stop',
      fire: './assets/models/security/fire.fbx',
      aim: './assets/models/security/aim.fbx',
      hit: './assets/models/characters/soltrans/soltrans_autorig.glb#hit reaction',
      death: './assets/models/characters/soltrans/soltrans_autorig.glb#Death',
      /* укрытие и присед — из набора охранника, как aim/fire: в GLB soltrans
         этих клипов нет, поза переносится retargetClip */
      cover: './assets/models/security/cover.fbx',
      crouch: './assets/models/security/crouch.fbx'
    }
  }
};

/* ── ПРОПСЫ ──────────────────────────────────────────────────────────────
   Плоский индекс по тегу собирает syncRooms выше: модули грузятся лениво, и
   индекс растёт вместе с ними. */

/* ── ПРЕДМЕТЫ ─────────────────────────────────────────────────────────── */
export const ITEMS = {
  /* Оружие и снаряжение ссылаются на боевые числа полем combat — ключом в
     assets/data/combat.json. Урон, дистанция, точность и защита живут там,
     предмет держит только слот и ссылку: одно число — одно место. */
  cf_sting: { name: t('item.cf_sting.name'), desc: t('item.cf_sting.desc'), kind: 'weapon', slot: 'handR', combat: 'cfsting' },
  shock_needler: { name: t('item.shock_needler.name'), desc: t('item.shock_needler.desc'), kind: 'weapon', slot: 'handR', combat: 'shockneedler' },
  pressure_line: { name: t('item.pressure_line.name'), desc: t('item.pressure_line.desc'), kind: 'weapon', slot: 'handR', combat: 'pressureline' },
  glasshot: { name: t('item.glasshot.name'), desc: t('item.glasshot.desc'), kind: 'weapon', slot: 'handR', combat: 'glasshot' },
  arc_emitter: { name: t('item.arc_emitter.name'), desc: t('item.arc_emitter.desc'), kind: 'weapon', slot: 'handR', combat: 'arcemitter' },
  ir_lash: { name: t('item.ir_lash.name'), desc: t('item.ir_lash.desc'), kind: 'weapon', slot: 'handR', combat: 'irlash' },
  pulse_rifle: { name: t('item.pulse_rifle.name'), desc: t('item.pulse_rifle.desc'), kind: 'weapon', slot: 'handR', combat: 'pulserifle' },
  scattergun: { name: t('item.scattergun.name'), desc: t('item.scattergun.desc'), kind: 'weapon', slot: 'handR', combat: 'scattergun' },
  cf_vest:  { name: t('item.cf_vest.name'), desc: t('item.cf_vest.desc'), kind: 'suit', slot: 'body', combat: 'cfvest' },
  /* био-костюм — комбез сварщика: надет в сумке → герой меняет облик
     (LOOKS.soltrans, engine.js: applyHeroLook). У прочей брони поля look нет:
     базовый облик героя (CHARACTERS.noa) */
  bio_suit: { name: t('item.bio_suit.name'), desc: t('item.bio_suit.desc'), kind: 'suit', slot: 'body', combat: 'biosuit', look: 'soltrans' },
  riot_vest: { name: t('item.riot_vest.name'), desc: t('item.riot_vest.desc'), kind: 'suit', slot: 'body', combat: 'riotvest' },
  cf_glove: { name: t('item.cf_glove.name'), desc: t('item.cf_glove.desc'), kind: 'implant', slot: 'implant', def: 1, dmg: 1 },
  masklink:   { name: 'MaskLink', desc: t('item.masklink.desc'), quest: true },
  medkit:     { name: t('item.medkit.name'), desc: t('item.medkit.desc'), use: ITEM_USES.medkit },
  
  coffee:     { name: t('item.coffee.name'), desc: t('item.coffee.desc'), use: { energy: 20 } },
  water_token:{ name: t('item.water_token.name'), desc: t('item.water_token.desc'), use: { energy: 15 } },
  chips:      { name: t('item.chips.name'), desc: t('item.chips.desc'), quest: true },
  bo_tape:    { name: t('item.bo_tape.name'), desc: t('item.bo_tape.desc'), quest: true, codex: 'cx_rec_bo' },
  manifest:   { name: t('item.manifest.name'), desc: t('item.manifest.desc'), quest: true, codex: 'cx_rec_manifest' },
  ledger_kov: { name: t('item.ledger_kov.name'), desc: t('item.ledger_kov.desc'), quest: true, codex: 'cx_rec_ledger' },
  archive_lodge:{ name: t('item.archive_lodge.name'), desc: t('item.archive_lodge.desc'), quest: true, codex: 'cx_rec_archive' },
  blackdrive: { name: 'BlackDrive', desc: t('item.blackdrive.desc'), quest: true, codex: 'cx_rec_black' },
  keycard2:   { name: t('item.keycard2.name'), desc: t('item.keycard2.desc'), quest: true, use: { access: 2 } },
  keycard3:   { name: t('item.keycard3.name'), desc: t('item.keycard3.desc'), quest: true, use: { access: 3 } },
  moss:       { name: t('item.moss.name'), desc: t('item.moss.desc'), quest: true, codex: 'cx_grove' },
  detonator:  { name: t('item.detonator.name'), desc: t('item.detonator.desc'), quest: true },
  datashard:  { name: t('item.datashard.name'), desc: t('item.datashard.desc'), use: { xp: 15 } }
};

/* ── АКТЫ ─────────────────────────────────────────────────────────────── */
export const ACTS = [
  { id: 1, title: t('act.1.title'), sub: t('act.1.sub'), entry: cfg.act1.entry, quest: cfg.act1.quest, unlocked: true }
];
/* ── КВЕСТЫ, ДИАЛОГИ, ПРОВЕРКИ ─────────────────────────────────────────
   Живут в src/games.js (центральный реестр) и раздаются отсюда же:
   assets/data/quests.json, assets/data/dialogs.json. Старые заглушки
   удалены — один экран и один источник данных на систему. */
/* ── СЛУЖЕБНОЕ ────────────────────────────────────────────────────────── */
export const SEED_LOG = [
  { t: '18:00', tag: 'SYS',   text: t('log.seed.1') },
  { t: '17:42', tag: 'WARN',  text: t('log.seed.2') },
  { t: '16:10', tag: 'OK',    text: t('log.seed.3') },
  { t: '14:55', tag: 'QUEST', text: t('log.seed.4') },
  { t: '12:30', tag: 'WARN',  text: t('log.seed.5') },
  { t: '09:15', tag: 'OK',    text: t('log.seed.6') },
  { t: '07:40', tag: 'SYS',   text: t('log.seed.7') }
];

export const DIAG_STEPS = [
  t('diag.step.1'), t('diag.step.2'), t('diag.step.3'),
  t('diag.step.4'), t('diag.step.5'), t('diag.step.6'), t('diag.step.7')
];
