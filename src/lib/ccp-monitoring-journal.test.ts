import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  computeCcpWithinLimit,
  parseCcpCriticalLimit,
  withCcpWithinLimit,
} from "@/lib/ccp-monitoring-journal";

const read = (file: string) => readFileSync(join(process.cwd(), file), "utf8");

test("запись со скриншота: 39,9 при пределе «Не менее 35» — в пределах нормы", () => {
  assert.equal(computeCcpWithinLimit("39.9", "Не менее 35"), true);
  assert.equal(computeCcpWithinLimit("39,9 °C", "Не менее 35"), true);
  assert.equal(computeCcpWithinLimit("34,9", "Не менее 35"), false);
});

test("нижняя граница: «не ниже», «≥», «от», «мин.», строгие «выше»", () => {
  assert.equal(computeCcpWithinLimit("82 °C", "не ниже +75 °C"), true);
  assert.equal(computeCcpWithinLimit("71 °C", "не ниже +75 °C"), false);
  assert.equal(computeCcpWithinLimit("75", "≥ 75"), true);
  assert.equal(computeCcpWithinLimit("69", "t ≥ 70 °C в толще"), false);
  assert.equal(computeCcpWithinLimit("80", "от 75 °C"), true);
  assert.equal(computeCcpWithinLimit("70", "мин. 75"), false);
  assert.equal(computeCcpWithinLimit("75", "выше 75"), false);
  // Второе число после предела — не предел: «2 мин» не превращает его в диапазон.
  assert.equal(computeCcpWithinLimit("76", "не ниже 75 °C, 2 мин"), true);
});

test("верхняя граница: «не более», «не выше минус 18», «≤ −18», «до +6»", () => {
  assert.equal(computeCcpWithinLimit("6", "не более 6"), true);
  assert.equal(computeCcpWithinLimit("6.1", "не более 6"), false);
  assert.equal(computeCcpWithinLimit("-20", "≤ −18 °C"), true);
  assert.equal(computeCcpWithinLimit("−15 °C", "≤ −18 °C"), false);
  assert.equal(computeCcpWithinLimit("-19", "не выше минус 18"), true);
  assert.equal(computeCcpWithinLimit("5", "до +6 °C"), true);
  assert.equal(computeCcpWithinLimit("4.2", "pH не более 4,6"), true);
});

test("диапазоны: «+2…+6 °C», «2-6», «2 °C - 6 °C», «от 2 до 6», «от −18 до −22»", () => {
  assert.deepEqual(parseCcpCriticalLimit("+2…+6 °C"), { min: 2, max: 6, minStrict: false, maxStrict: false });
  assert.equal(computeCcpWithinLimit("+4 °C", "+2…+6 °C"), true);
  assert.equal(computeCcpWithinLimit("7", "+2…+6 °C"), false);
  assert.equal(computeCcpWithinLimit("6", "2-6"), true);
  assert.equal(computeCcpWithinLimit("1", "2 - 6 °С"), false);
  assert.equal(computeCcpWithinLimit("3", "2 °C - 6 °C"), true);
  assert.equal(computeCcpWithinLimit("5", "от 2 до 6"), true);
  assert.equal(computeCcpWithinLimit("-20", "от -18 до -22"), true);
  assert.equal(computeCcpWithinLimit("7", "не ниже 2 и не выше 6"), false);
});

test("без понятного предела или числа — считать нечем, решает человек", () => {
  assert.equal(parseCcpCriticalLimit("75 °C"), null);
  assert.equal(parseCcpCriticalLimit("по техкарте"), null);
  assert.equal(parseCcpCriticalLimit(undefined), null);
  assert.equal(computeCcpWithinLimit("норма", "Не менее 35"), null);
  assert.equal(computeCcpWithinLimit("", "Не менее 35"), null);
  const manual = { actualValue: "80", criticalLimit: "по техкарте", withinLimit: false };
  assert.equal(withCcpWithinLimit(manual), manual);
});

test("расчёт заменяет галочку по умолчанию и не трогает остальные поля", () => {
  const data = { ccpName: "ККТ2", actualValue: "39.9", criticalLimit: "Не менее 35", withinLimit: false };
  assert.deepEqual(withCcpWithinLimit(data), { ...data, withinLimit: true });
  const missing = { actualValue: "30", criticalLimit: "Не менее 35" };
  assert.deepEqual(withCcpWithinLimit(missing), { ...missing, withinLimit: false });
});

test("расчёт подключён к форме и ко всем путям сохранения записи ККТ", () => {
  const route = read("src/app/api/journals/route.ts");
  assert.match(route, /templateCode === CCP_MONITORING_TEMPLATE_CODE\) Object\.assign\(data, withCcpWithinLimit\(data\)\)/);
  // Тревога об отклонении проверяется после расчёта, а не по галочке.
  assert.ok(route.indexOf("withCcpWithinLimit(data)") < route.indexOf("checkDeviations(templateCode"));
  const rows = read("src/lib/tasksflow-adapters/register-rows.ts");
  assert.match(rows, /withCcpWithinLimit\(data\)/);
  const form = read("src/components/journals/dynamic-form.tsx");
  assert.match(form, /computeCcpWithinLimit\(formData\.actualValue, formData\.criticalLimit\)/);
});
