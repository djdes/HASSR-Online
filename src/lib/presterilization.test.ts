import test from "node:test";
import assert from "node:assert/strict";
import { getRegisterJournal } from "./register-journals";
import { isRegisterDocumentTemplate, normalizeRegisterDocumentConfig, parseRegisterFields } from "./register-document";
import { firstActivationCodes } from "./new-journals-default-off";
import { defaultDisabledCodesFor } from "./sphere-journal-rules";
import { getNormsForTemplate } from "./sanpin-norms";

const code = "presterilization";

test("PSO keeps a failed quality check and a repeat cleaning as distinct rows", () => {
  const journal = getRegisterJournal(code);
  assert.ok(journal && isRegisterDocumentTemplate(code));
  const fields = parseRegisterFields(journal.fields);
  assert.deepEqual(fields.filter(f => f.required).map(f => f.key),
    ["date", "time", "instruments", "method", "control", "result", "responsible"]);
  const batch = { date: "2026-12-18", instruments: "Ножницы — 2 шт.", method: "Ручная очистка",
    control: "Осмотр, 2 шт.", responsible: "Мастер" };
  const rows = [
    { id: "first", values: { ...batch, time: "12:00", result: "Не пройден", action: "Повторная очистка" } },
    { id: "repeat", values: { ...batch, time: "12:30", result: "Пройден", action: "" } },
  ];
  assert.deepEqual(normalizeRegisterDocumentConfig({ rows }, fields).rows, rows);
});

test("PSO is enabled for new salons and respects existing choices on reseed", () => {
  assert.ok(!defaultDisabledCodesFor("beauty").includes(code));
  assert.deepEqual(firstActivationCodes([code], []), [code]);
  assert.deepEqual(firstActivationCodes([code], [{ code, isActive: true }]), []);
});

test("both instrument logs reference clause 99(21) without adding it to food cleaning", () => {
  for (const journal of [code, "instrument_sterilization"]) {
    const [norm] = getNormsForTemplate(journal);
    assert.equal(norm.section, "п. 99, подп. 21");
    assert.match(norm.document, /^СП 2\.1\.4284-26/);
    assert.match(norm.description, /бумажном или электронном виде/);
  }
  assert.ok(!getNormsForTemplate("cleaning").some(n => n.id === "instrument_processing"));
});
