"""Редакторские GET/POST: мир, модели, персонажи, бой и редактор диалогов.

Каждый serve_* принимает Handler (ему нужен только _json) и разбирает один
эндпоинт. dispatch_get/dispatch_post возвращают True, если путь обработан:
http.Handler остаётся тонким роутером и не знает подробностей записи.
"""
import hashlib
import json
import os
import urllib.parse
from datetime import datetime, timezone

from .config import (ANIM_URL, COMBAT_FILE, COMBAT_URL, DLG_FILES, DLG_HISTORY_DIR,
                     DLG_HISTORY_KEEP, DLG_HISTORY_URL, DLG_PING_URL, DLG_RESTORE_URL,
                     DLG_SAVE_URL, DLG_SNAP_ANY, LIBRARY_URL, LINKS_COMMENT, LINKS_FILE,
                     MODELS_URL, MODULE_FILE, MODULE_NAME, MODULES_FILE, NPCS_FILE,
                     NPCS_URL, RU_PARTS, SAVE_URL, WORLD_DIR, WORLD_URL, ru_part_path,
                     ru_split)
from .glb import anim_name, list_model_folders, model_animations, model_entries
from .util import read_json_file, write_atomic


def revision(doc):
    raw = json.dumps(doc, ensure_ascii=False, sort_keys=True).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def dlg_revision(kind):
    paths = [ru_part_path(name) for name in RU_PARTS] if kind == "ru" else [DLG_FILES[kind]]
    try:
        docs = [read_json_file(path) for path in paths]
    except ValueError:
        return None
    return revision(docs) if all(isinstance(doc, dict) for doc in docs) else None


# ── мир: чтение и запись из редактора уровней ──────────────────────────────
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
    мир отдаётся: редактор покажет остальное, а сохранение этот файл не тронет.
    """
    errors = []
    modules = []
    styles = {}
    try:
        doc = read_json_file(MODULES_FILE)
    except ValueError as err:
        errors.append(str(err))
        doc = {}
    if not isinstance(doc, dict) or not isinstance(doc.get("modules"), list):
        errors.append("modules.json: нет массива modules")
    else:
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
    else:
        errors.append("links.json: нет массива links")
    world = {"ok": not errors, "modules": modules, "styles": styles,
             "rooms": rooms, "links": links, "errors": errors}
    world["revision"] = revision(world) if not errors else None
    return world


def serve_get_world(handler):
    """GET /__world: мир целиком для редактора уровней (read_world)."""
    handler._json(200, read_world())


def serve_save_world(handler, data, size):
    """POST /__save: комнаты — по файлам модулей, переходы — в links.json.

    Тело { rooms, links }. Комнаты группируются по полю module: каждый модуль
    пишется целиком в assets/data/world/<module>.json (пояснение «_comment»
    файла сохраняется), переходы — в links.json. Модуль, комнат которого в
    теле нет, не трогается.
    """
    if not isinstance(data, dict) or not isinstance(data.get("rooms"), list):
        handler._json(400, {"ok": False, "error": "json must be an object with a rooms array"})
        return
    links = data.get("links")
    if not isinstance(links, list):
        handler._json(400, {"ok": False, "error": "links must be an array"})
        return
    current = read_world()
    if not current["ok"] or data.get("revision") != current["revision"]:
        handler._json(409, {"ok": False, "error": "Мир изменён или прочитан не полностью. Обновите страницу."})
        return
    groups = {}
    for room in data["rooms"]:
        mid = room.get("module") if isinstance(room, dict) else None
        if (not isinstance(mid, str) or not MODULE_NAME.fullmatch(mid)
                or mid.lower() in ("modules", "links")):
            handler._json(400, {"ok": False, "error": "every room needs a module id"})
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
        handler._json(500, {"ok": False, "error": "write failed: %s" % err})
        return
    handler._json(200, {"ok": True, "bytes": size, "revision": read_world()["revision"],
                        "rooms": len(data["rooms"]),
                        "links": len(links), "files": written})


# ── модели, персонажи, бой, анимации ───────────────────────────────────────
def serve_list_models(handler):
    """GET /__models: модели (name, url, bytes, size) и дерево подпапок (folders)."""
    try:
        entries = model_entries()
    except OSError as err:
        handler._json(500, {"ok": False, "error": "read failed: %s" % err})
        return
    handler._json(200, {
        "ok": True,
        "dir": "assets/models/props",
        "models": [item for _parts, item in entries],
        "folders": list_model_folders(entries),
    })


def serve_get_npcs(handler):
    """GET /__npcs: содержимое assets/data/npcs.json как есть.

    Файла нет — 404, битый JSON — 409 с причиной: молча пустой список означал
    бы «персонажей нет», а не «файл сломан».
    """
    try:
        with open(NPCS_FILE, encoding="utf-8-sig") as f:
            text = f.read()
    except FileNotFoundError:
        handler._json(404, {"ok": False, "error": "нет assets/data/npcs.json"})
        return
    except OSError as err:
        handler._json(500, {"ok": False, "error": "read failed: %s" % err})
        return
    try:
        data = json.loads(text) if text.strip() else {}
    except json.JSONDecodeError as err:
        handler._json(409, {"ok": False, "error": "npcs.json не разобран: %s" % err})
        return
    if not isinstance(data, (dict, list)):
        handler._json(409, {"ok": False, "error": "npcs.json должен быть объектом «id → персонаж»"})
        return
    handler._json(200, data)


def serve_get_combat(handler):
    """GET /__combat: содержимое assets/data/combat.json как есть. Только чтение."""
    try:
        with open(COMBAT_FILE, encoding="utf-8-sig") as f:
            text = f.read()
    except FileNotFoundError:
        handler._json(404, {"ok": False, "error": "нет assets/data/combat.json"})
        return
    except OSError as err:
        handler._json(500, {"ok": False, "error": "read failed: %s" % err})
        return
    try:
        data = json.loads(text) if text.strip() else {}
    except json.JSONDecodeError as err:
        handler._json(409, {"ok": False, "error": "combat.json не разобран: %s" % err})
        return
    if not isinstance(data, (dict, list)):
        handler._json(409, {"ok": False, "error": "combat.json должен быть объектом"})
        return
    handler._json(200, data)


def serve_get_animations(handler, query):
    """GET /__glb_animations?file=<имя>.glb: клипы модели, длительность, каналы."""
    raw = urllib.parse.parse_qs(query).get("file", [""])[0]
    try:
        name = anim_name(raw)
    except ValueError as err:
        handler._json(400, {"ok": False, "error": str(err)})
        return
    from .config import MODELS_DIR
    if not os.path.isfile(os.path.join(MODELS_DIR, name)):
        handler._json(404, {"ok": False, "error": "нет модели «%s»" % name})
        return
    try:
        clips = model_animations(name)
    except (OSError, ValueError) as err:
        handler._json(400, {"ok": False, "error": "модель не разобрана: %s" % err})
        return
    handler._json(200, {"ok": True, "clips": clips})


# ── редактор диалогов: история версий ──────────────────────────────────────
def snap_sort_key(name):
    """Сортировка снимков по метке времени, а не по имени части."""
    return name[:-5].split("__")[-1]


def dlg_history_dir(kind):
    return os.path.join(DLG_HISTORY_DIR, kind)


def dlg_snap_name(part=None):
    """UTC-метка снимка: [<часть>__]YYYYMMDD-HHMMSS-<ms>.json (по времени)."""
    now = datetime.now(timezone.utc)
    ms = now.microsecond // 1000
    stem = now.strftime("%Y%m%d-%H%M%S")
    name = "%s-%03d.json" % (stem, ms)
    return (part + "__" + name) if part else name


def dlg_write_snapshot(kind, path, part=None):
    """Снимок текущего файла (для ru — части) в историю kind; None, если файла нет."""
    try:
        with open(path, "rb") as f:
            data = f.read()
    except OSError:
        return None
    directory = dlg_history_dir(kind)
    os.makedirs(directory, exist_ok=True)
    name = dlg_snap_name(part)
    while os.path.exists(os.path.join(directory, name)):
        ms = int(name[-9:-5]) + 1
        name = "%s-%03d.json" % (name[:-9], ms)
    with open(os.path.join(directory, name), "wb") as f:
        f.write(data)
    names = sorted((n for n in os.listdir(directory) if DLG_SNAP_ANY.match(n)), key=snap_sort_key)
    while len(names) > DLG_HISTORY_KEEP:
        try:
            os.remove(os.path.join(directory, names.pop(0)))
        except OSError:
            break
    return name


def dlg_history_items(kind):
    directory = dlg_history_dir(kind)
    if not os.path.isdir(directory):
        return []
    items = []
    for name in sorted(os.listdir(directory), key=snap_sort_key, reverse=True):
        if not DLG_SNAP_ANY.match(name):
            continue
        try:
            size = os.path.getsize(os.path.join(directory, name))
        except OSError:
            continue
        part = name.split("__")[0] if "__" in name else None
        items.append({"name": name, "ts": snap_sort_key(name), "size": size, "part": part})
    return items


def serve_dlg_ping(handler):
    """GET /__quest_editor: пинг серверного режима + статы документов.

    Словарь ru отдаётся картой частей (parts): клиент грузит их все и сливает;
    mtime/size верхнего уровня — максимум/сумма по частям.
    """
    files = {}
    for kind, path in DLG_FILES.items():
        if kind == "ru":
            parts = {}
            total = 0
            mtime = 0.0
            for name in RU_PARTS:
                try:
                    st = os.stat(ru_part_path(name))
                except OSError:
                    continue
                parts[name] = {"mtime": st.st_mtime, "size": st.st_size}
                total += st.st_size
                mtime = max(mtime, st.st_mtime)
            files[kind] = {"mtime": mtime, "size": total, "parts": parts} if parts else None
            continue
        try:
            st = os.stat(path)
            files[kind] = {"mtime": st.st_mtime, "size": st.st_size}
        except OSError:
            files[kind] = None
    handler._json(200, {"ok": True, "files": files,
                        "revisions": {kind: dlg_revision(kind) for kind in DLG_FILES}})


def serve_dlg_save(handler, data):
    """POST /__dlg_save {kind, data} — запись документа с историей.

    Для kind "ru" data — полный объединённый словарь: он раскладывается по
    частям картой префиксов, каждая часть пишется атомарно со своим снимком.
    Неизвестный префикс ключа — 400 до любой записи.
    """
    if not isinstance(data, dict):
        handler._json(400, {"ok": False, "error": "json must be an object"})
        return
    kind = data.get("kind")
    path = DLG_FILES.get(kind) if isinstance(kind, str) else None
    if path is None:
        handler._json(400, {"ok": False, "error": "unknown kind"})
        return
    doc = data.get("data")
    if not isinstance(doc, dict):
        handler._json(400, {"ok": False, "error": "data must be an object"})
        return
    current = dlg_revision(kind)
    if not current or current != data.get("revision"):
        handler._json(409, {"ok": False, "error": "Документ изменён или прочитан не полностью. Обновите страницу."})
        return
    try:
        groups = ru_split(doc) if kind == "ru" else None
        if groups is not None:
            for name, part in groups.items():
                if not part and read_json_file(ru_part_path(name)):
                    raise ValueError("Отсутствует часть словаря " + name)
    except ValueError as err:
        handler._json(400, {"ok": False, "error": str(err)})
        return
    written = []
    total = 0
    try:
        if groups is None:
            dlg_write_snapshot(kind, path)
            text = json.dumps(doc, ensure_ascii=False, indent=2) + "\n"
            write_atomic(path, text)
            total = len(text.encode("utf-8"))
            written.append(os.path.basename(path))
        else:
            for name in RU_PARTS:
                target = ru_part_path(name)
                dlg_write_snapshot(kind, target, part=name)
                text = json.dumps(groups[name], ensure_ascii=False, indent=2) + "\n"
                write_atomic(target, text)
                total += len(text.encode("utf-8"))
                written.append(name)
    except OSError as err:
        handler._json(500, {"ok": False, "error": "write failed: %s" % err})
        return
    handler._json(200, {"ok": True, "kind": kind, "bytes": total, "files": written,
                        "revision": dlg_revision(kind)})


def serve_dlg_history(handler, query):
    """GET /__dlg_history?kind=…: снимки истории, новые сверху."""
    params = urllib.parse.parse_qs(query)
    kind = (params.get("kind") or [None])[0]
    if kind not in DLG_FILES:
        handler._json(400, {"ok": False, "error": "unknown kind"})
        return
    handler._json(200, {"ok": True, "items": dlg_history_items(kind)})


def serve_dlg_restore(handler, data):
    """POST /__dlg_restore {kind, name}: откат файла к снимку истории."""
    if not isinstance(data, dict):
        handler._json(400, {"ok": False, "error": "json must be an object"})
        return
    kind = data.get("kind")
    name = data.get("name")
    if kind not in DLG_FILES:
        handler._json(400, {"ok": False, "error": "unknown kind"})
        return
    known = {item["name"] for item in dlg_history_items(kind)}
    if not isinstance(name, str) or name != os.path.basename(name) or name not in known:
        handler._json(400, {"ok": False, "error": "no such snapshot"})
        return
    src = os.path.join(dlg_history_dir(kind), name)
    try:
        with open(src, "rb") as f:
            content = f.read().decode("utf-8")
    except OSError as err:
        handler._json(500, {"ok": False, "error": "read failed: %s" % err})
        return
    try:
        if kind == "ru":
            if "__" in name:
                # снимок одной части: откатывается только она
                part = name.split("__")[0]
                if part not in RU_PARTS:
                    handler._json(400, {"ok": False, "error": "no such snapshot"})
                    return
                dlg_write_snapshot(kind, ru_part_path(part), part=part)
                write_atomic(ru_part_path(part), content)
            else:
                # старый снимок объединённого ru.json: раскладываем по частям
                try:
                    groups = ru_split(json.loads(content))
                except (ValueError, json.JSONDecodeError) as err:
                    handler._json(400, {"ok": False, "error": "snapshot: %s" % err})
                    return
                for part, group in groups.items():
                    dlg_write_snapshot(kind, ru_part_path(part), part=part)
                    write_atomic(ru_part_path(part),
                                 json.dumps(group, ensure_ascii=False, indent=2) + "\n")
        else:
            target = DLG_FILES[kind]
            dlg_write_snapshot(kind, target)
            write_atomic(target, content)
    except OSError as err:
        handler._json(500, {"ok": False, "error": "write failed: %s" % err})
        return
    handler._json(200, {"ok": True, "kind": kind, "name": name})


# ── роутинг ────────────────────────────────────────────────────────────────
def dispatch_get(handler, path, query):
    """Обработать редакторский GET; False — путь не наш (отдаст статика)."""
    if path == WORLD_URL:
        serve_get_world(handler)
    elif path == MODELS_URL:
        serve_list_models(handler)
    elif path == NPCS_URL:
        serve_get_npcs(handler)
    elif path == COMBAT_URL:
        serve_get_combat(handler)
    elif path == ANIM_URL:
        serve_get_animations(handler, query)
    elif path == DLG_PING_URL:
        serve_dlg_ping(handler)
    elif path == DLG_HISTORY_URL:
        serve_dlg_history(handler, query)
    else:
        return False
    return True


def dispatch_post(handler, path, data, size):
    """Обработать редакторский POST; False — путь не наш."""
    if path == SAVE_URL:
        serve_save_world(handler, data, size)
    elif path == DLG_SAVE_URL:
        serve_dlg_save(handler, data)
    elif path == DLG_RESTORE_URL:
        serve_dlg_restore(handler, data)
    else:
        return False
    return True
