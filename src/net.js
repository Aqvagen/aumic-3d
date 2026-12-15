/* ══════════════════════════════════════════════════════════════════════════
   src/net.js · канал комнаты: WebSocket /__ws поверх serve.py.
   Прототип сетевой связи: connectRoom открывает одно соединение комнаты,
   sendMessage шлёт JSON, onMessage получает JSON. Обрыв — переподключение
   через config.coop.reconnectMs; нет WebSocket в браузере — канал молча
   выключен, и одиночная игра этого не замечает.

   Диагностика (?coop). Адрес сокета собирается из location, поэтому страница
   с телефона по 192.168.x.x идёт в ws://192.168.x.x:8000/__ws, а не в
   127.0.0.1. Печатается только под ?coop и один раз на тип события, кроме
   попытки подключения: она печатается всякий раз, иначе переподключение
   каждые reconnectMs было бы невидимым. Строки:
       [coop] connecting ws://host:8000/__ws room=loc_main
       [coop] open, hello sent
       [coop] recv hello from <id> room=loc_main
       [coop] recv pos from <id> (x, z)
       [coop] close 1006 — reconnect in 2000 ms
       [coop] error: <текст>
   ══════════════════════════════════════════════════════════════════════════ */
import cfg from '../assets/data/config.json' with { type: 'json' };

const COOP = cfg.coop;
const WS_PATH = '/__ws';
const HELLO = 'hello';
const POS = 'pos';

let socket = null;        /* живое соединение либо null */
let room = '';            /* комната для hello: переподключение шлёт тот же id */
let receive = null;       /* обработчик сообщений, пришёл из connectRoom */
let opened = null;        /* обработчик открытия: пришёл из connectRoom */
let retryTimer = 0;       /* запланированное переподключение */
let attempts = 0;         /* сколько раз открывали сокет: номер в логе */

/* ── диагностика (?coop) ──────────────────────────────────────────────────
   Флаг читается здесь, а не передаётся движком: канал сам знает, звали его
   в кооперативе или нет, и в одиночной игре консоль остаётся пустой.
   traced — типы событий, о которых уже сказали: поза идёт 10 раз в секунду,
   и печатать её каждый раз значило бы утопить в логе всё остальное. */
const TRACE = (() => {
  try { return new URLSearchParams(location.search).has('coop'); } catch (e) { return false; }
})();
const traced = new Set();

function line(text) { return '[coop] ' + text; }

/* один раз на тип события: hello, pos, state, ошибка — первая строка каждого */
function trace(key, text) {
  if (!TRACE || traced.has(key)) return;
  traced.add(key);
  console.info(line(text));
}

/* попытка подключения и её конец печатаются всякий раз: их частота и есть
   признак «рвётся каждые 2 секунды» */
function traceAlways(text, level) {
  if (!TRACE) return;
  if (level === 'warn') console.warn(line(text));
  else console.info(line(text));
}

/* комната сравнивается и уходит на сервер без крайних пробелов: id приходит
   из данных мира, но лишний пробел в ?room= не должен делать из одной
   комнаты две разные — иначе партнёры молча расходятся */
function roomId(raw) { return typeof raw === 'string' ? raw.trim() : ''; }

function num(v) { return Number.isFinite(v) ? Math.round(v * 100) / 100 : v; }

/* первое сообщение каждого типа — чтобы было видно, доходит ли канал вообще */
function traceRecv(msg) {
  const id = typeof msg.id === 'string' && msg.id ? msg.id : '—';
  const type = typeof msg.type === 'string' ? msg.type : '?';
  if (type === POS && Number.isFinite(msg.x) && Number.isFinite(msg.z)) {
    trace('recv:' + POS, 'recv pos from ' + id + ' (' + num(msg.x) + ', ' + num(msg.z) + ')');
    return;
  }
  trace('recv:' + type, 'recv ' + type + ' from ' + id + ' room=' + (msg.room ?? '—'));
}

function wsUrl() {
  /* тот же адрес, что и у страницы: сервер отдаёт и файлы, и канал */
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return proto + '//' + location.host + WS_PATH;
}

function scheduleReconnect() {
  if (retryTimer) return;
  retryTimer = setTimeout(() => { retryTimer = 0; open(); }, COOP.reconnectMs);
}

/* открыть одно соединение: hello на открытии, переподключение на обрыве */
function open() {
  if (typeof WebSocket !== 'function') { trace('no-ws', 'WebSocket нет — канал выключен'); return; }
  if (socket) return;
  if (!room) { trace('no-room', 'пустой id комнаты — канал выключен, hello не уходит'); return; }
  const url = wsUrl();
  attempts++;
  traceAlways('connecting ' + url + ' room=' + room + (attempts > 1 ? ' (попытка ' + attempts + ')' : ''));
  let ws;
  try { ws = new WebSocket(url); }
  catch (e) { traceAlways('error: ' + ((e && e.message) || e), 'warn'); scheduleReconnect(); return; }
  socket = ws;
  ws.onopen = () => {
    if (ws !== socket) return;
    let sent = false;
    try { ws.send(JSON.stringify({ type: HELLO, room })); sent = true; } catch (e) {
      traceAlways('error: hello не ушёл: ' + ((e && e.message) || e), 'warn');
    }
    if (sent) traceAlways('open, hello sent');
    /* канал открыт: движок сам представляется и отдаёт позу, иначе новый
       партнёр не узнает о герое до следующего тика */
    if (typeof opened === 'function') { try { opened(); } catch (e) { if (TRACE) console.error(line('open handler:'), e); } }
  };
  ws.onmessage = e => {
    if (ws !== socket) return;
    let msg;
    try { msg = JSON.parse(e.data); } catch (err) { traceAlways('error: чужое сообщение не разобрано', 'warn'); return; }
    if (!msg || typeof msg !== 'object') return;
    if (TRACE) traceRecv(msg);
    if (receive) receive(msg);
  };
  ws.onclose = ev => {
    /* закрыл старый сокет не connectRoom, а сам сервер: ждём и пробуем снова.
       Код и причина печатаются всегда: именно они говорят, рвёт ли канал
       сервер, сеть или наша же смена комнаты */
    if (ws !== socket) return;
    socket = null;
    traceAlways('close ' + (ev && ev.code) + (ev && ev.reason ? ' ' + ev.reason : '')
      + ' — reconnect in ' + COOP.reconnectMs + ' ms');
    scheduleReconnect();
  };
  ws.onerror = () => {
    /* событие error не несёт причины — код приходит в close следом за ним */
    traceAlways('error: сокет упал', 'warn');
    try { ws.close(); } catch (e) {}
  };
}

/**
 * Подключиться к своей комнате. Комната сменилась — соединение заменяется,
 * старый hello не переиспользуется: сервер различает клиентов по соединению.
 * @param {string} roomId id комнаты, уходит на сервер в hello
 * @param {(msg: object) => void} onMessage обработчик каждого сообщения
 * @param {(() => void)|null} [onOpen] вызывается на каждом (пере)подключении:
 *   канал открыт и можно сразу отдать своё приветствие и позу
 */
export function connectRoom(roomName, onMessage, onOpen) {
  receive = typeof onMessage === 'function' ? onMessage : null;
  opened = typeof onOpen === 'function' ? onOpen : null;
  const next = roomId(roomName);
  if (socket && room === next) return;      /* та же комната: соединение живёт */
  if (room !== next) attempts = 0;          /* новая комната — счёт попыток заново */
  room = next;
  if (socket) {
    const old = socket;
    socket = null;                           /* чужой onclose не забудет нового */
    try { old.close(); } catch (e) {}
  }
  clearTimeout(retryTimer); retryTimer = 0;
  open();
}

/**
 * Отправить объект как JSON. Соединения нет или оно закрыто — сообщение
 * пропадает: одиночная игра не должна ждать сети.
 * @param {object} obj сообщение; разбор делает партнёр
 * @returns {boolean} ушло ли сообщение в сокет
 */
export function sendMessage(obj) {
  if (!socket || socket.readyState !== 1) { trace('send-lost', 'канал закрыт — сообщения не уходят'); return false; }
  try { socket.send(JSON.stringify(obj)); } catch (e) { traceAlways('error: сообщение не ушло: ' + ((e && e.message) || e), 'warn'); return false; }
  return true;
}

/* ── канал правок (?dev) ───────────────────────────────────────────────────
   Второй сокет того же адреса /__ws: сервер (serve.py) следит за данными мира
   и присылает {"type": "changed", "path": "world/arrival.json"}. Соединение
   отдельное от комнаты: hello не шлётся, своего id у канала нет, и ведущим
   комнаты сервер его не считает. Обрыв — переподключение через
   config.coop.reconnectMs; нет WebSocket в браузере — канал молча выключен,
   и без ?dev о нём никто не спрашивает. */
let devSocket = null;     /* живое соединение правок либо null */
let devHandler = null;    /* обработчик changed, пришёл из connectDev */
let devRetry = 0;         /* запланированное переподключение канала */

function openDev() {
  if (!devHandler || devSocket || devRetry) return;
  if (typeof WebSocket !== 'function') return;
  let ws;
  try { ws = new WebSocket(wsUrl()); } catch (e) {
    traceAlways('dev error: ' + ((e && e.message) || e), 'warn');
    scheduleDevReconnect();
    return;
  }
  devSocket = ws;
  ws.onmessage = e => {
    if (ws !== devSocket) return;
    let msg;
    try { msg = JSON.parse(e.data); } catch (err) { return; }
    /* прочие пакеты комнаты (позы, hello, leave) канал правок не трогает */
    if (!msg || msg.type !== 'changed' || typeof msg.path !== 'string') return;
    try { devHandler(msg.path); } catch (err) { console.error('[dev] обработчик правки упал:', err); }
  };
  ws.onclose = () => {
    if (ws !== devSocket) return;
    devSocket = null;
    scheduleDevReconnect();
  };
  ws.onerror = () => { try { ws.close(); } catch (e) {} };
}

function scheduleDevReconnect() {
  if (devRetry || !devHandler) return;
  devRetry = setTimeout(() => { devRetry = 0; openDev(); }, COOP.reconnectMs);
}

/**
 * Подключиться к каналу правок данных мира (?dev=1). Отдельное соединение
 * /__ws: сервер рассылает changed при изменении файлов assets/data.
 * @param {(path: string) => void} onChanged путь от assets/data, например
 *   'world/arrival.json'; что делать с правкой, решает движок
 */
export function connectDev(onChanged) {
  devHandler = typeof onChanged === 'function' ? onChanged : null;
  openDev();
}
