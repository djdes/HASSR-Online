import assert from "node:assert/strict";
import { test } from "node:test";

import ExcelJS from "exceljs";

import { COMPANY_PHONES_LINE } from "@/lib/company-contacts";

import { INFO_REQUEST_SECTIONS, infoRequestFileName, renderInfoRequestXlsx } from "./info-request-xlsx";

async function cellsOf(buffer: Buffer): Promise<{ texts: string[]; images: number; sheet: ExcelJS.Worksheet }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  const sheet = wb.worksheets[0];
  const texts: string[] = [];
  sheet.eachRow((row) => row.eachCell((cell) => texts.push(String(cell.value ?? ""))));
  return { texts, images: sheet.getImages().length, sheet };
}

test("запрос информации: шапка как у КП (знак, продавец, ИНН, телефон сайта), организация клиента, все разделы таблицы владельца", async () => {
  const buffer = await renderInfoRequestXlsx({ companyName: "МАУ «КП «Доброе кафе»»", seller: { name: "ООО «БФС»", inn: "5018215599" } });
  const { texts, images, sheet } = await cellsOf(buffer);
  assert.equal(images, 2, "знак СЕТАП и линия маршрута");
  assert.ok(texts.includes("ООО «БФС»"));
  assert.ok(texts.some((text) => text.includes("ИНН 5018215599") && text.includes(COMPANY_PHONES_LINE)), "телефон по умолчанию — как на сайте");
  assert.ok(texts.includes("МАУ «КП «Доброе кафе»»"));
  assert.ok(texts.includes("Наименование объекта") && texts.includes("Режим работы объекта"));
  INFO_REQUEST_SECTIONS.forEach((section, index) => {
    assert.ok(texts.includes(`${index + 1}. ${section.title}`), section.title);
    for (const field of section.fields) assert.ok(texts.includes(field.label), `${section.title}: ${field.label}`);
  });
  for (const meal of ["Завтрак", "Второй завтрак", "Обед", "Полдник", "Ужин", "Второй ужин"]) assert.ok(texts.includes(meal), meal);
  assert.equal(sheet.pageSetup.fitToWidth, 1);
  assert.equal(sheet.pageSetup.paperSize, 9, "A4");
});

test("запрос информации: телефон из окна КП и имя файла без запрещённых знаков", async () => {
  const buffer = await renderInfoRequestXlsx({ companyName: "Кафе", seller: { name: "СЕТАП", inn: null }, phone: "+7 (900) 111-22-33" });
  const { texts } = await cellsOf(buffer);
  assert.ok(texts.some((text) => text.includes("тел. +7 (900) 111-22-33") && !text.includes("ИНН")));
  assert.equal(infoRequestFileName('ООО "Ромашка/Юг"'), "Запрос информации СЕТАП — ООО Ромашка Юг.xlsx");
});
