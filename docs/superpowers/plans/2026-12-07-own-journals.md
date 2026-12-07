# Свои журналы — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** На тарифах от «Стандарта» человек собирает свой журнал в конструкторе с перетаскиванием и ведёт его на листе А4.

**Architecture:** Журнал — `ChecklistTemplate` с `kind = "journal"` и `sheet`; записи — завершённые `ChecklistInspection`. Чистая логика (структура в два уровня, раскладка листа, точки) — в `src/lib/own-journal*.ts` с тестами; страницы и API — тонкие.

**Tech Stack:** Next.js 16 App Router, Prisma 7, Zod 4, next-intl, `@dnd-kit/core`, Tailwind 4, `node:test`.

**Spec:** `.agent/tasks/own-journals-2026-12-07/spec.md`, решения — `docs/superpowers/specs/2026-12-07-own-journals-design.md`.

## Global Constraints

- Запросы — только с `organizationId` из `getActiveOrgId(session)`.
- Изменение схемы только добавляющее: `ChecklistTemplate.kind String @default("checklist")`, `ChecklistTemplate.sheet Json?`, индекс `[organizationId, kind, archived]`.
- Видимые тексты — в `src/i18n/messages/{ru,en,uz}.json`, пространство `ownJournals`; после правок `npm run i18n:types`.
- Один акцент `#5566f6`; поверхности — заливкой (`--app-veil`), рамки только у полей и сетки листа.
- Отказ тарифа — 402 с кодом `billing_feature_locked`.

## Review Focus

- Журнал без единого активного критерия: лист и форма не падают, «Заполнить» объясняет, что заполнять нечего.
- Запись заполнена по старой структуре: столбец, которого тогда не было, пуст; удалённый столбец не ломает строку.
- Критерий перетащили выше вопроса, от которого зависит его показ: условие снимается, а не остаётся висеть.
- Месяц на границе суток часового пояса организации: запись 31-го в 23:30 не уезжает в следующий месяц.
- Бесплатный тариф с уже созданными журналами: читать и печатать можно, запись и правка — 402, а не 500.

---

## Файлы

| Файл | Ответственность |
|---|---|
| `src/lib/tariff-plans.ts`, `plan-catalog.ts`, `billing-period.ts` | возможность `ownJournals`, строка сравнения, текст отказа |
| `prisma/schema.prisma` | `kind`, `sheet`, индекс |
| `src/lib/own-journals.ts` | виды, схема листа, структура в два уровня, операции перетаскивания, точки |
| `src/lib/own-journal-sheet.ts` | столбцы, строка записи, сетка по дням, месяц в часовом поясе |
| `src/lib/own-journals.server.ts` | проверка доступа и тарифа, загрузка журнала |
| `src/app/api/journals/own/**` | список, создание, чтение, сохранение, архив, записи месяца, точки |
| `src/app/api/checklists/**` | чек-листы не видят журналы; старт записи журнала проверяет тариф |
| `src/components/own-journals/*` | вход и окно тарифа, мастер создания, конструктор, лист, страница журнала, список |
| `src/app/(dashboard)/journals/own/**` | список, журнал, конструктор |
| `src/lib/app-nav.ts`, `route-titles.ts`, страницы разделов | входы |

## Задачи

### Task 1: Возможность тарифа

**Files:** Modify `src/lib/tariff-plans.ts`, `src/lib/plan-catalog.ts`, `src/lib/billing-period.ts`, `src/components/pricing/tariff-comparison.tsx`, каталоги i18n. Test: `src/lib/tariff-plans.test.ts`, `src/lib/plan-catalog.test.ts`, `src/app/avtozapolnenie/autofill-page.test.ts`.

**Produces:** `PlanFeature` включает `"ownJournals"`; `STANDARD_PLAN_FEATURES: readonly PlanFeature[] = ["ownJournals"]`; `entitlementsFor("standard").features.ownJournals === true`, `free` и `withoutFeatures(...)` — `false`.

- [ ] Тесты: «Стандарт» даёт ровно `ownJournals`; строка `ownJournals` в таблице — `standard: yes`, `free` не `yes`; пункт в `CARD_POINTS.standard`.
- [ ] Реализация, тесты зелёные, коммит.

### Task 2: Модель и чистая логика

**Files:** Modify `prisma/schema.prisma`. Create `src/lib/own-journals.ts`, `src/lib/own-journal-sheet.ts` и тесты рядом.

**Produces:**
- `OWN_JOURNAL_KIND = "journal"`, `ownJournalSheetSchema` → `{ form: "rows" | "days"; frequency: string; buildingIds: string[] }`, `parseOwnJournalSheet(raw): OwnJournalSheet`.
- `journalDefinitionFromChecklist(definition, uid): ChecklistDefinition` — одна категория на раздел, без повторяемых и строк из данных.
- `newJournalQuestion(type, id, title, optionLabels?)`, `emptyJournalDefinition(uid, titles)`.
- `insertJournalQuestion(definition, question, place)`, `moveJournalQuestion(definition, id, place)`, `insertJournalSection(definition, section, index)`, `moveJournalSection(definition, id, index)`, где `place = { sectionId: string; index: number }`; все возвращают определение без висящих условий.
- `quickRule(question)`, `setQuickAction(question, action, on): Partial<ChecklistQuestion>` для быстрых действий `comment | photo | stop`.
- `ownJournalOnPoint(sheet, buildingId)`, `planOwnJournalPoint(sheet, allBuildingIds, buildingId, enabled): string[]`.
- `ownJournalColumns(definition)`, `ownJournalHasScore`, `ownJournalHasNotes`, `ownJournalRecordRow(columns, record, labels)`, `ownJournalDayGrid(columns, records, month, timeZone, labels)`, `monthBounds(month, timeZone)`, `localDay(instant, timeZone)`.

- [ ] Тесты на каждую функцию, включая пять случаев из Review Focus; реализация; `prisma generate`; коммит.

### Task 3: API

**Files:** Create `src/lib/own-journals.server.ts`, `src/app/api/journals/own/route.ts`, `[id]/route.ts`, `[id]/records/route.ts`, `[id]/points/route.ts`. Modify маршруты и страницы чек-листов, где выбираются шаблоны и проверки.

**Produces:** `GET /api/journals/own` → `{ journals, canManage, unlocked }`; `POST` `{ title, sheet, start: { mode: "blank" | "checklist" | "definition", templateId?, definition? } }` → `{ id }`; `PATCH [id]` `{ title, definition, sheet, version }` → 409 при расхождении версии; `DELETE [id]` — архив; `GET [id]/records?month=YYYY-MM` → `{ records }`; `POST [id]/points` `{ buildingId, enabled }`.

- [ ] Реализация с проверкой доступа, области и тарифа; чек-листы фильтруют `kind: "checklist"`; коммит.

### Task 4: Конструктор

**Files:** Create `src/components/own-journals/own-journal-builder.tsx`, `own-journal-structure.tsx`, `own-journal-criterion-editor.tsx`, `own-journal-sheet.tsx`, страница `journals/own/[id]/edit/page.tsx`.

- [ ] Палитра, структура с `DndContext` (перетаскивание блока и критерия, линия места вставки), редактор критерия, живой лист, выбор критерия с листа, автосохранение и конфликт версий; коммит.

### Task 5: Журнал, заполнение, список

**Files:** Create `own-journal-page-client.tsx`, `own-journal-fill-dialog.tsx`, `own-journals-list.tsx`, страницы `journals/own/page.tsx`, `journals/own/[id]/page.tsx`.

- [ ] Лист за месяц, «Заполнить» через маршруты проверок, печать только листа, список журналов; коммит.

### Task 6: Входы, окно тарифа, переводы

**Files:** Create `own-journal-entry.tsx` (кнопка, окно тарифа, мастер создания). Modify страницы «Журналы объектов», «Все журналы», «Настройка журналов», шаблоны чек-листов, `app-nav.ts`, `route-titles.ts`, каталоги i18n.

- [ ] Все входы из AC5 и замок AC6; ru/en/uz; `npm run i18n:types`; тесты навигации; коммит.

### Task 7: Проверка и выкат

- [ ] `npm run typecheck`, `npm run test:gate`; браузер на локальной базе; `evidence.md`, `evidence.json`, `raw/`; свежая верификация; PR; squash в `master`.
