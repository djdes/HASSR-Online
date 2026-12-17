import assert from "node:assert/strict";
import test from "node:test";

import { createPpeIssuanceRow } from "@/lib/ppe-issuance-document";
import { buildPastedPpeIssuanceRows, parsePpeIssuanceClipboardRow } from "@/lib/ppe-issuance-row-paste";

const issue = createPpeIssuanceRow({
  id: "row-1",
  issueDate: "2026-12-09",
  maskCount: 5,
  gloveCount: 3,
  recipientUserId: "user-1",
  recipientTitle: "Повар",
  recipientName: "Иванов И. И.",
  issuerUserId: "user-2",
  issuerTitle: "Шеф-повар",
  issuerName: "Петров П. П.",
});
const fallbackIssuer = { issuerUserId: "user-9", issuerTitle: "Управляющий", issuerName: "Сидорова С. С." };

test("из буфера: числа из строк, мусор — нули", () => {
  const parsed = parsePpeIssuanceClipboardRow({ ...JSON.parse(JSON.stringify(issue)), maskCount: "4", capCount: "много" });
  assert.ok(parsed);
  assert.equal(parsed.maskCount, 4);
  assert.equal(parsed.capCount, 0);
  assert.equal(parsed.recipientName, "Иванов И. И.");
  assert.equal(parsePpeIssuanceClipboardRow(7), null);
});

test("вставка: та же выдача тем же людям, дата — из окна, строка новая", () => {
  const [row] = buildPastedPpeIssuanceRows({
    source: [issue],
    indexes: [0],
    date: "2026-12-16",
    employeeIds: new Set(["user-1", "user-2"]),
    fallbackIssuer,
  });
  assert.notEqual(row.id, issue.id);
  assert.equal(row.issueDate, "2026-12-16");
  assert.equal(row.maskCount, 5);
  assert.equal(row.gloveCount, 3);
  assert.equal(row.recipientUserId, "user-1");
  assert.equal(row.issuerUserId, "user-2");
  assert.equal(row.issuerName, "Петров П. П.");
});

test("выдавшего уже нет — выдающий по умолчанию; убранные в окне строки не вставляются", () => {
  const rows = buildPastedPpeIssuanceRows({
    source: [issue, issue],
    indexes: [1, 9],
    date: "2026-12-16",
    employeeIds: new Set(["user-1", "user-9"]),
    fallbackIssuer,
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].issuerUserId, "user-9");
  assert.equal(rows[0].issuerTitle, "Управляющий");
  assert.equal(rows[0].issuerName, "Сидорова С. С.");
});
