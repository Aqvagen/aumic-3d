"""Общий канал комнаты: WebSocket на /__ws, только стандартная библиотека.

Рукопожатие и кадры считаются здесь, без внешних пакетов. WS_CLIENTS —
список живых подключений, WS_LOCK — замок на его правку: рассылка идёт из
потока отправителя, а отключения снимают запись из своего потока. Кадр в
один сокет пишется целиком под замком WSClient: иначе два потока склеят
два кадра в один.
"""
import base64
import hashlib
import json
import struct
import threading

from .util import log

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
# Ведущий — клиент, чей hello пришёл первым: он исполняет намерения всех окон
# и рассылает изменённое состояние. Сервер помнит только id и порядок
# подключений (WS_CLIENTS); кто ведущий сменился — всем уходит пакет leader.
WS_LEADER = None
# Пауза перед передачей ведения при обрыве канала, сек.
WS_LEADER_GRACE = 0.3


def ws_leader_packet(client_id):
    """Пакет «кто ведёт состояние»: {type:"leader", id}."""
    return json.dumps({"type": "leader", "id": client_id}, ensure_ascii=False).encode("utf-8")


def ws_hello_id(text):
    """id вкладки из hello{id} либо None: прочие сообщения сервер не разбирает."""
    try:
        msg = json.loads(text)
    except ValueError:
        return None
    if not isinstance(msg, dict) or msg.get("type") != "hello":
        return None
    cid = msg.get("id")
    return cid if isinstance(cid, str) and cid else None


def ws_note_hello(client, client_id):
    """hello: первый подключённый ведёт, остальные узнают, кто ведёт."""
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

    При обычном переходе через дверь соединение сохраняется.
    """
    timer = threading.Timer(WS_LEADER_GRACE, ws_promote_after_drop)
    timer.daemon = True
    timer.start()


def ws_promote_after_drop():
    """Ведение передано: сказать об этом всем (иначе намерения уйдут в пустоту)."""
    promoted = ws_promote()
    if promoted:
        ws_broadcast(ws_leader_packet(promoted), None)
        log("ws leader %s" % promoted)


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
    """Ровно count байт из сокета либо None, если соединение закрылось."""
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
    Кадр больше WS_MAX_BYTES — ValueError.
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


def serve_ws(handler):
    """GET /__ws: рукопожатие WebSocket, затем чтение кадров до обрыва.

    Соединение занимает свой поток (ThreadingHTTPServer), поэтому висящий
    клиент не мешает отдавать файлы. Ответ 101 пишется в сокет вручную: после
    него по соединению идёт не HTTP, и базовый обработчик не должен дописывать
    свой ответ — close_connection сообщает ему, что соединение закрывается
    вместе с обработчиком.
    """
    key = (handler.headers.get("Sec-WebSocket-Key") or "").strip()
    upgrade = (handler.headers.get("Upgrade") or "").strip().lower()
    if upgrade != "websocket" or not key:
        handler._json(400, {"ok": False, "error": "websocket only"})
        return
    accept = base64.b64encode(
        hashlib.sha1((key + WS_GUID).encode("ascii")).digest()
    ).decode("ascii")
    handler.close_connection = True
    try:
        handler.wfile.write((
            "HTTP/1.1 101 Switching Protocols\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            "Sec-WebSocket-Accept: " + accept + "\r\n\r\n"
        ).encode("ascii"))
        handler.wfile.flush()
    except (OSError, ValueError):
        return
    client = WSClient(handler.wfile)
    with WS_LOCK:
        WS_CLIENTS.append(client)
        alive = len(WS_CLIENTS)
    log("%s ws connect (%d)" % (handler.address_string(), alive))
    frag = None          # opcode начатого фрагментированного сообщения
    buffer = b""         # его накопленные байты
    try:
        while True:
            frame = ws_frame(handler.rfile)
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
                        log("%s ws hello %s" % (handler.address_string(), cid))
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
        if client.sid:
            ws_broadcast(json.dumps({"type": "leave", "id": client.sid}).encode("utf-8"), client)
        # ведущий ушёл — ведёт следующий подключённый (с паузой на возврат)
        ws_leader_after_drop()
        with WS_LOCK:
            alive = len(WS_CLIENTS)
        log("%s ws disconnect (%d)" % (handler.address_string(), alive))
