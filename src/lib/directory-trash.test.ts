import assert from "node:assert/strict";
import test from "node:test";

import {
  DIRECTORY_STALE_DAYS,
  TRASH_RETENTION_DAYS,
  idsOfKind,
  matchesUsageFilter,
  parseDirectoryTrashRequest,
  trashDaysLeft,
  trashPurgeCutoff,
} from "@/lib/directory-trash";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-11T12:00:00Z");

test("корзина хранит 30 дней", () => {
  assert.equal(TRASH_RETENTION_DAYS, 30);
  assert.equal(trashPurgeCutoff(NOW).getTime(), NOW.getTime() - 30 * DAY);
});

test("сколько дней осталось: округление вверх, не меньше нуля", () => {
  assert.equal(trashDaysLeft(NOW, NOW), 30);
  assert.equal(trashDaysLeft(new Date(NOW.getTime() - 1000), NOW), 30);
  assert.equal(trashDaysLeft(new Date(NOW.getTime() - 29.5 * DAY), NOW), 1);
  assert.equal(trashDaysLeft(new Date(NOW.getTime() - 30 * DAY), NOW), 0);
  assert.equal(trashDaysLeft(new Date(NOW.getTime() - 45 * DAY).toISOString(), NOW), 0);
});

test("разбор запроса корзины: действия, виды, повторы", () => {
  const parsed = parseDirectoryTrashRequest({
    action: "trash",
    items: [
      { kind: "product", id: "p1" },
      { kind: "product", id: "p1" },
      { kind: "name", id: "n1" },
    ],
  });
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.items, [
    { kind: "product", id: "p1" },
    { kind: "name", id: "n1" },
  ]);
  assert.deepEqual(idsOfKind(parsed.items, "product"), ["p1"]);
  assert.deepEqual(idsOfKind(parsed.items, "name"), ["n1"]);
});

test("«очистить корзину» не требует позиций", () => {
  assert.deepEqual(parseDirectoryTrashRequest({ action: "empty" }), { ok: true, action: "empty", items: [] });
});

test("мусор в запросе отклоняется", () => {
  assert.equal(parseDirectoryTrashRequest(null).ok, false);
  assert.equal(parseDirectoryTrashRequest({ action: "drop" }).ok, false);
  assert.equal(parseDirectoryTrashRequest({ action: "trash", items: [] }).ok, false);
  assert.equal(parseDirectoryTrashRequest({ action: "trash", items: [{ kind: "user", id: "u1" }] }).ok, false);
  assert.equal(parseDirectoryTrashRequest({ action: "restore", items: [{ kind: "product", id: "" }] }).ok, false);
  assert.equal(parseDirectoryTrashRequest({ action: "purge", items: [{ kind: "name", id: 5 }] }).ok, false);
  const tooMany = Array.from({ length: 5001 }, (_, index) => ({ kind: "product", id: `p${index}` }));
  assert.equal(parseDirectoryTrashRequest({ action: "trash", items: tooMany }).ok, false);
});

test("фильтр «давно не используются» — 90 дней или никогда", () => {
  assert.equal(DIRECTORY_STALE_DAYS, 90);
  const recent = new Date(NOW.getTime() - 10 * DAY);
  const old = new Date(NOW.getTime() - 120 * DAY);
  assert.equal(matchesUsageFilter(recent, "used", NOW), true);
  assert.equal(matchesUsageFilter(recent, "stale", NOW), false);
  assert.equal(matchesUsageFilter(old, "stale", NOW), true);
  assert.equal(matchesUsageFilter(null, "stale", NOW), true);
  assert.equal(matchesUsageFilter(null, "used", NOW), false);
  assert.equal(matchesUsageFilter(old.toISOString(), "all", NOW), true);
});
