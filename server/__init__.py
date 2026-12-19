"""Подсистемы локального сервера AU MICROSCOPII.

serve.py в корне — тонкая точка входа (запуск, порт, bind, токен).
Здесь: константы и пути (config), журнал и запись (util), HTTP-обработчик
(http), редакторские эндпоинты (editor + labels/library/code/party),
WebSocket-комната коопа (ws), слежение за данными (watch), разбор GLB (glb),
проверка токена (auth).
"""
