"""Константы, пути и общие словари сервера.

Один источник для всех подсистем: пути к данным проекта, лимиты тел,
карта частей словаря ru. Поведение (обработчики, потоки) живёт в своих
модулях и читает отсюда.
"""
import os
import re
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(ROOT)

# ── мир и редактор уровней ───────────────────────────────────────────────────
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

# ── словарь ru по частям ────────────────────────────────────────────────────
# Словарь ru разбит на смысловые части (решение владельца): каждая часть —
# свой JSON в assets/data/lang/ru/. Ключ принадлежит файлу по первому сегменту
# префикса. Карта одна на сервер: подписи объектов пишутся в world.json,
# редактор диалогов раскладывает присланный словарь по частям, слежение за
# данными обходит папку целиком.
RU_LANG_DIR = os.path.join(ROOT, "assets", "data", "lang", "ru")
RU_PARTS = {
    "codex.json": ("cx", "cx2"),
    "combat.json": ("combat", "t"),
    "dialogues.json": ("dlg", "cond"),
    "quests.json": ("quest", "fact", "act"),
    "world.json": ("prop", "room", "sector", "interact", "hint"),
    "characters.json": ("npc", "hero"),
    "items.json": ("item", "slot", "filter", "attr"),
    "interface.json": ("inv", "term", "settings", "hud", "title", "toast", "log",
                       "pause", "html", "credits", "boot", "audio", "photo", "diag",
                       "journal", "win", "access", "menu", "save", "portrait"),
}
RU_PREFIX_OWNER = {prefix: name for name, prefixes in RU_PARTS.items() for prefix in prefixes}


def ru_part_path(name):
    return os.path.join(RU_LANG_DIR, name)


def ru_owner(key):
    """Имя части словаря для ключа ru либо None (неизвестный префикс)."""
    return RU_PREFIX_OWNER.get(key.split(".", 1)[0])


def ru_split(doc):
    """Словарь целиком → {часть: {ключ: строка}} по карте префиксов.

    Неизвестный префикс — ValueError с ключом: молча терять текст нельзя.
    """
    parts = {name: {} for name in RU_PARTS}
    for key, value in doc.items():
        owner = ru_owner(key)
        if owner is None:
            raise ValueError("ru: неизвестный префикс ключа «%s»" % key)
        parts[owner][key] = value
    return parts


# ── подписи объектов (редактор уровней) ─────────────────────────────────────
# Второй путь записи, из того же редактора: подписи объектов prop.<id>.label и
# prop.<id>.prompt. Присланные ключи добавляются к существующему world.json
# (или обновляются), остальные ключи файла остаются как были, а подписи
# объектов, которых нет в присланном списке живых id, удаляются.
LABELS_URL = "/__labels"
LABELS_FILE = ru_part_path("world.json")
LABELS_MAX_BYTES = 1 * 1024 * 1024
# Строка верхнего уровня части словаря: два пробела отступа, ключ, двоеточие.
LABEL_KEY_LINE = re.compile(r'^  "((?:[^"\\]|\\.)*)"\s*:')
# Подпись одного объекта: prop.<id>.label либо prop.<id>.prompt.
LABEL_PROP_KEY = re.compile(r'^prop\.(.*)\.(?:label|prompt)$')

# ── модели и GLB ───────────────────────────────────────────────────────────
# Чтение без записи: список своих моделей для редактора уровней. Папка
# фиксированная, отдаются имена файлов .glb, размеры в байтах, габарит из GLB
# (поле size) и дерево подпапок (поле folders).
MODELS_URL = "/__models"
MODELS_DIR = os.path.join(ROOT, "assets", "models", "props")
MODELS_REL = "assets/models/props"
MODELS_SUFFIX = ".glb"
MODELS_MAX_COUNT = 500
# Анимации модели: имена клипов и их длительность. Имя файла приходит из
# запроса, поэтому проверяется маской ANIM_NAME: путь в имя не попадает.
ANIM_URL = "/__glb_animations"
ANIM_NAME = re.compile(r'^[A-Za-z0-9_.-]+\.glb$')
# Контейнер GLB: заголовок 12 байт (магия 'glTF', версия, длина файла), затем
# чанки «длина uint32 + тип uint32 + данные». Нужен только чанк JSON.
GLB_MAGIC = 0x46546C67          # 'glTF'
GLB_CHUNK_JSON = 0x4E4F534A     # 'JSON'
GLB_HEADER_BYTES = 12
GLB_CHUNK_HEADER_BYTES = 8
GLB_SIZE_ROUND = 3              # метры до миллиметра
MAT3_IDENTITY = ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0))

# ── персонажи, бой, группа ─────────────────────────────────────────────────
NPCS_URL = "/__npcs"
NPCS_FILE = os.path.join(ROOT, "assets", "data", "npcs.json")
ENEMY_SECTION = "enemies"
COMBAT_URL = "/__combat"
COMBAT_FILE = os.path.join(ROOT, "assets", "data", "combat.json")
CONFIG_URL = "/__config"
CONFIG_FILE = os.path.join(ROOT, "assets", "data", "config.json")
CONFIG_MAX_BYTES = 256 * 1024
PARTY_KEY = re.compile(r'"party"\s*:\s*\{')
PARTY_MEMBER_ID = re.compile(r'^[A-Za-z0-9_.-]+$')

# ── библиотека объектов и код объектов ─────────────────────────────────────
LIBRARY_URL = "/__library"
LIBRARY_FILE = os.path.join(ROOT, "assets", "data", "props-library.json")
LIBRARY_MAX_BYTES = 1 * 1024 * 1024
LIBRARY_SOURCE_TYPES = ("json", "glb", "js")

CODE_URL = "/__code"
CODES_URL = "/__codes"
CODE_CHECK_URL = "/__code_check"
CODE_DIR = os.path.join(ROOT, "assets", "props-code")
CODE_SUFFIX = ".js"
CODE_MAX_BYTES = 512 * 1024
CODE_NAME = re.compile(r'^[a-z0-9_-]+$')
# export — синтаксис ES-модуля: игра компилирует тело функции (new Function),
# где export недопустим. Слово export снимается с начала строки до компиляции.
CODE_EXPORT_HEAD = re.compile(r'^[ \t]*export[ \t]+(?:default[ \t]+)?', re.MULTILINE)
CODE_NODE_TIMEOUT = 10
CODE_NODE_SCRIPT = (
    "let s='';process.stdin.setEncoding('utf8');"
    "process.stdin.on('data',d=>{s+=d;});"
    "process.stdin.on('end',()=>{"
    "try{new Function('THREE','palette',s);process.stdout.write('ok');}"
    "catch(err){process.stdout.write('err'+String((err&&err.message)||err));}"
    "});"
)

# ── редактор диалогов ──────────────────────────────────────────────────────
# Серверный режим (tools/quest-editor.html): сам грузит три документа с диска
# и сам в них сохраняет. Пути фиксированы whitelist'ом DLG_FILES: имя файла из
# запроса в путь не попадает. Перед каждой записью текущий файл снимком уходит
# в историю DLG_HISTORY_DIR/<kind>/; хранятся последние DLG_HISTORY_KEEP снимков.
DLG_PING_URL = "/__quest_editor"
DLG_SAVE_URL = "/__dlg_save"
DLG_HISTORY_URL = "/__dlg_history"
DLG_RESTORE_URL = "/__dlg_restore"
DLG_MAX_BYTES = 2 * 1024 * 1024
DLG_FILES = {
    "dialogs": os.path.join(ROOT, "assets", "data", "dialogs.json"),
    "ru": RU_LANG_DIR,
    "quests": os.path.join(ROOT, "assets", "data", "quests.json"),
}
DLG_HISTORY_DIR = os.path.join(tempfile.gettempdir(), "aumic-quest-editor-history")
DLG_HISTORY_KEEP = 20
DLG_SNAP_NAME = re.compile(r'^\d{8}-\d{6}-\d{3}\.json$')
# Снимок ru-части: имя части перед меткой времени («world.json__2026…json»).
# Старые снимки объединённого ru.json (без части) остаются читаемыми.
DLG_SNAP_ANY = re.compile(r'^(?:[a-z0-9_]+\.json__)?\d{8}-\d{6}-\d{3}\.json$')
