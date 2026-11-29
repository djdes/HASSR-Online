import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { healthDecision } from "./health-qr";
import {
  healthDeclarationEntry,
  healthKeeperDecision,
  healthSuspensionNote,
  healthTaskAnswerEntry,
} from "./health-entry";
import { normalizeHealthEntryData } from "./hygiene-document";

/**
 * Журнал здоровья, 2026-11-26 (аудит после PR #357; «Мясная Солянка»,
 * 13.11): ответ сотрудника в задаче / боте / сетке сайта заменял запись дня
 * на `{ signed, measures }` — пропадали решение ответственного
 * («Отстранён: …», кто решил) и отметка по QR (`confirmations`), без
 * которой в режиме «только здоровье» сотрудника уже нельзя было допустить.
 */
const ALL_THREE = ["temperature", "infection", "respiratorySkin"];
const ALL_SIGNED = { temperature: true, infection: true, respiratorySkin: true };
const QR_FIELDS = { confirmations: ALL_SIGNED, source: "qr", confirmedAt: "08:05" };
const KEEPER = { editedById: "keeper-1", editedByName: "Курбанова Т. А." };
/** Утром отметился по QR «всё хорошо», ответственный отстранил. */
const SUSPENDED_MORNING = { signed: true, measures: healthSuspensionNote("Курбанова Т. А."), ...QR_FIELDS, ...KEEPER };
/** Утром отметился по QR «всё хорошо», ответственный допустил. */
const ADMITTED_MORNING = { signed: true, measures: null, ...QR_FIELDS, ...KEEPER };

test("решение ответственного в записи здоровья: ставит только вкладка «Допуск сотрудников»", () => {
  assert.equal(healthKeeperDecision(SUSPENDED_MORNING), "suspended");
  assert.equal(healthKeeperDecision(ADMITTED_MORNING), "admitted");
  // Жалоба сотрудника и допуск: запись «Не допущен…» остаётся, но допущен.
  const complaint = healthDecision(["temperature", "infection"]).health;
  assert.equal(healthKeeperDecision({ ...complaint, signed: true, ...QR_FIELDS, ...KEEPER }), "admitted");
  assert.equal(healthKeeperDecision({ ...complaint, ...QR_FIELDS, ...KEEPER }), "suspended");
  // Без ответа сотрудника отстранён.
  assert.equal(healthKeeperDecision({ signed: null, measures: healthSuspensionNote("К"), ...KEEPER }), "suspended");
  // Сотрудник сам, без ответственного — решения нет.
  assert.equal(healthKeeperDecision({ signed: true, measures: null, ...QR_FIELDS }), null);
  assert.equal(healthKeeperDecision(null), null);
});

test("решение ответственного записано явно (verification) — и при заметке сотрудника в мерах", () => {
  // Сотрудник отметил «жалоб нет» с заметкой «насморк», ответственный отстранил:
  // «Отстранён: …» в меры не встаёт — решение читается из verification.
  const suspended = { signed: true, measures: "насморк", ...QR_FIELDS, ...KEEPER, verification: { result: "suspended", byName: "К", at: "09:00" } };
  assert.equal(healthKeeperDecision(suspended), "suspended");
  assert.equal(healthKeeperDecision({ ...ADMITTED_MORNING, verification: { result: "admitted", byName: "К", at: "09:00" } }), "admitted");
  assert.deepEqual(healthTaskAnswerEntry({ previous: suspended, signed: true, measures: null }), { action: "keep", reason: "keeper-decision" });
  const changed = healthTaskAnswerEntry({ previous: suspended, signed: false, measures: "кашель" });
  assert.equal(changed.action === "write" && "verification" in changed.data, false);
  const again = healthDeclarationEntry({ decision: healthDecision(ALL_THREE), previous: suspended, at: "17:00", source: "qr" });
  assert.equal(healthKeeperDecision(again), "suspended");
});

test("вкладка «Допуск сотрудников» пишет решение в запись здоровья явно", () => {
  const source = readFileSync(new URL("./health-qr-flow.ts", import.meta.url), "utf8");
  const keeper = source.slice(source.indexOf('"health-keeper"'), source.indexOf("// ---- итог"));
  assert.match(keeper, /await upsertEntry\(pair\.healthId[\s\S]*?verification,/);
});

test("задача: «жалоб нет» после отстранения — запись не меняется", () => {
  const result = healthTaskAnswerEntry({ previous: SUSPENDED_MORNING, signed: true, measures: null });
  assert.deepEqual(result, { action: "keep", reason: "keeper-decision" });
});

test("задача: «жалоб нет» после допуска — допуск остаётся", () => {
  const result = healthTaskAnswerEntry({ previous: ADMITTED_MORNING, signed: true, measures: null });
  assert.deepEqual(result, { action: "keep", reason: "keeper-decision" });
});

test("задача: жалоба после решения — ответ сотрудника, решение снимается, отметка QR остаётся", () => {
  const result = healthTaskAnswerEntry({ previous: ADMITTED_MORNING, signed: false, measures: "кашель" });
  assert.equal(result.action, "write");
  if (result.action !== "write") return;
  assert.equal(result.data.signed, false);
  assert.equal(result.data.measures, "кашель");
  assert.deepEqual(result.data.confirmations, ALL_SIGNED);
  assert.equal(result.data.confirmedAt, "08:05");
  assert.equal(result.data.source, "qr");
  assert.equal("editedById" in result.data, false);
  assert.equal("editedByName" in result.data, false);
});

test("задача без решения ответственного: ответ сотрудника, отметка QR и прочие поля остаются", () => {
  const result = healthTaskAnswerEntry({ previous: { signed: true, measures: null, ...QR_FIELDS, note: "x" }, signed: true, measures: "ок" });
  assert.deepEqual(result, { action: "write", data: { signed: true, measures: "ок", ...QR_FIELDS, note: "x" } });
});

test("задача: опрос статуса без значений заполненную запись не трогает", () => {
  assert.deepEqual(healthTaskAnswerEntry({ previous: SUSPENDED_MORNING, signed: null, measures: null }), {
    action: "keep",
    reason: "no-answer",
  });
  assert.deepEqual(healthTaskAnswerEntry({ previous: { signed: true, measures: null }, signed: null, measures: null }), {
    action: "keep",
    reason: "no-answer",
  });
});

test("задача: первая запись дня — как раньше", () => {
  assert.deepEqual(healthTaskAnswerEntry({ previous: null, signed: true, measures: null }), {
    action: "write",
    data: { signed: true, measures: null },
  });
  // Заготовка строки — не запись.
  assert.deepEqual(healthTaskAnswerEntry({ previous: { _autoSeeded: true }, signed: false, measures: "насморк" }), {
    action: "write",
    data: { signed: false, measures: "насморк" },
  });
  assert.deepEqual(healthTaskAnswerEntry({ previous: { _autoSeeded: true }, signed: null, measures: null }), {
    action: "write",
    data: { signed: null, measures: null },
  });
});

test("QR: та же подпись после отстранения — решение ответственного остаётся", () => {
  const data = healthDeclarationEntry({ decision: healthDecision(ALL_THREE), previous: SUSPENDED_MORNING, at: "17:00", source: "qr" });
  assert.equal(data.measures, healthSuspensionNote("Курбанова Т. А."));
  assert.equal(data.editedById, "keeper-1");
  assert.equal(data.confirmedAt, "17:00");
  assert.equal(healthKeeperDecision(data), "suspended");
});

test("QR: подпись изменилась — новая отметка, решение снимается", () => {
  const decision = healthDecision(["infection", "respiratorySkin"]);
  const data = healthDeclarationEntry({ decision, previous: ADMITTED_MORNING, at: "17:00", source: "qr" });
  assert.deepEqual(data, { ...decision.health, confirmations: decision.confirmations, source: "qr", confirmedAt: "17:00" });
  assert.equal(healthKeeperDecision(data), null);
});

test("QR: первая отметка и отметка без решения ответственного — та же запись, что раньше", () => {
  const decision = healthDecision(ALL_THREE);
  const fresh = { ...decision.health, confirmations: decision.confirmations, source: "qr", confirmedAt: "08:05" };
  assert.deepEqual(healthDeclarationEntry({ decision, previous: null, at: "08:05", source: "qr" }), fresh);
  assert.deepEqual(
    healthDeclarationEntry({ decision, previous: { signed: true, measures: null, ...QR_FIELDS }, at: "08:05", source: "qr" }),
    fresh
  );
});

test("сетка сайта получает и возвращает поля QR и ответственного", () => {
  const normalized = normalizeHealthEntryData({ ...SUSPENDED_MORNING, junk: "<x>" }) as Record<string, unknown>;
  assert.equal(normalized.signed, true);
  assert.equal(normalized.measures, healthSuspensionNote("Курбанова Т. А."));
  assert.deepEqual(normalized.confirmations, ALL_SIGNED);
  assert.equal(normalized.confirmedAt, "08:05");
  assert.equal(normalized.source, "qr");
  assert.equal(normalized.editedById, "keeper-1");
  assert.equal(normalized.editedByName, "Курбанова Т. А.");
  assert.equal("junk" in normalized, false);
  assert.deepEqual(normalizeHealthEntryData({ signed: false, measures: "м" }), { signed: false, measures: "м" });
});

test("сетка сайта отправляет запись вместе с полями QR, а не только signed/measures", () => {
  const source = readFileSync(new URL("../components/journals/health-document-client.tsx", import.meta.url), "utf8");
  const persist = source.slice(source.indexOf("async function persistEntry("), source.indexOf("function openCellMenu("));
  assert.match(persist, /\.\.\.nextData/);
  const menu = source.slice(source.indexOf("function buildCellMenuItems("), source.indexOf("async function handleDeleteSelected("));
  assert.equal((menu.match(/\.\.\.current,/g) ?? []).length, 2, "«подписал» и «не подписал» сохраняют поля записи");
  const measures = source.slice(source.indexOf("async function editMeasures("), source.indexOf("function buildCellMenuItems("));
  assert.match(measures, /\.\.\.current,/);
});

test("задача TasksFlow / бот / QR журнала здоровья пишут ответ через healthTaskAnswerEntry", () => {
  const source = readFileSync(new URL("./tasksflow-adapters/health-check.ts", import.meta.url), "utf8");
  assert.match(source, /healthTaskAnswerEntry\(/);
  assert.doesNotMatch(source, /const data: HealthEntryData = \{/);
});

test("QR «Гигиена и здоровье» пишет запись здоровья через healthDeclarationEntry, отстранение — healthSuspensionNote", () => {
  const source = readFileSync(new URL("./health-qr-flow.ts", import.meta.url), "utf8");
  const submit = source.slice(source.indexOf('"health-submit"'), source.indexOf("// ---- форма"));
  assert.match(submit, /healthDeclarationEntry\(/);
  assert.doesNotMatch(submit, /\{ \.\.\.decision\.health, \.\.\.common \}/);
  assert.match(source, /healthSuspensionNote\(ctx\.employee\.name\)/);
});
