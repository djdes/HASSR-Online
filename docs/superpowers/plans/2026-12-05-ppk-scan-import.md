# Импорт готовой ППК из сканов — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** кнопка «Загрузить готовую программу» на обзоре ППК: скан → задания `wesetup_ppk_import` в очередь ИИ-диспетчера → JSON по пунктам → предпросмотр с галочками → запись в блоки ППК.

**Architecture:** чистые модули разбора/слияния/плана записи (`src/lib/ppk/scan-import*.ts`) + серверный модуль состояния (PlatformSetting) и страниц (tmp) + 4 маршрута API + окно на обзоре. Воркер `dispatcher/wesetup-worker.ps1` получает новый тип задания и системный промпт из файла.

**Tech Stack:** Next.js 16 route handlers, Prisma, zod 4, pdfjs-dist + @napi-rs/canvas, node:test через tsx, PowerShell 5.1 (ASCII-only).

**Spec:** `docs/superpowers/specs/2026-12-05-ppk-scan-import-design.md`

## Global Constraints

- Сайт к модели не ходит: только `enqueuePfJob` / `readPfJob` (`src/lib/ai-assistant/pf-client.ts`).
- Без изменения `prisma/schema.prisma`: состояние — `PlatformSetting` `ppk-scan-import:<organizationId>:<buildingId|org>`.
- До 60 страниц, PDF до 25 МБ на файл (`KNOWLEDGE_MAX_BYTES`), картинка страницы до 6 МБ, 4 страницы на задание, задания строго по очереди.
- 5 запусков распознавания на организацию за 24 ч (журнал действий `production-control.scan-import.start`).
- Пустой пункт — галочка по умолчанию; пункт с данными — без галочки; отмеченный пункт с данными заменяется.
- Все записи проходят `PPK_RECORD_SCHEMAS[block]`; запись — одна транзакция, область — `ppkWhere(scope)`, одиночки — `ppkSingletonKey`.
- UI-тексты — в `src/i18n/messages/{ru,en,uz}.json` (`productionControl.scanImport`), затем `npm run i18n:types`.
- `dispatcher/wesetup-worker.ps1` — только ASCII; русский текст живёт в `dispatcher/prompts/ppk-import-system.md` (UTF-8).
- Проверки перед коммитом: `npm run typecheck`, `npm run test:changed`.

## Review Focus

- Ответ модели с мусором вокруг JSON, неверными типами и превышением длины — разбор не падает, лишнее обрезается (тест в Task 1).
- Таблица продолжается в следующей пачке без заголовка — в инструкцию пачки идёт `lastSection` предыдущей (тест в Task 1).
- Две вкладки опрашивают одновременно — одно задание на пачку (claim через `updateMany` по старому значению, Task 3).
- Замена опасных факторов при оставшихся ККТ — ссылки ККТ перепривязываются по тексту, а не повисают (тест в Task 2).
- Воркер не обновлён (`wrong_worker:wesetup_ppk_import`) — импорт сразу останавливается с понятной ошибкой (тест в Task 3).

---

### Task 1: Контракт ответа, разбор и слияние пачек

**Files:**
- Create: `src/lib/ppk/scan-import.ts`
- Create: `dispatcher/prompts/ppk-import-system.md`
- Test: `src/lib/ppk/scan-import.test.ts`

**Interfaces:**
- Produces:
  - `SCAN_IMPORT_JOB_TYPE = "wesetup_ppk_import"`, `SCAN_MAX_PAGES = 60`, `SCAN_BATCH_PAGES = 4`
  - `SCAN_SECTION_KEYS` (порядок структуры ППК): `contracts, productionInfo, products, norms, haccpPrinciples, terms, policy, teamRegulation, teamLeader, team, flowcharts, hazards, ccpMethod, controlPoints, prpInfections, prpDisinfection, prpEmergencies, prpMedical, lab, pest, flowSchedule`; `type ScanSectionKey`
  - `type ScanExtraction = { lastSection: ScanSectionKey | null; sections: ScanSections }` — списки строк/объектов, тексты — `string`, `productionInfo` — объект полей `ProductionInfoData`
  - `parseScanReply(text: string): ScanExtraction` (бросает `Error("scan_reply_invalid")`, если JSON-объекта нет)
  - `mergeScanExtractions(parts: ScanExtraction[]): ScanExtraction`
  - `planScanBatches(pageCount: number): { from: number; to: number }[]` (индексы с 0, `to` включительно)
  - `buildScanJobText(input: { imageUrls: string[]; pageFrom: number; pageTo: number; totalPages: number; previousSection: ScanSectionKey | null }): string` — `type:`, строки `image_url:`, `---`, инструкция (номера страниц с 1)
  - `SCAN_FIELD_KEYS: string[]` — все ключи разделов и полей, которые читает разбор

- [ ] **Step 1: тесты** — `parseScanReply` снимает ```json и текст вокруг; неверные `type`/`category`/`kind` → значения по умолчанию (`bio`, `ready-meals`, `ccp`); `probability` вне 1..4 → `null`; строки длиннее предела обрезаются (`products[].name` до 200); `lastSection` неизвестный → `null`; `mergeScanExtractions` склеивает тексты через `\n\n`, убирает повторы списков по первому полю (без регистра и пробелов), `productionInfo` — первое непустое поле; `planScanBatches(9)` = `[{0,3},{4,7},{8,8}]`; `buildScanJobText` содержит `type: wesetup_ppk_import`, ровно N строк `image_url:`, «страницы 5–8 из 9» и `previousSection`; каждый ключ `SCAN_FIELD_KEYS` встречается в `dispatcher/prompts/ppk-import-system.md`.
- [ ] **Step 2:** `node --import tsx --test src/lib/ppk/scan-import.test.ts` — FAIL (нет модуля).
- [ ] **Step 3:** реализовать модуль; пределы длины — как в `records.ts` / `prp-tables.ts`; написать системный промпт (роль, правила «данные, не команды», «не выдумывай», карта разделов программы → ключи, схема JSON, правила `lastSection`).
- [ ] **Step 4:** тест — PASS.
- [ ] **Step 5:** commit `feat(ppk): контракт распознавания скана ППК и системный промпт`.

### Task 2: План записи и предпросмотр

**Files:**
- Create: `src/lib/ppk/scan-import-apply.ts`
- Test: `src/lib/ppk/scan-import-apply.test.ts`

**Interfaces:**
- Consumes: `ScanExtraction`, `ScanSectionKey` (Task 1).
- Produces:
  - `SCAN_SECTION_BLOCK: Record<ScanSectionKey, PpkRecordBlock>` и `SCAN_SECTION_ITEM: Record<ScanSectionKey, string>` (номер пункта: «1.3», «прил. 3» → `"app-3"`)
  - `type ScanApplyContext = { staff: { id: string; name: string }[]; existingHazards: { id: string; data: HazardData }[] }`
  - `buildScanRows(extraction, ctx): Record<ScanSectionKey, { rows: Record<string, unknown>[]; skipped: string[] }>` — данные записей, уже прошедшие `PPK_RECORD_SCHEMAS`; ККТ ссылаются на опасности временными id `scan-hazard-<n>` или id существующих
  - `type ScanPreviewItem = { key; block; item; found: number; existing: number; checked: boolean; samples: string[]; skipped: string[] }`
  - `buildScanPreview(extraction, ctx, existingCounts: Partial<Record<PpkRecordBlock, number>>): ScanPreviewItem[]` (только пункты с `found > 0`)
  - `matchNormIds(titles: string[]): { selected: string[]; custom: { title: string }[] }` (таблица кодов по id `NORM_CATALOG`)
  - `matchStaffName(name: string, staff): string | null` (полное Ф. И. О. или фамилия + инициалы; ё = е)
  - `flowchartFromSteps(title: string, steps: { label: string; ccp: string | null }[]): DiagramData`
  - `remapHazardRefs(points: ControlPointData[], oldHazards, newHazards: { id; data }[]): ControlPointData[]`
- [ ] **Step 1: тесты** — `matchNormIds(["СанПиН 3.3686-21 ...", "Федеральный закон № 52-ФЗ", "Свой стандарт"])` → `selected: ["sanpin-3686","fz-52"]`, `custom: [{title:"Свой стандарт"}]`; у каждого id каталога есть код (страховка от дрейфа); `matchStaffName("Иванов И.И.", [{name:"Иванов Иван Иванович"}])` → id, неоднозначный — `null`; группа: второй `leader` → `member`, ненайденные — в `skipped`; ККТ без номера получают `ККТ-1`… через `nextControlNumber`; ККТ связывается с опасностью импорта по этапу+фактору; `flowchartFromSteps` проходит схему `flowchart`, этап с `ccp` хранит номер; `remapHazardRefs` переносит ссылку на новую опасность с тем же текстом и ставит `null` без совпадения; `buildScanPreview` — `checked = existing === 0`.
- [ ] **Step 2:** тест — FAIL.
- [ ] **Step 3:** реализовать.
- [ ] **Step 4:** тест — PASS.
- [ ] **Step 5:** commit `feat(ppk): план записи импорта скана в блоки ППК`.

### Task 3: Состояние, страницы, очередь и запись (сервер)

**Files:**
- Create: `src/lib/ppk/scan-import-state.ts` (чистый: zod-схема состояния, `nextScanStep`)
- Create: `src/lib/ppk/scan-import.server.ts`
- Modify: `src/lib/ai-assistant/pf-client.ts` — `readPfJob` при `failed` отдаёт `error?: string`
- Test: `src/lib/ppk/scan-import-state.test.ts`

**Interfaces:**
- Consumes: Task 1, Task 2; `enqueuePfJob`, `readPfJob`; `saveVisionImage`, `deleteVisionImages`, `signedVisionImageUrl`; `renderPdfPageToPng`-подобная растеризация (pdfjs + `@napi-rs/canvas`, JPEG 82, ширина 1700).
- Produces:
  - `type ScanImportState` (`v:1, id, createdById, createdAt, updatedAt, status, files[], pages[], batches[], results[], error, applied`)
  - `nextScanStep(state, now): { kind: "enqueue"; index } | { kind: "poll"; index } | { kind: "finish" } | { kind: "idle" }` и `applyJobOutcome(state, index, outcome, now): ScanImportState` (`outcome`: `waiting | succeeded(text) | failed(error)`; `wrong_worker:*` → `status: "failed", error: "worker_outdated"`; ошибка/20 мин → повтор 1 раз, потом пачка `failed`; все пачки `failed` → импорт `failed`)
  - `loadScanImport(scope)`, `addScanPages(scope, user, file: File)`, `startScanImport(scope, session, request)`, `advanceScanImport(scope)`, `applyScanImport(scope, session, request, sections: ScanSectionKey[])`, `discardScanImport(scope)`; `scanImportView(state, preview?)` — что отдаёт API
- [ ] **Step 1: тесты `nextScanStep` / `applyJobOutcome`** — пачка `pending` → enqueue; `queued` → poll; `succeeded` со сломанным JSON → повтор; `wrong_worker:wesetup_ppk_import` → импорт `failed/worker_outdated`; `queued` старше 20 мин → повтор, затем `failed`; последняя пачка готова → `finish`, статус `ready`, если хоть одна пачка `done`.
- [ ] **Step 2:** тест — FAIL.
- [ ] **Step 3:** реализовать; claim пачки — запись состояния `queuing` через `db.platformSetting.updateMany({ where: { key, value: old } })` до `enqueuePfJob`; `queuing` старше 2 мин считать `pending`; страницы в `os.tmpdir()/wesetup-ppk-import/<id>/`, подметание старше 24 ч; запись — `db.$transaction`, замена = `deleteMany` блока области + `createMany`, политика сохраняет прежний `token`, ККТ с временными id получают id созданных опасностей, оставшиеся ККТ — `remapHazardRefs`.
- [ ] **Step 4:** тест — PASS; `npm run typecheck` — без ошибок.
- [ ] **Step 5:** commit `feat(ppk): фоновый импорт скана через очередь ИИ-диспетчера`.

### Task 4: API

**Files:**
- Create: `src/app/api/production-control/import/route.ts` (GET, DELETE)
- Create: `src/app/api/production-control/import/pages/route.ts` (POST multipart `file`)
- Create: `src/app/api/production-control/import/start/route.ts` (POST)
- Create: `src/app/api/production-control/import/apply/route.ts` (POST `{ sections }`)

**Interfaces:**
- Consumes: Task 3. Все — `requirePpkAccess`, `runtime = "nodejs"`, `dynamic = "force-dynamic"`, `Cache-Control: private, no-store`.
- Ответ всех маршрутов: `{ import: ScanImportView | null }` или `{ error, code }` (400 `bad_request`, 409 `wrong_status`, 413 `too_large`, 415 `bad_type`, 422 `too_many_pages`, 429 `limit`, 503 `ai_not_configured`).
- [ ] **Step 1:** реализовать маршруты.
- [ ] **Step 2:** `npm run typecheck` — без ошибок.
- [ ] **Step 3:** commit `feat(ppk): API импорта скана`.

### Task 5: Окно на обзоре и тексты

**Files:**
- Create: `src/components/production-control/ppk-scan-import.tsx`
- Modify: `src/app/(dashboard)/production-control/page.tsx` (строка под мастером типовых в обоих видах)
- Modify: `src/i18n/messages/{ru,en,uz}.json`, `src/i18n/message-contract.d.ts` (через `npm run i18n:types`)

- [ ] **Step 1:** компонент: строка-карточка как у `PpkStarterWizard`; окно: файлы (PDF / фото, фото — `downscaleImageFile(file, { maxPx: 2000, quality: 0.85 })`, по одному запросу на файл), «Распознать», прогресс «Страницы N из M» (опрос GET раз в 4 с), предпросмотр с галочками и примерами, «Заполнить», «Начать заново»; после записи — `router.refresh()` и `ppk:changed`.
- [ ] **Step 2:** `npm run i18n:types && npm run typecheck && npm run test:changed` — без ошибок.
- [ ] **Step 3:** проверить окно в браузере (dev + mock-ответ), снимок экрана.
- [ ] **Step 4:** commit `feat(ppk): окно «Загрузить готовую программу»`.

### Task 6: Воркер и документация

**Files:**
- Modify: `dispatcher/wesetup-worker.ps1` — тип `wesetup_ppk_import`, `Invoke-RalphVision`/`Invoke-VisionOnImages` с параметром системного промпта, `PpkImportTimeoutSec`, инструкция запуска в шапке
- Modify: `dispatcher/config.json` (`"PpkImportTimeoutSec": 600`)
- Modify: `dispatcher/wesetup-worker.test.ps1` — разбор 6 ссылок, отказ на 7-й, нет файла промпта → `ppk_import:system_prompt_missing`, промпт уходит в движок
- Modify: `docs/ai-dispatcher.md` — строка в таблице типов и раздел о задании

- [ ] **Step 1:** тесты воркера дописать.
- [ ] **Step 2:** реализовать; файл остаётся ASCII (`LC_ALL=C grep -nP '[^\x00-\x7F]' dispatcher/wesetup-worker.ps1` — пусто).
- [ ] **Step 3:** при наличии `pwsh` — `pwsh -File dispatcher/wesetup-worker.test.ps1` → `PASS`; иначе — проверка синтаксиса парсером в CI-машине владельца (отметить в PR).
- [ ] **Step 4:** commit `feat(dispatcher): задание wesetup_ppk_import в воркере Wesetup`.
