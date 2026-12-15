"""Локальный сервер для AU MICROSCOPII.

Зачем свой, а не `python -m http.server`:
1) на Windows реестр отдаёт .js как text/plain, и браузер блокирует ES-модули;
2) нужен многопоточный сервер — браузер грузит модули параллельно;
3) журнал запросов пишется в serve.log рядом со скриптом;
4) POST /__save — запись мира из редактора уровней (tools/level-editor.html):
   комнаты раскладываются по файлам модулей assets/data/world/<module>.json,
   переходы — в assets/data/world/links.json; модули, которых нет в теле,
   не трогаются. GET /__world — тот же мир целиком ({ modules, styles, rooms,
   links }) одним ответом для того же редактора;
5) POST /__labels — подписи объектов в assets/data/lang/ru.json: присланные
   ключи дописываются, а ключи prop.<id>.label|prompt объектов, которых нет
   в присланном списке живых id, удаляются;
6) GET /__models — список .glb из assets/models/props/ для выпадающего списка
   моделей в том же редакторе: имя, путь, байты, габарит size: { w, h, d }
   в метрах из GLB (glb_size, null если не посчитать) и folders — дерево
   подпапок той же папки (файлы корня — элемент с name: "");
7) GET и POST /__library — библиотека объектов assets/data/props-library.json:
   чтение целиком и запись одного определения (объект комнаты берёт его полем
   kind: { type: 'library', kind: '<id>' }); тело с полем newId переименовывает
   определение: старая запись удаляется, новая пишется под новым id, занятый
   другим определением id — 409 «id занят»;
8) GET /__code?id=<id> и GET /__codes — код объекта: текст
   assets/props-code/<id>.js и список имён файлов в этой папке. Код исполняет
   игра (src/world/fabrics/jscode.js) и правит редактор уровней;
9) POST /__code — запись кода объекта, тело { id, code }; имя файла — только
   [a-z0-9_-], тело не больше 512 КБ, запись атомарная;
10) POST /__code_check — компиляция присланного кода без выполнения
    (new Function('THREE', 'palette', body) в node): { ok: true } либо
    { ok: false, error };
11) GET /__glb_animations?file=<имя>.glb — клипы модели для редактора уровней:
    имена, длительность и число каналов каждого из animations GLB-контейнера
    (channels: 0 — клип без каналов, играть нечего);
12) GET /__ws с Upgrade: websocket — общий канал комнаты: каждое текстовое
    сообщение пересылается всем подключённым, кроме отправителя; при обрыве
    остальные получают {"type": "leave"};
13) GET /__npcs — персонажи станции для вкладки «NPC» редактора уровней:
    содержимое assets/data/npcs.json как есть (объект «id → { name, role,
    model, anims }»). Источник один: src/data.js — модуль ES, сервер его не
    прочитает, поэтому список персонажей лежит отдельным файлом;
14) GET /__combat — боевые профили для блока «Характеристики» панели врага
    в редакторе уровней: содержимое assets/data/combat.json как есть (разделы
    enemies, weapons, enemyAbilities). Только чтение;
15) GET и POST /__config — состав группы: чтение блока party из
    assets/data/config.json и запись в него списка members ({ members: [...] }).
    Правится только party.members, остальной файл остаётся как был;
16) слежение за данными мира (?dev=1 в игре): фоновый поток раз в
    WATCH_INTERVAL сверяет mtime и размер файлов assets/data/world/*.json
    (кроме modules.json — список модулей клиент читает статическим import),
    props-library.json, dialogs.json, quests.json, npcs.json и lang/ru.json и
    рассылает всем подключённым /__ws {"type": "changed", "path": "<файл>"}:
    путь — от assets/data, как его знает игра (world/arrival.json).

Запуск:  python serve.py [порт]     (по умолчанию 8000)
"""
import base64
import hashlib
import http.server
import json
import mimetypes
import os
import re
import shutil
import struct
import subprocess
import sys
import threading
import time
import urllib.parse

mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("application/json", ".json")
mimetypes.add_type("application/octet-stream", ".fbx")
mimetypes.add_type("audio/ogg", ".ogg")
mimetypes.add_type("audio/mp4", ".m4a")
mimetypes.add_type("image/webp", ".webp")

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
ROOT = os.path.dirname(os.path.abspath(__file__))
os.chdir(ROOT)
LOG = open(os.path.join(ROOT, "serve.log"), "a", encoding="utf-8", buffering=1)

# Единственный путь записи мира из редактора: POST /__save. Комнаты
# раскладываются по файлам модулей assets/data/world/<module>.json, переходы —
# в links.json. Модули, которых нет в присланном теле, не трогаются.
SAVE_URL = "/__save"
WORLD_DIR = os.path.join(ROOT, "assets", "data", "world")
MODULES_FILE = os.path.join(WORLD_DIR, "modules.json")
LINKS_FILE = os.path.join(WORLD_DIR, "links.json")
LINKS_COMMENT = "переходы станции: from/to — теги дверей"
MODULE_NAME = re.compile(r'^[A-Za-z0-9_-]+$')           # id модуля: имя файла мира
MODULE_FILE = re.compile(r'^[A-Za-z0-9_-]+\.json$')     # файл модуля в папке world
SAVE_MAX_BYTES = 4 * 1024 * 1024

# Чтение без записи: GET /__world — мир целиком для редактора уровней.
WORLD_URL = "/__world"

# Второй путь записи, из того же редактора: подписи объектов prop.<id>.label и
# prop.<id>.prompt. Присланные ключи добавляются к существующему ru.json
# (или обновляются), остальные ключи файла остаются как были, а подписи
# объектов, которых нет в присланном списке живых id, удаляются.
LABELS_URL = "/__labels"
LABELS_FILE = os.path.join(ROOT, "assets", "data", "lang", "ru.json")
LABELS_MAX_BYTES = 1 * 1024 * 1024

# Чтение без записи: список своих моделей для редактора уровней. Папка
# фиксированная, отдаются имена файлов .glb, размеры в байтах, габарит из GLB
# (поле size) и дерево подпапок (поле folders). Габарит считает glb_size по
# accessors: узлы модели применяются матрицей либо translation/rotation/scale.
MODELS_URL = "/__models"
MODELS_DIR = os.path.join(ROOT, "assets", "models", "props")
MODELS_REL = "assets/models/props"
MODELS_SUFFIX = ".glb"
MODELS_MAX_COUNT = 500

# Персонажи станции: список для вкладки «NPC» редактора уровней. Файл —
# объект «id → { name, role, model, anims }»; id — ключ CHARACTERS из
# src/data.js (модуль ES, сервер его не читает, поэтому список отдельный).
# GET /__npcs отдаёт файл как есть: писать его сервер не умеет.
NPCS_URL = "/__npcs"
NPCS_FILE = os.path.join(ROOT, "assets", "data", "npcs.json")
# Раздел типов врагов в том же файле: ключ «enemies» — контейнер, а не персонаж.
ENEMY_SECTION = "enemies"

# Боевые профили: GET /__combat отдаёт assets/data/combat.json как есть —
# разделы enemies (характеристики и способности по умолчанию), weapons (оружие)
# и enemyAbilities (способности). Нужны блоку «Характеристики» панели врага в
# редакторе уровней: пустое поле записи берёт значение отсюда. Писать этот файл
# сервер не умеет — только чтение.
COMBAT_URL = "/__combat"
COMBAT_FILE = os.path.join(ROOT, "assets", "data", "combat.json")

# Состав группы (пати): GET /__config отдаёт блок party файла
# assets/data/config.json, POST /__config заменяет в нём только список members.
# Прочие поля блока (switchKeys, followDistance, followSpeed, followGap) и
# остальной файл не трогаются: config.json правится точечно по тексту, поэтому
# форматирование и порядок ключей остаются как были. Игра читает тот же файл
# (src/data.js), так что состав группы правится редактором, а не кодом.
CONFIG_URL = "/__config"
CONFIG_FILE = os.path.join(ROOT, "assets", "data", "config.json")
CONFIG_MAX_BYTES = 256 * 1024
PARTY_KEY = re.compile(r'"party"\s*:\s*\{')
PARTY_MEMBER_ID = re.compile(r'^[A-Za-z0-9_.-]+$')

# Анимации модели: имена клипов и их длительность — чтобы настройку анимации
# (поле anim объекта) можно было выбрать, не открывая файл. Читается та же
# фиксированная папка, что и списком моделей, но имя файла приходит из запроса,
# поэтому проверяется маской ANIM_NAME: путь в имя не попадает.
ANIM_URL = "/__glb_animations"
ANIM_NAME = re.compile(r'^[A-Za-z0-9_.-]+\.glb$')
# Контейнер GLB: заголовок 12 байт (магия 'glTF', версия, длина файла), затем
# чанки «длина uint32 + тип uint32 + данные». Нужен только чанк JSON.
GLB_MAGIC = 0x46546C67          # 'glTF'
GLB_CHUNK_JSON = 0x4E4F534A     # 'JSON'
GLB_HEADER_BYTES = 12
GLB_CHUNK_HEADER_BYTES = 8

# Габарит модели: кэш «путь + размер файла → size либо None». Модель правят на
# диске, размер файла при этом меняется, поэтому устаревший габарит не живёт:
# кэш нужен лишь затем, чтобы /__models не разбирал все GLB на каждый запрос.
GLB_SIZE_CACHE = {}
GLB_SIZE_ROUND = 3              # метры до миллиметра
MAT3_IDENTITY = ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0))

# Строка верхнего уровня ru.json: два пробела отступа, ключ в кавычках, двоеточие.
LABEL_KEY_LINE = re.compile(r'^  "((?:[^"\\]|\\.)*)"\s*:')

# Подпись одного объекта: prop.<id>.label либо prop.<id>.prompt. id бывает с
# точками, поэтому группа захватывает всё до последней части.
LABEL_PROP_KEY = re.compile(r'^prop\.(.*)\.(?:label|prompt)$')

# Библиотека объектов: чтение целиком и запись одного определения. Файл —
# объект «id определения → { name, tags, source }», его читает игровой код
# (src/world/fabrics/library.js) и редактор уровней. POST принимает
# { id, name, tags, source } и переписывает только своё определение: прочие
# ключи файла, включая пояснения «_…», остаются как были. Необязательное поле
# newId переименовывает определение: старая запись удаляется, новая пишется под
# новым id на её месте; id, занятый другим определением, — 409 «id занят».
LIBRARY_URL = "/__library"
LIBRARY_FILE = os.path.join(ROOT, "assets", "data", "props-library.json")
LIBRARY_MAX_BYTES = 1 * 1024 * 1024
LIBRARY_SOURCE_TYPES = ("json", "glb", "js")

# Код объекта: текст ES-модуля в assets/props-code/<id>.js. Файл читает игра
# (src/world/fabrics/jscode.js через GET /__code) и правит редактор уровней
# (POST /__code, GET /__codes). Имя файла собирается только из [a-z0-9_-]:
# путь из запроса в имя файла не попадает, выйти за CODE_DIR нельзя.
# /__code_check компилирует присланный код, не выполняя его: new Function в
# node повторяет то, что потом сделает игра.
CODE_URL = "/__code"
CODES_URL = "/__codes"
CODE_CHECK_URL = "/__code_check"
CODE_DIR = os.path.join(ROOT, "assets", "props-code")
CODE_SUFFIX = ".js"
CODE_MAX_BYTES = 512 * 1024
CODE_NAME = re.compile(r'^[a-z0-9_-]+$')
# export — синтаксис ES-модуля: игра компилирует тело функции (new Function),
# где export недопустим. Как и в редакторе уровней, слово export снимается с
# начала строки (export function → function, export const → const,
# export default → пусто) до компиляции: проверка судит тот же текст, который
# потом исполнит игра. Замена по началу строки не трогает «export» в строках.
CODE_EXPORT_HEAD = re.compile(r'^[ \t]*export[ \t]+(?:default[ \t]+)?', re.MULTILINE)
# Проверка синтаксиса: node получает код в stdin (текст в командной строке
# упёрся бы в её предел) и компилирует тело функции, не вызывая его.
CODE_NODE_TIMEOUT = 10
CODE_NODE_SCRIPT = (
    "let s='';process.stdin.setEncoding('utf8');"
    "process.stdin.on('data',d=>{s+=d;});"
    "process.stdin.on('end',()=>{"
    "try{new Function('THREE','palette',s);process.stdout.write('ok');}"
    "catch(err){process.stdout.write('err'+String((err&&err.message)||err));}"
    "});"
)

# Общий канал комнаты: WebSocket на /__ws, только стандартная библиотека.
# Рукопожатие и кадры считаются здесь, без внешних пакетов. WS_CLIENTS —
# список живых подключений, WS_LOCK — замок на его правку: рассылка идёт из
# потока отправителя, а отключения снимают запись из своего потока. Кадр в
# один сокет пишется целиком под замком WSClient: иначе два потока склеят
# два кадра в один.
WS_URL = "/__ws"
WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"   # ключ рукопожатия из RFC 6455
WS_MAX_BYTES = 64 * 1024            # предел сообщения: клиентские позы короче
WS_OP_CONT = 0x0                    # продолжение фрагментированного сообщения
WS_OP_TEXT = 0x1
WS_OP_CLOSE = 0x8
WS_OP_PING = 0x9
WS_OP_PONG = 0xA
WS_CLIENTS = []
WS_LOCK = threading.Lock()
WS_LEAVE = b'{"type":"leave"}'      # партнёр ушёл: второй герой убирается
# Ведущий — клиент, чей hello пришёл первым: он исполняет намерения всех окон
# и рассылает изменённое состояние. Сервер помнит только id и порядок
# подключений (WS_CLIENTS); кто ведущий сменился — всем уходит пакет leader.
WS_LEADER = None
# Пауза перед передачей ведения, сек. Смена комнаты закрывает сокет и тут же
# открывает новый с тем же id — без паузы ведение уходило бы на каждом переходе.
WS_LEADER_GRACE = 0.3

# Слежение за данными мира (?dev=1 в игре): поток раз в WATCH_INTERVAL сверяет
# mtime и размер файлов и рассылает всем подключённым /__ws
# {"type": "changed", "path": "world/arrival.json"}. Путь — от assets/data, как
# его знает клиент (src/engine.js). Таблицы данных — по именам, папка world —
# целиком: редактор уровней пишет туда модули, и новый файл тоже попадает под
# слежение. modules.json не следится: список модулей клиент читает статическим
# import, его правка применяется перезагрузкой страницы.
WATCH_DATA = os.path.join(ROOT, "assets", "data")
WATCH_INTERVAL = 0.5
WATCH_TABLES = ("props-library.json", "dialogs.json", "quests.json", "npcs.json")
WATCH_LANG = "lang/ru.json"
WATCH_SKIP = ("modules.json",)


def ws_leader_packet(client_id):
    """Пакет «кто ведёт состояние»: {type:"leader", id}."""
    return json.dumps({"type": "leader", "id": client_id}, ensure_ascii=False).encode("utf-8")


def ws_hello_id(text):
    """id вкладки из hello{id} либо None: прочие сообщения сервер не разбирает.

    Разбор нужен только ради порядка подключений: комната, позы, намерения и
    состояние — чужие для сервера пакеты, он их лишь ретранслирует.
    """
    try:
        msg = json.loads(text)
    except ValueError:
        return None
    if not isinstance(msg, dict) or msg.get("type") != "hello":
        return None
    cid = msg.get("id")
    return cid if isinstance(cid, str) and cid else None


def ws_note_hello(client, client_id):
    """hello: первый подключённый ведёт, остальные узнают, кто ведёт.

    Новый клиент получает пакет leader сразу, иначе он не знал бы, кому
    отправлять намерения. Смена ведущего (первый hello) рассылается всем.
    """
    global WS_LEADER
    with WS_LOCK:
        client.sid = client_id
        first = WS_LEADER is None
        if first:
            WS_LEADER = client_id
        leader = WS_LEADER
    if first:
        ws_broadcast(ws_leader_packet(leader), None)
    else:
        client.send(WS_OP_TEXT, ws_leader_packet(leader))


def ws_promote():
    """Смена ведущего после обрыва: ведёт следующий подключённый с hello.

    None — ведущий на месте или передавать некому: тогда нового ведущего
    назовёт первый же hello.
    """
    global WS_LEADER
    with WS_LOCK:
        if WS_LEADER is not None and any(c.sid == WS_LEADER for c in WS_CLIENTS):
            return None
        for client in WS_CLIENTS:
            if client.sid:
                WS_LEADER = client.sid
                return WS_LEADER
        WS_LEADER = None
        return None


def ws_leader_after_drop():
    """Обрыв: передать ведение следующему — но сперва дать вернуться самому.

    Смена комнаты закрывает сокет и тут же открывает новый с тем же id: без
    паузы ведение уходило бы партнёру на каждом переходе. Настоящий уход всё
    равно передаёт ведение — пауза всего WS_LEADER_GRACE. Проверка в
    ws_promote повторная, поэтому вернувшийся ведущий ведение сохраняет.
    """
    timer = threading.Timer(WS_LEADER_GRACE, ws_promote_after_drop)
    timer.daemon = True
    timer.start()


def ws_promote_after_drop():
    """Ведение передано: сказать об этом всем (иначе намерения уйдут в пустоту)."""
    promoted = ws_promote()
    if promoted:
        ws_broadcast(ws_leader_packet(promoted), None)
        LOG.write("ws leader %s\n" % promoted)


def write_atomic(path, text):
    """Через временный файл: оборванная запись не оставит половину JSON."""
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    os.replace(tmp, path)


def read_json_file(path):
    """JSON из файла; нет файла или битый JSON — ValueError с именем файла."""
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError) as err:
        raise ValueError("%s: %s" % (os.path.basename(path), err)) from err


def npc_ids():
    """id персонажей из assets/data/npcs.json — по ним проверяется состав группы.

    Раздел ENEMY_SECTION — типы врагов, а не персонажи: его ключ в состав
    группы не попадает, иначе сам контейнер стал бы «персонажем» с id enemies.
    """
    try:
        data = read_json_file(NPCS_FILE)
    except ValueError:
        return set()
    if not isinstance(data, dict):
        return set()
    return {key for key in data
            if isinstance(key, str) and not key.startswith("_")
            and key != ENEMY_SECTION}


def party_bounds(text):
    """Границы блока "party" в тексте config.json: (начало ключа, закрывающая }).

    Скобки считаются по тексту, а не по разбору JSON: файл правится точечно,
    чтобы форматирование соседних блоков осталось как было. Строки в кавычках
    пропускаются — «}» внутри значения границу не сдвигает. None — блока нет.
    """
    match = PARTY_KEY.search(text)
    if not match:
        return None
    depth = 0
    quoted = False
    escaped = False
    for pos in range(match.end() - 1, len(text)):
        ch = text[pos]
        if quoted:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                quoted = False
            continue
        if ch == '"':
            quoted = True
        elif ch in "{[":
            depth += 1
        elif ch in "}]":
            depth -= 1
            if depth == 0:
                return match.start(), pos
    return None


def render_party_block(members, extra):
    """Текст блока party для config.json: members первым, затем прежние поля.

    Отступы те же, что в файле: ключ блока — 2 пробела, его поля — 4.
    """
    lines = ['"members": ' + json.dumps(list(members), ensure_ascii=False)]
    for key, value in extra:
        lines.append(json.dumps(key) + ": " + json.dumps(value, ensure_ascii=False))
    return '"party": {\n' + ",\n".join("    " + line for line in lines) + "\n  }"


def world_module_ids():
    """id модулей мира: объявленные в modules.json, затем прочие файлы папки.

    Объявление задаёт порядок (его видит редактор), а файл модуля, о котором
    забыли объявить, всё равно читается: комнаты не теряются молча.
    """
    ids = []
    try:
        doc = read_json_file(MODULES_FILE)
    except ValueError:
        doc = {}
    declared = doc.get("modules") if isinstance(doc, dict) else None
    for item in declared if isinstance(declared, list) else []:
        if not isinstance(item, dict):
            continue
        mid = item.get("id")
        if isinstance(mid, str) and MODULE_NAME.match(mid) and mid not in ids:
            ids.append(mid)
    try:
        names = sorted(os.listdir(WORLD_DIR))
    except OSError:
        names = []
    for name in names:
        if name in ("modules.json", "links.json") or not MODULE_FILE.match(name):
            continue
        mid = name[:-len(".json")]
        if mid not in ids:
            ids.append(mid)
    return ids


def read_world():
    """Мир целиком: { ok, modules, styles, rooms, links, errors }.

    Комнаты склеиваются из файлов модулей в порядке world_module_ids, переходы
    читаются из links.json. Битый или отсутствующий файл попадает в errors, но
    мир отдаётся: редактор покажет остальное, а сохранение этот файл не тронет
    (модуля не будет в теле POST — модули без комнат не пишутся).
    """
    errors = []
    modules = []
    styles = {}
    try:
        doc = read_json_file(MODULES_FILE)
    except ValueError as err:
        errors.append(str(err))
        doc = {}
    if isinstance(doc, dict):
        if isinstance(doc.get("modules"), list):
            modules = doc["modules"]
        if isinstance(doc.get("styles"), dict):
            styles = doc["styles"]
    rooms = []
    for mid in world_module_ids():
        try:
            doc = read_json_file(os.path.join(WORLD_DIR, mid + ".json"))
        except ValueError as err:
            errors.append(str(err))
            continue
        if not isinstance(doc, dict) or not isinstance(doc.get("rooms"), list):
            errors.append("%s.json: нет массива rooms" % mid)
            continue
        rooms.extend(doc["rooms"])
    links = []
    try:
        doc = read_json_file(LINKS_FILE)
    except ValueError as err:
        errors.append(str(err))
        doc = {}
    if isinstance(doc, dict) and isinstance(doc.get("links"), list):
        links = doc["links"]
    return {"ok": True, "modules": modules, "styles": styles,
            "rooms": rooms, "links": links, "errors": errors}


def validate_labels(incoming):
    """Присланные подписи: ключ — непустая строка, значение — строка."""
    clean = {}
    for key, value in incoming.items():
        if not isinstance(key, str) or not key.strip():
            raise ValueError("пустой ключ подписи")
        if not isinstance(value, str):
            raise ValueError("значение ключа «%s» должно быть строкой" % key)
        clean[key] = value
    return clean


def merge_labels(existing, incoming):
    """Слияние подписей: присланные ключи обновляются, прочие остаются.

    Возвращает (merged, added), где added — сколько ключей в файле не было.
    Порядок ключей файла сохраняется, новые дописываются в конец.
    """
    merged = dict(existing)
    added = 0
    for key, value in incoming.items():
        if key not in merged:
            added += 1
        merged[key] = value
    return merged, added


def parse_labels_payload(data):
    """Тело POST /__labels: ({подписи}, живые id или None).

    Новый формат редактора: {"labels": {…}, "live": ["объект_1", …]} — live
    нужен, чтобы вычистить подписи удалённых объектов. Старый формат — просто
    словарь подписей: чистка не запрашивалась, live = None и файл не чистится.
    """
    if "labels" in data:
        labels = data.get("labels")
        if not isinstance(labels, dict):
            raise ValueError("поле labels должно быть объектом «ключ → строка»")
        live = data.get("live")
        if live is not None and not isinstance(live, list):
            raise ValueError("поле live должно быть массивом id объектов")
        return labels, live
    return data, None


def remove_stale_labels(merged, live):
    """Подписи объектов, которых нет в списке живых id, удаляются из словаря.

    Живой id приходит из редактора (все id всех комнат). live = None — чистка
    не запрашивалась (старый клиент), файл не меняется. Возвращает число
    удалённых ключей. Ключи не из prop.<id>.label|prompt не трогаются.
    """
    if live is None:
        return 0
    alive = set()
    for item in live:
        if isinstance(item, str) and item.strip():
            alive.add(item.strip())
    removed = 0
    for key in list(merged):
        match = LABEL_PROP_KEY.match(key)
        if match and match.group(1) not in alive:
            del merged[key]
            removed += 1
    return removed


def label_gaps(text):
    """Пары ключей, между которыми в ru.json стоит пустая строка.

    Блоки словаря разделены пустыми строками вручную (boot, hud, dlg, prop…).
    Запоминаем эти пары, чтобы после слияния вернуть разделители: файл
    не должен переформатироваться целиком из-за одной новой подписи.
    """
    gaps = set()
    prev = None
    blank = False
    for line in text.splitlines():
        if not line.strip():
            blank = True
            continue
        match = LABEL_KEY_LINE.match(line)
        if not match:
            continue
        key = json.loads('"' + match.group(1) + '"')
        if prev is not None and blank:
            gaps.add((prev, key))
        prev = key
        blank = False
    return gaps


def render_labels(merged, gaps):
    """Словарь обратно в текст ru.json: отступ 2, кириллица как есть,
    пустые строки-разделители на прежних местах."""
    lines = json.dumps(merged, ensure_ascii=False, indent=2).splitlines()
    out = []
    prev = None
    for line in lines:
        match = LABEL_KEY_LINE.match(line)
        if match:
            key = json.loads('"' + match.group(1) + '"')
            if prev is not None and (prev, key) in gaps:
                out.append('')
            prev = key
        out.append(line)
    return '\n'.join(out) + '\n'


def read_labels():
    """Текст и словарь ru.json.

    Нечитаемый или чужой по форме файл — ошибка: дописывать в него нельзя,
    иначе одна подпись затрёт весь словарь. Нет файла — он будет создан.
    """
    try:
        with open(LABELS_FILE, encoding="utf-8-sig") as f:
            text = f.read()
    except FileNotFoundError:
        return "", {}
    except OSError as err:
        raise ValueError("ru.json не прочитан: %s" % err)
    try:
        data = json.loads(text) if text.strip() else {}
    except json.JSONDecodeError as err:
        raise ValueError("ru.json не разобран: %s" % err)
    if not isinstance(data, dict):
        raise ValueError("ru.json должен быть объектом «ключ → строка»")
    return text, data


def model_files():
    """Все .glb под MODELS_DIR: [(папки от корня, имя файла, полный путь)].

    Папки в `parts` — относительные имена, url собирается из них через «/»,
    поэтому модель в подпапке (assets/models/props/elevators/x.glb) получает
    свой путь. Обход не выходит за MODELS_DIR: имя папки из запроса не берётся.
    Нет папки — пустой список. Больше MODELS_MAX_COUNT файлов не отдаётся.
    """
    found = []
    for dirpath, dirnames, filenames in os.walk(MODELS_DIR):
        dirnames.sort()
        rel = os.path.relpath(dirpath, MODELS_DIR)
        parts = () if rel == "." else tuple(rel.split(os.sep))
        for name in sorted(filenames):
            if not name.lower().endswith(MODELS_SUFFIX):
                continue
            full = os.path.join(dirpath, name)
            if not os.path.isfile(full):
                continue
            if len(found) >= MODELS_MAX_COUNT:
                return found
            found.append((parts, name, full))
    return found


def model_entry(parts, name, full):
    """Один файл списка: имя, путь для room.json, байты и габарит (может быть None)."""
    try:
        bytes_total = os.path.getsize(full)
    except OSError:
        bytes_total = 0
    return {
        "name": name,
        "url": MODELS_REL + "/" + "/".join(parts + (name,)),
        "bytes": bytes_total,
        "size": glb_size(full),
    }


def model_tree(entries, name):
    """Папка дерева моделей: { name, files, folders } — вложенность той же формой."""
    files = [item for parts, item in entries if not parts]
    groups = {}
    for parts, item in entries:
        if parts:
            groups.setdefault(parts[0], []).append((parts[1:], item))
    return {
        "name": name,
        "files": files,
        "folders": [model_tree(groups[key], key) for key in sorted(groups)],
    }


def list_model_folders(entries):
    """Дерево папок для /__models: [{ name, files, folders }].

    Файлы корня props — первый элемент с name ""; подпапки верхнего уровня идут
    за ним по алфавиту, у каждой свои files и вложенные folders. Тот же список
    файлов, что и в плоском models: редактор берёт url прямо из files.
    """
    root = model_tree(entries, "")
    return [{"name": "", "files": root["files"], "folders": []}] + root["folders"]


def model_entries():
    """Все модели папки как пары (папки от корня, запись): один обход на /__models.

    Из этих пар собираются и плоский список models, и дерево folders — габарит
    каждой модели считается один раз (glb_size его ещё и кэширует).
    """
    return [(parts, model_entry(parts, name, full))
            for parts, name, full in model_files()]


def anim_name(raw):
    """Имя модели для /__glb_animations: [A-Za-z0-9_.-]+.glb, иначе ValueError.

    Как и у списка моделей, путь собирается только из проверенного имени:
    выйти за MODELS_DIR запросом нельзя.
    """
    if not isinstance(raw, str):
        raise ValueError("file: имя модели должно быть строкой")
    name = raw.strip()
    if not ANIM_NAME.match(name):
        raise ValueError("file: имя по маске [A-Za-z0-9_.-]+.glb")
    return name


def read_glb_json(path):
    """JSON-чанк GLB-контейнера как словарь.

    Заголовок 12 байт (магия, версия, длина), затем чанки «длина, тип, данные».
    Берётся первый чанк типа JSON, прочие (BIN) пропускаются по заявленной
    длине. Файл не в формате GLB — ValueError, а не догадка.
    """
    with open(path, "rb") as f:
        head = f.read(GLB_HEADER_BYTES)
        if len(head) < GLB_HEADER_BYTES:
            raise ValueError("файл короче заголовка GLB")
        magic, _version, _length = struct.unpack("<III", head)
        if magic != GLB_MAGIC:
            raise ValueError("это не GLB: магия %08x" % magic)
        while True:
            chunk_head = f.read(GLB_CHUNK_HEADER_BYTES)
            if len(chunk_head) < GLB_CHUNK_HEADER_BYTES:
                raise ValueError("в GLB нет чанка JSON")
            length, kind = struct.unpack("<II", chunk_head)
            if kind == GLB_CHUNK_JSON:
                data = f.read(length)
                if len(data) < length:
                    raise ValueError("чанк JSON короче заявленной длины")
                return json.loads(data.decode("utf-8"))
            f.seek(length, os.SEEK_CUR)


def _mat3_mul(a, b):
    """Произведение матриц 3×3, заданных строками."""
    return tuple(
        tuple(a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j] for j in range(3))
        for i in range(3)
    )


def _mat3_vec(m, v):
    """Матрица 3×3 на вектор."""
    return (m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
            m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
            m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2])


def _quat_mat3(q):
    """Кватернион glTF (x, y, z, w) → матрица поворота 3×3."""
    x, y, z, w = q
    return (
        (1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)),
        (2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)),
        (2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)),
    )


def _vec3(raw, default):
    """Первые три числа списка как кортеж; не три числа — default."""
    if not isinstance(raw, list) or len(raw) < 3:
        return default
    out = []
    for value in raw[:3]:
        if isinstance(value, bool) or not isinstance(value, (int, float)) or value != value:
            return default
        out.append(float(value))
    return tuple(out)


def _node_local(node):
    """Локальная трансформация узла glTF: (матрица 3×3, сдвиг).

    Есть node.matrix (16 чисел столбцами) — берётся целиком: поворот в ней уже
    запечён. Иначе translation, rotation (кватернион) и scale: без поворота
    габарит повёрнутой модели не соответствовал бы её виду. Сдвиг смещает
    коробку, масштаб растягивает: этого хватает, чтобы коробка accessors стала
    коробкой в метрах мира.
    """
    if not isinstance(node, dict):
        return (MAT3_IDENTITY, (0.0, 0.0, 0.0))
    raw = node.get("matrix")
    if isinstance(raw, list) and len(raw) >= 16:
        vals = [float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else 0.0
                for v in raw[:16]]
        # glTF хранит матрицу по столбцам: элемент (строка i, столбец j) = m[j * 4 + i].
        m = tuple(tuple(vals[j * 4 + i] for j in range(3)) for i in range(3))
        return (m, (vals[12], vals[13], vals[14]))
    scale = _vec3(node.get("scale"), (1.0, 1.0, 1.0))
    trans = _vec3(node.get("translation"), (0.0, 0.0, 0.0))
    m = MAT3_IDENTITY
    rot = node.get("rotation")
    if isinstance(rot, list) and len(rot) >= 4 \
            and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in rot[:4]):
        m = _quat_mat3([float(v) for v in rot[:4]])
    m = tuple(tuple(m[i][j] * scale[j] for j in range(3)) for i in range(3))
    return (m, trans)


def _glb_reachable(gltf, nodes):
    """Номера узлов, достижимых из сцен: осиротевшие узлы в кадр не входят."""
    scenes = gltf.get("scenes")
    roots = []
    if isinstance(scenes, list) and scenes:
        index = gltf.get("scene")
        chosen = [index] if isinstance(index, int) and not isinstance(index, bool) \
            and 0 <= index < len(scenes) else range(len(scenes))
        for i in chosen:
            scene = scenes[i]
            if isinstance(scene, dict) and isinstance(scene.get("nodes"), list):
                roots.extend(n for n in scene["nodes"] if isinstance(n, int))
    else:
        # Сцен нет — считаем, что выставлены все узлы: иначе модель без
        # scenes получила бы size: null при полном наборе accessors.
        return set(range(len(nodes)))
    seen = set()
    queue = list(roots)
    while queue:
        i = queue.pop()
        if i in seen or not 0 <= i < len(nodes) or not isinstance(nodes[i], dict):
            continue
        seen.add(i)
        children = nodes[i].get("children")
        if isinstance(children, list):
            queue.extend(c for c in children if isinstance(c, int))
    return seen


def _glb_node_world(gltf, nodes):
    """Мировые трансформации узлов: {номер: (матрица, сдвиг)}.

    Цепочка parents строится по children: мировая = мировая родителя ∘ локальная.
    Битая цепочка (узел сам себе предок) обрывается на единичной трансформации —
    габарит важнее, чем падение на кривом файле.
    """
    parents = {}
    for i, node in enumerate(nodes):
        children = node.get("children") if isinstance(node, dict) else None
        if not isinstance(children, list):
            continue
        for child in children:
            if isinstance(child, int) and not isinstance(child, bool) \
                    and 0 <= child < len(nodes) and child not in parents:
                parents[child] = i
    memo = {}

    def world(index, depth=0):
        if index in memo:
            return memo[index]
        if depth > len(nodes):
            return (MAT3_IDENTITY, (0.0, 0.0, 0.0))
        local = _node_local(nodes[index])
        parent = parents.get(index)
        if parent is None or parent == index:
            memo[index] = local
            return local
        parent_matrix, parent_trans = world(parent, depth + 1)
        out = (_mat3_mul(parent_matrix, local[0]),
               tuple(_mat3_vec(parent_matrix, local[1])[k] + parent_trans[k] for k in range(3)))
        memo[index] = out
        return out

    return {i: world(i) for i in range(len(nodes))}


def _glb_bounds(gltf):
    """Минимум и максимум модели в метрах: ((x, y, z), (x, y, z)) либо None.

    Габарит каждого примитива — accessor.min/max его POSITION: восемь углов
    коробки переносятся мировой трансформацией узла, из всех углов берётся общий
    минимум и максимум. Нет accessors с min/max — None: придумывать размер хуже,
    чем его не назвать.
    """
    accessors = gltf.get("accessors")
    meshes = gltf.get("meshes")
    if not isinstance(accessors, list) or not isinstance(meshes, list):
        return None
    nodes = gltf.get("nodes")
    if not isinstance(nodes, list) or not nodes:
        # Модель без узлов: единственный меш считается выставленным в начале координат.
        nodes = [{"mesh": 0}]
    reachable = _glb_reachable(gltf, nodes)
    worlds = _glb_node_world(gltf, nodes)
    lo = None
    hi = None
    for index in sorted(reachable):
        node = nodes[index]
        if not isinstance(node, dict):
            continue
        mesh_index = node.get("mesh")
        if isinstance(mesh_index, bool) or not isinstance(mesh_index, int) \
                or not 0 <= mesh_index < len(meshes):
            continue
        mesh = meshes[mesh_index]
        if not isinstance(mesh, dict):
            continue
        primitives = mesh.get("primitives")
        if not isinstance(primitives, list):
            continue
        matrix, trans = worlds.get(index, (MAT3_IDENTITY, (0.0, 0.0, 0.0)))
        for primitive in primitives:
            attributes = primitive.get("attributes") if isinstance(primitive, dict) else None
            if not isinstance(attributes, dict):
                continue
            pos = attributes.get("POSITION")
            if isinstance(pos, bool) or not isinstance(pos, int) \
                    or not 0 <= pos < len(accessors):
                continue
            accessor = accessors[pos]
            if not isinstance(accessor, dict):
                continue
            amin = _vec3(accessor.get("min"), None)
            amax = _vec3(accessor.get("max"), None)
            if amin is None or amax is None:
                continue
            for x in (amin[0], amax[0]):
                for y in (amin[1], amax[1]):
                    for z in (amin[2], amax[2]):
                        point = _mat3_vec(matrix, (x, y, z))
                        point = tuple(point[k] + trans[k] for k in range(3))
                        lo = point if lo is None else tuple(min(lo[k], point[k]) for k in range(3))
                        hi = point if hi is None else tuple(max(hi[k], point[k]) for k in range(3))
    if lo is None or hi is None:
        return None
    return lo, hi


def glb_size(path):
    """Габарит модели из GLB: { w, h, d } в метрах либо None.

    Кэш по абсолютному пути и размеру файла: /__models не разбирает одни и те же
    модели на каждый запрос, а правка модели меняет размер файла и сбрасывает
    устаревший габарит. Не GLB, не разобран, нет accessors с min/max — None
    (и это тоже кэшируется: битый файл не перечитывается на каждый запрос).
    """
    try:
        key = (os.path.abspath(path), os.path.getsize(path))
    except OSError:
        return None
    if key in GLB_SIZE_CACHE:
        return GLB_SIZE_CACHE[key]
    size = None
    try:
        gltf = read_glb_json(path)
        box = _glb_bounds(gltf) if isinstance(gltf, dict) else None
        if box is not None:
            lo, hi = box
            size = {
                "w": round(hi[0] - lo[0], GLB_SIZE_ROUND),
                "h": round(hi[1] - lo[1], GLB_SIZE_ROUND),
                "d": round(hi[2] - lo[2], GLB_SIZE_ROUND),
            }
    except (OSError, ValueError, TypeError, KeyError, IndexError, RecursionError):
        size = None
    GLB_SIZE_CACHE[key] = size
    return size


def clip_duration(gltf, anim):
    """Длительность клипа: максимум max[0] по accessors входов каналов.

    Время анимации лежит в accessor поля input самплера, а accessor.max[0] —
    конец ключевых кадров, то есть длительность клипа. Максимум по каналам:
    все каналы клипа кончаются на его длительности, но не обязаны совпадать
    по границам. Не вычислить (нет accessors/samplers/channels или max) —
    None: врать про длительность хуже, чем её не назвать.
    """
    accessors = gltf.get("accessors")
    samplers = anim.get("samplers")
    channels = anim.get("channels")
    if not isinstance(accessors, list) or not isinstance(samplers, list) \
            or not isinstance(channels, list):
        return None
    best = None
    for channel in channels:
        if not isinstance(channel, dict):
            continue
        sampler_index = channel.get("sampler")
        if not isinstance(sampler_index, int) or not 0 <= sampler_index < len(samplers):
            continue
        sampler = samplers[sampler_index]
        if not isinstance(sampler, dict):
            continue
        accessor_index = sampler.get("input")
        if not isinstance(accessor_index, int) or not 0 <= accessor_index < len(accessors):
            continue
        accessor = accessors[accessor_index]
        if not isinstance(accessor, dict):
            continue
        bounds = accessor.get("max")
        if not isinstance(bounds, list) or not bounds:
            continue
        value = bounds[0]
        if isinstance(value, bool) or not isinstance(value, (int, float)) or value < 0:
            continue
        best = value if best is None else max(best, value)
    return best


def model_animations(name):
    """Клипы модели: [{"name", "duration", "channels"}]. Имя уже проверено anim_name.

    Модель без animations — пустой список, а не ошибка: статичная модель это
    норма. Клип без имени отдаётся пустым именем: в игре пустое значит первый.
    channels — длина массива channels клипа: 0 значит клип без каналов (играть
    нечего), редактор помечает такой клип пустым.
    """
    gltf = read_glb_json(os.path.join(MODELS_DIR, name))
    if not isinstance(gltf, dict):
        raise ValueError("JSON-чанк GLB — не объект")
    animations = gltf.get("animations")
    if not isinstance(animations, list):
        return []
    clips = []
    for anim in animations:
        if not isinstance(anim, dict):
            continue
        raw_name = anim.get("name")
        channels = anim.get("channels")
        clips.append({
            "name": raw_name if isinstance(raw_name, str) else "",
            "duration": clip_duration(gltf, anim),
            "channels": len(channels) if isinstance(channels, list) else 0,
        })
    return clips


def code_name(raw):
    """Имя файла кода: непустая строка из [a-z0-9_-], иначе ValueError.

    Собирать путь из чего-то другого нельзя: имя приходит из запроса, а запись
    идёт в фиксированную папку CODE_DIR.
    """
    if not isinstance(raw, str):
        raise ValueError("id: имя файла кода должно быть строкой")
    name = raw.strip()
    if not CODE_NAME.match(name):
        raise ValueError("id: только латиница в нижнем регистре, цифры, _ и -")
    return name


def code_path(name):
    """Путь файла кода: имя уже проверено code_name."""
    return os.path.join(CODE_DIR, name + CODE_SUFFIX)


def read_code(name):
    """Текст кода объекта либо None, если файла нет."""
    try:
        with open(code_path(name), encoding="utf-8-sig") as f:
            return f.read()
    except FileNotFoundError:
        return None


def list_codes():
    """Имена файлов .js из assets/props-code/: [str], по алфавиту.

    Только чтение фиксированной папки: отдаются имена, подходящие под
    CODE_NAME, прочие файлы (в том числе .gitkeep) не код объектов.
    """
    try:
        names = sorted(os.listdir(CODE_DIR))
    except FileNotFoundError:
        return []
    out = []
    for file_name in names:
        if not file_name.endswith(CODE_SUFFIX):
            continue
        stem = file_name[:-len(CODE_SUFFIX)]
        if not CODE_NAME.match(stem):
            continue
        if not os.path.isfile(code_path(stem)):
            continue
        out.append(stem)
    return out


def write_code(name, text):
    """Атомарная запись кода объекта в assets/props-code/<name>.js."""
    os.makedirs(CODE_DIR, exist_ok=True)
    write_atomic(code_path(name), text)


def check_code(text):
    """Компиляция кода без выполнения: (ok, error).

    У Python нет парсера JS, поэтому компиляцию делает node тем же вызовом,
    каким код исполняет игра: new Function('THREE', 'palette', body). Тело
    компилируется, но не вызывается — побочных эффектов у проверки нет.
    export с начала строки снимается до компиляции (CODE_EXPORT_HEAD): иначе
    код, написанный модулем, не компилируется.
    Нет node или он не ответил — (False, причина): редактор покажет строку.
    """
    text = CODE_EXPORT_HEAD.sub("", text)
    node = shutil.which("node")
    if not node:
        return False, "проверка синтаксиса недоступна: node не найден"
    try:
        done = subprocess.run(
            [node, "-e", CODE_NODE_SCRIPT],
            input=text.encode("utf-8"),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=CODE_NODE_TIMEOUT,
        )
    except subprocess.TimeoutExpired:
        return False, "проверка синтаксиса не ответила за %d с" % CODE_NODE_TIMEOUT
    except (OSError, subprocess.SubprocessError) as err:
        return False, "проверка синтаксиса не запустилась: %s" % err
    out = done.stdout.decode("utf-8", "replace")
    if out == "ok":
        return True, ""
    if out.startswith("err"):
        return False, out[len("err"):] or "код не компилируется"
    err = done.stderr.decode("utf-8", "replace").strip()
    return False, err or "проверка синтаксиса не дала ответа"


def validate_library(data):
    """Присланное определение библиотеки: id, name, tags, source.

    Возвращает (id, запись). Ошибка — ValueError: в файл попадает только
    определение известной формы, чужой запрос библиотеку не испортит.
    source.type «json» требует непустой parts, «glb» — путь к файлу,
    «js» — имя кода из assets/props-code (без папки и без .js).
    """
    if not isinstance(data, dict):
        raise ValueError("json must be an object with id, name, tags, source")
    lib_id = data.get("id")
    if not isinstance(lib_id, str) or not lib_id.strip():
        raise ValueError("id определения — непустая строка")
    name = data.get("name")
    if not isinstance(name, str):
        raise ValueError("name определения — строка")
    tags = data.get("tags", [])
    if not isinstance(tags, list) or any(not isinstance(t, str) for t in tags):
        raise ValueError("tags — массив строк")
    source = data.get("source")
    if not isinstance(source, dict):
        raise ValueError("source — объект { type, ... }")
    kind = source.get("type")
    if kind not in LIBRARY_SOURCE_TYPES:
        raise ValueError("source.type — 'json', 'glb' или 'js'")
    if kind == "json":
        parts = source.get("parts")
        if not isinstance(parts, list) or not parts:
            raise ValueError("source.parts — непустой массив коробок")
    elif kind == "glb":
        url = source.get("url")
        if not isinstance(url, str) or not url.strip():
            raise ValueError("source.url — путь к .glb")
    else:
        # js: file — имя кода из assets/props-code (без .js), его и грузит игра
        try:
            file_name = code_name(source.get("file"))
        except ValueError:
            raise ValueError("source.file — имя кода из assets/props-code (a-z, 0-9, _ и -)")
        source = dict(source)
        source["file"] = file_name
    return lib_id.strip(), {"name": name, "tags": list(tags), "source": source}


def read_library():
    """Библиотека объектов из props-library.json как словарь.

    Нет файла — пустая библиотека (первое определение её создаст).
    Нечитаемый или чужой по форме файл — ошибка: писать в него нельзя, иначе
    одно определение затрёт всю библиотеку.
    """
    try:
        with open(LIBRARY_FILE, encoding="utf-8-sig") as f:
            text = f.read()
    except FileNotFoundError:
        return {}
    except OSError as err:
        raise ValueError("props-library.json не прочитан: %s" % err)
    try:
        data = json.loads(text) if text.strip() else {}
    except json.JSONDecodeError as err:
        raise ValueError("props-library.json не разобран: %s" % err)
    if not isinstance(data, dict):
        raise ValueError("props-library.json должен быть объектом «id → определение»")
    return data


def render_library(library):
    """Словарь обратно в текст файла: отступ 2, кириллица как есть."""
    return json.dumps(library, ensure_ascii=False, indent=2) + "\n"


def library_new_id(raw, lib_id):
    """Новый id определения из POST /__library: строка либо прежний lib_id.

    newId нет или он пуст — переименования не заказано: клиент, который про
    поле не знает, получает прежнее поведение. Не строка — ValueError.
    """
    if raw is None:
        return lib_id
    if not isinstance(raw, str):
        raise ValueError("newId определения — строка")
    name = raw.strip()
    return name or lib_id


def rename_library(library, old_id, new_id, entry):
    """Переименование записи библиотеки: старая убирается, новая встаёт на её место.

    Порядок определений в файле сохраняется (новый ключ занимает позицию
    старого), прочие ключи, включая пояснения «_…», остаются как были. Старой
    записи нет — новое определение просто добавляется в конец.
    """
    renamed = {}
    placed = False
    for key, value in library.items():
        if key == old_id:
            renamed[new_id] = entry
            placed = True
        else:
            renamed[key] = value
    if not placed:
        renamed[new_id] = entry
    return renamed


class WSClient:
    """Одно подключение /__ws: сокет записи и замок на кадр.

    Читает клиента свой поток на соединение, а пишут в него и отправитель
    (pong), и чужие потоки (рассылка). Кадр пишется целиком под self.lock:
    два потока не склеят два кадра в один. send → False значит сокет мёртв.
    """

    def __init__(self, wfile):
        self.wfile = wfile
        self.lock = threading.Lock()
        # id вкладки из её hello: по нему ведущий отличается от прочих
        self.sid = None

    def send(self, opcode, payload):
        head = bytearray([0x80 | opcode])       # FIN = 1: сервер не дробит кадры
        size = len(payload)
        if size < 126:
            head.append(size)
        elif size < 0x10000:
            head.append(126)
            head += struct.pack(">H", size)
        else:
            head.append(127)
            head += struct.pack(">Q", size)
        with self.lock:
            try:
                self.wfile.write(bytes(head) + payload)
                self.wfile.flush()
            except (OSError, ValueError):
                return False
        return True


def ws_read(rfile, count):
    """Ровно count байт из сокета либо None, если соединение закрылось.

    Чтение буфера само по себе может отдать меньше запрошенного, поэтому
    недостача добирается, пока не наберётся кадр или не кончится соединение.
    """
    data = b""
    while len(data) < count:
        try:
            chunk = rfile.read(count - len(data))
        except (OSError, ValueError):
            return None
        if not chunk:
            return None
        data += chunk
    return data


def ws_frame(rfile):
    """Один кадр клиента: (fin, opcode, payload) либо None на обрыве.

    Клиентские кадры обязаны быть замаскированы — маска снимается здесь.
    Длина по RFC: 0..125 прямо в заголовке, 126 — два байта, 127 — восемь.
    Кадр больше WS_MAX_BYTES — ValueError: сообщение прототипу не нужно.
    """
    head = ws_read(rfile, 2)
    if head is None:
        return None
    fin = bool(head[0] & 0x80)
    opcode = head[0] & 0x0F
    masked = bool(head[1] & 0x80)
    length = head[1] & 0x7F
    if length == 126:
        ext = ws_read(rfile, 2)
        if ext is None:
            return None
        length = struct.unpack(">H", ext)[0]
    elif length == 127:
        ext = ws_read(rfile, 8)
        if ext is None:
            return None
        length = struct.unpack(">Q", ext)[0]
    if length > WS_MAX_BYTES:
        raise ValueError("кадр больше %d байт" % WS_MAX_BYTES)
    mask = ws_read(rfile, 4) if masked else b""
    if masked and mask is None:
        return None
    payload = ws_read(rfile, length) if length else b""
    if payload is None:
        return None
    if masked:
        payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
    return (fin, opcode, payload)


def ws_drop(client):
    """Убрать подключение из списка: сокет закрыт или отвалился."""
    with WS_LOCK:
        if client in WS_CLIENTS:
            WS_CLIENTS.remove(client)


def ws_broadcast(payload, skip):
    """Кадр text всем подключённым, кроме отправителя.

    Мёртвые сокеты убираются на месте: рассылка не падает из-за одного
    оборванного клиента и не копит мусор в списке.
    """
    with WS_LOCK:
        clients = list(WS_CLIENTS)
    for client in clients:
        if client is skip:
            continue
        if not client.send(WS_OP_TEXT, payload):
            ws_drop(client)


def watch_entries():
    """Файлы под слежением: {путь от assets/data: полный путь}.

    Папка world читается на каждом обходе целиком: редактор уровней создаёт и
    удаляет файлы модулей, и список не должен устаревать. modules.json
    пропускается — его читает статический import клиента.
    """
    entries = {}
    for name in WATCH_TABLES:
        entries[name] = os.path.join(WATCH_DATA, name)
    entries[WATCH_LANG] = os.path.join(WATCH_DATA, "lang", "ru.json")
    try:
        names = sorted(os.listdir(WORLD_DIR))
    except OSError:
        names = []
    for name in names:
        if not MODULE_FILE.match(name) or name in WATCH_SKIP:
            continue
        if not os.path.isfile(os.path.join(WORLD_DIR, name)):
            continue
        entries["world/" + name] = os.path.join(WORLD_DIR, name)
    return entries


def watch_stamp(path):
    """Отпечаток файла: (mtime_ns, размер) либо None, если файла нет."""
    try:
        info = os.stat(path)
    except OSError:
        return None
    return (info.st_mtime_ns, info.st_size)


def watch_loop():
    """Поток слежения: изменился файл данных — всем в /__ws уходит changed.

    Сверяются mtime и размер: содержимое файла сервер не читает, правка идёт
    через тот же диск, а редактор записывает файл атомарно (POST /__save).
    Поток daemon и не роняет сервер: обход папки, stat и рассылка пойманы на
    месте, а следующая сверка продолжается. Удалённый файл сообщением не
    считается — игра живёт тем, что прочитала.
    """
    previous = {}
    for name, path in watch_entries().items():
        previous[name] = watch_stamp(path)
    while True:
        time.sleep(WATCH_INTERVAL)
        try:
            entries = watch_entries()
            for name in sorted(set(entries) | set(previous)):
                path = entries.get(name)
                stamp = watch_stamp(path) if path else None
                if stamp == previous.get(name):
                    continue
                previous[name] = stamp
                if stamp is None:
                    continue
                packet = json.dumps({"type": "changed", "path": name},
                                    ensure_ascii=False).encode("utf-8")
                ws_broadcast(packet, None)
                LOG.write("change %s\n" % name)
        except Exception as err:          # noqa: BLE001 — поток не роняет сервер
            try:
                LOG.write("watch error: %s\n" % err)
            except Exception:             # noqa: BLE001 — журнал не важнее сервера
                pass


def start_watcher():
    """Запустить поток слежения; один на сервер, daemon — процесс не держит."""
    thread = threading.Thread(target=watch_loop, name="data-watch")
    thread.daemon = True
    thread.start()
    return thread


class Handler(http.server.SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        LOG.write("%s %s\n" % (self.address_string(), fmt % args))

    def _json(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _save_world(self, data, size):
        """POST /__save: комнаты — по файлам модулей, переходы — в links.json.

        Тело { rooms, links }. Комнаты группируются по полю module: каждый
        модуль пишется целиком в assets/data/world/<module>.json (пояснение
        «_comment» файла сохраняется), переходы — в links.json. Модуль, комнат
        которого в теле нет, не трогается — файл остаётся как был.
        """
        if not isinstance(data, dict) or not isinstance(data.get("rooms"), list):
            self._json(400, {"ok": False, "error": "json must be an object with a rooms array"})
            return
        links = data.get("links", [])
        if not isinstance(links, list):
            self._json(400, {"ok": False, "error": "links must be an array"})
            return
        groups = {}
        for room in data["rooms"]:
            mid = room.get("module") if isinstance(room, dict) else None
            if not isinstance(mid, str) or not MODULE_NAME.match(mid):
                self._json(400, {"ok": False, "error": "every room needs a module id"})
                return
            groups.setdefault(mid, []).append(room)
        written = []
        try:
            os.makedirs(WORLD_DIR, exist_ok=True)
            for mid in groups:
                path = os.path.join(WORLD_DIR, mid + ".json")
                comment = "комнаты модуля %s" % mid
                try:
                    old = read_json_file(path)
                except ValueError:
                    old = None
                if isinstance(old, dict) and isinstance(old.get("_comment"), str):
                    comment = old["_comment"]
                doc = {"_comment": comment, "rooms": groups[mid]}
                write_atomic(path, json.dumps(doc, ensure_ascii=False, indent=2) + "\n")
                written.append(mid + ".json")
            doc = {"_comment": LINKS_COMMENT, "links": links}
            write_atomic(LINKS_FILE, json.dumps(doc, ensure_ascii=False, indent=2) + "\n")
            written.append("links.json")
        except OSError as err:
            self._json(500, {"ok": False, "error": "write failed: %s" % err})
            return
        self._json(200, {"ok": True, "bytes": size, "rooms": len(data["rooms"]),
                         "links": len(links), "files": written})

    def _get_world(self):
        """GET /__world: мир целиком для редактора уровней (read_world)."""
        self._json(200, read_world())

    def _save_labels(self, data):
        if not isinstance(data, dict):
            self._json(400, {"ok": False, "error": "json must be an object with label keys"})
            return
        try:
            labels, live = parse_labels_payload(data)
            incoming = validate_labels(labels)
        except ValueError as err:
            self._json(400, {"ok": False, "error": str(err)})
            return
        try:
            text, existing = read_labels()
        except ValueError as err:
            self._json(409, {"ok": False, "error": str(err)})
            return
        merged, added = merge_labels(existing, incoming)
        removed = remove_stale_labels(merged, live)
        try:
            write_atomic(LABELS_FILE, render_labels(merged, label_gaps(text)))
        except OSError as err:
            self._json(500, {"ok": False, "error": "write failed: %s" % err})
            return
        self._json(200, {"ok": True, "added": added, "removed": removed})

    def _save_library(self, data):
        if isinstance(data, dict) and data.get("remove"):
            lib_id = str(data.get("id") or "").strip()
            if not lib_id:
                self._json(400, {"ok": False, "error": "id required"})
                return
            try:
                library = read_library()
            except ValueError as err:
                self._json(409, {"ok": False, "error": str(err)})
                return
            if lib_id not in library:
                self._json(404, {"ok": False, "error": "not found: %s" % lib_id})
                return
            library.pop(lib_id, None)
            try:
                write_atomic(LIBRARY_FILE, render_library(library))
            except OSError as err:
                self._json(500, {"ok": False, "error": "write failed: %s" % err})
                return
            self._json(200, {"ok": True, "id": lib_id, "removed": True, "count": len(library)})
            return
        try:
            lib_id, entry = validate_library(data)
        except ValueError as err:
            self._json(400, {"ok": False, "error": str(err)})
            return
        try:
            new_id = library_new_id(data.get("newId"), lib_id)
        except ValueError as err:
            self._json(400, {"ok": False, "error": str(err)})
            return
        try:
            library = read_library()
        except ValueError as err:
            self._json(409, {"ok": False, "error": str(err)})
            return
        known = lib_id in library
        renaming = new_id != lib_id
        # Занятый id — отказ до записи: чужое определение не затирается. Тот же
        # id переименованием не считается, поэтому обновление своей записи
        # проходит: «занято» — это только про другое определение.
        if renaming and new_id in library:
            self._json(409, {"ok": False, "error": "id занят"})
            return
        if renaming:
            library = rename_library(library, lib_id, new_id, entry)
        else:
            library[lib_id] = entry
        try:
            write_atomic(LIBRARY_FILE, render_library(library))
        except OSError as err:
            self._json(500, {"ok": False, "error": "write failed: %s" % err})
            return
        self._json(200, {"ok": True, "id": new_id, "updated": known,
                         "renamed": renaming, "count": len(library)})

    def do_GET(self):
        # Нестатические GET: список моделей, библиотека объектов, код объектов и
        # клипы модели — всё только чтение фиксированных файлов, путь из запроса
        # в имя файла не попадает (у кода имя проверяется CODE_NAME, у модели —
        # ANIM_NAME). /__ws — канал комнаты: рукопожатие и кадры.
        path, _, query = self.path.partition("?")
        if path == WS_URL:
            self._ws_open()
            return
        if path == WORLD_URL:
            self._get_world()
            return
        if path == MODELS_URL:
            self._list_models()
            return
        if path == NPCS_URL:
            self._get_npcs()
            return
        if path == COMBAT_URL:
            self._get_combat()
            return
        if path == CONFIG_URL:
            self._get_party()
            return
        if path == LIBRARY_URL:
            self._get_library()
            return
        if path == CODES_URL:
            self._list_codes()
            return
        if path == CODE_URL:
            self._get_code(query)
            return
        if path == ANIM_URL:
            self._get_animations(query)
            return
        super().do_GET()

    def _ws_open(self):
        """GET /__ws: рукопожатие WebSocket, затем чтение кадров до обрыва.

        Соединение занимает свой поток (Server — ThreadingHTTPServer), поэтому
        висящий клиент не мешает отдавать файлы. Ответ 101 пишется в сокет
        вручную: после него по этому соединению идёт не HTTP, и базовый
        обработчик не должен дописывать свой ответ — close_connection
        сообщает ему, что соединение закрывается вместе с обработчиком.
        """
        key = (self.headers.get("Sec-WebSocket-Key") or "").strip()
        upgrade = (self.headers.get("Upgrade") or "").strip().lower()
        if upgrade != "websocket" or not key:
            self._json(400, {"ok": False, "error": "websocket only"})
            return
        accept = base64.b64encode(
            hashlib.sha1((key + WS_GUID).encode("ascii")).digest()
        ).decode("ascii")
        self.close_connection = True
        try:
            self.wfile.write((
                "HTTP/1.1 101 Switching Protocols\r\n"
                "Upgrade: websocket\r\n"
                "Connection: Upgrade\r\n"
                "Sec-WebSocket-Accept: " + accept + "\r\n\r\n"
            ).encode("ascii"))
            self.wfile.flush()
        except (OSError, ValueError):
            return
        client = WSClient(self.wfile)
        with WS_LOCK:
            WS_CLIENTS.append(client)
            alive = len(WS_CLIENTS)
        LOG.write("%s ws connect (%d)\n" % (self.address_string(), alive))
        frag = None          # opcode начатого фрагментированного сообщения
        buffer = b""         # его накопленные байты
        try:
            while True:
                frame = ws_frame(self.rfile)
                if frame is None:
                    break
                fin, opcode, payload = frame
                if opcode == WS_OP_CLOSE:
                    break
                if opcode == WS_OP_PING:
                    client.send(WS_OP_PONG, payload)
                    continue
                if opcode == WS_OP_PONG:
                    continue
                if opcode == WS_OP_TEXT:
                    if fin:
                        # текст отдаётся строкой: битый UTF-8 не рвёт рассылку
                        text = payload.decode("utf-8", "replace")
                        cid = ws_hello_id(text)
                        if cid:
                            ws_note_hello(client, cid)
                            LOG.write("%s ws hello %s\n" % (self.address_string(), cid))
                        ws_broadcast(text.encode("utf-8"), client)
                    else:
                        frag, buffer = WS_OP_TEXT, payload
                    continue
                if opcode == WS_OP_CONT:
                    if frag is None:
                        break      # продолжение без начала — протокол нарушен
                    buffer += payload
                    if len(buffer) > WS_MAX_BYTES:
                        break
                    if fin:
                        text = buffer.decode("utf-8", "replace")
                        cid = ws_hello_id(text)
                        if cid:
                            ws_note_hello(client, cid)
                        ws_broadcast(text.encode("utf-8"), client)
                        frag, buffer = None, b""
                    continue
                # binary и неизвестные опкоды прототипу не нужны: закрываем
                break
        except (OSError, ValueError):
            pass
        finally:
            ws_drop(client)
            client.send(WS_OP_CLOSE, b"")
            ws_broadcast(WS_LEAVE, client)
            # ведущий ушёл — ведёт следующий подключённый (с паузой на возврат)
            ws_leader_after_drop()
            with WS_LOCK:
                alive = len(WS_CLIENTS)
            LOG.write("%s ws disconnect (%d)\n" % (self.address_string(), alive))

    def _get_animations(self, query):
        """GET /__glb_animations?file=<имя>.glb: клипы модели, их длительность и
        число каналов.

        Имя проверяется до файловой системы (anim_name): не по маске — 400.
        Модели нет — 404, файл не разобран — 400: редактор покажет причину, а
        не пустой список.
        """
        raw = urllib.parse.parse_qs(query).get("file", [""])[0]
        try:
            name = anim_name(raw)
        except ValueError as err:
            self._json(400, {"ok": False, "error": str(err)})
            return
        if not os.path.isfile(os.path.join(MODELS_DIR, name)):
            self._json(404, {"ok": False, "error": "нет модели «%s»" % name})
            return
        try:
            clips = model_animations(name)
        except (OSError, ValueError) as err:
            self._json(400, {"ok": False, "error": "модель не разобрана: %s" % err})
            return
        self._json(200, {"ok": True, "clips": clips})

    def _get_library(self):
        try:
            library = read_library()
        except ValueError as err:
            self._json(409, {"ok": False, "error": str(err)})
            return
        self._json(200, library)

    def _get_code(self, query):
        """GET /__code?id=<имя>: текст assets/props-code/<имя>.js."""
        raw = urllib.parse.parse_qs(query).get("id", [""])[0]
        try:
            name = code_name(raw)
        except ValueError as err:
            self._json(400, {"ok": False, "error": str(err)})
            return
        try:
            text = read_code(name)
        except OSError as err:
            self._json(500, {"ok": False, "error": "read failed: %s" % err})
            return
        if text is None:
            self._json(404, {"ok": False, "error": "нет кода «%s»" % name})
            return
        body = text.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/javascript; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _list_codes(self):
        """GET /__codes: JSON-список имён файлов .js из assets/props-code."""
        try:
            names = list_codes()
        except OSError as err:
            self._json(500, {"ok": False, "error": "read failed: %s" % err})
            return
        self._json(200, names)

    def _save_code(self, data):
        """POST /__code: { id, code } → файл assets/props-code/<id>.js."""
        if not isinstance(data, dict):
            self._json(400, {"ok": False, "error": "json must be an object with id and code"})
            return
        try:
            name = code_name(data.get("id"))
        except ValueError as err:
            self._json(400, {"ok": False, "error": str(err)})
            return
        code = data.get("code")
        if not isinstance(code, str):
            self._json(400, {"ok": False, "error": "code должен быть строкой"})
            return
        try:
            write_code(name, code)
        except OSError as err:
            self._json(500, {"ok": False, "error": "write failed: %s" % err})
            return
        self._json(200, {"ok": True, "name": name})

    def _check_code(self, data):
        """POST /__code_check: { code } → { ok } либо { ok: false, error }."""
        if not isinstance(data, dict) or not isinstance(data.get("code"), str):
            self._json(400, {"ok": False, "error": "json must be an object with code"})
            return
        ok, error = check_code(data["code"])
        if ok:
            self._json(200, {"ok": True})
            return
        self._json(200, {"ok": False, "error": error})

    def _get_npcs(self):
        """GET /__npcs: содержимое assets/data/npcs.json как есть.

        Файла нет — 404: редактор скажет, что список персонажей не заполнен.
        Битый JSON — 409 с причиной: молча пустой список означал бы «персонажей
        нет», а не «файл сломан».
        """
        try:
            with open(NPCS_FILE, encoding="utf-8-sig") as f:
                text = f.read()
        except FileNotFoundError:
            self._json(404, {"ok": False, "error": "нет assets/data/npcs.json"})
            return
        except OSError as err:
            self._json(500, {"ok": False, "error": "read failed: %s" % err})
            return
        try:
            data = json.loads(text) if text.strip() else {}
        except json.JSONDecodeError as err:
            self._json(409, {"ok": False, "error": "npcs.json не разобран: %s" % err})
            return
        if not isinstance(data, (dict, list)):
            self._json(409, {"ok": False, "error": "npcs.json должен быть объектом «id → персонаж»"})
            return
        self._json(200, data)

    def _get_combat(self):
        """GET /__combat: содержимое assets/data/combat.json как есть.

        Нет файла — 404, битый JSON — 409 с причиной: пустой ответ означал бы
        «характеристик нет», а не «файл сломан». Только чтение.
        """
        try:
            with open(COMBAT_FILE, encoding="utf-8-sig") as f:
                text = f.read()
        except FileNotFoundError:
            self._json(404, {"ok": False, "error": "нет assets/data/combat.json"})
            return
        except OSError as err:
            self._json(500, {"ok": False, "error": "read failed: %s" % err})
            return
        try:
            data = json.loads(text) if text.strip() else {}
        except json.JSONDecodeError as err:
            self._json(409, {"ok": False, "error": "combat.json не разобран: %s" % err})
            return
        if not isinstance(data, (dict, list)):
            self._json(409, {"ok": False, "error": "combat.json должен быть объектом"})
            return
        self._json(200, data)

    def _get_party(self):
        """GET /__config: блок party файла assets/data/config.json для редактора."""
        try:
            data = read_json_file(CONFIG_FILE)
        except ValueError as err:
            self._json(409, {"ok": False, "error": str(err)})
            return
        party = data.get("party") if isinstance(data, dict) else None
        if not isinstance(party, dict):
            self._json(404, {"ok": False, "error": "в config.json нет блока party"})
            return
        self._json(200, {"ok": True, "party": party})

    def _save_party(self, data):
        """POST /__config: состав группы в assets/data/config.json.

        Тело — { members: ["noa", "test_mate", ...] }. Заменяется только список members:
        прочие поля блока party и весь остальной файл остаются как были (файл
        правится по тексту, см. party_bounds), поэтому форматирование
        config.json сохраняется. id проверяется по npcs.json: неизвестный
        персонаж — 400, пустой список — 400 (в группе должен быть активный).
        """
        members = data.get("members") if isinstance(data, dict) else None
        if not isinstance(members, list) or not members:
            self._json(400, {"ok": False, "error": "members must be a non-empty array"})
            return
        known = npc_ids()
        clean = []
        for value in members:
            if not isinstance(value, str):
                self._json(400, {"ok": False, "error": "members must be character ids"})
                return
            cid = value.strip()
            if not cid or not PARTY_MEMBER_ID.match(cid):
                self._json(400, {"ok": False, "error": "bad character id: %r" % value})
                return
            if known and cid not in known:
                self._json(400, {"ok": False, "error": "unknown character id: %s" % cid})
                return
            if cid not in clean:
                clean.append(cid)
        try:
            with open(CONFIG_FILE, encoding="utf-8-sig") as f:
                text = f.read()
        except OSError as err:
            self._json(500, {"ok": False, "error": "read failed: %s" % err})
            return
        bounds = party_bounds(text)
        if not bounds:
            self._json(409, {"ok": False, "error": "в config.json нет блока party"})
            return
        try:
            cfg = json.loads(text)
        except json.JSONDecodeError as err:
            self._json(409, {"ok": False, "error": "config.json не разобран: %s" % err})
            return
        party = cfg.get("party") if isinstance(cfg, dict) else None
        extra = [(key, value) for key, value in (party.items() if isinstance(party, dict) else [])
                 if key != "members"]
        start, end = bounds
        updated = text[:start] + render_party_block(clean, extra) + text[end + 1:]
        try:
            write_atomic(CONFIG_FILE, updated)
        except OSError as err:
            self._json(500, {"ok": False, "error": "write failed: %s" % err})
            return
        self._json(200, {"ok": True, "members": clean, "bytes": len(updated)})

    def _list_models(self):
        """GET /__models: модели (name, url, bytes, size) и дерево подпапок (folders)."""
        try:
            entries = model_entries()
        except OSError as err:
            self._json(500, {"ok": False, "error": "read failed: %s" % err})
            return
        self._json(200, {
            "ok": True,
            "dir": MODELS_REL,
            "models": [item for _parts, item in entries],
            "folders": list_model_folders(entries),
        })

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        limit = SAVE_MAX_BYTES
        if path == LABELS_URL:
            limit = LABELS_MAX_BYTES
        elif path == LIBRARY_URL:
            limit = LIBRARY_MAX_BYTES
        elif path == CONFIG_URL:
            limit = CONFIG_MAX_BYTES
        elif path in (CODE_URL, CODE_CHECK_URL):
            limit = CODE_MAX_BYTES
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0

        if length > limit:
            self.close_connection = True
            self._json(413, {"ok": False, "error": "body too large"})
            return

        raw = self.rfile.read(length) if length > 0 else b""

        # Путь проверяется до записи: никаких пользовательских путей, только
        # /__save для карты, /__labels для подписей, /__library для библиотеки
        # объектов, /__code для кода объекта, /__code_check — компиляция без
        # выполнения, файлы не трогает, /__config — состав группы в config.json.
        if path not in (SAVE_URL, LABELS_URL, LIBRARY_URL, CODE_URL, CODE_CHECK_URL, CONFIG_URL):
            self._json(404, {"ok": False, "error": "not found"})
            return
        if not raw:
            self._json(400, {"ok": False, "error": "empty body"})
            return

        try:
            text = raw.decode("utf-8")
            data = json.loads(text)
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._json(400, {"ok": False, "error": "invalid json"})
            return

        if path == SAVE_URL:
            self._save_world(data, len(raw))
        elif path == CONFIG_URL:
            self._save_party(data)
        elif path == LIBRARY_URL:
            self._save_library(data)
        elif path == CODE_URL:
            self._save_code(data)
        elif path == CODE_CHECK_URL:
            self._check_code(data)
        else:
            self._save_labels(data)


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main():
    with Server(("0.0.0.0", PORT), Handler) as httpd:
        print("AU MICROSCOPII -> http://0.0.0.0:%d" % PORT, flush=True)
        start_watcher()
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
