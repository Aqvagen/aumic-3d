"""Локальный сервер для AU MICROSCOPII.

Зачем свой, а не `python -m http.server`:
1) на Windows реестр отдаёт .js как text/plain, и браузер блокирует ES-модули;
2) нужен многопоточный сервер — браузер грузит модули параллельно;
3) журнал запросов пишется в serve.log рядом со скриптом.

Запуск:  python serve.py [порт]     (по умолчанию 8000)
"""
import http.server
import mimetypes
import os
import sys

mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("application/json", ".json")
mimetypes.add_type("application/octet-stream", ".fbx")
mimetypes.add_type("audio/ogg", ".ogg")
mimetypes.add_type("audio/mp4", ".m4a")
mimetypes.add_type("image/webp", ".webp")

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
ROOT = os.path.dirname(os.path.abspath(__file__))
os.chdir(ROOT)
LOG = open(os.path.join(ROOT, "serve.log"), "a", encoding="utf-8", buffering=1)


class Handler(http.server.SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        LOG.write("%s %s\n" % (self.address_string(), fmt % args))


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


with Server(("127.0.0.1", PORT), Handler) as httpd:
    print("AU MICROSCOPII -> http://127.0.0.1:%d" % PORT, flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
