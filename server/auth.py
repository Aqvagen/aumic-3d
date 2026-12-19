"""Проверка записи: same-origin и токен X-Aumic-Token.

Токен генерируется при старте сервера, печатается в консоль и передаётся
редакторам в URL (?token=…): они шлют его заголовком на каждый POST-запись.
GET-чтение отдельно не проверяется — его ограничивает bind (по умолчанию
только 127.0.0.1).
"""
import secrets
import urllib.parse

TOKEN_HEADER = "X-Aumic-Token"
TOKEN = ""


def new_token():
    """Свежий токен сессии: короткий, безопасный, без спецсимволов URL."""
    return secrets.token_urlsafe(16)


def set_token(value):
    global TOKEN
    TOKEN = value


def deny_reason(headers):
    """Почему POST запрещён: 'origin' | 'token' | None (можно).

    Origin, если браузер его прислал, обязан совпадать с Host (same-origin):
    чужая страница не сможет отправить запись даже с токеном. Токен сверяется
    всегда.
    """
    host = (headers.get("Host") or "").strip()
    origin = (headers.get("Origin") or "").strip()
    if origin:
        if not host or urllib.parse.urlsplit(origin).netloc != host:
            return "origin"
    sent = (headers.get(TOKEN_HEADER) or "").strip()
    if not TOKEN or not sent or sent != TOKEN:
        return "token"
    return None
