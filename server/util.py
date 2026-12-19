"""Мелочи, общие для подсистем: журнал и безопасная запись JSON."""
import json
import os
import sys
import tempfile


def log(msg):
    """Строка в stdout: журнал сервера больше не пишется в корень репозитория."""
    sys.stdout.write(msg if msg.endswith("\n") else msg + "\n")
    sys.stdout.flush()


def write_atomic(path, text):
    """Через временный файл: оборванная запись не оставит половину JSON."""
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(os.path.abspath(path)), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def read_json_file(path):
    """JSON из файла; нет файла или битый JSON — ValueError с именем файла."""
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError) as err:
        raise ValueError("%s: %s" % (os.path.basename(path), err)) from err
