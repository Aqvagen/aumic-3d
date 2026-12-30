"""HTTP-обработчик: статика проекта и тонкий роутер редакторских путей.

Подробности каждого эндпоинта живут в своих модулях (editor, labels, library,
code, party, ws): здесь только разбор запроса, лимиты, проверка токена и
вызов нужной подсистемы.
"""
import http.server
import json
import os
import re
import threading

from . import auth, code, editor, labels, library, party, ws, local_editor_session
from .config import (CODE_CHECK_URL, CODE_MAX_BYTES, CODE_URL, CODES_URL, CONFIG_MAX_BYTES,
                     CONFIG_URL, DLG_MAX_BYTES, DLG_RESTORE_URL, DLG_SAVE_URL,
                     LABELS_MAX_BYTES, LABELS_URL, LIBRARY_MAX_BYTES, LIBRARY_URL,
                     SAVE_MAX_BYTES, SAVE_URL)
from .util import log
from .production_evidence import evidence_alias

# Редакторские записи включают чтение исходника и замену нескольких файлов.
# Другой запрос не должен прочитать промежуточную версию или затереть правку.
EDITOR_LOCK = threading.RLock()

# Имена моделей и текстур остаются прежними при замене из редактора.
# Храним байты в браузере, но перед повторным использованием сверяем ETag.
MEDIA_TYPES = {
    ".glb", ".gltf", ".bin", ".fbx", ".png", ".webp", ".jpg", ".jpeg",
    ".ogg", ".m4a", ".mp3", ".wav",
}


def cacheable_asset(name):
    ext = os.path.splitext(name)[1].lower()
    if name.startswith("vendor/"):
        return ext in {".js", ".woff", ".woff2"}
    return ext in MEDIA_TYPES and (
        name.startswith(("assets/models/", "assets/img/", "assets/audio/"))
        or os.path.dirname(name) == "assets"
    )


class Handler(http.server.SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_head(self):
        """Общий путь GET и HEAD для статических файлов после роутинга."""
        handled,alias=evidence_alias(self.path)
        if handled:
            if alias is None:
                self.send_error(404,'File not found')
                return None
            try:
                stream=alias.open('rb')
            except OSError:
                self.send_error(404,'File not found')
                return None
            self.send_response(200)
            self.send_header('Content-Type',self.guess_type(str(alias)))
            self.send_header('Content-Length',str(os.fstat(stream.fileno()).st_size))
            self.send_header('X-Content-Type-Options','nosniff')
            self.end_headers()
            return stream
        path = self.translate_path(self.path)
        name = os.path.relpath(path, self.directory).replace(os.sep, "/")
        if not cacheable_asset(name) or path.endswith("/") or os.path.isdir(path):
            return super().send_head()

        try:
            stream = open(path, "rb")
        except OSError:
            self.send_error(404, "File not found")
            return None

        try:
            # Метаданные открытого файла учитывают замену и правку в ту же
            # секунду. Даты If-Modified-Since с точностью до секунды мало.
            st = os.fstat(stream.fileno())
            tag = f'"{st.st_ino:x}-{st.st_size:x}-{st.st_mtime_ns:x}-{st.st_ctime_ns:x}"'
            match = any(value.strip() in ("*", tag, "W/" + tag)
                        for field in self.headers.get_all("If-None-Match", [])
                        for value in field.split(","))
            self.send_response(304 if match else 200)
            self.send_header("Cache-Control", "private, no-cache")
            self.send_header("ETag", "W/" + tag)
            if not match:
                self.send_header("Content-Type", self.guess_type(path))
                self.send_header("Content-Length", str(st.st_size))
                self.send_header("Last-Modified", self.date_time_string(st.st_mtime))
            # Только этот ответ допускает хранение. Следующий запрос в том же
            # соединении снова пойдёт через обычный end_headers с no-store.
            super().end_headers()
            if match:
                stream.close()
                return None
            return stream
        except BaseException:
            stream.close()
            raise

    def log_message(self, fmt, *args):
        log("%s %s" % (self.address_string(), re.sub(r"([?&]token=)[^&\s\"]+", r"\1[redacted]", fmt % args, flags=re.IGNORECASE)))

    def _json(self, code_, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code_)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path, _, query = self.path.partition("?")
        if path == local_editor_session.PROBE:
            local = self.client_address[0] == "127.0.0.1" and self.server.server_address[0] == "127.0.0.1"
            return self._json(200, {"ok": True}) if local and not auth.deny_reason(self.headers) else self._json(403, {"ok": False})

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
