/* ══════════════════════════════════════════════════════════════════════════
   src/core/host.js · слой исполнения правил: локально и по сети.
   Действие игрока — намерение (src/core/intents.js). Кто и где его исполняет,
   решает host, а интерфейс у всех режимов один:

       host.dispatch(intent) → {ok, error, events} (он же Promise)
       host.onResult(cb)     → отписка (результат из канала приходит позже)

   local  — всё в этом окне, синхронно;
   net    — окно игрока: сюжетное намерение уходит ВЕДУЩЕМУ, личное остаётся
            в этом окне. Ответ ведущего (intentResult) и
            изменённое состояние (state diff) приходят из канала. Правила
            здесь повторно не исполняются: иначе два окна играли бы две копии
            сюжета — та самая беда, которую ведущий и лечит;
   remote — мир без экрана: тот же net host, но ведущий в нём всегда он сам.

   Ведущий — первый подключённый клиент: его называет сервер (serve.py, пакет
   leader) по порядку hello. Ведущий применяет намерения всех окон, рассылает
   результат и diff, транслирует диалог и отдаёт новичку сюжет на его hello.
   Ведущий ушёл — сервер передаёт ведение следующему подключённому.

   Локально результат известен сразу: у local и у ведущего поля .ok/.error/
   .events доступны синхронно (обёртки core.js читают их без await). У
   остальных окон ответ придёт из канала: до него поля пусты, а await его
   дожидается. Пока сервер не назвал ведущего (hello ещё не ушёл, сервера
   нет), окно исполняет намерения у себя — как в одиночной игре.
   ══════════════════════════════════════════════════════════════════════════ */

import { applyIntent } from './intents.js';
import { getState, patchState, stateBus } from './state.js';

/* ── пакеты канала ────────────────────────────────────────────────────────
   leader       {id}                 — кто ведёт состояние (шлёт сервер);
   intent       {id,name,payload}    — намерение окна (исполняет ведущий);
   intentResult {id,ok,error,events} — ответ ведущего на намерение;
   state        {diff}               — изменённые ключи корня состояния;
   dialogue     {node, view, from}   — узел диалога (ведёт ведущий);
   dialogue:end {id, from}           — разговор закрыт.
   Сервер эти пакеты не разбирает, кроме hello: по нему он запоминает порядок
   подключений. */
const P_LEADER = 'leader';
const P_INTENT = 'intent';
const P_RESULT = 'intentResult';
const P_STATE = 'state';
const P_DIALOGUE = 'dialogue';
const P_DIALOGUE_END = 'dialogue:end';

/* Ключи, которые ведущий отдаёт новичку на его hello: сюжет общий. Герой,
   сумка и позиция у каждого окна свои — их в снимок не кладём, иначе
   подключение затёрло бы чужую игру. */
const SHARED_KEYS = ['quests', 'flags', 'act', 'log', 'knowledge', 'storyChecks'];
const SHARED_DIFF = new Set([...SHARED_KEYS, 'dialogue']);
/* В обе стороны действует один контракт. Новое намерение по умолчанию
   остаётся у игрока, пока его явно не включили в общий сюжет. */
const SHARED_INTENTS = new Set([
  'talk', 'talkChoose', 'talkAdvance', 'talkEnd', 'questStart', 'questAdvance', 'setFact', 'checkSkill', 'readCodex', 'readKnowledge', 'arrivalRoomEntered'
]);

/* flags — накопленные факты (loc:/found:/read:/fact): они только ставятся.
   Слияние «поверх» не отнимает у окна собственные находки, а факты ведущего
   доносит. Прочие общие ключи приходят целиком, включая статус наряда. */
const ADDITIVE = new Set(['flags']);

/* идёт применение чужого diff: ведущий в это время не рассылает своё,
   иначе два окна бесконечно гоняли бы один и тот же пакет */
let suppressed = 0;

const isPlain = v => !!v && typeof v === 'object' && !Array.isArray(v);

/* значение уходит за пределы окна: живая ссылка успела бы измениться,
   пока пакет летит */
function clone(value) {
  if (value === null || typeof value !== 'object') return value;
  if (typeof structuredClone === 'function') {
    try { return structuredClone(value); } catch (e) { /* ниже JSON */ }
  }
  try { return JSON.parse(JSON.stringify(value)); } catch (e) { return value; }
}

/* Сохраняем ссылки UI на наряды. Поля, которых в новом снимке нет, удаляем. */
function mergeInto(target, source) {
  if (!isPlain(target) || !isPlain(source)) return clone(source);
  for (const key of Object.keys(target)) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) delete target[key];
  }
  for (const [key, value] of Object.entries(source)) {
    target[key] = isPlain(target[key]) && isPlain(value) ? mergeInto(target[key], value) : clone(value);
  }
  return target;
}

/* намерение принимается строкой или объектом {name|intent, payload, ctx} */
function normalize(intent) {
  if (typeof intent === 'string') return { name: intent, payload: {}, ctx: {}, id: null, from: null };
  const msg = intent && typeof intent === 'object' ? intent : {};
  return {
    name: msg.name || msg.intent || '',
    payload: isPlain(msg.payload) ? msg.payload : {},
    ctx: isPlain(msg.ctx) ? msg.ctx : {},
    id: typeof msg.id === 'string' ? msg.id : null,
    from: typeof msg.from === 'string' ? msg.from : null
  };
}

/* ответ обработчика приводится к контракту: отказ — {ok:false}, не исключение */
function finish(raw) {
  const out = raw && typeof raw === 'object' ? raw : {};
  const result = {
    ok: out.ok !== false,
    error: out.error ?? null,
    events: Array.isArray(out.events) ? out.events.filter(Boolean) : []
  };
  if ('result' in out) result.result = out.result;
  return result;
}

/* промис, у которого поля результата доступны уже сейчас: локальное
   исполнение синхронно, а ждать нужно только сети */
function resultPromise(result) {
  const out = Promise.resolve(result);
  out.ok = result.ok;
  out.error = result.error;
  out.events = result.events;
  if ('result' in result) out.result = result.result;
  return out;
}

/* ответа ещё нет: его принесёт канал. Поля .ok/.error/.events появятся только
   у того, кто дождался — так и задумано у окон, которые не ведут игру. */
function pendingResult() {
  let settle = () => {};
  const promise = new Promise(resolve => { settle = resolve; });
  return { promise, settle };
}

function notify(subs, result) {
  for (const cb of subs) {
    try { cb(result); } catch (e) { console.error('[host]', e); }
  }
}

/* события исполненного намерения — на шину состояния того окна, где оно
   исполнено: экран партнёра реагирует так же, как на своё */
function emitEvents(bus, events) {
  for (const ev of events) {
    const type = ev && typeof ev === 'object' && ev.type ? ev.type : 'event';
    const payload = ev && typeof ev === 'object' && 'payload' in ev ? ev.payload : ev;
    bus.emit(type, payload);
  }
}

function stateApi(state) {
  if (state && typeof state.patchState === 'function' && typeof state.getState === 'function') return state;
  return { getState, patchState };
}

function busApi(bus) {
  return bus && typeof bus.on === 'function' ? bus : stateBus;
}

/* Отпечатки ключей корня. Шина 'change' видит только присвоение ключа верхнего
   уровня, а правила правят вложенные поля (State.quests[q].stage++,
   State.player.hp, State.flags[x]) — событие при этом не приходит. Поэтому
   diff считается по значениям: корень мал, а потерять наряд дороже. */
function keyPrints(state) {
  const out = new Map();
  for (const key of SHARED_DIFF) {
    try { out.set(key, JSON.stringify(state[key])); } catch (e) { out.set(key, null); }
  }
  return out;
}

function changedKeys(before, state) {
  const keys = [];
  for (const key of SHARED_DIFF) {
    const now = (() => { try { return JSON.stringify(state[key]); } catch (e) { return null; } })();
    if (!before.has(key) || before.get(key) !== now) keys.push(key);
  }
  return keys;
}

/* diff корня: изменившиеся ключи уходят целиком. Частичная разница срезала бы
   поле, которого нет в пакете, — наряд потерял бы status, обновив stage. */
function rootDiff(state, keys) {
  const diff = {};
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(state, key)) continue;
    diff[key] = clone(state[key]);
  }
  return diff;
}

/* чужой diff состояния: patchState, без повторного dispatch — иначе окно
   разослало бы то же самое назад и пакет ходил бы по кругу */
function applyDiff(S, diff, onDiff) {
  if (!isPlain(diff)) return false;
  const keys = Object.keys(diff);
  suppressed++;
  try {
    S.patchState(state => {
      for (const [key, value] of Object.entries(diff)) {
        state[key] = ADDITIVE.has(key) && isPlain(state[key])
          ? { ...state[key], ...clone(value) }
          : mergeInto(state[key], value);
      }
      return state;
    });
  } finally {
    suppressed--;
  }
  /* экран узнаёт об изменении тем же путём, что и о своём действии */
  if (typeof onDiff === 'function') {
    try { onDiff(keys); } catch (e) { console.error('[host]', e); }
  }
  return true;
}

/**
 * Локальный host: правила исполняются в этом окне, синхронно.
 * Подписан на stateBus, но ничего не рассылает: рассылать локально некуда.
 * @param {object} [intents] реестр намерений {applyIntent} (по умолчанию боевой)
 * @param {object} [state] контейнер {getState, patchState} (по умолчанию боевой)
 * @param {object} [bus] шина состояния (по умолчанию stateBus)
 * @returns {object} host
 */
export function createLocalHost(intents, state, bus) {
  const I = intents && typeof intents.applyIntent === 'function' ? intents : { applyIntent };
  const S = stateApi(state);
  const B = busApi(bus);
  const subs = new Set();
  let changed = [];

  const offChange = B.on('change', key => { if (!changed.includes(key)) changed.push(key); });

  const host = {
    mode: 'local',
    leaderId: null,
    /* у локального окна ведущего нет: всё исполняется здесь и делиться нечем */
    isLeader() { return true; },
    actor() { return null; },
    shareDialogue() { return false; },
    shareDialogueEnd() { return false; },
    shareState() { return false; },
    dispatch(intent) {
      const msg = normalize(intent);
      changed = [];
      const result = finish(I.applyIntent(msg.name, msg.payload, msg.ctx));
      notify(subs, result);
      return resultPromise(result);
    },
    onResult(cb) {
      if (typeof cb !== 'function') return () => {};
      subs.add(cb);
      return () => subs.delete(cb);
    },
    /* что изменило последнее намерение — для наблюдения, не для рассылки */
    lastChanges() { return changed.slice(); },
    dispose() { offChange(); subs.clear(); }
  };
  return host;
}

/**
 * Оконный host сети: ведущий исполняет правила и рассылает результат, остальные
 * окна только шлют намерения и применяют пришедший diff.
 *
 * Что делает ведущий: intent{...} → applyIntent → intentResult + state{diff};
 * свой dispatch — то же самое без пакета intent; hello пира → state{сюжет};
 * диалог (shareDialogue) → dialogue{node, view, from}.
 * Что делает остальное окно: dispatch → intent{...} и ждёт ответ; state{diff}
 * применяет к себе; dialogue показывает (см. core.js, Dialogue._remote).
 *
 * @param {(msg: object) => boolean} send отправить сообщение в канал
 * @param {((receive: Function) => void)|null} [onMessage] канал отдаёт свой
 *   приёмник: host вызывает onMessage(receive)
 * @param {object} [options]
 *   id — id окна; state — контейнер {getState, patchState}; bus — шина состояния;
 *   apply — применение намерения; leaderId — кто ведёт сейчас;
 *   leader — true: это мир без экрана, ведущий всегда он (см. attachRemoteHost);
 *   onDiff — экран узнаёт, какие ключи пришли чужим diff;
 *   onTerminal — разовый итог проверки после применения фактов и журнала;
 *   onDialogue / onDialogueEnd — пришёл узел диалога от ведущего.
 * @returns {object} host
 */
export function createNetHost(send, onMessage, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const S = stateApi(opts.state);
  const B = busApi(opts.bus);
  const transmit = typeof send === 'function' ? send : null;
  const apply = typeof opts.apply === 'function'
    ? opts.apply
    : intent => applyIntent(intent.name, intent.payload, intent.ctx);
  const id = typeof opts.id === 'string' && opts.id
    ? opts.id
    : 'net-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  const onDiff = typeof opts.onDiff === 'function' ? opts.onDiff : null;
  const onDialogue = typeof opts.onDialogue === 'function' ? opts.onDialogue : null;
  const onDialogueEnd = typeof opts.onDialogueEnd === 'function' ? opts.onDialogueEnd : null;
  const alwaysLeader = opts.leader === true;      /* мир: ведёт безусловно */
  let leaderId = typeof opts.leaderId === 'string' && opts.leaderId ? opts.leaderId : null;
  const subs = new Set();
  const pending = new Map();       /* id намерения → как ответить */
  let seq = 0;
  let actor = null;                /* кто породил исполняемое сейчас намерение */
  let outgoing = null;             /* буфер диалога на время применения */

  /* право рассылать: строго ведущий — иначе окна завели бы эхо друг друга */
  function leads() { return alwaysLeader || leaderId === id; }
  /* исполнять намерение у себя: ведущий либо окно, которому ведущего ещё не
     назвали (сервера нет / hello не ушёл) — ждать ответа не от кого */
  function actsHere() { return leads() || leaderId === null; }

  /* Ведущий применил намерение и рассылает: сначала состояние (State.dialogue
     должен быть у партнёра раньше вида узла), затем ответ инициатору, затем
     диалог — он копился в outgoing, пока шло применение. */
  function applyHere(msg, reqId) {
    const state = S.getState();
    const before = transmit && leads() && SHARED_INTENTS.has(msg.name) ? keyPrints(state) : null;
    const saved = outgoing;              /* вложенный dispatch вернёт свой буфер */
    outgoing = [];
    let out;
    try {
      let raw;
      try { raw = apply(msg); }
      catch (e) { raw = { ok: false, error: (e && e.message) || String(e), events: [] }; }
      const result = finish(raw);
      emitEvents(B, result.events);
      if (before && leads()) {
        const diff = rootDiff(state, changedKeys(before, state));
        try {
          // Повторный бросок виден и при неизменных фактах. В снимок
          // для переподключения разовое событие не попадает.
          const terminal = msg.name === 'checkSkill' && msg.payload.terminal && result.ok && result.result;
          if (Object.keys(diff).length || terminal) {
            transmit({ type: P_STATE, from: id, diff, ...(terminal ? { terminal } : {}) });
          }
          if (reqId) {
            transmit({ type: P_RESULT, id: reqId, from: id, to: actor, ...result });
          }
        } catch (e) { /* канал закрылся: мир всё равно уже изменён */ }
      }
      notify(subs, result);
      out = result;
    } finally {
      const list = outgoing;
      outgoing = saved;
      flushDialogue(list);
    }
    return out;
  }

  /* Чей разговор транслируется: начавший хранится в State.dialogue.actor —
     так поле не теряется, когда узел открывается не в момент применения
     намерения (ветка проверки навыка приходит таймером). */
  function dialogueFrom() {
    const dialogue = S.getState().dialogue;
    if (dialogue && typeof dialogue.actor === 'string' && dialogue.actor) return dialogue.actor;
    return actor || id;
  }

  /* узел диалога всем окнам: from — кто начал разговор (выбор за ним либо за
     ведущим). Во время применения пакет копится: state уходит первым. */
  function shareDialogue(view) {
    if (!leads() || !transmit || !view || typeof view !== 'object') return false;
    const packet = { type: P_DIALOGUE, from: dialogueFrom(), node: view.id, view };
    if (outgoing) { outgoing.push(packet); return true; }
    try { transmit(packet); return true; } catch (e) { return false; }
  }

  function shareDialogueEnd(info) {
    if (!leads() || !transmit) return false;
    const packet = { type: P_DIALOGUE_END, id: info && info.id ? info.id : null, from: dialogueFrom() };
    if (outgoing) { outgoing.push(packet); return true; }
    try { transmit(packet); return true; } catch (e) { return false; }
  }

  function flushDialogue(list) {
    if (!list || !list.length || !transmit) return;
    for (const packet of list) {
      try { transmit(packet); } catch (e) { return; }
    }
  }

  /* ответ на намерение, которое ждало канал */
  function settle(message) {
    const wait = pending.get(message.id);
    if (!wait) return false;
    pending.delete(message.id);
    wait.settle(finish(message));
    return true;
  }

  /* ведущий сменился: ответы, которых ждали от прежнего, уже не придут */
  function dropPending(error) {
    for (const [key, wait] of [...pending]) {
      pending.delete(key);
      const result = { ok: false, error, events: [] };
      wait.settle(result);
      notify(subs, result);
    }
  }

  function setLeader(next) {
    const value = typeof next === 'string' && next ? next : null;
    if (value === leaderId) return leaderId;
    leaderId = value;
    dropPending('leader_changed');
    return leaderId;
  }

  /* новичку — сюжет: наряды, факты, акт, журнал. Герой, сумка и позиция у
     каждого окна свои, поэтому в снимок не входят. */
  function shareState(to) {
    if (!leads() || !transmit) return false;
    const state = S.getState();
    const diff = {};
    for (const key of SHARED_KEYS) {
      if (Object.prototype.hasOwnProperty.call(state, key)) diff[key] = clone(state[key]);
    }
    if (!Object.keys(diff).length) return false;
    try { return transmit({ type: P_STATE, from: id, diff, ...(to ? { to } : {}) }) !== false; }
    catch (e) { return false; }
  }

  /* приём пакета: true — сообщение разобрано здесь и дальше идти не должно */
  function receive(message) {
    if (!message || typeof message !== 'object') return false;
    const type = message.type;
    if (type === P_LEADER) {
      const previous = leaderId;
      setLeader(message.id);
      if (previous && previous !== leaderId && leads()) shareState();
      return true;
    }
    if (message.to && message.to !== id) return true;
    if (type === P_STATE) {
      if (alwaysLeader) return false;          /* миру diff не адресован */
      if (leads() || !leaderId || message.from !== leaderId || !isPlain(message.diff)) return true;
      const keys = Object.keys(message.diff).filter(k => SHARED_DIFF.has(k));
      if (keys.length) applyDiff(S, rootDiff(message.diff, keys), onDiff);
      if (isPlain(message.terminal)) opts.onTerminal?.(message.terminal);
      return true;
    }
    if (type === P_RESULT) return !!leaderId && message.from === leaderId && settle(message);
    if (type === P_INTENT) {
      if (!leads() || !SHARED_INTENTS.has(normalize(message).name)) return true;
      if (message.from === id) return true;    /* своё же намерение вернулось */
      if (suppressed > 0) return true;         /* эхо применения diff */
      const who = actor;
      actor = typeof message.from === 'string' ? message.from : null;
      try { applyHere(normalize(message), typeof message.id === 'string' ? message.id : null); }
      finally { actor = who; }
      return true;
    }
    if (type === P_DIALOGUE) {
      if (!leads() && onDialogue) onDialogue(message);
      return true;
    }
    if (type === P_DIALOGUE_END) {
      if (!leads() && onDialogueEnd) onDialogueEnd(message);
      return true;
    }
    /* hello — не наш пакет, но ведущий на него отвечает снимком сюжета */
    if (type === 'hello' || type === 'sync') {
      if (leads() && message.id && message.id !== id) shareState(message.id);
      return type === 'sync';
    }
    return false;
  }

  const host = {
    mode: 'net',
    id,
    get leaderId() { return leaderId; },
    isLeader: leads,
    /* чьё намерение исполняется сейчас: по нему ведущий понимает, чей диалог
       транслирует — выбор остаётся за начавшим разговор */
    actor() { return actor || id; },
    setLeader,
    dispatch(intent) {
      const msg = normalize(intent);
      if (!actsHere() && SHARED_INTENTS.has(msg.name)) {
        /* не ведущий: намерение исполняет ведущий, ответ придёт из канала */
        const reqId = id + ':' + (++seq);
        const wait = pendingResult();
        pending.set(reqId, wait);
        try {
          if (!transmit || transmit({
              type: P_INTENT,
              id: reqId,
              from: id,
              name: msg.name,
              payload: msg.payload,
              ...(Object.keys(msg.ctx).length ? { ctx: msg.ctx } : {})
            }) === false) settle({ id: reqId, ok: false, error: 'disconnected' });
        } catch (e) {
          settle({ id: reqId, ok: false, error: 'disconnected' });
        }
        return wait.promise;
      }
      const who = actor;
      actor = id;
      try { return resultPromise(applyHere(msg, null)); }
      finally { actor = who; }
    },
    receive,
    shareDialogue,
    shareDialogueEnd,
    shareState,
    onResult(cb) {
      if (typeof cb !== 'function') return () => {};
      subs.add(cb);
      return () => subs.delete(cb);
    },
    dispose() { subs.clear(); dropPending('disconnected'); }
  };

  if (typeof onMessage === 'function') {
    try { onMessage(receive); } catch (e) { console.error('[host]', e); }
  }
  return host;
}

/**
 * Мир сети: тот же net host, но ведущий в нём всегда он сам. Принимает только
 * намерения — diff'ы, ответы и диалог адресованы окнам с экраном.
 * @param {((intent: object) => object)|null} [onApply] применение намерения
 *   (по умолчанию боевой applyIntent)
 * @param {object|null} [intents] реестр намерений {applyIntent}
 * @param {{send?: Function, state?: object, bus?: object, id?: string}} [options]
 *   send — канал рассылки; как третий аргумент можно передать сразу send
 * @returns {object} host
 */
export function attachRemoteHost(onApply, intents, options) {
  const opts = typeof options === 'function'
    ? { send: options }
    : (options && typeof options === 'object' ? options : {});
  const I = intents && typeof intents.applyIntent === 'function' ? intents : { applyIntent };
  const inner = createNetHost(opts.send, null, {
    id: opts.id,
    state: opts.state,
    bus: opts.bus,
    leader: true,
    apply: typeof onApply === 'function'
      ? onApply
      : intent => I.applyIntent(intent.name, intent.payload, intent.ctx)
  });
  return {
    mode: 'remote',
    id: inner.id,
    get leaderId() { return inner.leaderId; },
    isLeader() { return true; },
    actor: inner.actor,
    dispatch: inner.dispatch,
    onResult: inner.onResult,
    receive(message) { return !!message && message.type === P_INTENT && inner.receive(message); },
    shareDialogue: inner.shareDialogue,
    shareState: inner.shareState,
    dispose: inner.dispose
  };
}
