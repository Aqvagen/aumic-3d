"""Библиотека объектов props-library.json: чтение и запись одного определения.

Файл читает игровой код (src/world/fabrics/library.js) и редактор уровней.
POST принимает { id, name, tags, source } и переписывает только своё
определение: прочие ключи файла, включая пояснения «_…», остаются как были.
Необязательное поле newId переименовывает определение: старая запись удаляется,
новая пишется под новым id на её месте; занятый id — 409 «id занят».
"""
import json

from .config import LIBRARY_FILE, LIBRARY_SOURCE_TYPES
from .util import write_atomic
from .code import code_name


def validate_library(data):
    """Присланное определение библиотеки: id, name, tags, source → (id, запись)."""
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
    Нечитаемый или чужой по форме файл — ошибка: писать в него нельзя.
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
    """Новый id определения из POST /__library: строка либо прежний lib_id."""
    if raw is None:
        return lib_id
    if not isinstance(raw, str):
        raise ValueError("newId определения — строка")
    name = raw.strip()
    return name or lib_id


def rename_library(library, old_id, new_id, entry):
    """Переименование записи: старая убирается, новая встаёт на её место.

    Порядок определений в файле сохраняется, прочие ключи, включая «_…»,
    остаются как были. Старой записи нет — новое определение в конец.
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


def serve_get_library(handler):
    try:
        library = read_library()
    except ValueError as err:
        handler._json(409, {"ok": False, "error": str(err)})
        return
    handler._json(200, library)


def serve_save_library(handler, data):
    """POST /__library: запись или удаление одного определения."""
    if isinstance(data, dict) and data.get("remove"):
        lib_id = str(data.get("id") or "").strip()
        if not lib_id:
            handler._json(400, {"ok": False, "error": "id required"})
            return
        try:
            library = read_library()
        except ValueError as err:
            handler._json(409, {"ok": False, "error": str(err)})
            return
        if lib_id not in library:
            handler._json(404, {"ok": False, "error": "not found: %s" % lib_id})
            return
        library.pop(lib_id, None)
        try:
            write_atomic(LIBRARY_FILE, render_library(library))
        except OSError as err:
            handler._json(500, {"ok": False, "error": "write failed: %s" % err})
            return
        handler._json(200, {"ok": True, "id": lib_id, "removed": True, "count": len(library)})
        return
    try:
        lib_id, entry = validate_library(data)
    except ValueError as err:
        handler._json(400, {"ok": False, "error": str(err)})
        return
    try:
        new_id = library_new_id(data.get("newId"), lib_id)
    except ValueError as err:
        handler._json(400, {"ok": False, "error": str(err)})
        return
    try:
        library = read_library()
    except ValueError as err:
        handler._json(409, {"ok": False, "error": str(err)})
        return
    known = lib_id in library
    # Форма меняет только имя, теги и источник. Сохраняем отделку и при смене id.
    previous = library.get(lib_id)
    if isinstance(previous, dict) and "finish" in previous:
        entry["finish"] = previous["finish"]
    renaming = new_id != lib_id
    # Занятый id — отказ до записи: чужое определение не затирается.
    if renaming and new_id in library:
        handler._json(409, {"ok": False, "error": "id занят"})
        return
    if renaming:
        library = rename_library(library, lib_id, new_id, entry)
    else:
        library[lib_id] = entry
    try:
        write_atomic(LIBRARY_FILE, render_library(library))
    except OSError as err:
        handler._json(500, {"ok": False, "error": "write failed: %s" % err})
        return
    handler._json(200, {"ok": True, "id": new_id, "updated": known,
                        "renamed": renaming, "count": len(library)})
