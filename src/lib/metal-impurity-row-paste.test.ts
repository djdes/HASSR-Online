import assert from "node:assert/strict";
import test from "node:test";

import { createMetalImpurityRow } from "@/lib/metal-impurity-document";
import {
  buildPastedMetalImpurityRows,
  parseMetalImpurityClipboardRow,
  toMetalImpurityClipboardRow,
} from "@/lib/metal-impurity-row-paste";

const sourceConfig = {
  materials: [{ id: "mat-1", name: "Мука пшеничная" }, { id: "mat-2", name: "Сахар" }],
  suppliers: [{ id: "sup-1", name: "ООО Мельник" }],
};
const flour = createMetalImpurityRow({
  id: "metal-1",
  date: "2026-11-30",
  materialId: "mat-1",
  supplierId: "sup-1",
  consumedQuantityKg: "50",
  impurityQuantityG: "0,02",
  impurityCharacteristic: "Металлическая стружка",
  responsibleRole: "Технолог",
  responsibleEmployeeId: "user-1",
  responsibleName: "Иванова А. А.",
});
const sugarNoSupplier = createMetalImpurityRow({ id: "metal-2", materialId: "mat-2", supplierId: "gone", consumedQuantityKg: "10" });

const targetConfig = {
  materials: [{ id: "mat-1", name: "сахар" }],
  suppliers: [],
  responsiblePosition: "Управляющий",
  responsibleEmployeeId: "user-9",
  responsibleEmployee: "Петров П. П.",
};

test("копия несёт названия сырья и поставщика, а не только id своего документа", () => {
  const copied = toMetalImpurityClipboardRow(flour, sourceConfig);
  assert.equal(copied.materialName, "Мука пшеничная");
  assert.equal(copied.supplierName, "ООО Мельник");
  assert.equal(toMetalImpurityClipboardRow(sugarNoSupplier, sourceConfig).supplierName, "");
  assert.deepEqual(parseMetalImpurityClipboardRow(JSON.parse(JSON.stringify(copied))), copied);
  assert.equal(parseMetalImpurityClipboardRow({ materialName: "x" }), null);
  assert.equal(parseMetalImpurityClipboardRow("garbage"), null);
});

test("вставка в другой документ: сырьё находится по названию, новое — добавляется в справочник", () => {
  const source = [toMetalImpurityClipboardRow(flour, sourceConfig), toMetalImpurityClipboardRow(sugarNoSupplier, sourceConfig)];
  const result = buildPastedMetalImpurityRows({
    source,
    edits: [
      { index: 0, consumedQuantityKg: " 48 ", impurityQuantityG: "0,01" },
      { index: 1, consumedQuantityKg: "12", impurityQuantityG: "" },
    ],
    date: "2026-12-17",
    config: targetConfig,
    employeeIds: new Set(["user-1", "user-9"]),
  });
  assert.equal(result.rows.length, 2);
  const [first, second] = result.rows;
  assert.notEqual(first.id, flour.id);
  assert.equal(first.date, "2026-12-17");
  assert.equal(first.consumedQuantityKg, "48");
  assert.equal(first.impurityQuantityG, "0,01");
  assert.equal(first.impurityCharacteristic, "Металлическая стружка");
  assert.equal(first.responsibleEmployeeId, "user-1");
  // «Мука пшеничная» в целевом справочнике нет — добавлена; «Сахар» найден без учёта регистра.
  const flourOption = result.materials.find((item) => item.name === "Мука пшеничная");
  assert.ok(flourOption);
  assert.equal(first.materialId, flourOption.id);
  assert.equal(second.materialId, "mat-1");
  assert.equal(result.suppliers.length, 1);
  assert.equal(first.supplierId, result.suppliers[0].id);
  // Поставщика у второй строки не было — id из чужого документа не переносится.
  assert.equal(second.supplierId, "");
  // Исходный справочник документа не мутирован.
  assert.equal(targetConfig.materials.length, 1);
});

test("одно новое сырьё на две строки — одна запись справочника; чужой ответственный — на ответственного документа", () => {
  const copied = toMetalImpurityClipboardRow(flour, sourceConfig);
  const result = buildPastedMetalImpurityRows({
    source: [copied, copied],
    edits: [
      { index: 0, consumedQuantityKg: "1", impurityQuantityG: "" },
      { index: 1, consumedQuantityKg: "2", impurityQuantityG: "" },
      { index: 5, consumedQuantityKg: "3", impurityQuantityG: "" },
    ],
    date: "2026-12-17",
    config: targetConfig,
    employeeIds: new Set(["user-9"]),
  });
  assert.equal(result.rows.length, 2);
  assert.equal(result.materials.filter((item) => item.name === "Мука пшеничная").length, 1);
  assert.equal(result.rows[0].materialId, result.rows[1].materialId);
  assert.equal(result.rows[0].responsibleEmployeeId, "user-9");
  assert.equal(result.rows[0].responsibleName, "Петров П. П.");
  assert.equal(result.rows[0].responsibleRole, "Управляющий");
});
