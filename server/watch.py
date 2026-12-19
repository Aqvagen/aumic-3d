"""Слежение за данными мира (?dev=1 в игре).

Поток раз в WATCH_INTERVAL сверяет mtime и размер файлов и рассылает всем
подключённым /__ws {"type": "changed", "path": "world/arrival.json"}. Путь —
от assets/data, как его знает клиент (src/engine.js). Таблицы данных — по
именам, папка world и словарь ru — целиком: редакторы создают там файлы, и
новый файл тоже попадает под слежение. modules.json не следится: список
модулей клиент читает статическим import, его правка применяется
перезагрузкой страницы.
"""
import json
import os
import threading
import time

from .config import MODULE_FILE, RU_LANG_DIR, WORLD_DIR, ru_part_path
from .util import log
from . import ws

WATCH_DATA = os.path.dirname(WORLD_DIR)
WATCH_INTERVAL = 0.5
WATCH_TABLES = ("props-library.json", "dialogs.json", "quests.json", "npcs.json")
WATCH_LANG = "lang/ru"
WATCH_SKIP = ("modules.json",)


def watch_entries():
    """Файлы под слежением: {путь от assets/data: полный путь}."""
    entries = {}
    for name in WATCH_TABLES:
        entries[name] = os.path.join(WATCH_DATA, name)
    # Словарь ru живёт частями: под слежением вся папка, путь клиенту —
    # "lang/ru/<часть>.json" (src/engine.js перечитывает все части сразу).
    try:
        ru_names = sorted(os.listdir(RU_LANG_DIR))
    except OSError:
        ru_names = []
    for name in ru_names:
        if name.endswith(".json"):
            entries[WATCH_LANG + "/" + name] = ru_part_path(name)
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
    через тот же диск, а редактор записывает файл атомарно. Поток daemon и не
    роняет сервер: обход папки, stat и рассылка пойманы на месте. Удалённый
    файл сообщением не считается — игра живёт тем, что прочитала.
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
                ws.ws_broadcast(packet, None)
                log("change %s" % name)
        except Exception as err:          # noqa: BLE001 — поток не роняет сервер
            try:
                log("watch error: %s" % err)
            except Exception:             # noqa: BLE001 — журнал не важнее сервера
                pass


def start_watcher():
    """Запустить поток слежения; один на сервер, daemon — процесс не держит."""
    thread = threading.Thread(target=watch_loop, name="data-watch")
    thread.daemon = True
    thread.start()
    return thread
