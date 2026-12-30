/* ══════════════════════════════════════════════════════════════════════════
   src/world/fabrics/jscode.js · объект, описанный своим JS-кодом из папки.
   Код лежит в assets/props-code/<id>.js, ссылка на него — определение
   библиотеки assets/data/props-library.json:
     { "lift_b04": { "name": "…", "source": { "type": "js", "file": "lift_b04" } } }
   Текст отдаёт serve.py (GET /__code?id=<id>), в игре его собирает эта фабрика,
   в редакторе уровней он же правится и проверяется (POST /__code,
   /__code_check). Отсюда — три особенности выполнения:
   1) импорт three вырезается. Код может начинаться строкой
      import * as THREE from 'three' или с CDN-адреса three.module.js, но в
      кадре должен остаться один экземпляр THREE, и он приходит параметром:
      строки импорта three удаляются до компиляции, прочие импорты остаются —
      это ошибка кода, и она видна при компиляции;
   2) тело — функция с аргументами THREE и palette (new Function). Нет
      завершающего return — дописывается запасной, и он выбирает главную
      функцию по результату, а не по имени: объявленные функции перебираются
      по одной — сначала create, затем create…, затем остальные в порядке
      файла — и берётся первая, чей результат похож на объект (объект Three.js
      заворачивается в { group }, готовое { group, … } отдаётся как есть).
      Имя ничего не доказывает: createMaterials вернёт материалы, перебор
      пойдёт дальше к createElevator; объявлений нет и return нет — код
      отвергается;
   3) результат нормализуется: { group, update, open, close, action, actions }
      либо THREE.Group (тогда update нет). Возврат всегда этой формы, где
      отсутствующие функции — null: билдер не проверяет форму сам.
      action — главное действие объекта («нажали — сработало»): первая найденная
      функция из ACTION_NAMES, имя кода при этом не переименовывается; actions —
      карта { имя: функция }, если код вернул её объектом.
   Ошибка выполнения (нет файла, не компилируется, упало, вернуло не объект)
   — null и одна строка в консоль на имя: билдер предупредит и пропустит
   объект, комната соберётся. Ни чисел, ни цветов здесь нет.
   ══════════════════════════════════════════════════════════════════════════ */

/* путь чтения кода: тот же эндпоинт, что у редактора уровней */
const CODE_API = '/__code';

/* Строки импорта three: модуль передаётся параметром, поэтому обе формы —
   пакетная и CDN-адрес three.module.js — вырезаются целиком. Импорт в одну
   строку (обычная запись); многострочный import останется и даст ошибку
   компиляции — это видно в редакторе, а не молча. */
const THREE_IMPORT = new RegExp(
  '^[ \\t]*import\\s+(?:[^;]*?\\sfrom\\s+)?[\'"]https?://cdn\\.jsdelivr\\.net/npm/three[^\'"]*[\'"][ \\t]*;?[ \\t]*$'
  + '|^[ \\t]*import\\s+(?:[^;]*?\\sfrom\\s+)?[\'"]three[\'"][ \\t]*;?[ \\t]*$',
  'gm'
);

/* Объявление функции в тексте кода: `function имя(`, `function имя (` (пробел
   перед скобкой необязателен — это та же запись) и `const имя = (`. Группа 1 —
   имя при function, группа 2 — при const. Проход один и в порядке текста,
   поэтому первое совпадение и есть первое объявление в файле. */
const FUNCTION_FORM = /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(|\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*\(/g;

/* имена главного действия: первая найденная функция становится action. Порядок
   списка — приоритет; имя в коде не переименовывается, open/close остаются как
   были, action только добавляется к результату */
const ACTION_NAMES = ['action', 'toggle', 'activate', 'interact', 'use'];

/* Комментарии к поиску имени не относятся: в них код не исполняется, а слова
   вида «function create(» в пояснении иначе дали бы ложное имя. «//» внутри
   адреса (https://…) комментарием не считается — перед ним стоит «:». */
const COMMENT = /\/\*[\s\S]*?\*\/|(^|[^:\w])\/\/[^\n]*/gm;

/* имена, о которых уже ругались: одна строка в консоль на код, а не на кадр */
const reported = new Set();

/* ── служебное ─────────────────────────────────────────────────────────── */
function reportOnce(name, err) {
  if (reported.has(name)) return;
  reported.add(name);
  const reason = err && err.message ? err.message : String(err);
  console.error('[jscode] код «' + name + '» не собран: ' + reason);
}

function isObject3D(v) { return !!v && typeof v === 'object' && v.isObject3D === true; }

function callableOf(obj, key) {
  return typeof obj[key] === 'function' ? obj[key].bind(obj) : null;
}

/* главное действие объекта: первая функция из ACTION_NAMES. Имя — только
   порядок попыток: toggle, возвращённый кодом, становится action, а сам toggle
   остаётся на месте (open/close не трогаются) */
function actionOf(obj) {
  for (const name of ACTION_NAMES) {
    if (typeof obj[name] === 'function') return obj[name].bind(obj);
  }
  return null;
}

/* карта действий { имя: функция }: копия с привязкой к объекту, нечисловые и
   не-функции пропускаются. Нет объекта или в нём нет ни одной функции — null */
function actionsOf(obj) {
  const raw = obj.actions;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  let any = false;
  for (const key of Object.keys(raw)) {
    if (typeof raw[key] !== 'function') continue;
    out[key] = raw[key].bind(obj);
    any = true;
  }
  return any ? out : null;
}

/* выполнение без импорта three: строки импорта three вырезаны, тело — функция */
function stripThreeImports(text) {
  return String(text).replace(THREE_IMPORT, '');
}

/* текст без комментариев — только для поиска имени, выполняется исходный */
function withoutComments(text) {
  return String(text).replace(COMMENT, (match, lead) => lead || '');
}

/* объявленные функции в порядке текста: проход один, FUNCTION_FORM идёт
   по тексту слева направо, поэтому список — порядок объявлений в файле.
   Пустой список — объявлений нет */
function declaredNames(text) {
  const names = [];
  const src = withoutComments(text);
  FUNCTION_FORM.lastIndex = 0;
  let found = FUNCTION_FORM.exec(src);
  while (found !== null) {
    names.push(found[1] || found[2]);
    found = FUNCTION_FORM.exec(src);
  }
  return names;
}

/* порядок перебора: create, затем create…, затем остальные — как объявлены.
   Само имя ничего не решает (createMaterials отдаёт материалы, а кабину
   собирает createElevator), это только порядок попыток */
function attemptOrder(names) {
  const order = names.indexOf('create') === -1 ? [] : ['create'];
  names.forEach((name) => {
    if (name !== 'create' && name.indexOf('create') === 0) order.push(name);
  });
  names.forEach((name) => {
    if (order.indexOf(name) === -1) order.push(name);
  });
  return order;
}

/* имя для служебных переменных дописанного return: такого слова в тексте кода
   нет, поэтому объявление не столкнётся с его const/let. Проверка по вхождению
   подстроки — строже, чем по целому слову, и этого достаточно */
function freeName(text, base) {
  let name = base;
  let i = 1;
  while (text.indexOf(name) !== -1) {
    name = base + i;
    i += 1;
  }
  return name;
}

/* результат вызова одной функции: объект Three.js заворачивается в { group },
   готовое { group, update, open, close } отдаётся как есть (функции при нём),
   всё остальное — null, и перебор идёт к следующей функции */
function pickedResult(value) {
  if (isObject3D(value)) return { group: value };
  if (value && typeof value === 'object' && isObject3D(value.group)) return value;
  return null;
}

/* последняя значимая строка — return: код возвращает объект сам */
function returnsItself(text) {
  const lines = String(text).split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (line === '') continue;
    return line.indexOf('return') === 0;
  }
  return false;
}

/* дописанный return: пробует функции по порядку attemptOrder и возвращает
   первое, что прошло pickedResult; ничего — return null, и причину называет
   единственный лог вызывающего. Падение одной функции перебор не обрывает:
   первая ошибка кладётся в record (имя параметра — freeName) */
function pickReturn(order, record, pick, local) {
  const tries = order.map((name) =>
    'try {\n'
    + '  var ' + local + ' = ' + pick + '(' + name + '({ palette }));\n'
    + '  if (' + local + ') return ' + local + ';\n'
    + '} catch (err) { if (' + record + '.length === 0) ' + record + '.push(err); }\n'
  ).join('');
  return tries + 'return null;\n';
}

/* причина отказа запасного return: испробованные имена и первая ошибка */
function noObjectReason(order, failed) {
  const first = failed.length ? failed[0] : null;
  const reason = first ? (first.message ? first.message : String(first)) : '';
  return 'ни одна функция не вернула объект: ' + order.join(', ')
    + (reason ? '; первая ошибка — ' + reason : '');
}

/* результат кода → { group, update, open, close, action, actions }; null — формы нет */
function normalize(result) {
  if (isObject3D(result)) {
    return { group: result, update: null, open: null, close: null, action: null, actions: null };
  }
  if (!result || typeof result !== 'object') return null;
  const group = isObject3D(result.group) ? result.group : null;
  if (!group) return null;
  return {
    group: group,
    update: callableOf(result, 'update'),
    open: callableOf(result, 'open'),
    close: callableOf(result, 'close'),
    action: actionOf(result),
    actions: actionsOf(result)
  };
}

/* Имя файла кода: та же маска, что CODE_NAME на сервере (serve.py). Проверяется
   до сборки пути из данных — никаких «../» в адрес попасть не может. */
const CODE_FILE_NAME = /^[A-Za-z0-9_-]+$/;

// Public player builds resolve code from the shipped package, including a
// nested static host path. The editor and co-op retain the live server path.
function publicPlayerDemo() {
  try {
    const q = new URLSearchParams(location.search);
    return q.has('demo') && !q.has('dev') && !q.has('coop');
  } catch (_) { return false; }
}

async function fetchCode(name) {
  if (publicPlayerDemo()) {
    if (!CODE_FILE_NAME.test(name)) throw new Error('недопустимое имя файла кода');
    const file = new URL('../../../assets/props-code/' + name + '.js', import.meta.url);
    const res = await fetch(file.href);
    if (!res.ok) throw new Error('текст кода не прочитан: ' + file.pathname + ' → HTTP ' + res.status);
    return res.text();
  }
  const url = CODE_API + '?id=' + encodeURIComponent(name);
  let apiError;
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (res.ok) return res.text();
    apiError = url + ' → HTTP ' + res.status;
  } catch (err) {
    apiError = url + ' → ' + (err && err.message ? err.message : String(err));
  }
  /* /__code отдаёт только serve.py: на статике (GitHub Pages) тот же файл
     читается напрямую из assets/props-code. Это фолбэк, серверный путь выше
     остаётся первым и его поведение не меняется. */
  if (!CODE_FILE_NAME.test(name)) {
    throw new Error('текст кода не прочитан: ' + apiError);
  }
  const file = new URL('../../../assets/props-code/' + name + '.js', import.meta.url);
  const res = await fetch(file.href, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error('текст кода не прочитан: ' + apiError +
      '; ' + file.pathname + ' → HTTP ' + res.status);
  }
  return res.text();
}

/* ── ПУБЛИЧНОЕ ─────────────────────────────────────────────────────────── */
/**
 * Собирает объект из кода assets/props-code/<id>.js.
 * Низ собранного объекта — на y = 0, центр — на (0, 0): место в комнате
 * ставит билдер, как у всех фабрик.
 * @param {string} name имя кода — поле source.file определения библиотеки
 * @param {{ THREE: object, palette?: object }} ctx модуль Three.js и палитра
 *   модуля; THREE обязателен, palette уходит в код как есть
 * @returns {Promise<{ group: object, update: (function(number): void)|null,
 *   open: (function(): void)|null, close: (function(): void)|null,
 *   action: (function(): void)|null, actions: Object<string, Function>|null }|null>}
 *   null — файла нет, код не компилируется, упал или вернул не объект с group
 */
export async function createFromCode(name, ctx) {
  const id = typeof name === 'string' ? name.trim() : '';
  const context = ctx && typeof ctx === 'object' ? ctx : {};
  const { THREE } = context;
  const palette = context.palette && typeof context.palette === 'object' ? context.palette : null;
  /* имя проверяет билдер: без него код не найти, объект пропускается */
  if (!id) return null;
  if (!THREE || typeof THREE.Group !== 'function') {
    throw new Error('[jscode] передан не модуль THREE');
  }

  let text = null;
  try {
    text = await fetchCode(id);
  } catch (err) {
    reportOnce(id, err);
    return null;
  }

  /* есть ли за кем идти, решается до компиляции: дописанный return перебирает
     объявленные функции, поэтому их имена нужны текстом, а не при вызове */
  const body = stripThreeImports(text);
  const names = declaredNames(body);
  const ownReturn = returnsItself(body);
  if (!names.length && !ownReturn) {
    reportOnce(id, new Error('в коде нет объявленной функции и нет return: собирать нечем'));
    return null;
  }

  const order = ownReturn ? [] : attemptOrder(names);
  const failed = [];   /* первый отказ перебора — для единственного лога */
  const recordName = freeName(body, '__jscodeRecord');
  const pickName = freeName(body, '__jscodePick');
  const localName = freeName(body, '__jscodeResult');
  const source = order.length
    ? body + '\n' + pickReturn(order, recordName, pickName, localName)
    : body;

  let factory = null;
  try {
    factory = order.length
      ? new Function('THREE', 'palette', recordName, pickName, source)
      : new Function('THREE', 'palette', source);
  } catch (err) {
    reportOnce(id, err);
    return null;
  }

  let result = null;
  try {
    result = order.length ? factory(THREE, palette, failed, pickedResult) : factory(THREE, palette);
  } catch (err) {
    reportOnce(id, err);
    return null;
  }

  const built = normalize(result);
  if (!built) {
    reportOnce(id, new Error(order.length
      ? noObjectReason(order, failed)
      : 'код не вернул group: нужен THREE.Group или { group, update }'));
    return null;
  }
  return built;
}
