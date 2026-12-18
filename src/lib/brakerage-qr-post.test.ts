import assert from "node:assert/strict";
import test from "node:test";
import { parseBrakerageListPost } from "@/lib/brakerage-qr-post";

const rows = [
  { documentId: "d1", rowId: "r1", name: "Суп", time: "12:40", grade: "Отлично", portionWeight: "250", rejectionTime: "12:45" },
  { documentId: "d1", rowId: "r2", name: "Каша", time: "12:50", grade: "Отлично", portionWeight: "200", rejectionTime: "12:55" },
];
const options = { isFinished: true, gradeValues: ["Отлично", "Хорошо", "Неудовлетворительно"] };
const evaluator = { editor: false, evaluator: true, viewer: false };
const form = (values: Record<string, string>) => (name: string) => values[name];

test("a dish correction goes only with the selected signature and never edits another row", () => {
  const role = { ...evaluator, canRenameDish: true };
  const values = { "name:r1": "  Сырники  ", "grade:r1": "Отлично", "rej:r1": "1248", "name:r2": "Нет оценки", "w:r1": "900" };
  const result = parseBrakerageListPost(form(values), rows, role, options);
  assert.equal(result.editsByDoc.size, 0);
  assert.deepEqual(result.signsByDoc.get("d1"), [
    { rowId: "r1", productName: "Сырники", originalProductName: "Суп", grade: "Отлично", rejectionTime: "1248", note: "" },
  ]);
  assert.ok(parseBrakerageListPost(form({ ...values, "original:r1": "Другое" }), rows, role, options).error);
  assert.ok(parseBrakerageListPost(form({ ...values, "name:r1": "  " }), rows, role, options).error);
  const perishable = parseBrakerageListPost(form(values), rows, role, { ...options, isFinished: false });
  assert.equal(perishable.signsByDoc.get("d1")?.[0].productName, undefined);
});

test("preparer edits dish, production HHMM, weight and grade without signing", () => {
  const result = parseBrakerageListPost(form({ "name:r1": "Суп куриный", "time:r1": "1235", "w:r1": "300", "grade:r1": "Хорошо", "note:r1": "Мало соли" }), rows, { editor: true, evaluator: false, viewer: false }, options);
  assert.deepEqual(result.editsByDoc.get("d1"), [{ rowId: "r1", name: "Суп куриный", time: "12:35", portionWeight: "300", grade: "Хорошо", note: "Мало соли" }]);
  assert.equal(result.signsByDoc.size, 0);
});

test("commission signs selected grades with own comments and corrected four-digit time", () => {
  const result = parseBrakerageListPost(form({ "name:r1": "Взлом", "w:r1": "999", "grade:r1": "Хорошо", "note:r1": " Мало соли ", "rej:r1": "1300", "grade:r2": "Неудовлетворительно", "note:r2": "Подгорело", "adm:r2": "yes" }), rows, evaluator, options);
  assert.equal(result.error, undefined);
  assert.equal(result.editsByDoc.size, 0);
  assert.deepEqual(result.signsByDoc.get("d1"), [
    { rowId: "r1", grade: "Хорошо", note: "Мало соли", rejectionTime: "1300" },
    { rowId: "r2", grade: "Неудовлетворительно", note: "Подгорело" },
  ]);
});

test("no chosen grade never signs, including forged legacy admission", () => {
  const result = parseBrakerageListPost(form({ "adm:r1": "yes" }), rows, evaluator, options);
  assert.equal(result.signsByDoc.size, 0);
});

test("non-excellent grade requires a fresh nonblank comment and cancels the entire batch", () => {
  for (const comment of ["", "  "]) {
    const result = parseBrakerageListPost(form({ "grade:r1": "Отлично", "grade:r2": "Хорошо", "note:r2": comment }), rows, evaluator, options);
    assert.match(result.error!, /комментарий/);
    assert.equal(result.signsByDoc.size, 0);
    assert.equal(result.editsByDoc.size, 0);
  }
});

test("excellent needs no comment, arbitrary grades and invalid times fail explicitly", () => {
  assert.equal(parseBrakerageListPost(form({ "grade:r1": "Отлично" }), rows, evaluator, options).signsByDoc.size, 1);
  assert.match(parseBrakerageListPost(form({ "grade:r1": "<script>" }), rows, evaluator, options).error!, /оценку/);
  for (const time of ["13:00", "130", "2500", "2360", "1e30", "1.30"]) {
    const result = parseBrakerageListPost(form({ "grade:r1": "Отлично", "rej:r1": time }), rows, evaluator, options);
    assert.match(result.error!, /четырьмя цифрами/);
    assert.equal(result.signsByDoc.size, 0);
  }
});

test("viewer cannot modify or sign even with forged form fields", () => {
  const result = parseBrakerageListPost(form({ "grade:r1": "Хорошо", "note:r1": "...", "name:r1": "Другое" }), rows, { editor: false, evaluator: false, viewer: true }, options);
  assert.equal(result.editsByDoc.size, 0);
  assert.equal(result.signsByDoc.size, 0);
});

/**
 * Скоропорт (комиссия с 2026-10): оценки — коды формы; комментарий нужен
 * только к позиции, не допущенной к реализации.
 */
test("perishable commission signs compliant without a comment, a rejection needs one", () => {
  const perishableRows = [
    { documentId: "p1", rowId: "s1", name: "Сметана", time: "09:10", grade: "compliant", portionWeight: "", rejectionTime: "", note: "Партия 12" },
  ];
  const perishable = { isFinished: false, gradeValues: ["compliant", "good_quality", "non_compliant", "poor_quality"] };
  const ok = parseBrakerageListPost(form({ "grade:s1": "compliant" }), perishableRows, evaluator, perishable);
  assert.equal(ok.error, undefined);
  assert.deepEqual(ok.signsByDoc.get("p1"), [{ rowId: "s1", grade: "compliant", note: "" }]);
  const rejected = parseBrakerageListPost(form({ "grade:s1": "non_compliant" }), perishableRows, evaluator, perishable);
  assert.match(rejected.error!, /позиции «Сметана»/);
  assert.equal(rejected.signsByDoc.size, 0);
  assert.equal(parseBrakerageListPost(form({ "grade:s1": "poor_quality", "note:s1": "Вздутая упаковка" }), perishableRows, evaluator, perishable).signsByDoc.size, 1);
});
