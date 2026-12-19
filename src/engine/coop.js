/* ══════════════════════════════════════════════════════════════════════════
   src/engine/coop.js · совместная игра (?coop): канал комнаты, копия партнёра,
   синхронизация действий объектов, дверей и правил через ведущего.
   Вынесено из src/engine.js без изменения поведения: зависимости (сцена,
   герой, мир, тексты, ядро правил, сеть) приходят аргументами, движок сам
   сюда не импортируется. Без флага ?coop возвращает null и включает
   локальный режим правил.
   ══════════════════════════════════════════════════════════════════════════ */

export function installCoop(deps) {
  const {
    CONFIG, scene, getRoomPlace, getCurrentSpeed, params, shortest, World,
    t, toast, reportActionError, Dialogue, Core, Bus, createNetHost, sendMessage,
    connectRoom, setHostMode, createPartner, setPressShared, setDoorShared
  } = deps;
/* ── совместная игра (?coop) ──────────────────────────────────────────────
   Отдельный блок: без флага ни одно соединение не открывается, и одиночная
   игра сети не замечает.
   Обмен: hello{id,room} — приветствие при каждом (пере)подключении, на чужой
   hello сразу уходит свой pos; pos{id,room,x,y,z,rot,moving} — своя поза (таймер,
   а не кадр: скрытая вкладка кадров не рисует, а позу публиковать обязана);
   act{tag,action,state} — сыгранное нажатие по объекту, objsState{items} —
   снимок состояний объектов в ответ на чужой hello (см. «действия объектов»);
   door{from,to,access} — пройденная дверь-переход (см. «двери-переходы»:
   герой партнёра остаётся, дверь открывается у обоих);
   правило-пакеты (см. src/core/host.js): leader{id} — кто ведёт состояние,
   его называет сервер по порядку hello; intent{name,payload,from} — намерение
   окна, его исполняет ведущий; intentResult{ok,error,events} — ответ ведущего;
   state{diff} — изменившиеся ключи состояния (наряды, диалог, факты, журнал); dialogue
   {node,view,from} и dialogue:end — разговор, который ведёт ведущий. Пакеты
   правил общие для всех окон, комнатой не отсекаются;
   leave сервер шлёт без id — чья вкладка ушла, не понять, поэтому копия
   партнёра снимается по молчанию дольше config.coop.staleMs.
   У каждой вкладки свой id, свою же позу клиент не рисует: копий самого себя
   не бывает. Второй герой — полноценная копия модели игрока со скелетом
   (createPartner в src/world/player.js): у неё свой AnimationMixer и клипы
   idle/run, позу ей задаёт интерполяция к последней присланной точке, а
   анимацию — поле moving (config.coop.moveEps). */
  const enabled = (() => { try { return new URLSearchParams(location.search).has('coop'); } catch (e) { return false; } })();
  if (!enabled) {
    /* без флага правила исполняются в этом окне: сеть не открывается */
    setHostMode('local');
    return null;
  }
  const NET = CONFIG.coop;
  /* id вкладки: время + случайная часть — двум вкладкам одинаковым не стать */
  const myId = String(Date.now()) + '-' + Math.random().toString(36).slice(2, 10);
  const peers = new Map();      /* id партнёра → { avatar, target, moving, seen } */
  let roomId = null, sendTimer = 0;
  /* наружу — только счётчики: вкладка сама говорит, шлёт ли она позу и слышит
     ли чужие (без этого «второго героя не видно» неотличимо от «молчит сеть») */
  const debug = (globalThis.__COOP__ = { id: myId, room: null, peers: [], ghosts: 0, sent: 0, recv: 0, foreign: 0 });

  /* ── диагностика (?coop) ────────────────────────────────────────────────
     Канал (src/net.js) печатает адрес, open/close и первые сообщения своего
     уровня. Здесь — то, чего канал не знает: свой id и комната, выброшенное
     из-за чужой комнаты сообщение, появление и уход копии партнёра. Строка
     на ключ, а не на кадр: поза приходит 10 раз в секунду. */
  const seen = new Set();
  const note = (key, ...args) => {
    if (seen.has(key)) return;
    seen.add(key);
    console.info('[coop]', ...args);
  };
  /* комната сравнивается без крайних пробелов: «loc_main » и «loc_main» —
     одна комната, и расхождение из-за пробела не должно их разводить */
  const roomOf = v => (typeof v === 'string' ? v.trim() : '');

  /* ── правила по сети ────────────────────────────────────────────────────
     Намерение исполняет ВЕДУЩИЙ — первый подключённый, его называет сервер
     пакетом leader. Своё намерение уходит в канал; ответ (intentResult) и
     изменённое состояние (state diff) приходят от ведущего, diff применяется
     к своему State без повторного исполнения правил. Диалог ведущий
     транслирует пакетом dialogue — экран показывает тот же узел, выбор
     остаётся за начавшим разговор и ведущим. Без флага ?coop движок остаётся
     в локальном режиме. */
  const netSend = msg => sendMessage({ ...msg, room: roomId });
  let netReceive = null;
  const netHost = createNetHost(netSend, fn => { netReceive = fn; }, {
    id: myId,
    /* чужой узел диалога: экран показывает его как есть (просмотр — в core.js) */
    onDialogue: msg => Dialogue._remote(msg),
    onDialogueEnd: msg => Dialogue._remoteEnd(msg),
    onTerminal: result => Core.mirrorTerminal(result),
    /* пришёл чужой diff: экран реагирует теми же событиями, что на своё действие */
    onDiff: keys => Core.mirrorDiff(keys)
  });
  setHostMode('net', netHost);
  /* кто ведёт состояние — в диагностике ?coop: по нему видно, почему намерение
     не исполняется в этом окне */
  Object.defineProperty(debug, 'leader', { get: () => netHost.leaderId });
  /* новая игра или загрузка сейва: сюжет ведущего приезжает заново. Окно,
     подключившееся раньше, иначе осталось бы со своей копией нарядов */
  Bus.on('loaded', () => {
    if (!roomId || !netHost.leaderId) return;
    if (netHost.isLeader()) netHost.shareState();
    else netSend({ type: 'sync', id: myId });
  });

  /* копия партнёра: полноценная модель со скелетом и своими клипами
     (createPartner в src/world/player.js). Скелет клонируется, поэтому копия
     не стоит в T-позе; позу ей задаёт сеть, анимацию — moving из пакета позы. */
  function makeAvatar(id) {
    const av = createPartner();
    av.root.name = 'coop:hero';
    av.root.userData.coopId = id;
    scene.add(av.root);
    return av;
  }
  /* копия появляется, когда есть первая поза и герой готов: раньше клонировать
     нечего — шаблон модели грузит src/world/player.js */
  function ensureAvatar(id, peer) {
    if (peer.avatar || !peer.target || !deps.player.ready) return;
    peer.avatar = makeAvatar(id);
    /* первая поза ставится сразу: копия не приезжает из центра комнаты */
    peer.avatar.root.position.set(peer.target.x, peer.target.y, peer.target.z);
    peer.avatar.root.rotation.y = peer.target.rot;
    note('ghost:' + id, 'копия партнёра ' + id + ' в комнате ' + roomId
      + ' (' + peer.target.x.toFixed(2) + ', ' + peer.target.z.toFixed(2) + ')');
  }
  function dropPeer(id) {
    const peer = peers.get(id);
    if (!peer) return;
    if (peer.avatar) {
      scene.remove(peer.avatar.root);
      peer.avatar.dispose?.();
    }
    peers.delete(id);
  }
  function dropAll() { for (const id of [...peers.keys()]) dropPeer(id); }

  /* комната в кадре — своя (её id в roomPlace, src/world/index.js) */
  const roomNow = () => roomOf((getRoomPlace() && getRoomPlace().location) || CONFIG.player.spawn.location);

  /* moving: герой идёт или стоит. Считается по своей скорости (config.coop.moveEps),
     а не по факту смены точки: проверять скорость в момент публикации — значит
     видеть и разгон, и торможение */
  function pose() {
    const { player } = deps;
    return { type: 'pos', id: myId, room: roomId,
      x: player.root.position.x, y: player.root.position.y, z: player.root.position.z, rot: player.root.rotation.y,
      moving: getCurrentSpeed() > NET.moveEps };
  }
  const publish = () => { if (roomNow() === roomId && sendMessage(pose())) debug.sent++; };

  /* ── действия объектов (?coop) ──────────────────────────────────────────
     Нажатие по анимации — событие комнаты, а не героя: открытый шкаф открыт у
     всех. Своё нажатие объект исполняет здесь же и повторяется пакетом
     act{tag, action, state}: tag — ключ объекта в World.interactives
     (node.userData.tag, ./world/index.js), action и state — имя действия из
     anim.actions данных комнаты («открыть», «закрыть», act1; имена задаёт автор
     комнаты, в коде их нет). Партнёр играет то же действие, а не нажимает
     заново: toggle на его стороне проиграл бы обратное движение, а «once»
     держит последний кадр — открытое остаётся открытым.
     Новичку — снимок состояний objsState{items:{tag: state}} в ответ на его
     hello. Пришло раньше, чем комната собрана: тег ждёт в unapplied и
     применяется, когда объект появился.
     Дверь-переход в этом же снимке: её состояние — «open» после прохода (см.
     «двери-переходы» ниже), открытая дверь остаётся открытой. */
  const OBJ_ACT = 'act', OBJ_STATE = 'objsState';
  const ACT_PRESS = 'press', ACT_TOGGLE = 'toggle';
  const MODE_ONCE = 'once';       /* режим действия, который держит последний кадр */
  const states = new Map();       /* комната → Map<tag, состояние> (действие или «open» двери) */
  const unapplied = new Set();    /* теги: состояние пришло раньше объекта */
  let actFromNet = false;         /* идёт чужое действие: обратно не шлём */
  /* теги дверей-переходов, у которых открытие уже сыграно: второй раз не жмём
     (дверь с нажатием «toggle» закрылась бы обратно). Сбрасывается при смене
     комнаты — собранная заново дверь снова в исходной позе. */
  const shownDoors = new Set();
  /* дверь-переход (подробно — «двери-переходы» ниже): пакет, состояние в
     снимке комнаты и признак двери. userData.exit на дверь с переходом кладёт
     ./world/transitions.js — по нему дверь и отличается от прочих объектов. */
  const DOOR = 'door', DOOR_STATE = 'open';
  const isDoor = obj => !!(obj && obj.userData && obj.userData.exit);
  /* подпись двери для тоста: prop.<тег>.label из lang/ru.json, иначе сам тег */
  const doorName = tag => t('prop.' + tag + '.label') || tag;

  const stateOf = room => {
    let map = states.get(room);
    if (!map) { map = new Map(); states.set(room, map); }
    return map;
  };
  /* настройка анимации узла: её кладёт ./world/builder.js (userData.anim) */
  const animSpec = obj => {
    const spec = obj && obj.userData ? obj.userData.anim : null;
    return spec && Array.isArray(spec.actions) && spec.actions.length ? spec : null;
  };
  /* действие по имени из данных: по нему состояние и повторяется */
  const actionByName = (spec, name) => spec.actions.find(a => a.name === name) || null;

  /* Какое действие сыграет нажатие: press «toggle» — следующее по кругу от
     играющего (та же арифметика, что nextActionIndex в ./world/builder.js),
     press «play» — назначенное. null — нажатие действие не меняет (pause/live). */
  function pressAction(spec, api) {
    const press = spec.press;
    if (!press || !api) return null;
    if (press.type === 'play') return spec.actions[press.index] || spec.actions[0] || null;
    if (press.type !== 'toggle') return null;
    let at = -1;
    for (let i = 0; i < spec.actions.length; i++) {
      const act = api.actions ? api.actions[spec.actions[i].clip] : null;
      if (act && act === api.current) { at = i; break; }
    }
    return spec.actions[at + 1 >= spec.actions.length ? 0 : at + 1] || null;
  }

  /* Воспроизвести состояние объекта: действие из данных, его clip/mode и общий
     темп (userData.glb — фабрика клипов, ./world/fabrics/glb.js). Нет объекта —
     false, повторим позже; повторять нечего (нет анимации) — true. */
  function playState(tag, state, instant) {
    const obj = World.interactives ? World.interactives[tag] : null;
    if (!obj) return false;
    /* дверь-переход: своих действий «открыть/закрыть» у неё нет — открытие
       играет pressAnim (anim данных), а состояние «open» в снимке комнаты */
    if (state === DOOR_STATE && isDoor(obj)) return openDoor(tag, obj);
    const spec = animSpec(obj), api = obj.userData ? obj.userData.glb : null;
    const action = spec ? actionByName(spec, state) : null;
    if (!action || !api || typeof api.playAction !== 'function') return true;
    actFromNet = true;
    try {
      const played = api.playAction({ clip: action.clip, mode: action.mode, speed: spec.speed });
      /* дверь уже двигается этим клипом — пакет door не повторит его с начала */
      if (isDoor(obj)) shownDoors.add(tag);
      /* снимок: объект сразу в итоговой позе, без проигрывания ролика. Итог
         есть только у «once» (последний кадр); возвращающийся ролик играет. */
      if (instant && played && action.mode === MODE_ONCE && typeof played.getClip === 'function') {
        played.time = played.getClip().duration;
        if (typeof api.pause === 'function') api.pause();
      }
    } finally { actFromNet = false; }
    return true;
  }

  /* Чужое нажатие без имени действия (press pause/live): у нажавшего сыграл
     pressAnim — у нас он же, состояние то же */
  function replayPress(tag) {
    const obj = World.interactives ? World.interactives[tag] : null;
    if (!obj) return;
    const press = obj.userData && obj.userData.pressAnim;
    if (typeof press !== 'function') return;
    actFromNet = true;
    try { press(); } catch (err) { reportActionError(tag, err); } finally { actFromNet = false; }
  }

  /* Своё нажатие: исполнить здесь же и сказать партнёру, какое действие
     сыграло. Полученное из сети обратно не уходит (actFromNet), иначе пакет
     ходил бы по кругу. */
  function actPress(tag, obj, press) {
    const spec = animSpec(obj), api = obj && obj.userData ? obj.userData.glb : null;
    const action = spec ? pressAction(spec, api) : null;
    try { press(); } catch (err) { reportActionError(tag, err); }
    if (actFromNet || !roomId) return;
    const state = action ? action.name : ACT_TOGGLE;
    if (action) stateOf(roomId).set(tag, state);   /* снимок и возврат в комнату */
    netSend({ type: OBJ_ACT, id: myId, tag: tag, action: action ? action.name : ACT_PRESS, state: state });
  }
  setPressShared(actPress);

  /* ── двери-переходы (?coop) ─────────────────────────────────────────────
     Проход через дверь — тоже событие комнаты: партнёр остаётся стоять, но
     видит, что дверь открылась. Свой переход уже сыграл нажатие здесь, поэтому
     в канал уходит door{from,to,access}: from — тег двери, через которую прошли
     (у партнёра это та же комната и тот же тег), to — тег двери на той стороне,
     access — требуемый допуск перехода (link.access). Пакет уходит на канал
     прежней комнаты: coopTick переподключит канал уже после смены комнаты, а
     партнёр остался именно в прежней. Героя партнёра не двигаем: он сам решает,
     куда идти. Состояние двери — в общем снимке комнаты (states), поэтому
     новичок получает [{tag, state:"open"}] в objsState. */
  /* Открытие двери: анимация нажатия, если она есть (userData.pressAnim —
     ./world/builder.js), и «open» в снимке комнаты. Второй раз не жмём:
     у двери с нажатием «toggle» это закрыло бы её обратно, а открытая дверь
     остаётся открытой. false — объекта ещё нет, повторит coopTick. */
  function openDoor(tag, obj) {
    if (!obj) return false;
    stateOf(roomId).set(tag, DOOR_STATE);
    if (shownDoors.has(tag)) return true;
    shownDoors.add(tag);
    const press = obj.userData && obj.userData.pressAnim;
    if (typeof press === 'function') {
      actFromNet = true;                      /* чужое открытие обратно не шлём */
      try { press(); } catch (err) { reportActionError(tag, err); } finally { actFromNet = false; }
    }
    return true;
  }

  /* Партнёр прошёл дверь: открываем её у себя и говорим, кто открыл. Комнату
     пакета отбирает onMessage: обе стороны в одной комнате, иначе — мимо. */
  function onDoor(msg) {
    const from = typeof msg.from === 'string' ? msg.from.trim() : '';
    if (!from) return;
    stateOf(roomId).set(from, DOOR_STATE);    /* снимок для новичка — до объекта */
    if (!playState(from, DOOR_STATE, true)) unapplied.add(from);
    /* тост — тот же Bus.emit('toast', {text, kind}), что у toast() в core.js */
    const text = t('toast.coop_door', { name: doorName(from) });
    if (text) toast(text, 'info');
  }

  /* свой переход (движок зовёт из interact): сказать партнёру, какая дверь
     открылась. Тег берём из перехода, иначе — из нажатого объекта. */
  setDoorShared(function (tag, link) {
    const from = typeof link.from === 'string' && link.from.trim() ? link.from.trim() : tag;
    if (!from) return;
    /* у себя комната уже сменилась, но знание — о прежней: вернувшись, дверь
       найдём открытой так же, как её видит партнёр */
    stateOf(roomId).set(from, DOOR_STATE);
    netSend({
      type: DOOR, id: myId, from: from,
      to: typeof link.to === 'string' ? link.to : '',
      access: Number.isFinite(link.access) ? link.access : 0
    });
  });

  /* Снимок: что открыто в этой комнате, у новичка открыто сразу */
  function sendObjsState() {
    const mine = states.get(roomId);
    if (!mine || !mine.size) return;      /* знать нечего — молчим, не затираем */
    const items = Object.create(null);
    for (const [tag, state] of mine) items[tag] = state;
    netSend({ type: OBJ_STATE, id: myId, items: items });
  }

  function onObjsState(msg) {
    const items = msg.items;
    if (!items || typeof items !== 'object') return;
    const mine = stateOf(roomId);
    for (const tag of Object.keys(items)) {
      const state = items[tag];
      if (!tag || typeof state !== 'string' || !state) continue;
      mine.set(tag, state);               /* снимок партнёра перекрывает наше знание */
      if (!playState(tag, state, true)) unapplied.add(tag);
    }
  }

  function onAct(msg) {
    const tag = typeof msg.tag === 'string' ? msg.tag.trim() : '';
    if (!tag) return;
    const state = typeof msg.state === 'string' ? msg.state.trim() : '';
    if (state && state !== ACT_TOGGLE) {
      stateOf(roomId).set(tag, state);
      if (!playState(tag, state, false)) unapplied.add(tag);
    } else replayPress(tag);
  }

  function onMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    debug.recv++;
    /* Пакеты правил адресованы окнам, а не комнате: наряд и разговор общие,
       даже когда герои в разных модулях. Комната отсекает только то, что к
       ней и относится: позу, действия объектов, двери. */
    /* Ведущий отвечает на hello из любой комнаты. Позу и объекты
       отправляем только в свою комнату после проверки ниже. */
    if (netReceive && netReceive(msg)) return;
    if (msg.type === 'leave') { dropPeer(msg.id); return; }
    /* поза из другой комнаты: герои разных комнат не смешиваются. Комната
       сравнивается без крайних пробелов, а расхождение печатается один раз на
       пару комнат: именно оно выглядит как «две разных игры» — канал жив, а
       собеседник выброшен молча */
    const theirRoom = roomOf(msg.room);
    if (theirRoom && theirRoom !== roomOf(roomId)) {
      if (msg.type === 'enter' || msg.type === 'hello' || msg.type === 'pos') dropPeer(msg.id);
      debug.foreign++;
      note('room:' + theirRoom + '>' + roomId,
        'drop ' + (msg.type || '?') + ' from ' + (msg.id || '—') + ': room=' + theirRoom + ' != ' + roomId);
      return;
    }
    if (msg.id === myId) return;                 /* своя же поза — копии себя нет */
    if (msg.type === 'hello' || msg.type === 'enter') {
      if (typeof msg.id !== 'string' || !msg.id) return;   /* hello без id — не от кого */
      if (!peers.has(msg.id)) peers.set(msg.id, { avatar: null, target: null, moving: false, seen: performance.now() });
      publish();                                 /* новичок видит нашего героя сразу */
      sendObjsState();                           /* и состояния объектов комнаты */
      return;
    }
    if (msg.type === 'pos') {
      if (!Number.isFinite(msg.x) || !Number.isFinite(msg.z)) return;
      /* без id поза не опознаётся как чья-то: рисуем её общему партнёру */
      const id = typeof msg.id === 'string' && msg.id ? msg.id : 'peer';
      const peer = peers.get(id) || { avatar: null, target: null, moving: false, seen: 0 };
      peers.set(id, peer);
      const y = Number.isFinite(msg.y) ? msg.y : deps.player.root.position.y;
      peer.target = { x: msg.x, y, z: msg.z, rot: Number.isFinite(msg.rot) ? msg.rot : 0 };
      /* moving: идёт партнёр или стоит. Поле необязательное — старый партнёр
         без него читается как «стоит», и копия играет Idle */
      peer.moving = msg.moving === true;
      peer.seen = performance.now();
      ensureAvatar(id, peer);
      return;
    }
    /* действие объекта: играем то же действие, что у партнёра, а не нажимаем
       заново — toggle дал бы обратное движение */
    if (msg.type === OBJ_ACT) { onAct(msg); return; }
    if (msg.type === OBJ_STATE) { onObjsState(msg); return; }
    /* партнёр прошёл дверь: его героя не двигаем, дверь открываем */
    if (msg.type === DOOR) { onDoor(msg); return; }
  }

  function connect() {
    roomId = roomNow();
    debug.room = roomId;
    note('connect:' + roomId, 'комната ' + roomId + ', мой id ' + myId);
    dropAll();
    /* своё знание о комнате — на её объекты: вернулись туда, где шкаф открыт.
       Объектов ещё нет (комната собирается) — их догонит повтор в coopTick. */
    unapplied.clear();
    /* комната собрана заново: дверь снова в исходной позе — открытие играем */
    shownDoors.clear();
    const known = states.get(roomId);
    if (known) for (const [tag, state] of known) if (!playState(tag, state, true)) unapplied.add(tag);
    connectRoom(roomId, onMessage, (moved) => {
      /* hello запрашивает общий сюжет один раз за соединение.
         Вход через дверь запрашивает только позы и объекты комнаты. */
      sendMessage({ type: moved ? 'enter' : 'hello', id: myId, room: roomId });
      publish();
    }, () => { netHost.setLeader(null); dropAll(); });
  }
  connect();
  /* поза публикуется таймером, а не кадром: requestAnimationFrame у скрытой
     вкладки не идёт, а герой в соседнем окне должен стоять там, где он есть */
  sendTimer = setInterval(publish, NET.sendMs);

  return dt => {
    /* Обновляем локальные объекты при переходе, сохраняя соединение. */
    if (roomNow() !== roomId) connect();
    /* состояние пришло раньше объекта: применяем, как только он появился */
    if (unapplied.size) {
      const known = states.get(roomId);
      for (const tag of [...unapplied]) {
        const state = known ? known.get(tag) : null;
        if (!state || playState(tag, state, true)) unapplied.delete(tag);
      }
    }
    const now = performance.now(), k = Math.min(1, dt * NET.lerp);
    debug.peers = [...peers.keys()];
    debug.ghosts = 0;
    for (const [id, peer] of [...peers]) {
      if (now - peer.seen > NET.staleMs) {   /* партнёр молчит — копия уходит */
        note('stale:' + id, 'партнёр ' + id + ' молчит дольше ' + NET.staleMs + ' мс — копия снята');
        dropPeer(id);
        continue;
      }
      ensureAvatar(id, peer);
      if (peer.avatar) {
        debug.ghosts++;
        if (peer.target) {
          peer.avatar.root.position.x += (peer.target.x - peer.avatar.root.position.x) * k;
          peer.avatar.root.position.y += (peer.target.y - peer.avatar.root.position.y) * k;
          peer.avatar.root.position.z += (peer.target.z - peer.avatar.root.position.z) * k;
          peer.avatar.root.rotation.y += shortest(peer.target.rot - peer.avatar.root.rotation.y) * k;
        }
        /* микшер копии крутится каждый кадр; клип меняется только при смене
           moving — setLocomotion сам выходит, если состояние то же */
        if (peer.avatar.ready) {
          peer.avatar.setLocomotion(peer.moving ? 'run' : 'idle');
          peer.avatar.update(dt, { anim: params.anim });
        }
      }
    }
  };
}
