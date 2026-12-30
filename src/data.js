import {droneItemDefs} from './core/drone-system.js';
/* ══════════════════════════════════════════════════════════════════════════
   src/data.js · часть 1/3
   Одна большая комната TAU-SIGMA R-7: loc_main, один сектор main.
   Схема геометрии — assets/data/world/<module>.json; комнату по ней собирает
   src/world. Список комнат отдаёт читатель мира (src/world/loader.js).
   Ниже — только игровые данные: герои, персонажи, предметы, диалоги.
   ══════════════════════════════════════════════════════════════════════════ */

import cfg from '../assets/data/config.json' with { type: 'json' };
import npcRoster from '../assets/data/npcs.json' with { type: 'json' };
import ordinaryItemData from '../assets/data/items.json' with { type: 'json' };
import { ROOMS, onRoomsChange } from './world/loader.js';
import { keyOf } from './world/contracts.js';
import { t } from './i18n.js';
import { DIALOGUES, QUESTS, KNOWLEDGE, ITEM_USES, TERMINAL_CHECKS, factName } from './games.js';
import { equipmentItemDefs } from './core/equipment.js';
import { NOAH_INDUSTRIAL_V2_RUNTIME, MAREK_PROTOTYPE1_RUNTIME, EMIL_PROTOTYPE1_RUNTIME, AEGIS_HORIZON_GUARD_RUNTIME } from './world/npc-run-motion.js';

/* Игровые таблицы собирает src/games.js — единственный реестр.
   Отсюда они только раздаются: data.js не дублирует их содержимое. */
export { DIALOGUES, QUESTS, KNOWLEDGE, TERMINAL_CHECKS, factName };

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
    tint: '#37e6ff', attrs: { ...CONFIG.player.attrs },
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

/* Клипы дроида Ares: обе модели несут один набор эталона. */
const droidAnims = (url) => ({
  idle: url + '#idle',
  run: url + '#run',
  stop: url + '#stop',
  aim: url + '#aim',
  fire: url + '#fire',
  hit: url + '#hit_anim2',
  death: url + '#death_anim2',
  deathCrouch: url + '#death_crouch',
  deathFall: url + '#death_fall',
  deathHeadshot: url + '#death_headshot',
  cover: url + '#cover',
  crouch: url + '#crouch',
  crouchIn: url + '#crouch_in',
  crouchOut: url + '#crouch_out',
  fireCrouch: url + '#rifle_fire_crouch',
  hitCrouch: url + '#rifle_hit_crouch',
  grenade: url + '#rifle_grenade'
});

/* Клипы Helios: тот же эталон, отдельный файл. */
const heliosAnims = (url) => ({
  idle: url + '#idle',
  run: url + '#run_anim2',
  stop: url + '#stop',
  aim: url + '#aim',
  fire: url + '#fire',
  hit: url + '#hit_anim2',
  death: url + '#death_anim2',
  deathCrouch: url + '#death_crouch',
  deathFall: url + '#death_fall',
  deathHeadshot: url + '#death_headshot',
  cover: url + '#cover',
  crouch: url + '#crouch',
  crouchIn: url + '#crouch_in',
  crouchOut: url + '#crouch_out',
  fireCrouch: url + '#rifle_fire_crouch',
  hitCrouch: url + '#rifle_hit_crouch',
  grenade: url + '#rifle_grenade'
});

export const CHARACTERS = {
  /* герой — Ноа Меррик: имя и роль берутся из тех же ключей t(), что и HUD
     (HEROES выше), чтобы подпись героя не разошлась с карточкой */
  noa: {
    id: 'noa', name: t('hero.noa.name'), role: t('hero.noa.role'), kind: 'fbx', player: true,
    /* один файл: модель, скелет, материал и все клипы. anims — «файл#имя
       клипа» (src/world/player.js: characterClip). hit — попадание, death —
       падение; имена точные из эталонного GLB. Посадка винтовки —
       materials.json → weaponAttach.byFile. */
    model: { url: './assets/models/GG_FULL_ANIM.glb', height: 1.8 },
    /* вооружён: импульсная винтовка ARX7 — GLB крепится в правую кисть при
       загрузке модели (src/world/player.js: attachHandWeapon), посадка —
       assets/data/materials.json → weaponAttach.byFile */
    weapon: './assets/models/weapons/ares_arx7_sty003.glb',
    anims: {
      idle: './assets/models/GG_FULL_ANIM.glb#idle_anim2',
      run: './assets/models/GG_FULL_ANIM.glb#run_anim2',
      walk: './assets/models/GG_FULL_ANIM.glb#walk',
      stop: './assets/models/GG_FULL_ANIM.glb#stop_anim2',
      aim: './assets/models/GG_FULL_ANIM.glb#aim',
      fire: './assets/models/GG_FULL_ANIM.glb#fire',
      hit: './assets/models/GG_FULL_ANIM.glb#hit_anim2',
      death: './assets/models/GG_FULL_ANIM.glb#death_anim2',
      deathCrouch: './assets/models/GG_FULL_ANIM.glb#death_crouch',
      deathFall: './assets/models/GG_FULL_ANIM.glb#death_fall',
      deathHeadshot: './assets/models/GG_FULL_ANIM.glb#death_headshot',
      cover: './assets/models/GG_FULL_ANIM.glb#cover',
      crouch: './assets/models/GG_FULL_ANIM.glb#crouch',
      fireCrouch: './assets/models/GG_FULL_ANIM.glb#fire_crouch_good',
      hitCrouch: './assets/models/GG_FULL_ANIM.glb#hit',
      crouchIn: './assets/models/GG_FULL_ANIM.glb#crouch_in',
      crouchOut: './assets/models/GG_FULL_ANIM.glb#crouch_out',
      grenade: './assets/models/GG_FULL_ANIM.glb#rifle_grenade'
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
    model: { url: './assets/models/GG_FULL_ANIM.glb', height: 1.8 },
    /* тот же ствол, что у героя: один файл — шаблон из кэша loadModel общий,
       в кисть идёт его клон (src/world/player.js: attachHandWeapon) */
    weapon: './assets/models/weapons/ares_arx7_sty003.glb',
    anims: {
      idle: './assets/models/GG_FULL_ANIM.glb#idle_anim2',
      run: './assets/models/GG_FULL_ANIM.glb#run_anim2',
      walk: './assets/models/GG_FULL_ANIM.glb#walk',
      stop: './assets/models/GG_FULL_ANIM.glb#stop_anim2',
      aim: './assets/models/GG_FULL_ANIM.glb#aim',
      fire: './assets/models/GG_FULL_ANIM.glb#fire',
      hit: './assets/models/GG_FULL_ANIM.glb#hit_anim2',
      death: './assets/models/GG_FULL_ANIM.glb#death_anim2',
      deathCrouch: './assets/models/GG_FULL_ANIM.glb#death_crouch',
      deathFall: './assets/models/GG_FULL_ANIM.glb#death_fall',
      deathHeadshot: './assets/models/GG_FULL_ANIM.glb#death_headshot',
      cover: './assets/models/GG_FULL_ANIM.glb#cover',
      crouch: './assets/models/GG_FULL_ANIM.glb#crouch',
      fireCrouch: './assets/models/GG_FULL_ANIM.glb#fire_crouch_good',
      hitCrouch: './assets/models/GG_FULL_ANIM.glb#hit',
      crouchIn: './assets/models/GG_FULL_ANIM.glb#crouch_in',
      crouchOut: './assets/models/GG_FULL_ANIM.glb#crouch_out',
      grenade: './assets/models/GG_FULL_ANIM.glb#rifle_grenade'
    },
    tint: '#37e6ff'
  },
  /* UNI-7: дроид-напарник. Модель прогнана через auto-конвейер (авто-риг на
     скелет GG + все 69 клипов), поэтому anims ссылаются на тот же файл. */
  uni7: {
    id: 'uni7', name: t('npc.uni7.name'), role: t('npc.uni7.role'), kind: 'fbx', player: true, targetClass: 'mechanical',
    model: { url: './assets/models/characters/uni7/uni7.glb', height: 1.9 },
    weapon: './assets/models/weapons/ares_arx7_sty003.glb',
    anims: {
      idle: './assets/models/characters/uni7/uni7.glb#idle_anim2',
      run: './assets/models/characters/uni7/uni7.glb#run_anim2',
      walk: './assets/models/characters/uni7/uni7.glb#walk',
      stop: './assets/models/characters/uni7/uni7.glb#stop_anim2',
      aim: './assets/models/characters/uni7/uni7.glb#aim',
      fire: './assets/models/characters/uni7/uni7.glb#fire',
      hit: './assets/models/characters/uni7/uni7.glb#hit_anim2',
      death: './assets/models/characters/uni7/uni7.glb#death_anim2',
      deathCrouch: './assets/models/characters/uni7/uni7.glb#death_crouch',
      deathFall: './assets/models/characters/uni7/uni7.glb#death_fall',
      deathHeadshot: './assets/models/characters/uni7/uni7.glb#death_headshot',
      cover: './assets/models/characters/uni7/uni7.glb#cover',
      crouch: './assets/models/characters/uni7/uni7.glb#crouch',
      fireCrouch: './assets/models/characters/uni7/uni7.glb#fire_crouch_good',
      hitCrouch: './assets/models/characters/uni7/uni7.glb#hit',
      crouchIn: './assets/models/characters/uni7/uni7.glb#crouch_in',
      crouchOut: './assets/models/characters/uni7/uni7.glb#crouch_out',
      grenade: './assets/models/characters/uni7/uni7.glb#rifle_grenade'
    },
    tint: '#9fb2c9'
  },
  cross:   NPC('cross', t('npc.cross.name'), t('npc.cross.role'), 'loc_main', -3.2, -1.6, 0, 'cross.hub', { tint: '#9fb2c9', codex: 'cx_cross', model: { url: './assets/models/characters/cross_cloud_candidate/cross_rig_v2.glb', height: 1.8 }, clipLibrary: './assets/models/GG_CLIPS_ONLY.glb', peacefulAnimations: true, anims: { idle: './assets/models/GG_CLIPS_ONLY.glb#idle_anim2', walk: './assets/models/GG_CLIPS_ONLY.glb#walk', run: './assets/models/GG_CLIPS_ONLY.glb#run_anim2', stop: './assets/models/GG_CLIPS_ONLY.glb#stop_anim2' } }),
  vonom:   NPC('vonom', t('npc.vonom.name'), t('npc.vonom.role'), 'loc_main', -1.8, -4.6, 2.35, 'vonom.hub', { tint: '#9fb2c9', codex: 'cx_vonom', model: { url: './assets/models/characters/vonom_cloud_candidate/vonom_rig_v1.glb', height: 1.8 }, clipLibrary: './assets/models/GG_CLIPS_ONLY.glb', peacefulAnimations: true, anims: { idle: './assets/models/GG_CLIPS_ONLY.glb#idle_anim2', walk: './assets/models/GG_CLIPS_ONLY.glb#walk', run: './assets/models/GG_CLIPS_ONLY.glb#run_anim2', stop: './assets/models/GG_CLIPS_ONLY.glb#stop_anim2' } }),
  mira:    NPC('mira', t('npc.mira.name'), t('npc.mira.role'), 'loc_main', 3.4, 2.2, 1.2, 'mira.hub', { tint: '#ffb457', codex: 'cx_mira', model: { url: './assets/models/characters/mira_cloud_candidate/mira_rig_v2.glb', height: 1.78 }, clipLibrary: './assets/models/GG_CLIPS_ONLY.glb', peacefulAnimations: true, anims: { idle: './assets/models/GG_CLIPS_ONLY.glb#idle_anim2', walk: './assets/models/GG_CLIPS_ONLY.glb#walk', run: './assets/models/GG_CLIPS_ONLY.glb#run_anim2', stop: './assets/models/GG_CLIPS_ONLY.glb#stop_anim2' } }),
  /* Именные NPC багажно-грузового терминала «Прибытие» (loc_baggage_terminal).
     Модель и клипы — те же производственные, что у Кросса и Миры; Грэйс
     собрана на модели охраны Aegis Nova. Диалоги — краткие узлы dialogs.json. */
  elias_reed:   NPC('elias_reed', t('npc.elias_reed.name'), t('npc.elias_reed.role'), 'loc_baggage_terminal', -12.4, 6.72, 0, 'elias_reed.hub', { tint: '#9fb2c9' }),
  samir_worker: NPC('samir_worker', t('npc.samir_worker.name'), t('npc.samir_worker.role'), 'loc_iron_hub', 59.4, -56.7, 0, 'samir_worker.hub', { tint: '#a9a08b' }),
  lin_zhao:     NPC('lin_zhao', t('npc.lin_zhao.name'), t('npc.lin_zhao.role'), 'loc_baggage_terminal', -24.9, 14.6, 1.0, 'lin_zhao.hub', { tint: '#d6a55f' }),
  tarek_haddad: NPC('tarek_haddad', t('npc.tarek_haddad.name'), t('npc.tarek_haddad.role'), 'loc_baggage_terminal', -14.0, 24.8, -2.4, 'tarek_haddad.hub', { tint: '#b6c6d6' }),
  ines_moreno:  NPC('ines_moreno', t('npc.ines_moreno.name'), t('npc.ines_moreno.role'), 'loc_baggage_terminal', -25.1, 23.8, 0.15, 'ines_moreno.hub', { tint: '#8fd0c2' }),
  grace: NPC('grace', t('npc.grace.name'), t('npc.grace.role'), 'loc_baggage_terminal', -10.2, 12.2, -0.8, 'grace.hub', {
    tint: '#c7d3e0',
    model: { url: './assets/models/characters/aegis_nova/aegis_nova.glb', height: 1.85 },
    anims: {
      idle: './assets/models/characters/aegis_nova/aegis_nova.glb#idle',
      walk: './assets/models/characters/aegis_nova/aegis_nova.glb#walk',
      run: './assets/models/characters/aegis_nova/aegis_nova.glb#run',
      stop: './assets/models/characters/aegis_nova/aegis_nova.glb#stop'
    }
  }),
  samir_bek:    NPC('samir_bek', t('npc.samir_bek.name'), t('npc.samir_bek.role'), 'loc_baggage_terminal', -23.3, 15.7, -2.3, 'samir_bek.hub', { tint: '#d9a26a' }),
  /* охранник периметра GrailTech Security: своя модель со скелетом Mixamo,
     клипы и PBR-текстуры — assets/models/security. Диалога нет: персонаж
     просто стоит, поэтому tag не проставлен — нажатие ничего не начинает.
     В комнате модель поднимается по id из этой записи (src/world/builder.js:
     своя модель персонажа, не модель героя). tint — цвет металла для
     процедурной подмены, если модель не загрузится. */
  guard: {
    id: 'guard', name: t('npc.guard.name'), role: t('npc.guard.role'), kind: 'fbx',
    /* вооружён винтовкой ARX7: посадка оружия откалибрована под эталонный
       скелет, на который авто-ригом посажен меш Aegis Nova */
    weapon: './assets/models/weapons/ares_arx7_sty003.glb',
    model: { url: './assets/models/characters/aegis_nova/aegis_nova.glb', height: 1.85 },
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
      idle: './assets/models/characters/aegis_nova/aegis_nova.glb#idle',
      walk: './assets/models/characters/aegis_nova/aegis_nova.glb#walk',
      run: './assets/models/characters/aegis_nova/aegis_nova.glb#run',
      stop: './assets/models/characters/aegis_nova/aegis_nova.glb#stop',
      aim: './assets/models/characters/aegis_nova/aegis_nova.glb#aim',
      fire: './assets/models/characters/aegis_nova/aegis_nova.glb#fire',
      hit: './assets/models/characters/aegis_nova/aegis_nova.glb#hit',
      death: './assets/models/characters/aegis_nova/aegis_nova.glb#death',
      deathCrouch: './assets/models/characters/aegis_nova/aegis_nova.glb#death_crouch',
      deathFall: './assets/models/characters/aegis_nova/aegis_nova.glb#death_fall',
      deathHeadshot: './assets/models/characters/aegis_nova/aegis_nova.glb#death_headshot',
      cover: './assets/models/characters/aegis_nova/aegis_nova.glb#cover',
      crouch: './assets/models/characters/aegis_nova/aegis_nova.glb#crouch',
      crouchIn: './assets/models/characters/aegis_nova/aegis_nova.glb#crouch_in',
      crouchOut: './assets/models/characters/aegis_nova/aegis_nova.glb#crouch_out',
      fireCrouch: './assets/models/characters/aegis_nova/aegis_nova.glb#rifle_fire_crouch',
      hitCrouch: './assets/models/characters/aegis_nova/aegis_nova.glb#rifle_hit_crouch',
      rifleRun: './assets/models/characters/aegis_nova/aegis_nova.glb#rifle_run',
      rifleWalk: './assets/models/characters/aegis_nova/aegis_nova.glb#rifle_walk',
      rifleBack: './assets/models/characters/aegis_nova/aegis_nova.glb#rifle_stow',
      grenade: './assets/models/characters/aegis_nova/aegis_nova.glb#rifle_grenade',
      pushDodge: './assets/models/characters/aegis_nova/aegis_nova.glb#push_dodge',
      nod: './assets/models/characters/aegis_nova/aegis_nova.glb#peace_nod'
    },
    tint: '#9fb2c9'
  },
  /* Неоновый штурмовик: модель Meshy, авто-риг шаблоном эталона. Все клипы из
     собственного GLB (65 канон-имен эталона). */
  neon_assault: {
    id: 'neon_assault', name: t('npc.neon_assault.name'), role: t('npc.neon_assault.role'), kind: 'fbx',
    model: { url: './assets/models/characters/neon_sentinel/neon_sentinel.glb', height: 1.8 },
    weapon: './assets/models/weapons/ares_arx7_sty003.glb',
    anims: {
      idle: './assets/models/characters/neon_sentinel/neon_sentinel.glb#idle',
      run: './assets/models/characters/neon_sentinel/neon_sentinel.glb#run',
      stop: './assets/models/characters/neon_sentinel/neon_sentinel.glb#stop',
      aim: './assets/models/characters/neon_sentinel/neon_sentinel.glb#aim',
      fire: './assets/models/characters/neon_sentinel/neon_sentinel.glb#fire',
      hit: './assets/models/characters/neon_sentinel/neon_sentinel.glb#hit_anim2',
      death: './assets/models/characters/neon_sentinel/neon_sentinel.glb#death_anim2',
      deathCrouch: './assets/models/characters/neon_sentinel/neon_sentinel.glb#death_crouch',
      deathFall: './assets/models/characters/neon_sentinel/neon_sentinel.glb#death_fall',
      deathHeadshot: './assets/models/characters/neon_sentinel/neon_sentinel.glb#death_headshot',
      cover: './assets/models/characters/neon_sentinel/neon_sentinel.glb#cover',
      crouch: './assets/models/characters/neon_sentinel/neon_sentinel.glb#crouch',
      pistol_idle: './assets/models/characters/neon_sentinel/neon_sentinel.glb#pistol_idle',
      melee_idle: './assets/models/characters/neon_sentinel/neon_sentinel.glb#idle',
      fireCrouch: './assets/models/characters/neon_sentinel/neon_sentinel.glb#rifle_fire_crouch',
      hitCrouch: './assets/models/characters/neon_sentinel/neon_sentinel.glb#rifle_hit_crouch',
      crouchIn: './assets/models/characters/neon_sentinel/neon_sentinel.glb#crouch_in',
      crouchOut: './assets/models/characters/neon_sentinel/neon_sentinel.glb#crouch_out',
      grenade: './assets/models/characters/neon_sentinel/neon_sentinel.glb#rifle_grenade'
    }
  },
  /* Солдат Ares Systems: модель Meshy, авто-риг шаблоном эталона. */
  crimson_soldier: {
    id: 'crimson_soldier', name: t('npc.crimson.name'), role: t('npc.crimson.role'), kind: 'fbx',
    model: { url: './assets/models/characters/crimson_sentinel/crimson_sentinel.glb', height: 1.8 },
    weapon: './assets/models/weapons/ares_arx7_sty003.glb',
    anims: {
      idle: './assets/models/characters/crimson_sentinel/crimson_sentinel.glb#idle',
      run: './assets/models/characters/crimson_sentinel/crimson_sentinel.glb#run',
      stop: './assets/models/characters/crimson_sentinel/crimson_sentinel.glb#stop',
      aim: './assets/models/characters/crimson_sentinel/crimson_sentinel.glb#aim',
      fire: './assets/models/characters/crimson_sentinel/crimson_sentinel.glb#fire',
      hit: './assets/models/characters/crimson_sentinel/crimson_sentinel.glb#hit_anim2',
      death: './assets/models/characters/crimson_sentinel/crimson_sentinel.glb#death_anim2',
      deathCrouch: './assets/models/characters/crimson_sentinel/crimson_sentinel.glb#death_crouch',
      deathFall: './assets/models/characters/crimson_sentinel/crimson_sentinel.glb#death_fall',
      deathHeadshot: './assets/models/characters/crimson_sentinel/crimson_sentinel.glb#death_headshot',
      cover: './assets/models/characters/crimson_sentinel/crimson_sentinel.glb#cover',
      crouch: './assets/models/characters/crimson_sentinel/crimson_sentinel.glb#crouch',
      fireCrouch: './assets/models/characters/crimson_sentinel/crimson_sentinel.glb#rifle_fire_crouch',
      hitCrouch: './assets/models/characters/crimson_sentinel/crimson_sentinel.glb#rifle_hit_crouch',
      crouchIn: './assets/models/characters/crimson_sentinel/crimson_sentinel.glb#crouch_in',
      crouchOut: './assets/models/characters/crimson_sentinel/crimson_sentinel.glb#crouch_out',
      grenade: './assets/models/characters/crimson_sentinel/crimson_sentinel.glb#rifle_grenade'
    }
  },
  ares_droid: {
    id: 'ares_droid', name: t('npc.ares_droid.name'), role: t('npc.ares_droid.role'), kind: 'fbx',
    model: { url: './assets/models/characters/ares_droid/ares_droid_me.glb', height: 2 },
    anims: droidAnims('./assets/models/characters/ares_droid/ares_droid_me.glb')
  },
  ares_droid_low: {
    id: 'ares_droid_low', name: t('npc.ares_droid_low.name'), role: t('npc.ares_droid_low.role'), kind: 'fbx',
    model: { url: './assets/models/characters/ares_droid/ares_droid_me.glb', height: 2 },
    anims: droidAnims('./assets/models/characters/ares_droid/ares_droid_me.glb')
  },
  helios_me: {
    id: 'helios_me', name: t('npc.helios_me.name'), role: t('npc.helios_me.role'), kind: 'fbx',
    model: { url: './assets/models/characters/helios_technician/helios_v4.glb', height: 1.8 },
    anims: heliosAnims('./assets/models/characters/helios_technician/helios_v4.glb')
  },
  helios_mix: {
    id: 'helios_mix', name: t('npc.helios_mix.name'), role: t('npc.helios_mix.role'), kind: 'fbx',
    model: { url: './assets/models/characters/helios_technician/helios_v4.glb', height: 1.8 },
    anims: heliosAnims('./assets/models/characters/helios_technician/helios_v4.glb')
  }
};
// Keep the original shared NPC-copy look and old GG assets intact. Only Noah
// receives the owner-approved fitted V2 model; generic civilians keep the old look.
export const LEGACY_NOA_COPY = CHARACTERS.noa;
// Keep the previously accepted fitted model as an explicit preview/rollback
// definition; civilian fallback remains LEGACY_NOA_COPY, not either Noah V2.
export const PREVIOUS_NOA_V2 = {
  ...LEGACY_NOA_COPY,
  model: { url: './assets/models/characters/noah_cloud_candidate/noah_rig_v2.glb', height: 1.8 },
  clipLibrary: './assets/models/GG_CLIPS_ONLY.glb',
  peacefulAnimations: true,
  anims: Object.fromEntries(Object.entries(LEGACY_NOA_COPY.anims).map(([key, url]) =>
    [key, url.replace('GG_FULL_ANIM.glb', 'GG_CLIPS_ONLY.glb')]))
};
CHARACTERS.noa={...PREVIOUS_NOA_V2,model:{...PREVIOUS_NOA_V2.model,url:NOAH_INDUSTRIAL_V2_RUNTIME}};
// Named queue civilians have independent appearance definitions; no player flag,
// weapon or hero identity inherited. The shared clip map matches the verified
// prototype1 rig, and the same definitions are selected in Arrival combat.
const queueCivilian=(id,url,z,dialogue)=>NPC(id,t('npc.'+id+'.name'),t('npc.'+id+'.role'),'loc_main',0,z,Math.PI,dialogue,{
 model:{url,height:1.8},clipLibrary:'./assets/models/GG_CLIPS_ONLY.glb',peacefulAnimations:true,
 anims:{...PREVIOUS_NOA_V2.anims,npcFullRun:'./assets/models/GG_CLIPS_ONLY.glb#run_anim2'}
});
CHARACTERS.arrival_queue_marek=queueCivilian('arrival_queue_marek',MAREK_PROTOTYPE1_RUNTIME,-3.3,'arrival_queue.waiting');
CHARACTERS.emil_sato=queueCivilian('emil_sato',EMIL_PROTOTYPE1_RUNTIME,-4.6,'emil_sato.hub');
// Ordinary guards retain their original Aegis Nova. Horizon is a separate
// officer appearance, selected per placement, with old Aegis on load failure.
export const PREVIOUS_AEGIS_GUARD=CHARACTERS.guard;
const horizonShared='./assets/models/GG_CLIPS_ONLY.glb';
CHARACTERS.guard_officer={...PREVIOUS_AEGIS_GUARD,
 id:'guard_officer',name:t('npc.guard_officer.name'),role:t('npc.guard_officer.role'),
 model:{...PREVIOUS_AEGIS_GUARD.model,url:AEGIS_HORIZON_GUARD_RUNTIME},
 clipLibrary:horizonShared,
 anims:Object.fromEntries(Object.entries(PREVIOUS_AEGIS_GUARD.anims).map(([k,url])=>[k,horizonShared+'#'+url.split('#')[1]]))};
// The second checkpoint guard shares the appearance and existing action library.
CHARACTERS.arrival_patrol_b={...CHARACTERS.guard,id:'arrival_patrol_b',name:t('npc.guard.name'),role:t('npc.guard.role')};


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
    clipLibrary: './assets/models/GG_CLIPS_ONLY.glb',
    anims: {
      idle: './assets/models/GG_CLIPS_ONLY.glb#idle_anim2',
      run: './assets/models/GG_CLIPS_ONLY.glb#run_anim2',
      walk: './assets/models/GG_CLIPS_ONLY.glb#walk',
      stop: './assets/models/GG_CLIPS_ONLY.glb#stop_anim2',
      aim: './assets/models/GG_CLIPS_ONLY.glb#aim',
      fire: './assets/models/GG_CLIPS_ONLY.glb#fire',
      fireCrouch: './assets/models/GG_CLIPS_ONLY.glb#fire_crouch_good',
      hit: './assets/models/GG_CLIPS_ONLY.glb#hit_anim2',
      hitCrouch: './assets/models/GG_CLIPS_ONLY.glb#hit',
      death: './assets/models/GG_CLIPS_ONLY.glb#death_anim2',
      deathCrouch: './assets/models/GG_CLIPS_ONLY.glb#death_crouch',
      deathFall: './assets/models/GG_CLIPS_ONLY.glb#death_fall',
      deathHeadshot: './assets/models/GG_CLIPS_ONLY.glb#death_headshot',
      cover: './assets/models/GG_CLIPS_ONLY.glb#cover',
      crouch: './assets/models/GG_CLIPS_ONLY.glb#crouch',
      pistol_idle: './assets/models/GG_CLIPS_ONLY.glb#pistol_idle',
      melee_idle: './assets/models/GG_CLIPS_ONLY.glb#idle',
      crouchIn: './assets/models/GG_CLIPS_ONLY.glb#crouch_in',
      crouchOut: './assets/models/GG_CLIPS_ONLY.glb#crouch_out',
      grenade: './assets/models/GG_CLIPS_ONLY.glb#rifle_grenade'
    }
  },
  fractal: {
    model: { url: './assets/models/characters/fractal/fractal.glb', height: 1.8 },
    clipLibrary: './assets/models/GG_CLIPS_ONLY.glb',
    peacefulAnimations: true,
    anims: {
      idle: './assets/models/GG_CLIPS_ONLY.glb#idle_anim2',
      run: './assets/models/GG_CLIPS_ONLY.glb#run_anim2',
      walk: './assets/models/GG_CLIPS_ONLY.glb#walk',
      stop: './assets/models/GG_CLIPS_ONLY.glb#stop_anim2',
      aim: './assets/models/GG_CLIPS_ONLY.glb#aim',
      fire: './assets/models/GG_CLIPS_ONLY.glb#fire',
      fireCrouch: './assets/models/GG_CLIPS_ONLY.glb#fire_crouch_good',
      hit: './assets/models/GG_CLIPS_ONLY.glb#hit_anim2',
      hitCrouch: './assets/models/GG_CLIPS_ONLY.glb#hit',
      death: './assets/models/GG_CLIPS_ONLY.glb#death_anim2',
      deathCrouch: './assets/models/GG_CLIPS_ONLY.glb#death_crouch',
      deathFall: './assets/models/GG_CLIPS_ONLY.glb#death_fall',
      deathHeadshot: './assets/models/GG_CLIPS_ONLY.glb#death_headshot',
      cover: './assets/models/GG_CLIPS_ONLY.glb#cover',
      crouch: './assets/models/GG_CLIPS_ONLY.glb#crouch',
      pistol_idle: './assets/models/GG_CLIPS_ONLY.glb#pistol_idle',
      melee_idle: './assets/models/GG_CLIPS_ONLY.glb#idle',
      crouchIn: './assets/models/GG_CLIPS_ONLY.glb#crouch_in',
      crouchOut: './assets/models/GG_CLIPS_ONLY.glb#crouch_out',
      grenade: './assets/models/GG_CLIPS_ONLY.glb#rifle_grenade'
    }
  }
};

/* ── ПРОПСЫ ──────────────────────────────────────────────────────────────
   Плоский индекс по тегу собирает syncRooms выше: модули грузятся лениво, и
   индекс растёт вместе с ними. */

/* ── ПРЕДМЕТЫ ─────────────────────────────────────────────────────────── */
// Ordinary items are authored in assets/data/items.json. Combat statistics,
 // use handlers, equipment and drone modules retain their own existing registries.
const ordinaryItemDefs = Object.fromEntries(Object.entries(ordinaryItemData).map(([id,record]) => [
  id,Object.fromEntries(Object.entries(record).map(([field,value]) => {
    if(field==='nameKey'||field==='descKey')return [field.slice(0,-3),t(value)];
    if(field==='useRef')return ['use',ITEM_USES[value]];
    return [field,value];
  }))
]));
export const ITEMS = {
  ...droneItemDefs,
  ...equipmentItemDefs,
  ...ordinaryItemDefs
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


// Public name/role are data, not a dependency on an NPC having a bespoke model.
// CHARACTERS is a model/animation registry and deliberately does not contain all NPCs.
export function npcGearDefinition(id) {
  const row=Object.hasOwn(npcRoster,id)?npcRoster[id]:null;
  return row&&typeof row==='object'?{gear:row.gear||{},drone:row.drone||null}:{gear:{},drone:null};
}
export function publicNpcIdentity(id, flags={}, nameKey, roleKey) {
  if(typeof id!=='string'||!id||id==='system')return null;
  const row=Object.hasOwn(npcRoster,id)?npcRoster[id]:null;
  const model=Object.hasOwn(CHARACTERS,id)?CHARACTERS[id]:null;
  const name=t(nameKey)||t(row?.name)||t('npc.'+id+'.name')||model?.name||(typeof nameKey==='string'&&!nameKey.startsWith('npc.')?nameKey:null);
  if(!name) return null;
  const role=id==='uni7'&&!flags.uni7_joined ? t('npc.uni7.role_medical')
    : t(roleKey)||t(row?.role)||t('npc.'+id+'.role')||model?.role||'';
  return {id,name,role,color:model?.color||model?.tint||'#ffb457'};
}
