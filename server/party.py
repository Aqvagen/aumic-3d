"""Состав группы в config.json: GET и POST /__config.

GET отдаёт блок party, POST заменяет в нём только список members. Прочие поля
блока и остальной файл не трогаются: config.json правится точечно по тексту,
поэтому форматирование и порядок ключей остаются как были. id проверяется по
npcs.json.
"""
import json

from .config import CONFIG_FILE, ENEMY_SECTION, NPCS_FILE, PARTY_KEY, PARTY_MEMBER_ID
from .util import read_json_file, write_atomic


def npc_ids():
    """id персонажей из assets/data/npcs.json — по ним проверяется состав группы.

    Раздел ENEMY_SECTION — типы врагов, а не персонажи: его ключ в состав
    группы не попадает, иначе контейнер стал бы «персонажем» с id enemies.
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
    пропускаются. None — блока нет.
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
    """Текст блока party: members первым, затем прежние поля.

    Отступы те же, что в файле: ключ блока — 2 пробела, его поля — 4.
    """
    lines = ['"members": ' + json.dumps(list(members), ensure_ascii=False)]
    for key, value in extra:
        lines.append(json.dumps(key) + ": " + json.dumps(value, ensure_ascii=False))
    return '"party": {\n' + ",\n".join("    " + line for line in lines) + "\n  }"


def serve_get_party(handler):
    """GET /__config: блок party файла assets/data/config.json для редактора."""
    try:
        data = read_json_file(CONFIG_FILE)
    except ValueError as err:
        handler._json(409, {"ok": False, "error": str(err)})
        return
    party = data.get("party") if isinstance(data, dict) else None
    if not isinstance(party, dict):
        handler._json(404, {"ok": False, "error": "в config.json нет блока party"})
        return
    handler._json(200, {"ok": True, "party": party})


def serve_save_party(handler, data):
    """POST /__config: состав группы в assets/data/config.json.

    Тело — { members: ["noa", "test_mate", ...] }. Заменяется только список
    members; неизвестный персонаж или пустой список — 400.
    """
    members = data.get("members") if isinstance(data, dict) else None
    if not isinstance(members, list) or not members:
        handler._json(400, {"ok": False, "error": "members must be a non-empty array"})
        return
    known = npc_ids()
    clean = []
    for value in members:
        if not isinstance(value, str):
            handler._json(400, {"ok": False, "error": "members must be character ids"})
            return
        cid = value.strip()
        if not cid or not PARTY_MEMBER_ID.match(cid):
            handler._json(400, {"ok": False, "error": "bad character id: %r" % value})
            return
        if known and cid not in known:
            handler._json(400, {"ok": False, "error": "unknown character id: %s" % cid})
            return
        if cid not in clean:
            clean.append(cid)
    try:
        with open(CONFIG_FILE, encoding="utf-8-sig") as f:
            text = f.read()
    except OSError as err:
        handler._json(500, {"ok": False, "error": "read failed: %s" % err})
        return
    bounds = party_bounds(text)
    if not bounds:
        handler._json(409, {"ok": False, "error": "в config.json нет блока party"})
        return
    try:
        cfg = json.loads(text)
    except json.JSONDecodeError as err:
        handler._json(409, {"ok": False, "error": "config.json не разобран: %s" % err})
        return
    party = cfg.get("party") if isinstance(cfg, dict) else None
    extra = [(key, value) for key, value in (party.items() if isinstance(party, dict) else [])
             if key != "members"]
    start, end = bounds
    updated = text[:start] + render_party_block(clean, extra) + text[end + 1:]
    try:
        write_atomic(CONFIG_FILE, updated)
    except OSError as err:
        handler._json(500, {"ok": False, "error": "write failed: %s" % err})
        return
    handler._json(200, {"ok": True, "members": clean, "bytes": len(updated)})
