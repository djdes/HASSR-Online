import assert from "node:assert/strict";
import test from "node:test";

import {
  JOURNAL_VERSION_REASONS,
  diffVersion,
  documentFingerprint,
  documentSnapshot,
  entrySnapshot,
  isJournalVersionReason,
  planRestore,
  stableJson,
  type VersionEntrySnapshot,
  type VersionPayload,
} from "./journal-versions";
import { formatCellValue } from "@/components/settings/journal-versions-card";

function entry(employeeId: string, day: string, data: unknown, extra: Partial<VersionEntrySnapshot> = {}): VersionEntrySnapshot {
  return entrySnapshot({ employeeId, date: new Date(`${day}T00:00:00.000Z`), data, ...extra });
}

function payload(entries: VersionEntrySnapshot[], document: Record<string, unknown> = {}): VersionPayload {
  return {
    v: 1,
    document: documentSnapshot(
      { id: "doc-1", templateId: "tpl-1", createdAt: new Date("2026-12-01T00:00:00.000Z"), title: "Декабрь", status: "active", config: { rows: 3 }, ...document },
      "hygiene"
    ),
    entries,
  };
}

test("reasons are the five documented ones", () => {
  assert.deepEqual([...JOURNAL_VERSION_REASONS].sort(), ["before_ai", "before_delete", "before_restore", "daily", "manual"]);
  assert.equal(isJournalVersionReason("daily"), true);
  assert.equal(isJournalVersionReason("weekly"), false);
});

test("fingerprint changes when a cell is edited, removed or the header changes", () => {
  const base = { documentUpdatedAt: "2026-12-10T10:00:00.000Z", entryCount: 4, lastEntryUpdatedAt: "2026-12-10T11:00:00.000Z" };
  const same = documentFingerprint({ ...base, documentUpdatedAt: new Date(base.documentUpdatedAt) });
  assert.equal(documentFingerprint(base), same);
  assert.notEqual(documentFingerprint(base), documentFingerprint({ ...base, lastEntryUpdatedAt: "2026-12-10T12:00:00.000Z" }));
  assert.notEqual(documentFingerprint(base), documentFingerprint({ ...base, entryCount: 3 }));
  assert.notEqual(documentFingerprint(base), documentFingerprint({ ...base, documentUpdatedAt: "2026-12-11T10:00:00.000Z" }));
  assert.equal(documentFingerprint({ ...base, entryCount: 0, lastEntryUpdatedAt: null }).startsWith("0:0:"), true);
});

test("stableJson ignores key order and undefined, keeps arrays in order", () => {
  assert.equal(stableJson({ b: 1, a: { d: 2, c: [3, 1] } }), stableJson({ a: { c: [3, 1], d: 2 }, b: 1, z: undefined }));
  assert.notEqual(stableJson([1, 3]), stableJson([3, 1]));
  assert.equal(stableJson(new Date("2026-12-01T00:00:00.000Z")), JSON.stringify("2026-12-01T00:00:00.000Z"));
  assert.equal(stableJson(undefined), "null");
});

test("document snapshot keeps dates as ISO strings and fills absent fields with null", () => {
  const snapshot = documentSnapshot(
    { id: "d", templateId: "t", createdAt: new Date("2026-12-01T00:00:00.000Z"), dateFrom: new Date("2026-12-01T00:00:00.000Z"), title: "X" },
    "hygiene"
  );
  assert.equal(snapshot.createdAt, "2026-12-01T00:00:00.000Z");
  assert.equal(snapshot.dateFrom, "2026-12-01T00:00:00.000Z");
  assert.equal(snapshot.responsibleUserId, null);
  assert.equal(snapshot.templateCode, "hygiene");
});

test("diff counts changed, missing, added and same cells", () => {
  const version = payload([entry("u1", "2026-12-01", { status: "ok" }), entry("u1", "2026-12-02", { status: "ok" }), entry("u2", "2026-12-01", { t: 4 })]);
  const current = {
    document: version.document,
    entries: [entry("u1", "2026-12-01", { status: "ok" }), entry("u1", "2026-12-02", { status: "sick" }), entry("u3", "2026-12-03", { t: 5 })],
  };
  const diff = diffVersion(version, current);
  assert.deepEqual(
    { changed: diff.changed, missing: diff.missing, added: diff.added, same: diff.same, deleted: diff.documentDeleted, docChanged: diff.documentChanged },
    { changed: 1, missing: 1, added: 1, same: 1, deleted: false, docChanged: false }
  );
  const changed = diff.samples.find((sample) => sample.kind === "changed");
  assert.deepEqual(changed, { employeeId: "u1", date: "2026-12-02", kind: "changed", before: { status: "ok" }, now: { status: "sick" } });
  assert.equal(diff.samples.find((sample) => sample.kind === "missing")?.employeeId, "u2");
  assert.equal(diff.samples.find((sample) => sample.kind === "added")?.employeeId, "u3");
});

test("diff treats cells with reordered keys as the same and a verification change as a change", () => {
  const version = payload([entry("u1", "2026-12-01", { a: 1, b: 2 }), entry("u1", "2026-12-02", { a: 1 })]);
  const current = {
    document: version.document,
    entries: [entry("u1", "2026-12-01", { b: 2, a: 1 }), entry("u1", "2026-12-02", { a: 1 }, { verificationStatus: "rejected" })],
  };
  const diff = diffVersion(version, current);
  assert.equal(diff.same, 1);
  assert.equal(diff.changed, 1);
});

test("diff of a deleted document reports every cell as missing", () => {
  const version = payload([entry("u1", "2026-12-01", 1), entry("u1", "2026-12-02", 2)]);
  const diff = diffVersion(version, null);
  assert.equal(diff.documentDeleted, true);
  assert.equal(diff.missing, 2);
  assert.deepEqual(diff.changedFields, []);
});

test("diff names the changed header fields and limits samples", () => {
  const cells = Array.from({ length: 10 }, (_, day) => entry("u1", `2026-12-${String(day + 1).padStart(2, "0")}`, { v: day }));
  const version = payload(cells, { title: "Декабрь" });
  const current = { document: payload([], { title: "Декабрь (копия)", config: { rows: 4 } }).document, entries: [] };
  const diff = diffVersion(version, current, 3);
  assert.equal(diff.documentChanged, true);
  assert.deepEqual(diff.changedFields, ["title", "config"]);
  assert.equal(diff.missing, 10);
  assert.equal(diff.samples.length, 3);
});

test("restore plan brings back missing and changed cells, keeps newer cells by default", () => {
  const version = [entry("u1", "2026-12-01", { s: "ok" }), entry("u1", "2026-12-02", { s: "ok" }), entry("gone", "2026-12-01", { s: "ok" })];
  const current = [
    { ...entry("u1", "2026-12-02", { s: "sick" }), id: "row-2" },
    { ...entry("u1", "2026-12-05", { s: "ok" }), id: "row-new" },
  ];
  const exists = (id: string) => id !== "gone";
  const keep = planRestore({ version, current, keepNewer: true, employeeExists: exists });
  assert.equal(keep.create.length, 1);
  assert.equal(keep.create[0].date, "2026-12-01T00:00:00.000Z");
  assert.deepEqual(keep.update.map((item) => item.id), ["row-2"]);
  assert.deepEqual(keep.update[0].entry.data, { s: "ok" });
  assert.deepEqual(keep.remove, []);
  assert.equal(keep.skipped, 1);

  const exact = planRestore({ version, current, keepNewer: false, employeeExists: exists });
  assert.deepEqual(exact.remove, ["row-new"]);
});

test("restore plan is empty when nothing changed", () => {
  const version = [entry("u1", "2026-12-01", { s: "ok" })];
  const plan = planRestore({ version, current: [{ ...entry("u1", "2026-12-01", { s: "ok" }), id: "r" }], keepNewer: false, employeeExists: () => true });
  assert.deepEqual(plan, { create: [], update: [], remove: [], skipped: 0 });
});

test("cell values are shown on one short line", () => {
  assert.equal(formatCellValue(null), "—");
  assert.equal(formatCellValue(undefined, "пусто"), "пусто");
  assert.equal(formatCellValue(4), "4");
  assert.equal(formatCellValue({ status: "healthy", temperature: 4, note: "", extra: null }), "status: healthy, temperature: 4");
  assert.equal(formatCellValue({}), "—");
  assert.equal(formatCellValue([]), "—");
  assert.equal(formatCellValue({ text: "x".repeat(200) }).length, 90);
  assert.equal(formatCellValue({ nested: { a: 1 } }), 'nested: {"a":1}');
});
