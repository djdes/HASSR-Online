/**
 * Загрузка ВСД в журнал приёмки (спека mercury-journal-load-2026-12-04):
 * накладные из ВСД, правило «можно загрузить», строка нужного журнала и
 * обратный путь «строка → данные гашения».
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createAcceptanceRow } from "@/lib/acceptance-document";
import {
  attachVsdToRow,
  groupIntoWaybills,
  isLoadableIntoDocument,
  journalRowFromVsd,
  loaderVsdFromRecord,
  rowToConsignmentCheck,
  vetDocumentFromRecord,
  vsdFormFill,
  waybillNumber,
  type LoadItemCheck,
  type LoaderVsd,
  type VetDocumentRecord,
} from "@/lib/mercury/journal-load";

const RECORD: VetDocumentRecord = {
  id: "vsd-1",
  uuid: "1a2b3c4d-0000-4000-a000-000000000001",
  number: "2600000001",
  docType: "TRANSPORT",
  remoteStatus: "CONFIRMED",
  localStatus: "new",
  issueDate: new Date("2026-09-08T00:00:00Z"),
  deliveryDate: new Date("2026-09-08T00:00:00Z"),
  processingDueAt: new Date("2026-09-09T15:00:00Z"),
  consignorName: "ИП Смирнов А. В.",
  consignorInn: "504712345678",
  manufacturerName: "ООО «Молочный комбинат «Ополье»",
  productName: "Творог 9 %",
  productType: "Молоко и молочные продукты",
  volume: 24,
  unit: "кг",
  batchNumber: "007",
  productionDate: new Date("2026-09-06T00:00:00Z"),
  expiryDate: new Date("2026-09-15T00:00:00Z"),
  transportInfo: "Автотранспорт А101ВС777",
  accompanyingDocs: "ТТН №260908-1",
  raw: {},
};

const VSD = vetDocumentFromRecord(RECORD, "ent-0001");

const OK_CHECK: LoadItemCheck = {
  decision: "accept",
  transportOk: true,
  documentsOk: true,
  packagingOk: true,
  organolepticOk: true,
  deliveryHour: "09",
  deliveryMinute: "30",
};

function loaderVsd(overrides: Partial<LoaderVsd>): LoaderVsd {
  return { ...loaderVsdFromRecord(RECORD), ...overrides };
}

describe("waybillNumber", () => {
  it("берёт номер ТТН из текста документов ВСД", () => {
    assert.equal(waybillNumber("ТТН №260908-1"), "260908-1");
    assert.equal(waybillNumber("ТТН № 260908-1 от 08.09.2026"), "260908-1");
    assert.equal(waybillNumber("ТН № 55"), "55");
  });

  it("понимает разобранный ответ Ветис «тип номер дата»", () => {
    assert.equal(waybillNumber("1 260908-1 2026-09-08; 6 77 2026-09-08"), "260908-1");
    assert.equal(waybillNumber("ТТН 260908-1 2026-09-08"), "260908-1");
  });

  it("подпись, повторённая в номере, и «№» перед номером не мешают", () => {
    // Тип «ТТН» + номер, в который поставщик сам вписал «ТТН №…» (так и делает мок Меркурия).
    assert.equal(waybillNumber("ТТН ТТН №261204-1"), "261204-1");
    assert.equal(waybillNumber("1 №123 2026-09-08"), "123");
    assert.equal(waybillNumber("накладная ТН-5"), "ТН-5");
  });

  it("код типа и дата без номера — номера нет, а не дата вместо него", () => {
    assert.equal(waybillNumber("1 2026-09-08"), null);
  });

  it("без документов — без номера", () => {
    assert.equal(waybillNumber(null), null);
    assert.equal(waybillNumber("  "), null);
  });
});

describe("groupIntoWaybills", () => {
  const now = new Date("2026-09-09T12:00:00Z");

  it("ВСД одной ТТН от одного поставщика — одна накладная", () => {
    const waybills = groupIntoWaybills(
      [
        loaderVsd({ id: "a", productName: "Творог 9 %" }),
        loaderVsd({ id: "b", productName: "Сметана 20 %" }),
        loaderVsd({ id: "c", accompanyingDocs: "ТТН №260908-2" }),
      ],
      now,
    );
    assert.equal(waybills.length, 2);
    const first = waybills.find((waybill) => waybill.waybillNumber === "260908-1");
    assert.deepEqual(first?.items.map((item) => item.id), ["a", "b"]);
    assert.equal(first?.consignorName, "ИП Смирнов А. В.");
    assert.equal(first?.deliveryDate, "2026-09-08");
  });

  it("свежие поставки сверху; просроченное гашение отмечено", () => {
    const waybills = groupIntoWaybills(
      [
        loaderVsd({ id: "old", deliveryDate: "2026-09-07", accompanyingDocs: "ТТН №1", processingDueAt: "2026-09-08T15:00:00.000Z" }),
        loaderVsd({ id: "new", deliveryDate: "2026-09-09", accompanyingDocs: "ТТН №2", processingDueAt: "2026-09-10T15:00:00.000Z" }),
      ],
      now,
    );
    assert.deepEqual(waybills.map((waybill) => waybill.items[0].id), ["new", "old"]);
    assert.equal(waybills[0].overdue, false);
    assert.equal(waybills[1].overdue, true);
  });

  it("ВСД без документов и даты не теряется", () => {
    const waybills = groupIntoWaybills(
      [loaderVsd({ id: "bare", accompanyingDocs: null, deliveryDate: null, issueDate: null })],
      now,
    );
    assert.equal(waybills.length, 1);
    assert.equal(waybills[0].waybillNumber, null);
    assert.equal(waybills[0].deliveryDate, null);
  });
});

describe("isLoadableIntoDocument", () => {
  const doc = { id: "doc-1", rowIds: new Set(["row-1"]) };

  it("новый ВСД без строки — можно", () => {
    assert.equal(isLoadableIntoDocument({ localStatus: "new", journalDocumentId: null, journalRowId: null }, doc), true);
    assert.equal(isLoadableIntoDocument({ localStatus: "process_failed", journalDocumentId: null, journalRowId: null }, doc), true);
  });

  it("строка ВСД есть в журнале — нельзя (это и есть защита от дубля)", () => {
    assert.equal(isLoadableIntoDocument({ localStatus: "acknowledged", journalDocumentId: "doc-1", journalRowId: "row-1" }, doc), false);
    assert.equal(isLoadableIntoDocument({ localStatus: "acknowledged", journalDocumentId: "doc-2", journalRowId: "row-9" }, doc), false);
  });

  it("строку из этого документа удалили — ВСД снова можно внести", () => {
    assert.equal(isLoadableIntoDocument({ localStatus: "acknowledged", journalDocumentId: "doc-1", journalRowId: "row-gone" }, doc), true);
  });

  it("гасится, погашен или чужой — нельзя", () => {
    for (const localStatus of ["processing", "processed", "irrelevant"]) {
      assert.equal(isLoadableIntoDocument({ localStatus, journalDocumentId: null, journalRowId: null }, doc), false, localStatus);
    }
  });
});

describe("journalRowFromVsd", () => {
  it("журнал сырья: колонки сырья, документы и партия — в примечании", () => {
    const row = journalRowFromVsd({
      templateCode: "incoming_raw_materials_control",
      vsd: VSD,
      check: { ...OK_CHECK, transportOk: false, decision: "reject", reason: "Нарушен температурный режим" },
      responsibleTitle: "Кладовщик",
      responsibleUserId: "user-1",
    });
    assert.equal(row.productName, "Творог 9 %");
    assert.equal(row.manufacturer, "ООО «Молочный комбинат «Ополье»");
    assert.equal(row.supplier, "ИП Смирнов А. В.");
    assert.equal(row.transportCondition, "unsatisfactory");
    assert.equal(row.packagingCompliance, "compliant");
    assert.equal(row.organolepticResult, "satisfactory");
    assert.equal(row.expiryDate, "2026-09-15");
    assert.equal(row.deliveryDate, "2026-09-08");
    assert.equal(row.deliveryHour, "09");
    assert.equal(row.deliveryMinute, "30");
    assert.match(row.note, /ВСД № 2600000001/);
    assert.match(row.note, /24 кг, партия 007/);
    assert.match(row.note, /Нарушен температурный режим/);
    assert.equal(row.acceptanceDecision, "reject");
    assert.equal(row.mercuryVsdUuid, VSD.uuid);
    assert.equal(row.responsibleUserId, "user-1");
  });

  it("журнал продукции: 11 колонок, причина — в корректирующих действиях", () => {
    const row = journalRowFromVsd({
      templateCode: "incoming_control",
      vsd: VSD,
      check: { ...OK_CHECK, documentsOk: false, decision: "reject", reason: "Нет сертификата", productTemperature: "+4", deliveryDate: "2026-09-09" },
      responsibleTitle: "",
      responsibleUserId: "user-2",
      responsibleName: "Иванова А.",
    });
    assert.equal(row.accompanyingDocs, "ВСД № 2600000001 (Меркурий); ТТН №260908-1");
    assert.equal(row.batchInfo, "24 кг, партия 007, изгот. 06.09.2026");
    assert.equal(row.documentCompliance, "Не соответствует");
    assert.equal(row.correctiveActions, "Нет сертификата");
    assert.equal(row.note, "Нет сертификата");
    assert.equal(row.productTemperature, "+4");
    assert.equal(row.deliveryDate, "2026-09-09", "дата приёмки из проверки, а не из ВСД");
    assert.equal(row.responsibleName, "Иванова А.");
  });

  it("всё в порядке — «принять», без причины", () => {
    const row = journalRowFromVsd({ templateCode: "incoming_control", vsd: VSD, check: OK_CHECK, responsibleTitle: "", responsibleUserId: "u" });
    assert.equal(row.acceptanceDecision, "accept");
    assert.equal(row.documentCompliance, "Соответствует");
    assert.equal(row.correctiveActions, "");
  });
});

describe("rowToConsignmentCheck", () => {
  it("принятая строка — ACCEPT без причины", () => {
    const row = journalRowFromVsd({ templateCode: "incoming_control", vsd: VSD, check: { ...OK_CHECK, productTemperature: "+3" }, responsibleTitle: "", responsibleUserId: "u" });
    assert.deepEqual(rowToConsignmentCheck(row, VSD), {
      decision: "ACCEPT",
      transportConditionOk: true,
      packagingOk: true,
      documentsOk: true,
      productTemperature: "+3",
      discrepancyReason: null,
    });
  });

  it("отказ — REJECT с причиной из корректирующих действий или примечания", () => {
    const row = journalRowFromVsd({
      templateCode: "incoming_control",
      vsd: VSD,
      check: { ...OK_CHECK, packagingOk: false, documentsOk: false, decision: "reject", reason: "Вздутие упаковки" },
      responsibleTitle: "",
      responsibleUserId: "u",
    });
    const check = rowToConsignmentCheck(row, VSD);
    assert.equal(check.decision, "REJECT");
    assert.equal(check.packagingOk, false);
    assert.equal(check.documentsOk, false);
    assert.equal(check.discrepancyReason, "Вздутие упаковки");
    assert.equal(rowToConsignmentCheck({ ...row, correctiveActions: "", note: "Брак" }, VSD).discrepancyReason, "Брак");
  });

  it("строка сырья без явного решения: неудовлетворительная органолептика — REJECT", () => {
    const row = createAcceptanceRow({ productName: "Мука", organolepticResult: "unsatisfactory", note: "Запах" });
    const check = rowToConsignmentCheck(row, VSD);
    assert.equal(check.decision, "REJECT");
    assert.equal(check.discrepancyReason, "Запах");
  });

  it("отказ в журнале сырья без своих слов: документы и партия из Меркурия в примечании — не причина", () => {
    const row = journalRowFromVsd({
      templateCode: "incoming_raw_materials_control",
      vsd: VSD,
      check: { ...OK_CHECK, organolepticOk: false, decision: "reject", reason: " " },
      responsibleTitle: "",
      responsibleUserId: "u",
    });
    assert.match(row.note, /ТТН №260908-1/);
    const check = rowToConsignmentCheck(row, VSD);
    assert.equal(check.decision, "REJECT");
    assert.equal(check.discrepancyReason, null);
  });

  it("строка сырья из окна строки: причина — примечание без документов и партии из Меркурия", () => {
    const fill = vsdFormFill(loaderVsdFromRecord(RECORD));
    const filled = `${fill.accompanyingDocs}; ${fill.batchInfo}`;
    const row = (note: string) => createAcceptanceRow({ productName: "Творог 9 %", organolepticResult: "unsatisfactory", note });
    assert.equal(rowToConsignmentCheck(row(`${filled}; Кислый запах`), VSD).discrepancyReason, "Кислый запах");
    assert.equal(rowToConsignmentCheck(row(filled), VSD).discrepancyReason, null);
    // Окно строки сырья шлёт и пустые «корректирующие действия» — причина та же.
    assert.equal(rowToConsignmentCheck({ ...row(filled), correctiveActions: "" }, VSD).discrepancyReason, null);
  });
});

describe("заполнение формы строки из ВСД", () => {
  it("vsdFormFill подставляет то, что знает Меркурий", () => {
    const fill = vsdFormFill(loaderVsdFromRecord(RECORD));
    assert.equal(fill.vetDocumentId, "vsd-1");
    assert.equal(fill.number, "2600000001");
    assert.equal(fill.deliveryDate, "2026-09-08");
    assert.equal(fill.productName, "Творог 9 %");
    assert.equal(fill.manufacturer, "ООО «Молочный комбинат «Ополье»");
    assert.equal(fill.supplier, "ИП Смирнов А. В.");
    assert.equal(fill.expiryDate, "2026-09-15");
    assert.equal(fill.batchInfo, "24 кг, партия 007, изгот. 06.09.2026");
    assert.equal(fill.accompanyingDocs, "ВСД № 2600000001 (Меркурий); ТТН №260908-1");
  });

  it("attachVsdToRow оставляет правки человека и привязывает ВСД заново", () => {
    const edited = createAcceptanceRow({ id: "client-row", productName: "Творог 5 %", batchId: "batch-x", batchCode: "B-1" });
    const row = attachVsdToRow(edited, VSD);
    assert.equal(row.productName, "Творог 5 %");
    assert.equal(row.mercuryVsdUuid, VSD.uuid);
    assert.equal(row.mercuryVsdNumber, "2600000001");
    assert.equal(row.batchId, undefined, "партию заводит сервер");
    assert.notEqual(row.id, "client-row", "id строки выдаёт сервер");
  });
});
