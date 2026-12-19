"""Код объектов assets/props-code/<id>.js: чтение, список, запись, проверка.

Файл читает игра (src/world/fabrics/jscode.js через GET /__code) и правит
редактор уровней (POST /__code, GET /__codes). Имя файла собирается только из
[a-z0-9_-]: путь из запроса в имя файла не попадает, выйти за CODE_DIR нельзя.
/__code_check компилирует присланный код, не выполняя его: new Function в node
повторяет то, что потом сделает игра.
"""
import json
import os
import shutil
import subprocess
import urllib.parse

from .config import (CODE_CHECK_URL, CODE_DIR, CODE_EXPORT_HEAD, CODE_MAX_BYTES,
                     CODE_NAME, CODE_NODE_SCRIPT, CODE_NODE_TIMEOUT, CODE_SUFFIX)
from .util import write_atomic


def code_name(raw):
    """Имя файла кода: непустая строка из [a-z0-9_-], иначе ValueError."""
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
    """Имена файлов .js из assets/props-code/: [str], по алфавиту."""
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
    """Компиляция кода без выполнения: (ok, error)."""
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


def serve_get_code(handler, query):
    """GET /__code?id=<имя>: текст assets/props-code/<имя>.js."""
    raw = urllib.parse.parse_qs(query).get("id", [""])[0]
    try:
        name = code_name(raw)
    except ValueError as err:
        handler._json(400, {"ok": False, "error": str(err)})
        return
    try:
        text = read_code(name)
    except OSError as err:
        handler._json(500, {"ok": False, "error": "read failed: %s" % err})
        return
    if text is None:
        handler._json(404, {"ok": False, "error": "нет кода «%s»" % name})
        return
    body = text.encode("utf-8")
    handler.send_response(200)
    handler.send_header("Content-Type", "text/javascript; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.end_headers()
    handler.wfile.write(body)


def serve_list_codes(handler):
    """GET /__codes: JSON-список имён файлов .js из assets/props-code."""
    try:
        names = list_codes()
    except OSError as err:
        handler._json(500, {"ok": False, "error": "read failed: %s" % err})
        return
    handler._json(200, names)


def serve_save_code(handler, data):
    """POST /__code: { id, code } → файл assets/props-code/<id>.js."""
    if not isinstance(data, dict):
        handler._json(400, {"ok": False, "error": "json must be an object with id and code"})
        return
    try:
        name = code_name(data.get("id"))
    except ValueError as err:
        handler._json(400, {"ok": False, "error": str(err)})
        return
    code = data.get("code")
    if not isinstance(code, str):
        handler._json(400, {"ok": False, "error": "code должен быть строкой"})
        return
    try:
        write_code(name, code)
    except OSError as err:
        handler._json(500, {"ok": False, "error": "write failed: %s" % err})
        return
    handler._json(200, {"ok": True, "name": name})


def serve_check_code(handler, data):
    """POST /__code_check: { code } → { ok } либо { ok: false, error }."""
    if not isinstance(data, dict) or not isinstance(data.get("code"), str):
        handler._json(400, {"ok": False, "error": "json must be an object with code"})
        return
    ok, error = check_code(data["code"])
    if ok:
        handler._json(200, {"ok": True})
        return
    handler._json(200, {"ok": False, "error": error})
