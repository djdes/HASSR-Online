import assert from "node:assert/strict";
import test from "node:test";
import { entryDataFromFill, isEntryJournalCode } from "./journal-fill-entry";
import { journalFillHints } from "./journal-fill-hints";
import { CCP_MONITORING_FIELDS } from "./ccp-monitoring-journal";

test("мониторинг ККТ — журнал записей: QR пишет JournalEntry, а не ячейку документа", () => {
  assert.equal(isEntryJournalCode("ccp_monitoring"), true);
});

test("документные журналы по QR остаются в документе", () => {
  for (const code of ["hygiene", "health_check", "cleaning", "cold_equipment_control", "pest_control", "incoming_control", "batch_release"]) {
    assert.equal(isEntryJournalCode(code), false, code);
  }
});

test("ККТ по QR — каждое измерение новой записью («Добавить ещё»), без затирания прошлого", () => {
  assert.equal(journalFillHints("ccp_monitoring").append, true);
});

test("в запись идут колонки журнала; пустой комментарий формы не пишется", () => {
  const data = entryDataFromFill(CCP_MONITORING_FIELDS, {
    ccpName: "1",
    controlParameter: "Температура",
    criticalLimit: "100",
    actualValue: "99,8",
    withinLimit: true,
    correctiveAction: "",
    comment: "",
    __offline: "x",
  });
  assert.deepEqual(data, {
    ccpName: "1",
    controlParameter: "Температура",
    criticalLimit: "100",
    actualValue: "99,8",
    withinLimit: true,
    source: "qr",
  });
});

test("комментарий формы сохраняется, если его написали", () => {
  const data = entryDataFromFill(CCP_MONITORING_FIELDS, { ccpName: "2", withinLimit: false, correctiveAction: "Довели до нормы", comment: "Проверил дважды" });
  assert.equal(data.correctiveAction, "Довели до нормы");
  assert.equal(data.comment, "Проверил дважды");
  assert.equal(data.withinLimit, false);
});
