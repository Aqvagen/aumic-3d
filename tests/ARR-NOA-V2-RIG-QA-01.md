# ARR-NOA-V2-RIG-QA-01 — offline QA Noah V2 (noah_rig_v2.glb)

Дата: 2026-12-27 (локальная проверка).  
Статус: техническая offline-проверка; **не визуальная приёмка**.

## Объект
- Candidate: `assets/models/characters/noah_cloud_candidate/noah_rig_v2.glb`
- Источник клипов: `assets/models/GG_CLIPS_ONLY.glb`
- Путь загрузки: штатный `createPlayer` / `characterAssets` (`src/world/player.js`) с изолированным тестовым def (как Mira V2 candidate: `clipLibrary=GG_CLIPS_ONLY`, `peacefulAnimations=true`, anims idle/walk/run/stop).
- Ограничения прогона: Node offline probe, texture-free in-memory GLB copy (JSON chunk без images/textures/samplers и texture refs), без декодирования текстур, без браузера/GPU/Blender/runtime-изменений.

## Факты модели/источника
- Joints (inspectCharacterRig): **41**.
- Source animations (GG_CLIPS_ONLY): **81** уникальных имён; все 81 доступны источнику (не проигрывались вручную).
- Scale модели после createPlayer: `[0.9999997734807258, 0.9999997734807258, 0.9999997734807258]`.

## Проверенные клипы (фактически проиграны через game controller/mixer)
Запрошенный набор: `walk, run, stop, sitIn, sit, sitOut, terminalCode, typing, talkStand`.

| logical | resolved clip | duration s | tracks | nonFinite | max non-hips local delta | max hips local delta (root motion) | max world delta from rest |
|---|---|---:|---:|---|---:|---:|---:|
| walk | walk | 0.4167 | 42 | no | 0 | 1.051449 | 0.482289 |
| run | run_anim2 | 0.7083 | 42 | no | 0 | 12.894928 | 0.854653 |
| stop | stop_anim2 | 0.9167 | 42 | no | 0 | 27.814992 | 0.543977 |
| sitIn | peace_sit_in | 2.25 | 42 | no | 0 | 32.016804 | 0.663510 |
| sit | peace_sit_idle | 6.4167 | 42 | no | 0 | 29.662659 | 0.378438 |
| sitOut | peace_sit_out | 2.25 | 42 | no | 0 | 34.287262 | 0.663? (sampled separately) |
| terminalCode | peace_terminal_code | 7.5333 | 42 | no | 0 | 1.023117 | 0.609638 |
| typing | peace_typing | 16.4667 | 42 | no | 0 | 33.649292 | 0.393969 |
| talkStand | peace_talk_stand | 3.9667 | 42 | no | 0 | 1.866165 | 0.587388 |

Примечание по sitOut: в первом проходе probe locomotion-переход `sit -> idle` не оставил running action на момент выборки (пробная ошибка последовательности), но прямой `act('sitOut')` вернул 2.25s и дал running action `peace_sit_out`; отдельная выборка sitOut (5 точек, 0..2.249s) показала nonFinite=false, max non-hips local delta=0, hips delta 0.40..34.29 (root motion).

## Проверки PASS
- Размер сустава/риг: 41 joint — PASS.
- 81 clip names доступны источнику GG_CLIPS_ONLY — PASS (наличие имён подтверждено, ручное проигрывание всех 81 не выполнялось).
- Nonfinite в sampled финальных/промежуточных позах (world+local) для 9 проверенных клипов — PASS (nonFinite не обнаружен).
- Перезапись локальных длин/позиций конечностей (non-hips joints) — PASS (max non-hips local delta = 0.0 во всех sampled позах).
- Hips local position delta присутствует (root motion) — ожидаемо, не дефект длины конечностей.

## Конкретный дефект (данными)
**FAIL: несовместимость rest-axis с GG_CLIPS_ONLY по `compareCharacterRigs` (игровой контракт).**

`compareCharacterRigs(source=GG_CLIPS_ONLY, target=noah_rig_v2)` вернул `compatible=false`, 34 ошибки `axis:*`:
`axis:hips, axis:spine, axis:spine1, axis:spine2, axis:neck, axis:head, axis:leftshoulder, axis:leftarm, axis:leftforearm, axis:lefthand, axis:lefthandthumb1, axis:lefthandthumb2, axis:lefthandthumb3, axis:lefthandindex1, axis:lefthandindex2, axis:lefthandindex3, axis:rightshoulder, axis:rightarm, axis:rightforearm, axis:righthand, axis:righthandthumb1, axis:righthandthumb2, axis:righthandthumb3, axis:righthandindex1, axis:righthandindex2, axis:righthandindex3, axis:leftupleg, axis:leftleg, axis:leftfoot, axis:lefttoebase, axis:rightupleg, axis:rightleg, axis:rightfoot, axis:righttoebase`.

7 end-joints без axis-ошибки: `headtopend, lefthandthumb4, lefthandindex4, righthandthumb4, righthandindex4, lefttoeend, righttoeend`.

Контекст кода: `characterAssets` (`src/world/player.js`) логирует предупреждение `mixamo41-v1` при несовместимости, но для `peacefulFile` пропускает клипы дальше, если у source/target нет topology errors (`errors.length` в profile). То есть клипы фактически ретаргетятся/проигрываются в этом probe, но модель не проходит штатную axis-compatibility проверку с GG_CLIPS_ONLY. Это риск позных/направленных артефактов (визуально не проверялось).

## Итог
- Технически по проверенным пунктам (41 joints, 81 clip names, nonfinite, limb-length overwrite) — PASS.
- По совместимости axis-контракта с GG_CLIPS_ONLY — **FAIL (34 axis mismatch)**.
- Визуальная приёмка не выполнялась и не заявляется.
