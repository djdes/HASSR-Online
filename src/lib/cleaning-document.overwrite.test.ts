/**
 * Журнал уборки: запись одного участника не стирает то, что записал другой.
 *
 * Запуск: node --import tsx --test src/lib/cleaning-document.overwrite.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  cleaningConfigForClient,
  listCleaningRoomCompletions,
  mergeCleaningRoomCompletion,
  normalizeCleaningDocumentConfig,
  stripPeriodSpecificCleaningFields,
} from "@/lib/cleaning-document";
import { AUTO_FILL_UNDO_KEY, readAutoFillUndo } from "@/lib/journal-autofill-undo";

const undoLog = {
  at: "2026-11-20T05:00:00.000Z",
  createdEntryIds: [],
  changedEntries: [],
  matrixCells: { room1: { "2026-11-20": { before: "", after: "T" } } },
};

test("нормализация конфига уборки не теряет журнал отката автозаполнения", () => {
  const raw = {
    cleaningMode: "rooms",
    selectedRoomIds: ["room1"],
    matrix: { room1: { "2026-11-20": "T" } },
    [AUTO_FILL_UNDO_KEY]: undoLog,
  };
  const normalized = normalizeCleaningDocumentConfig(raw) as unknown as Record<string, unknown>;
  assert.deepEqual(normalized[AUTO_FILL_UNDO_KEY], undoLog);
  assert.ok(readAutoFillUndo(normalized));

  // Повторная нормализация (адаптер TasksFlow поверх ночного прогона).
  const again = normalizeCleaningDocumentConfig(normalized) as unknown as Record<string, unknown>;
  assert.deepEqual(again[AUTO_FILL_UNDO_KEY], undoLog);
});

test("новый период по образцу прошлого не уносит журнал отката прошлого документа", () => {
  const next = stripPeriodSpecificCleaningFields({ matrix: {}, [AUTO_FILL_UNDO_KEY]: undoLog });
  assert.ok(next);
  assert.equal(AUTO_FILL_UNDO_KEY in next, false);
  assert.ok("matrix" in next);
});

test("без журнала отката ключ в конфиге не появляется", () => {
  // Ключ в конфиге уборки тот же, что у модуля отката.
  assert.equal(AUTO_FILL_UNDO_KEY, "autoFillUndo");
  const normalized = normalizeCleaningDocumentConfig({ matrix: {} }) as unknown as Record<
    string,
    unknown
  >;
  assert.equal(AUTO_FILL_UNDO_KEY in normalized, false);
});

test("повторная отметка зоны уборщиком не стирает отметку контролёра", () => {
  const first = mergeCleaningRoomCompletion(undefined, {
    roomId: "r1",
    cleanerUserId: "u1",
    dateKey: "2026-11-20",
    completedAt: "2026-11-20T08:00:00.000Z",
  });
  const checked = {
    ...first,
    rooms: {
      r1: {
        completedAt: "2026-11-20T08:00:00.000Z",
        controllerUserId: "boss",
        controllerCompletedAt: "2026-11-20T18:00:00.000Z",
      },
    },
  };

  const again = mergeCleaningRoomCompletion(checked, {
    roomId: "r1",
    cleanerUserId: "u1",
    dateKey: "2026-11-20",
    completedAt: "2026-11-20T19:00:00.000Z",
  });
  const [zone] = listCleaningRoomCompletions(again);
  assert.equal(zone.controllerUserId, "boss");
  assert.equal(zone.controllerCompletedAt, "2026-11-20T18:00:00.000Z");
});

test("отметка новой зоны не трогает проверенную соседнюю", () => {
  const checked = {
    kind: "cleaning_room",
    roomId: "r1",
    dateKey: "2026-11-20",
    cleanerUserId: "u1",
    completedAt: "2026-11-20T08:00:00.000Z",
    rooms: {
      r1: {
        completedAt: "2026-11-20T08:00:00.000Z",
        controllerUserId: "boss",
        controllerCompletedAt: "2026-11-20T18:00:00.000Z",
      },
    },
  };
  const next = mergeCleaningRoomCompletion(checked, {
    roomId: "r2",
    cleanerUserId: "u1",
    dateKey: "2026-11-20",
    completedAt: "2026-11-20T19:00:00.000Z",
  });
  const byRoom = new Map(listCleaningRoomCompletions(next).map((c) => [c.roomId, c]));
  assert.equal(byRoom.get("r1")?.controllerCompletedAt, "2026-11-20T18:00:00.000Z");
  assert.equal(byRoom.get("r2")?.completedAt, "2026-11-20T19:00:00.000Z");
});

test("страница документа не получает журнал отката (PATCH всё равно берёт его из БД)", () => {
  const normalized = normalizeCleaningDocumentConfig({ matrix: {}, [AUTO_FILL_UNDO_KEY]: undoLog });
  const forClient = cleaningConfigForClient(normalized) as unknown as Record<string, unknown>;
  assert.equal(AUTO_FILL_UNDO_KEY in forClient, false);
  assert.deepEqual(forClient.matrix, normalized.matrix);
  const page = readFileSync(
    path.join(process.cwd(), "src/app/(dashboard)/journals/[code]/documents/[docId]/page.tsx"),
    "utf8"
  );
  assert.match(page, /config=\{cleaningConfigForClient\(normalizeCleaningDocumentConfig\(document\.config\)\)\}/);
});
