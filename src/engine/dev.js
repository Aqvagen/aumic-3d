/* ══════════════════════════════════════════════════════════════════════════
   src/engine/dev.js · канал правок данных (?dev=1): очередь изменённых
   файлов, пауза-дебаунс и разбор пачкой без перезагрузки страницы.
   Подсистемы (мир, диалоги, квесты, словарь, библиотека) приходят сюда
   колбэками reload.* из src/engine.js, поэтому обратного импорта нет.
   Без флага ?dev канал не подключается (DEV=false).
   ══════════════════════════════════════════════════════════════════════════ */

export const DEV = (() => { try { return new URLSearchParams(location.search).has('dev'); } catch (e) { return false; } })();

export function createDevChannel({ debounceMs, reload, rebuildRoom, notify }) {
let devQueue = [];        /* пути изменённых файлов, ещё не разобранные */
let devTimer = 0;         /* запланированный разбор очереди */
let devBusy = false;      /* разбор идёт: новые правки ждут его конца */

/* Свежий JSON данных: сервер отдаёт их с Cache-Control: no-store, поэтому
   ответ не может оказаться прошлой версией файла */
async function devJson(file) {
  const res = await fetch('./assets/data/' + file, { cache: 'no-store' });
  if (!res.ok) throw new Error('HTTP ' + res.status + ': ' + file);
  return res.json();
}


/* одна правка: применена ли (false — читать нечего либо файл не тот) */
async function applyDevFile(file) {
  if (file === 'world/links.json') return reload.links(await devJson(file));
  if (file.startsWith('world/')) {
    /* не объявленный модуль или modules.json: сбрасывать нечего */
    return reload.module(file.slice('world/'.length).replace(/\.json$/, ''));
  }
  if (file === 'dialogs.json') return reload.dialogues(await devJson(file));
  if (file === 'quests.json') return reload.quests(await devJson(file));
  if (file.startsWith('lang/ru/')) {
    /* словарь разбит на части: правка любой перечитывает все и сливает снова */
    const merged = {};
    for (const name of reload.ruParts) Object.assign(merged, await devJson('lang/ru/' + name));
    if (!reload.dictionary('ru', merged)) return false;
    reload.labels();
    return true;
  }
  if (file === 'props-library.json') return reload.library(await devJson(file));
  if (file === 'npcs.json') return true;
  return false;
}

/* Разбор пачки правок: комнату пересобираем один раз, тост — на каждый
   файл, и только после успешной пересборки. Ошибка одного файла (битый JSON,
   не тот формат) не отменяет остальные и не роняет игру. */
async function flushDevQueue() {
  devTimer = 0;
  devBusy = true;
  try {
    const applied = [];
    let rebuild = false;
    while (devQueue.length) {
      const file = devQueue.shift();
      try {
        if (!(await applyDevFile(file))) continue;
        applied.push(file);
        if (file.startsWith('world/') || file === 'props-library.json' || file === 'npcs.json') {
          rebuild = true;
        }
      } catch (err) {
        console.error('[dev] правка не применена: ' + file, err);
      }
    }
    if (rebuild) await rebuildRoom();
    for (const file of applied) notify(file);
  } catch (err) {
    console.error('[dev] комната не пересобрана:', err);
  } finally {
    devBusy = false;
  }
  if (devQueue.length && !devTimer) scheduleDevFlush();
}

function scheduleDevFlush() {
  if (devTimer || devBusy) return;
  devTimer = setTimeout(flushDevQueue, debounceMs);
}

/* правка на сервере: файл — в очередь, разбор — пачкой */
function devChanged(path) {
  const file = typeof path === 'string' ? path.replace(/^\/+/, '') : '';
  if (!file) return;
  if (!devQueue.includes(file)) devQueue.push(file);
  scheduleDevFlush();
}


  return { changed: devChanged };
}
