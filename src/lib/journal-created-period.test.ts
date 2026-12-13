import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { alignCreatedPeriodWithOrgSettings } from "./journal-created-period";
import { buildDocumentAutoTitle, getDocumentTitlePeriod } from "./journal-document-title";
import { resolveJournalPeriodKind, type JournalPeriodOverrideMap } from "./journal-period";

const MONTHLY_HYGIENE: JournalPeriodOverrideMap = { hygiene: { kind: "monthly" } };
const HYGIENE = "Гигиенический журнал (сотрудники)";

describe("периоды организации в типе периода и названии", () => {
  it("тип периода берётся из настройки организации", () => {
    assert.equal(resolveJournalPeriodKind("hygiene"), "half-monthly");
    assert.equal(resolveJournalPeriodKind("hygiene", MONTHLY_HYGIENE), "monthly");
    assert.equal(resolveJournalPeriodKind("pest_control", { pest_control: { kind: "monthly" } }), "monthly");
    assert.equal(resolveJournalPeriodKind("hygiene", { hygiene: { kind: "days", days: 10 } }), "days");
    assert.equal(resolveJournalPeriodKind("hygiene", { hygiene: { kind: "days", days: 31 } }), "monthly");
    // Настройка другого журнала не влияет.
    assert.equal(resolveJournalPeriodKind("hygiene", { cleaning: { kind: "monthly" } }), "half-monthly");
  });

  it("гигиена помесячно — «декабрь 2026», а не «1–15 декабря 2026»", () => {
    assert.equal(
      buildDocumentAutoTitle({
        templateCode: "hygiene",
        journalName: HYGIENE,
        dateFrom: "2026-12-01",
        dateTo: "2026-12-31",
        periodOverrides: MONTHLY_HYGIENE,
      }),
      `${HYGIENE} — декабрь 2026`
    );
  });

  it("годовой журнал, который ведут помесячно, — месяц, а не «2026 год»", () => {
    const overrides: JournalPeriodOverrideMap = { pest_control: { kind: "monthly" } };
    assert.deepEqual(
      getDocumentTitlePeriod("pest_control", { dateFrom: "2026-12-01", dateTo: "2026-12-31" }, overrides),
      { dateFrom: "2026-12-01", dateTo: "2026-12-31" }
    );
    assert.deepEqual(
      getDocumentTitlePeriod("pest_control", { dateFrom: "2026-12-01", dateTo: "2026-12-31" }),
      { dateFrom: "2026-01-01", dateTo: "2026-12-31" }
    );
  });

  it("окна по N дней — как пришло", () => {
    assert.deepEqual(
      getDocumentTitlePeriod("hygiene", { dateFrom: "2026-12-11", dateTo: "2026-12-20" }, {
        hygiene: { kind: "days", days: 10 },
      }),
      { dateFrom: "2026-12-11", dateTo: "2026-12-20" }
    );
  });
});

describe("alignCreatedPeriodWithOrgSettings", () => {
  const base = {
    templateCode: "hygiene",
    dateFrom: "2026-12-01",
    dateTo: "2026-12-15",
    title: `${HYGIENE} — 1–15 декабря 2026`,
    overrides: MONTHLY_HYGIENE,
    todayKey: "2026-12-13",
  };

  it("стандартный полумесяц → месяц организации, название вместе с ним", () => {
    assert.deepEqual(alignCreatedPeriodWithOrgSettings(base), {
      dateFrom: "2026-12-01",
      dateTo: "2026-12-31",
      title: `${HYGIENE} — декабрь 2026`,
    });
  });

  it("вторая половина месяца → тот же месяц, суффикс « (2)» сохраняется", () => {
    assert.deepEqual(
      alignCreatedPeriodWithOrgSettings({
        ...base,
        dateFrom: "2026-12-16",
        dateTo: "2026-12-31",
        title: `${HYGIENE} — 16–31 декабря 2026 (2)`,
      }),
      { dateFrom: "2026-12-01", dateTo: "2026-12-31", title: `${HYGIENE} — декабрь 2026 (2)` }
    );
  });

  it("годовой по стандарту, помесячно у организации → текущий месяц", () => {
    assert.deepEqual(
      alignCreatedPeriodWithOrgSettings({
        templateCode: "pest_control",
        dateFrom: "2026-01-01",
        dateTo: "2026-12-31",
        title: "Журнал дезинсекции — 2026 год",
        overrides: { pest_control: { kind: "monthly" } },
        todayKey: "2026-12-13",
      }),
      { dateFrom: "2026-12-01", dateTo: "2026-12-31", title: "Журнал дезинсекции — декабрь 2026" }
    );
  });

  it("бессрочный по стандарту, окна по 4 дня у организации", () => {
    const result = alignCreatedPeriodWithOrgSettings({
      templateCode: "disinfectant_usage",
      dateFrom: "2026-12-13",
      dateTo: "2099-12-31",
      title: "Журнал учета дез. средств",
      overrides: { disinfectant_usage: { kind: "days", days: 4 } },
      todayKey: "2026-12-13",
    });
    assert.deepEqual(result, {
      dateFrom: "2026-12-13",
      dateTo: "2026-12-16",
      title: "Журнал учета дез. средств",
    });
  });

  it("своё название человека не трогаем, период — да", () => {
    assert.deepEqual(alignCreatedPeriodWithOrgSettings({ ...base, title: "Кухня" }), {
      dateFrom: "2026-12-01",
      dateTo: "2026-12-31",
      title: "Кухня",
    });
  });

  it("период, выбранный руками, и уже верный период — без изменений", () => {
    const manual = { ...base, dateFrom: "2026-12-03", dateTo: "2026-12-09" };
    assert.deepEqual(alignCreatedPeriodWithOrgSettings(manual), {
      dateFrom: manual.dateFrom,
      dateTo: manual.dateTo,
      title: manual.title,
    });
    const already = { ...base, dateTo: "2026-12-31", title: `${HYGIENE} — декабрь 2026` };
    assert.deepEqual(alignCreatedPeriodWithOrgSettings(already), {
      dateFrom: already.dateFrom,
      dateTo: already.dateTo,
      title: already.title,
    });
  });

  it("без настройки для журнала — без изменений", () => {
    assert.deepEqual(alignCreatedPeriodWithOrgSettings({ ...base, overrides: {} }), {
      dateFrom: base.dateFrom,
      dateTo: base.dateTo,
      title: base.title,
    });
  });
});
