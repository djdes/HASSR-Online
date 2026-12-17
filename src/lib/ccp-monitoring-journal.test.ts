import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { isFormInDeviation } from "@/lib/journal-deviation-rules";
import { getJournalSpec } from "@/lib/journal-specs";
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

// ------------------------------------------- пересчёт сохранённых записей

test("пересчёт старых записей: только где посчитанное расходится с сохранённым", async () => {
  const { planCcpWithinLimitFixes } = await import("@/lib/ccp-monitoring-journal");
  const entry = (id: string, data: unknown) => ({ id, organizationId: "org", data });
  const fixes = planCcpWithinLimitFixes([
    // Запись со скриншота: 39,9 при «Не менее 35» стояла «Нет».
    entry("screenshot", { ccpName: "ККТ2", actualValue: "39.9", criticalLimit: "Не менее 35", withinLimit: false }),
    // Отметки не было вовсе — ставится посчитанная.
    entry("missing", { actualValue: "1", criticalLimit: "+2…+6 °C" }),
    // Ошибочное «Да» при выходе за предел тоже исправляется.
    entry("false-yes", { actualValue: "71 °C", criticalLimit: "не ниже +75 °C", withinLimit: true }),
    // Совпадает — не трогаем.
    entry("ok", { actualValue: "82", criticalLimit: "не ниже 75", withinLimit: true }),
    // Посчитать нельзя — отметка человека остаётся.
    entry("manual", { actualValue: "80", criticalLimit: "по техкарте", withinLimit: false }),
    entry("no-number", { actualValue: "норма", criticalLimit: "не ниже 75", withinLimit: false }),
    entry("bonus", { _bonus: true, notes: "" }),
    entry("broken", null),
  ]);
  assert.deepEqual(fixes, [
    { id: "screenshot", organizationId: "org", from: false, to: true },
    { id: "missing", organizationId: "org", from: null, to: false },
    { id: "false-yes", organizationId: "org", from: true, to: false },
  ]);
});

test("пересчёт на выкладке: после проверки новой сборки, сначала подсчёт, разовый ключ и журнал действий", () => {
  const deploy = read("scripts/deploy/run.sh");
  const legacyGate = deploy.indexOf('if [ "${RUN_LEGACY_DATA_SEEDS:-0}" = "1" ]');
  const checked = deploy.indexOf("bash scripts/post-deploy-check.sh");
  const complete = deploy.indexOf('echo "=== Deploy complete ==="');
  const dryRun = deploy.indexOf("npx tsx prisma/seed-ccp-within-limit-2026-12.ts --dry-run");
  const realRun = deploy.indexOf("npx tsx prisma/seed-ccp-within-limit-2026-12.ts 2>&1");
  assert.ok(checked > 0 && dryRun > checked && dryRun < complete, "подсчёт — после проверки новой сборки");
  assert.ok(realRun > dryRun && realRun < complete, "запись — сразу за подсчётом");
  assert.ok(legacyGate < checked, "не внутри блока legacy-досевов");
  assert.equal(deploy.split("seed-ccp-within-limit-2026-12.ts").length - 1, 2, "ровно два запуска: подсчёт и запись");
  const seed = read("prisma/seed-ccp-within-limit-2026-12.ts");
  assert.match(seed, /once:ccp-within-limit:v1/);
  assert.match(seed, /journals\.ccp_within_limit_recalculated/);
  assert.match(seed, /planCcpWithinLimitFixes\(entries\)/);
  // Меняется только отметка: остальные поля записи переносятся как были.
  assert.match(seed, /\{ \.\.\.dataById\.get\(fix\.id\), withinLimit: fix\.to \}/);
});

// ------------------------------- обязательное корректирующее действие

test("вне предела без корректирующего действия — запись не принимается", async () => {
  const { ccpCorrectiveActionMissing } = await import("@/lib/ccp-monitoring-journal");
  // «Нет» по расчёту, даже если галочка осталась «Да».
  assert.equal(ccpCorrectiveActionMissing({ actualValue: "71", criticalLimit: "не ниже 75", withinLimit: true }), true);
  assert.equal(ccpCorrectiveActionMissing({ actualValue: "71", criticalLimit: "не ниже 75", correctiveAction: "   " }), true);
  assert.equal(
    ccpCorrectiveActionMissing({ actualValue: "71", criticalLimit: "не ниже 75", correctiveAction: "Дожарка, повторный замер 81 °C" }),
    false
  );
  // Предел не разобран — решает отметка человека.
  assert.equal(ccpCorrectiveActionMissing({ actualValue: "80", criticalLimit: "по техкарте", withinLimit: false }), true);
  assert.equal(ccpCorrectiveActionMissing({ actualValue: "80", criticalLimit: "по техкарте", withinLimit: true }), false);
  assert.equal(ccpCorrectiveActionMissing({ actualValue: "80", criticalLimit: "по техкарте" }), false);
  // В пределах — действие не нужно, даже если галочка «Нет».
  assert.equal(ccpCorrectiveActionMissing({ actualValue: "39.9", criticalLimit: "Не менее 35", withinLimit: false }), false);
});

test("обязательность действует в форме, в POST /api/journals, в задачах и по QR", () => {
  const route = read("src/app/api/journals/route.ts");
  const missing = route.indexOf("ccpCorrectiveActionMissing(data)");
  assert.ok(missing > route.indexOf("withCcpWithinLimit(data)"), "после расчёта отметки");
  assert.ok(missing < route.indexOf("claimIdempotency("), "до брони идемпотентности — отказ ничего не создаёт");
  assert.ok(missing < route.indexOf("db.journalEntry.create("), "до записи");
  const taskFill = read("src/app/api/task-fill/[taskId]/route.ts");
  assert.ok(taskFill.indexOf("ccpCorrectiveActionMissing(sanitized)") < taskFill.indexOf("adapter.applyRemoteCompletion("));
  assert.match(taskFill, /errorCode: "ccpCorrectiveActionRequired"/);
  assert.match(read("src/lib/task-fill-messages.ts"), /"ccpCorrectiveActionRequired"/);
  const qr = read("src/lib/journal-fill-submit.ts");
  assert.ok(qr.indexOf("ccpCorrectiveActionMissing(values)") < qr.indexOf("adapter.applyRemoteCompletion("));
  // Форма: поле обязательно при отклонении и помечено звёздочкой.
  assert.deepEqual(getJournalSpec("ccp_monitoring").conditionalRequiredOnDeviation, ["correctiveAction"]);
  assert.equal(isFormInDeviation("ccp_monitoring", { withinLimit: false }), true);
  assert.match(read("src/components/journals/dynamic-form.tsx"), /inDeviation && conditionallyRequiredKeys\.has\(field\.key\)/);
});
