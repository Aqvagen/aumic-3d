"""Локальный сервер для AU MICROSCOPII — тонкая точка входа.

Зачем свой, а не `python -m http.server`:
1) на Windows реестр отдаёт .js как text/plain, и браузер блокирует ES-модули;
2) нужен многопоточный сервер — браузер грузит модули параллельно;
3) редакторам нужны эндпоинты записи (мир, подписи, код, библиотека, группа,
   диалоги) и слежение за данными для ?dev=1 в игре.

Сама логика живёт в пакете server/: HTTP и статика (server/http.py),
редакторские эндпоинты (server/editor.py + labels/library/code/party),
WebSocket-комната коопа (server/ws.py), слежение (server/watch.py), разбор
GLB (server/glb.py), проверка токена (server/auth.py).

Запуск:  python serve.py [порт] [--lan]     (по умолчанию 8000)
  --lan   слушать 0.0.0.0 (сеть), по умолчанию только 127.0.0.1.
POST-записи требуют токен: он печатается при старте, редакторы получают его
из URL (?token=…).
"""
import mimetypes
import socket
import sys

from server import auth
from server.http import Handler, Server

mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("application/json", ".json")
mimetypes.add_type("application/octet-stream", ".fbx")
mimetypes.add_type("audio/ogg", ".ogg")
mimetypes.add_type("audio/mp4", ".m4a")
mimetypes.add_type("image/webp", ".webp")


def parse_args(argv):
    """Порт (первое число, как раньше) и --lan; без argparse ради одного флага."""
    port = 8000
    lan = False
    for arg in argv[1:]:
        if arg == "--lan":
            lan = True
        elif arg.isdigit():
            port = int(arg)
        else:
            print("неизвестный аргумент %r: python serve.py [порт] [--lan]" % arg, flush=True)
            raise SystemExit(2)
    return port, lan


def port_busy(port):
    """Кто-то уже слушает порт на localhost.

    Windows с SO_REUSEADDR разрешает двум процессам сесть на один порт, и
    запросы уходят случайному из них (так редактор получал 404 от старого
    serve.py). Поэтому занятый порт — отказ до bind, а не тихий второй экземпляр.
    """
    probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    probe.settimeout(0.3)
    try:
        return probe.connect_ex(("127.0.0.1", port)) == 0
    finally:
        probe.close()


def main():
    port, lan = parse_args(sys.argv)
    if port_busy(port):
        print("Порт %d уже занят другим процессом (возможно, старый serve.py). "
              "Остановите его и запустите заново." % port, flush=True)
        raise SystemExit(1)
    auth.set_token(auth.new_token())
    host = "0.0.0.0" if lan else "127.0.0.1"
    if lan:
        print("ВНИМАНИЕ: --lan открывает сервер всей локальной сети", flush=True)
    with Server((host, port), Handler) as httpd:
        print("AU MICROSCOPII -> http://%s:%d" % ("localhost" if not lan else "0.0.0.0", port), flush=True)
        print("Токен для редакторов: %s" % auth.TOKEN, flush=True)
        print("  редактор диалогов: http://localhost:%d/tools/quest-editor.html?token=%s" % (port, auth.TOKEN), flush=True)
        print("  редактор уровней:  http://localhost:%d/tools/level-editor.html?token=%s" % (port, auth.TOKEN), flush=True)
        from server.watch import start_watcher
        start_watcher()
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
