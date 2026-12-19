"""HTTP-обработчик: статика проекта и тонкий роутер редакторских путей.

Подробности каждого эндпоинта живут в своих модулях (editor, labels, library,
code, party, ws): здесь только разбор запроса, лимиты, проверка токена и
вызов нужной подсистемы.
"""
import http.server
import json
import threading

from . import auth, code, editor, labels, library, party, ws
from .config import (CODE_CHECK_URL, CODE_MAX_BYTES, CODE_URL, CODES_URL, CONFIG_MAX_BYTES,
                     CONFIG_URL, DLG_MAX_BYTES, DLG_RESTORE_URL, DLG_SAVE_URL,
                     LABELS_MAX_BYTES, LABELS_URL, LIBRARY_MAX_BYTES, LIBRARY_URL,
                     SAVE_MAX_BYTES, SAVE_URL)
from .util import log

# Редакторские записи включают чтение исходника и замену нескольких файлов.
# Другой запрос не должен прочитать промежуточную версию или затереть правку.
EDITOR_LOCK = threading.RLock()


class Handler(http.server.SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        log("%s %s" % (self.address_string(), fmt % args))

    def _json(self, code_, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code_)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path, _, query = self.path.partition("?")
        if path == ws.WS_URL:
            ws.serve_ws(self)
            return
        if path == CODE_URL:
            return code.serve_get_code(self, query)
        if path == CODES_URL:
            return code.serve_list_codes(self)
        if path == LIBRARY_URL:
            return library.serve_get_library(self)
        if path == CONFIG_URL:
            return party.serve_get_party(self)
        with EDITOR_LOCK:
            if editor.dispatch_get(self, path, query):
                return
        super().do_GET()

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
        elif path in (DLG_SAVE_URL, DLG_RESTORE_URL):
            limit = DLG_MAX_BYTES
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0

        if length > limit:
            self.close_connection = True
            self._json(413, {"ok": False, "error": "body too large"})
            return

        # Путь проверяется до чтения и записи, токен и Origin — до чтения тела.
        if path not in (SAVE_URL, LABELS_URL, LIBRARY_URL, CODE_URL, CODE_CHECK_URL,
                        CONFIG_URL, DLG_SAVE_URL, DLG_RESTORE_URL):
            self._json(404, {"ok": False, "error": "not found"})
            return
        reason = auth.deny_reason(self.headers)
        if reason:
            self.close_connection = True
            self._json(403, {"ok": False, "error": "forbidden: " + reason})
            return

        raw = self.rfile.read(length) if length > 0 else b""
        if not raw:
            self._json(400, {"ok": False, "error": "empty body"})
            return

        try:
            text = raw.decode("utf-8")
            data = json.loads(text)
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._json(400, {"ok": False, "error": "invalid json"})
            return

        with EDITOR_LOCK:
            self._editor_post(path, data, len(raw))

    def _editor_post(self, path, data, size):
        if editor.dispatch_post(self, path, data, size):
            return
        if path == CONFIG_URL:
            party.serve_save_party(self, data)
        elif path == LIBRARY_URL:
            library.serve_save_library(self, data)
        elif path == CODE_URL:
            code.serve_save_code(self, data)
        elif path == CODE_CHECK_URL:
            code.serve_check_code(self, data)
        elif path == LABELS_URL:
            labels.serve_save_labels(self, data)


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
