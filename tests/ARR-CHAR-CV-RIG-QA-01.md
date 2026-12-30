# ARR-CHAR-CV-RIG-QA-01 · Кросс и Воном: техническая проверка перед подключением

Статус: **PASS (технический)**. Художественная приёмка не выполнялась.

## Область / ограничения
- Только чтение/проверка. Реестр (`src/data.js`) и модели не менялись.
- Один лёгкий Node-процесс, последовательно (Cross -> Vonom), in-memory texture-free (изображения/текстуры удалены из GLTF JSON перед parse; геометрия/скин/кости сохранены).
- Без браузера, Blender, GPU, тяжёлых тестов, image generation, субагентов.
- Ориентир: `tools/qa-noah-v2-runtime.mjs` (тот же паттерн stub DOM/texture + `createPlayer` + sampling mixer).

## Проверенные фактические модели
- `assets/models/characters/cross_cloud_candidate/cross_rig_v2.glb` (16,706,632 B)
- `assets/models/characters/vonom_cloud_candidate/vonom_rig_v1.glb` (16,901,456 B)
- Shared clip library: `assets/models/GG_CLIPS_ONLY.glb` (5,849,884 B)

## Метод
1. Загрузка GLB через `GLTFLoader.parseAsync` (texture-free). `inspectCharacterRig(gltf.scene)` на rest-позе **до микшера**.
2. `compareCharacterRigs(libProfile, modelRestProfile)` строго на rest-профилях (source = GG_CLIPS_ONLY.scene, target = модель). Это проверка соответствия рига, не runtime-анимации.
3. `createPlayer({def,...})` с минимальным def (kind fbx, peacefulAnimations:true, clipLibrary GG_CLIPS_ONLY, anims idle/walk/run/stop на GG_CLIPS_ONLY). Лоадеры застаблены на предзагруженные in-memory объекты.
4. Проверка на фактическом клоне `ctl.model` (скелет, который ведёт mixer), как в reference: `stopAllAction`, захват rest pos/len/quat, затем для каждого клипа 5 сэмплов (`0, 0.25, 0.5, 0.75, 0.999`) с `setTime(clip.duration*fraction)`.
5. Для каждого сэмпла: конечность world-позиций (non-finite = fail), проверка отсутствия переписывания local length non-hips (`|len-restLen|`), проверка local position delta non-hips, присутствие целых рук (left/right arm+forearm+hand), доп. сигнал rotation delta.
6. Действия: `setLocomotion('walk')` -> clip `walk`; `setLocomotion('idle')` -> `idle_anim2`; `ctl.act('terminalCode')` -> `peace_terminal_code`; `ctl.act('talkStand')` -> `peace_talk_stand`; для Vonom дополнительно `ctl.act('pressButton')` -> `peace_press_button`.

Примечание: первый черновой прогон ошибочно сэмплировал исходный `gltf.scene` вместо `ctl.model` (нулевые rotation delta выявили ошибку проверки); скрипт исправлен и прогнан повторно в том же формате (один лёгкий Node-процесс, последовательный).

## Результаты

### Shared library (GG_CLIPS_ONLY)
- clips: **81** (ожидание подтверждено)
- joints: **41**
- profile errors: **[]**

### Cross (`cross_rig_v2.glb`)
- joints: **41** (полный набор mixamo41-v1, включая руки/palцы/ноги)
- profile errors: **[]**
- compareCharacterRigs (rest, до микшера, source=lib target=cross): **compatible=true**, errors=[]
- bad non-hips local length delta: **none** (max 0)
- missing arms: **none** (`left/right arm, forearm, hand` присутствуют)

| action | clip | duration | tracks | samples | max non-hips local pos delta | max non-hips local len delta | max rot delta (deg) | max arm rot delta (deg) | arms |
|---|---|---:|---:|---:|---:|---:|---:|---:|:---:|
| walk | walk | 0.4167 | 42 | 5 | 0 | 0 | 69.3373 | 69.3373 | OK |
| idle | idle_anim2 | 8.3333 | 42 | 5 | 0 | 0 | 56.7814 | 56.7814 | OK |
| terminalCode | peace_terminal_code | 7.5333 | 42 | 5 | 0 | 0 | 64.2767 | 64.2767 | OK |
| talkStand | peace_talk_stand | 3.9667 | 42 | 5 | 0 | 0 | 96.7601 | 96.7601 | OK |

### Vonom (`vonom_rig_v1.glb`)
- joints: **41** (полный набор mixamo41-v1)
- profile errors: **[]**
- compareCharacterRigs (rest, до микшера, source=lib target=vonom): **compatible=true**, errors=[]
- bad non-hips local length delta: **none** (max 0)
- missing arms: **none**

| action | clip | duration | tracks | samples | max non-hips local pos delta | max non-hips local len delta | max rot delta (deg) | max arm rot delta (deg) | arms |
|---|---|---:|---:|---:|---:|---:|---:|---:|:---:|
| walk | walk | 0.4167 | 42 | 5 | 0 | 0 | 69.3373 | 69.3373 | OK |
| idle | idle_anim2 | 8.3333 | 42 | 5 | 0 | 0 | 56.7814 | 56.7814 | OK |
| terminalCode | peace_terminal_code | 7.5333 | 42 | 5 | 0 | 0 | 64.2767 | 64.2767 | OK |
| talkStand | peace_talk_stand | 3.9667 | 42 | 5 | 0 | 0 | 96.7601 | 96.7601 | OK |
| pressButton | peace_press_button | 3.2500 | 42 | 5 | 0 | 0 | 70.0832 | 70.0832 | OK |

## Дефекты
Не обнаружены в рамках этой технической проверки.

## Рекомендация
- С технической стороны обе модели совместимы с текущим shared GG_CLIPS_ONLY (41 кость, rest-совместимость, 81 клип в библиотеке) и проходят runtime-проверку требуемых мирных действий через реальный `createPlayer` путь.
- Игровое подключение/замена реестра — только после отдельного визуального решения владельца (как указано в задаче). Визуальный результат этим отчётом не подтверждается.
- Перед фактическим подключением в игре: проверить в штатном изолированном QA (только при разрешённом QA окне) отсутствие визуальных артефактов скина/оружейных сокетов на реальном кадре; это вне данного технического прогона.
