# AU MICROSCOPII

Браузерная изометрическая РПГ про станцию Tau-Sigma R-7, система AU Microscopii, 2287.

## Запуск локально

```
python serve.py
```

Открыть http://127.0.0.1:8000/

## Публикация (GitHub Pages)

Проект статический: всё отдаётся с корня репозитория, пути относительные, `.nojekyll` на месте.
Pages настраивается в Settings → Pages → Deploy from branch → `main` / `/ (root)`.

## Структура

- `index.html` — вход
- `src/` — код: движок, мир, правила, интерфейс `src/ui2/`
- `assets/data/` — числа и тексты (JSON)
- `assets/models/`, `assets/img/`, `assets/audio/` — контент
- `vendor/` — Three.js
