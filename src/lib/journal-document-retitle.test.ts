import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { buildDocumentAutoTitle } from "./journal-document-title";
import { replaceTitlePeriod, retitleForPeriodChange } from "./journal-document-retitle";
import { resolveJournalPeriod, type JournalPeriodOverrideMap } from "./journal-period";

const HYGIENE = "Гигиенический журнал (сотрудники)";
const MONTHLY_HYGIENE: JournalPeriodOverrideMap = { hygiene: { kind: "monthly" } };
const DECEMBER = { dateFrom: "2026-12-01", dateTo: "2026-12-31" };
const NOVEMBER = { dateFrom: "2026-11-01", dateTo: "2026-11-30" };

describe("автоназвание документа вслед за сменой периода", () => {
  it("автоназвание старого периода получает новый период", () => {
    const title = buildDocumentAutoTitle({
      templateCode: "hygiene",
      journalName: HYGIENE,
      ...DECEMBER,
      periodOverrides: MONTHLY_HYGIENE,
    });
    assert.equal(title, `${HYGIENE} — декабрь 2026`);
    assert.equal(
      retitleForPeriodChange({
        templateCode: "hygiene",
        title,
        oldPeriod: DECEMBER,
        newPeriod: NOVEMBER,
        overrides: MONTHLY_HYGIENE,
      }),
      `${HYGIENE} — ноябрь 2026`
    );
  });

  it("суффикс уникальности сохраняется", () => {
    assert.equal(
      retitleForPeriodChange({
        templateCode: "hygiene",
        title: `${HYGIENE} — декабрь 2026 (2)`,
        oldPeriod: DECEMBER,
        newPeriod: NOVEMBER,
      }),
      `${HYGIENE} — ноябрь 2026 (2)`
    );
  });

  it("полумесячный журнал: «1–15» → «16–30» и на весь месяц", () => {
    const first = { dateFrom: "2026-11-01", dateTo: "2026-11-15" };
    const second = { dateFrom: "2026-11-16", dateTo: "2026-11-30" };
    const title = buildDocumentAutoTitle({ templateCode: "cold_equipment_control", journalName: "Холодильники", ...first });
    assert.equal(title, "Холодильники — 1–15 ноября 2026");
    assert.equal(
      retitleForPeriodChange({ templateCode: "cold_equipment_control", title, oldPeriod: first, newPeriod: second }),
      "Холодильники — 16–30 ноября 2026"
    );
    assert.equal(
      retitleForPeriodChange({ templateCode: "cold_equipment_control", title, oldPeriod: first, newPeriod: NOVEMBER }),
      "Холодильники — ноябрь 2026"
    );
  });

  it("прежний формат автосоздания « · » переводится в нынешний", () => {
    const legacyLabel = resolveJournalPeriod("hygiene", new Date("2026-12-01T00:00:00.000Z")).label;
    assert.equal(legacyLabel, "Декабрь 2026, с 1 по 15");
    const december = { dateFrom: "2026-12-01", dateTo: "2026-12-15" };
    const november = { dateFrom: "2026-11-01", dateTo: "2026-11-15" };
    assert.equal(
      retitleForPeriodChange({
        templateCode: "hygiene",
        title: `${HYGIENE} · ${legacyLabel}`,
        oldPeriod: december,
        newPeriod: november,
      }),
      `${HYGIENE} — 1–15 ноября 2026`
    );
    // Самый старый — полумесяц без года.
    assert.equal(
      retitleForPeriodChange({
        templateCode: "hygiene",
        title: `${HYGIENE} · Декабрь с 1 по 15`,
        oldPeriod: december,
        newPeriod: november,
      }),
      `${HYGIENE} — 1–15 ноября 2026`
    );
  });

  it("своё название не трогаем", () => {
    for (const title of [
      "Холодильники кухни",
      `${HYGIENE} — ноябрь 2026`, // уже новый период
      `${HYGIENE} — декабрь 2026 г. для проверки`,
      "",
    ]) {
      assert.equal(
        retitleForPeriodChange({ templateCode: "hygiene", title, oldPeriod: DECEMBER, newPeriod: NOVEMBER }),
        title
      );
    }
  });

  it("тот же период и бессрочный журнал — без изменений", () => {
    const title = `${HYGIENE} — декабрь 2026`;
    assert.equal(
      retitleForPeriodChange({ templateCode: "hygiene", title, oldPeriod: DECEMBER, newPeriod: DECEMBER }),
      title
    );
    assert.equal(
      retitleForPeriodChange({
        templateCode: "disinfectant_usage",
        title: "Дез. средства",
        oldPeriod: { dateFrom: "2026-12-01", dateTo: "2099-12-31" },
        newPeriod: { dateFrom: "2026-11-01", dateTo: "2099-12-31" },
      }),
      "Дез. средства"
    );
  });

  it("годовой журнал: «2026 год» → «2027 год»", () => {
    assert.equal(
      retitleForPeriodChange({
        templateCode: "pest_control",
        title: "Дезинсекция — 2026 год",
        oldPeriod: { dateFrom: "2026-01-01", dateTo: "2026-12-31" },
        newPeriod: { dateFrom: "2027-01-01", dateTo: "2027-12-31" },
      }),
      "Дезинсекция — 2027 год"
    );
  });

  it("replaceTitlePeriod: длинная форма раньше короткой", () => {
    assert.equal(
      replaceTitlePeriod("Журнал — 1–15 ноября 2026", ["ноября 2026", "1–15 ноября 2026"], "ноябрь 2026"),
      "Журнал — ноябрь 2026"
    );
    assert.equal(replaceTitlePeriod(" — ноябрь 2026", ["ноябрь 2026"], "декабрь 2026"), " — ноябрь 2026");
  });
});
