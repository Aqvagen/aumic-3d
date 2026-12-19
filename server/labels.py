"""Подписи объектов из редактора уровней: POST /__labels.

Пишутся prop.<id>.label и prop.<id>.prompt в world.json части словаря ru.
Присланные ключи добавляются или обновляются, прочие ключи файла остаются,
подписи объектов вне списка живых id удаляются. Пустые строки-разделители
между блоками словаря сохраняются: файл не переформатируется целиком.
"""
import json

from .config import LABEL_KEY_LINE, LABEL_PROP_KEY, LABELS_FILE
from .util import write_atomic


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
    """Пары ключей, между которыми в файле стоит пустая строка.

    Блоки словаря разделены пустыми строками вручную. Запоминаем эти пары,
    чтобы после слияния вернуть разделители: файл не должен
    переформатироваться целиком из-за одной новой подписи.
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
    """Словарь обратно в текст: отступ 2, кириллица как есть, разделители на местах."""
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
    """Текст и словарь world.json.

    Нечитаемый или чужой по форме файл — ошибка: дописывать в него нельзя,
    иначе одна подпись затрёт весь словарь. Нет файла — он будет создан.
    """
    try:
        with open(LABELS_FILE, encoding="utf-8-sig") as f:
            text = f.read()
    except FileNotFoundError:
        return "", {}
    except OSError as err:
        raise ValueError("world.json не прочитан: %s" % err)
    try:
        data = json.loads(text) if text.strip() else {}
    except json.JSONDecodeError as err:
        raise ValueError("world.json не разобран: %s" % err)
    if not isinstance(data, dict):
        raise ValueError("world.json должен быть объектом «ключ → строка»")
    return text, data


def serve_save_labels(handler, data):
    """POST /__labels: подписи в world.json, ответ { ok, added, removed }."""
    if not isinstance(data, dict):
        handler._json(400, {"ok": False, "error": "json must be an object with label keys"})
        return
    try:
        labels, live = parse_labels_payload(data)
        incoming = validate_labels(labels)
    except ValueError as err:
        handler._json(400, {"ok": False, "error": str(err)})
        return
    try:
        text, existing = read_labels()
    except ValueError as err:
        handler._json(409, {"ok": False, "error": str(err)})
        return
    merged, added = merge_labels(existing, incoming)
    removed = remove_stale_labels(merged, live)
    try:
        write_atomic(LABELS_FILE, render_labels(merged, label_gaps(text)))
    except OSError as err:
        handler._json(500, {"ok": False, "error": "write failed: %s" % err})
        return
    handler._json(200, {"ok": True, "added": added, "removed": removed})
