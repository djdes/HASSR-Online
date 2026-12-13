import assert from "node:assert/strict";
import test from "node:test";
import ExcelJS from "exceljs";

import {
  cleanPersonName,
  downloadGoogleSheet,
  googleSheetsExportUrl,
  monthFromSheetTitle,
  monthFromText,
  parseTimesheetGrid,
  parseTimesheetWorkbook,
} from "@/lib/timesheet-import";

/*
 * Загрузка табеля (2026-12-13): лист на месяц как в табеле клиента —
 * «ноябрь 2026г (01.11 - 30.11)» в E1, шапка в 3-й строке, часы в днях.
 */

function dayHeader(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index + 1);
}

async function buildWorkbook(): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const november = workbook.addWorksheet("11.26 (ОФ)");
  november.getCell("E1").value = "ноябрь 2026г (01.11 - 30.11)";
  november.mergeCells("E1:J1");
  november.addRow([]);
  november.addRow(["№", "ФИО", "подразделение", "должность", ...dayHeader(31)]);
  november.addRow([null, "Администрация"]);
  const kurum = ["", "", "", "", ...dayHeader(31).map(() => null)] as unknown[];
  kurum[0] = 1;
  kurum[1] = "Багышова Рамзия070857";
  kurum[2] = "КУРУМ";
  kurum[3] = "Повар";
  kurum[4] = 11; // 1-е
  kurum[5] = { formula: "5+6", result: 11.5 }; // 2-е: формула
  kurum[6] = 0; // 3-е: ноль — не работал
  kurum[7] = "В"; // 4-е: выходной
  kurum[8] = "8,5"; // 5-е: часы строкой
  kurum[34] = 12; // 31-е ноября не бывает
  november.addRow(kurum);
  november.addRow([2, "Румянцева Светлана  070839", "—", "Официант", null, null, null, null, null, 10]);
  november.addRow([3, "Иванов Иван", "БЛИННАЯ (Асыр)", "Бармен", { richText: [{ text: "Я" }] }]);
  november.addRow([null, "Итого:", null, null, 22]);
  november.addRow([null, "ВСЕГО:", null, null, 33]);

  const other = workbook.addWorksheet("Сводка");
  other.addRow(["что-то другое"]);

  const december = workbook.addWorksheet("12.26");
  december.addRow(["№", "ФИО", "подразделение", "должность", 1, 2]);
  december.addRow([1, "Петров Пётр", "НЕБО", "Повар", 8, 8]);

  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

test("книга табеля: листы-месяцы, строки людей, часы по дням, разделы пропущены", async () => {
  const parsed = await parseTimesheetWorkbook(await buildWorkbook());
  assert.equal(parsed.months.length, 2);

  const november = parsed.months[0];
  assert.equal(november.sheetName, "11.26 (ОФ)");
  assert.deepEqual([november.year, november.month, november.monthSource], [2026, 11, "header"]);
  assert.deepEqual(
    november.rows.map((row) => row.name),
    ["Багышова Рамзия", "Румянцева Светлана", "Иванов Иван"],
  );
  const [bagyshova, rumyantseva, ivanov] = november.rows;
  assert.equal(bagyshova.rawName, "Багышова Рамзия070857");
  assert.equal(bagyshova.subdivision, "КУРУМ");
  assert.equal(bagyshova.position, "Повар");
  assert.deepEqual(bagyshova.days, { "1": 11, "2": 11.5, "5": 8.5 });
  assert.equal(rumyantseva.subdivision, null, "«—» — без подразделения");
  assert.deepEqual(rumyantseva.days, { "6": 10 });
  assert.equal(ivanov.subdivision, "БЛИННАЯ (Асыр)");
  assert.deepEqual(ivanov.days, { "1": null }, "«Я» — день отмечен без часов");

  const december = parsed.months[1];
  assert.deepEqual([december.year, december.month, december.monthSource], [2026, 12, "title"]);
  assert.deepEqual(december.rows[0].days, { "1": 8, "2": 8 });

  assert.deepEqual(
    parsed.warnings.map((warning) => [warning.code, warning.sheet, warning.count ?? null]),
    [
      ["daysBeyondMonth", "11.26 (ОФ)", 1],
      ["sheetSkipped", "Сводка", null],
    ],
  );
});

test("лист без месяца в шапке и в названии — предупреждение, месяц выберут в окне", () => {
  const { month, warnings } = parseTimesheetGrid("Лист1", [
    ["ФИО", "Должность", 1, 2],
    ["Сидоров Сидор", "Повар", 8, null],
  ]);
  assert.equal(month?.year, null);
  assert.equal(month?.month, null);
  assert.deepEqual(month?.rows.map((row) => [row.name, row.position, row.days]), [["Сидоров Сидор", "Повар", { "1": 8 }]]);
  assert.deepEqual(warnings.map((warning) => warning.code), ["monthNotDetected"]);
});

test("месяц из текста шапки и из названия листа", () => {
  assert.deepEqual(monthFromText("ноябрь 2026г (01.11 - 30.11)"), { month: 11, year: 2026 });
  assert.deepEqual(monthFromText("Табель за Май 2027 года"), { month: 5, year: 2027 });
  assert.equal(monthFromText("ноябрь"), null);
  assert.deepEqual(monthFromSheetTitle("11.26 (ОФ)"), { month: 11, year: 2026 });
  assert.deepEqual(monthFromSheetTitle("01.2027"), { month: 1, year: 2027 });
  assert.equal(monthFromSheetTitle("13.26"), null);
  assert.equal(monthFromSheetTitle("Сводка"), null);
});

test("ФИО без цифр и лишних пробелов", () => {
  assert.equal(cleanPersonName("Багышова Рамзия070857"), "Багышова Рамзия");
  assert.equal(cleanPersonName("  Румянцева   Светлана  070839 "), "Румянцева Светлана");
  assert.equal(cleanPersonName("070839"), "");
});

test("ссылка Google Таблицы → выгрузка xlsx; чужие адреса не принимаются", () => {
  assert.equal(
    googleSheetsExportUrl("https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp_q-rs/edit#gid=0"),
    "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp_q-rs/export?format=xlsx",
  );
  assert.equal(
    googleSheetsExportUrl("https://docs.google.com/spreadsheets/u/0/d/1AbCdEfGhIjKlMnOp_q-rs/htmlview"),
    "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp_q-rs/export?format=xlsx",
  );
  assert.equal(googleSheetsExportUrl("http://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp/edit"), null);
  assert.equal(googleSheetsExportUrl("https://evil.example/spreadsheets/d/1AbCdEfGhIjKlMnOp/edit"), null);
  assert.equal(googleSheetsExportUrl("https://docs.google.com.evil.example/spreadsheets/d/1AbCdEfGhIjKlMnOp/"), null);
  assert.equal(googleSheetsExportUrl("не ссылка"), null);
});

test("скачивание Google Таблицы: файл, закрытая таблица, предел размера", async () => {
  const xlsx = await buildWorkbook();
  const ok = await downloadGoogleSheet(
    "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp/edit",
    (async (url: string) => {
      assert.equal(url, "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp/export?format=xlsx");
      return new Response(new Blob([xlsx as Uint8Array<ArrayBuffer>]), { status: 200 });
    }) as typeof fetch,
  );
  assert.equal(ok.ok, true);

  const login = await downloadGoogleSheet(
    "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp/edit",
    (async () => new Response("<html>Войдите</html>", { status: 200, headers: { "content-type": "text/html" } })) as typeof fetch,
  );
  assert.deepEqual(login, { ok: false, code: "notPublic" });

  const huge = await downloadGoogleSheet(
    "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp/edit",
    (async () => new Response("PK", { status: 200, headers: { "content-length": String(50 * 1024 * 1024) } })) as typeof fetch,
  );
  assert.deepEqual(huge, { ok: false, code: "tooLarge" });

  const bad = await downloadGoogleSheet("https://example.com/x", (async () => {
    throw new Error("не должен ходить");
  }) as typeof fetch);
  assert.deepEqual(bad, { ok: false, code: "badUrl" });
});
