import assert from "node:assert/strict";
import test from "node:test";

import { findHygieneAdmissionViolation } from "./hygiene-admission-guard";

const noEntries = { journalDocumentEntry: { findMany: async () => [] } } as never;
const date = new Date("2026-11-28T00:00:00.000Z");
const admitted = {
  status: "healthy",
  confirmations: { temperature: true, infection: true, respiratorySkin: true },
  verification: { result: "admitted", byUserId: "boss", byName: "Иванова", byTitle: null, at: "08:00", method: "session" },
};

test("допуск без ответа сотрудника в базе — отказ", async () => {
  const error = await findHygieneAdmissionViolation(noEntries, {
    templateCode: "hygiene",
    documentId: "d",
    config: { hygieneFormVersion: 2 },
    items: [{ employeeId: "e", date, data: admitted }],
  });
  assert.ok(error);
});

test("правка прошлых дней: ответ сотрудника в той же записи — допуск принимается", async () => {
  const error = await findHygieneAdmissionViolation(noEntries, {
    templateCode: "hygiene",
    documentId: "d",
    config: { hygieneFormVersion: 2 },
    items: [{ employeeId: "e", date, data: admitted }],
    manualPastDay: () => true,
  });
  assert.equal(error, null);
});

test("правка прошлых дней без ответа сотрудника — по-прежнему отказ", async () => {
  const error = await findHygieneAdmissionViolation(noEntries, {
    templateCode: "hygiene",
    documentId: "d",
    config: { hygieneFormVersion: 2 },
    items: [{ employeeId: "e", date, data: { ...admitted, confirmations: undefined } }],
    manualPastDay: () => true,
  });
  assert.ok(error);
});
