import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseOwnJournalSheet } from "@/lib/own-journals";
import { inspectorOwnCode, inspectorOwnJournalRows, localDayKey, monthKeysOfPeriod, recordInPeriod } from "@/lib/inspector-own-journals";

const TZ = "Europe/Moscow";

describe("свои журналы у проверяющего: период", () => {
  it("день записи считается по часам организации", () => {
    // 22:30 UTC 30 ноября — уже 1 декабря в Москве.
    assert.equal(localDayKey("2026-11-30T22:30:00.000Z", TZ), "2026-12-01");
    assert.equal(localDayKey("2026-11-30T20:30:00.000Z", TZ), "2026-11-30");
  });

  it("запись в периоде — её местный день внутри границ, включая обе", () => {
    assert.equal(recordInPeriod("2026-11-30T22:30:00.000Z", "2026-12-01", "2026-12-07", TZ), true);
    assert.equal(recordInPeriod("2026-12-07T20:59:00.000Z", "2026-12-01", "2026-12-07", TZ), true);
    assert.equal(recordInPeriod("2026-12-07T21:00:00.000Z", "2026-12-01", "2026-12-07", TZ), false);
    assert.equal(recordInPeriod("2026-11-30T20:00:00.000Z", "2026-12-01", "2026-12-07", TZ), false);
  });

  it("листы-месяцы периода: новые сверху, через границу года, не больше предела", () => {
    assert.deepEqual(monthKeysOfPeriod("2026-12-01", "2026-12-08"), ["2026-12"]);
    assert.deepEqual(monthKeysOfPeriod("2026-11-15", "2027-01-10"), ["2027-01", "2026-12", "2026-11"]);
    assert.equal(monthKeysOfPeriod("2024-01-01", "2026-12-08").length, 12);
    assert.equal(monthKeysOfPeriod("2024-01-01", "2026-12-08")[0], "2026-12");
    assert.deepEqual(monthKeysOfPeriod("2026-12-08", "2026-11-01"), []);
    assert.deepEqual(monthKeysOfPeriod("нет", "2026-12-01"), []);
  });
});

describe("свои журналы у проверяющего: опись", () => {
  const journals = [
    { id: "j-temp", title: "Температура холодильника", sheet: parseOwnJournalSheet({ form: "days" }) },
    { id: "j-clean", title: "Генеральная уборка", sheet: parseOwnJournalSheet({ form: "rows", buildingIds: ["a"] }) },
    { id: "j-hidden", title: "Внутренний", sheet: parseOwnJournalSheet({ form: "rows", inspector: false }) },
  ];
  const records = [
    { templateId: "j-temp", completedAt: "2026-11-29T08:00:00.000Z" },
    { templateId: "j-temp", completedAt: "2026-12-01T08:00:00.000Z" },
    { templateId: "j-temp", completedAt: "2026-12-02T08:00:00.000Z" },
    { templateId: "j-clean", completedAt: "2026-12-03T08:00:00.000Z" },
    { templateId: "j-hidden", completedAt: "2026-12-03T08:00:00.000Z" },
    // Вне периода — не считается.
    { templateId: "j-temp", completedAt: "2026-10-01T08:00:00.000Z" },
  ];
  const period = { from: "2026-11-25", to: "2026-12-08", timeZone: TZ };

  it("ссылка на всю организацию: все журналы, кроме скрытого, по названию; записи и листы за период", () => {
    assert.deepEqual(inspectorOwnJournalRows({ journals, records, pointId: null, ...period }), [
      { id: "j-clean", code: "own/j-clean", name: "Генеральная уборка", isMandatorySanpin: false, isMandatoryHaccp: false, docCount: 1, entryCount: 1 },
      { id: "j-temp", code: "own/j-temp", name: "Температура холодильника", isMandatorySanpin: false, isMandatoryHaccp: false, docCount: 2, entryCount: 3 },
    ]);
  });

  it("ссылка на точку: журналы этой точки и журналы всех точек", () => {
    const names = (pointId: string) => inspectorOwnJournalRows({ journals, records, pointId, ...period }).map((row) => row.name);
    assert.deepEqual(names("a"), ["Генеральная уборка", "Температура холодильника"]);
    assert.deepEqual(names("b"), ["Температура холодильника"]);
  });

  it("журнал без записей за период в описи остаётся — с нулями", () => {
    const rows = inspectorOwnJournalRows({ journals, records: [], pointId: null, ...period });
    assert.deepEqual(rows.map((row) => [row.name, row.docCount, row.entryCount]), [
      ["Генеральная уборка", 0, 0],
      ["Температура холодильника", 0, 0],
    ]);
  });

  it("код строки — часть адреса страницы журнала", () => {
    assert.equal(inspectorOwnCode("abc"), "own/abc");
  });
});
