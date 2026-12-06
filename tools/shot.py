"""Скриншот страницы игры для проверки в браузере.

Запуск:  python tools/shot.py <out.png> [--url URL] [--wait MS] [--actions JS]
Проверка — только по реальному рендеру в Chromium, а не по "в Node всё ок".
"""
import argparse
import sys

from playwright.sync_api import sync_playwright

DEFAULT_URL = "http://127.0.0.1:8000/"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--url", default=DEFAULT_URL)
    ap.add_argument("--wait", type=int, default=4000)
    ap.add_argument("--actions", default="")
    ap.add_argument("--width", type=int, default=1440)
    ap.add_argument("--height", type=int, default=900)
    a = ap.parse_args()

    errors = []
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--use-gl=angle", "--enable-unsafe-swiftshader"])
        page = b.new_page(viewport={"width": a.width, "height": a.height})
        page.on("console", lambda m: errors.append("console:%s %s" % (m.type, m.text))
                if m.type in ("error", "warning") else None)
        page.on("pageerror", lambda e: errors.append("pageerror: %s" % e))
        # wait_until="commit", а не "load": preload аудио не завершает load-event,
        # и ожидание "load" висит до таймаута. Готовность сцены ждём через --wait.
        page.goto(a.url, wait_until="commit", timeout=30000)
        page.wait_for_timeout(a.wait)
        if a.actions:
            try:
                page.evaluate(a.actions)
                page.wait_for_timeout(1500)
            except Exception as exc:  # noqa: BLE001
                errors.append("actions: %s" % exc)
        # CDP-снимок, а не page.screenshot: тот ждёт загрузки шрифтов и может
        # зависнуть на странице с тремя.js, хотя @font-face в проекте нет.
        import base64

        cdp = page.context.new_cdp_session(page)
        data = cdp.send("Page.captureScreenshot", {"format": "png"})["data"]
        with open(a.out, "wb") as f:
            f.write(base64.b64decode(data))
        b.close()

    print("saved %s" % a.out)
    for line in errors[:25]:
        print(line)
    return 0


if __name__ == "__main__":
    sys.exit(main())
