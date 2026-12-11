import ExcelJS from "exceljs";

import { brandAsset } from "@/lib/brand-docs/pdf-kit";
import { COMPANY_PHONES_LINE, COMPANY_SITE, COMPANY_TAGLINE } from "@/lib/company-contacts";

import { SETUP_SALES_EMAIL } from "./sheets-setup";

/**
 * «Запрос информации» для настройки электронных журналов (2026-12-11, владелец
 * прислал таблицу «ЭЛЕКТРОННЫЕ ЖУРНАЛЫ СЕТАП (ЗАПРОС ИНФОРМАЦИИ)» и попросил
 * то же «в нашем стиле, с логотипом, как в КП»): Excel, который клиент
 * заполняет и присылает обратно — сотрудники, помещения, оборудование,
 * бракеражная комиссия, рационы, дезсредства, УФ-установки, генеральные уборки.
 *
 * Шапка — как бланк КП: знак СЕТАП слева, продавец, ИНН и телефон справа, линия
 * маршрута; разделы — синими полосами, поля — светлыми ячейками с рамкой.
 * Сетка — 12 колонок (B–M) плюс узкая A для номера строки: у каждого раздела
 * свои ширины полей (`span`), сумма — 12.
 */

export type InfoRequestInput = {
  /** Клиент — «Организация» в шапке таблицы. */
  companyName: string;
  /** Продавец как в шапке КП: краткое наименование и ИНН из реквизитов ROOT. */
  seller: { name: string; inn: string | null };
  /** Телефон КП; нет — телефоны компании, как на сайте. */
  phone?: string | null;
};

type Field = { label: string; span: number };
type Section = { title: string; fields: Field[]; rows: number; prefill?: string[] };

const GRID = 12;

/** Разделы — как в таблице владельца, в том же порядке. */
export const INFO_REQUEST_SECTIONS: readonly Section[] = [
  {
    title: "Список сотрудников по должностям",
    fields: [
      { label: "ФИО", span: 5 },
      { label: "Должность", span: 4 },
      { label: "График работы", span: 3 },
    ],
    rows: 12,
  },
  {
    title: "Производственные помещения и их назначение (температурный и влажностный режим)",
    fields: [
      { label: "Наименование", span: 4 },
      { label: "Назначение", span: 5 },
      { label: "Температурный режим (при необходимости)", span: 3 },
    ],
    rows: 5,
  },
  {
    title: "Складские помещения и их назначение (температурный и влажностный режим)",
    fields: [
      { label: "Наименование", span: 4 },
      { label: "Назначение", span: 5 },
      { label: "Температурный режим (при необходимости)", span: 3 },
    ],
    rows: 5,
  },
  {
    title: "Холодильное, морозильное и другое оборудование и его назначение",
    fields: [
      { label: "Наименование", span: 4 },
      { label: "Назначение", span: 5 },
      { label: "Температурный режим (при необходимости)", span: 3 },
    ],
    rows: 10,
  },
  {
    title: "Состав бракеражной комиссии (для журнала бракеража готовой продукции)",
    fields: [
      { label: "ФИО", span: 7 },
      { label: "Должность", span: 5 },
    ],
    rows: 3,
  },
  {
    title: "Состав сторонней комиссии (для журнала бракеража готовой продукции)",
    fields: [
      { label: "ФИО", span: 7 },
      { label: "Должность", span: 5 },
    ],
    rows: 3,
  },
  {
    title: "Время отпуска рационов",
    fields: [
      { label: "Приём пищи", span: 4 },
      { label: "Время отпуска", span: 3 },
      { label: "Комментарии", span: 5 },
    ],
    rows: 6,
    prefill: ["Завтрак", "Второй завтрак", "Обед", "Полдник", "Ужин", "Второй ужин"],
  },
  {
    title: "Используемые дезинфицирующие средства",
    fields: [
      { label: "Наименование", span: 4 },
      { label: "Для чего используется, концентрация, комментарии", span: 8 },
    ],
    rows: 5,
  },
  {
    title: "УФ бактерицидные установки",
    fields: [
      { label: "Модель", span: 3 },
      { label: "Номинальный ресурс", span: 2 },
      { label: "Текущий ресурс", span: 2 },
      { label: "Место установки", span: 3 },
      { label: "Способ включения", span: 2 },
    ],
    rows: 10,
  },
  {
    title: "График и регулярность генеральных уборок",
    fields: [
      { label: "Место (цех, склад)", span: 4 },
      { label: "Периодичность", span: 3 },
      { label: "Дезинфицирующие средства", span: 3 },
      { label: "Ответственный", span: 2 },
    ],
    rows: 10,
  },
];

// Цвета бланка КП (`pdf-kit` C): индиго, чернила, серый, светлый фон, рамка.
const INDIGO = "FF5566F6";
const INK = "FF0B1024";
const INK2 = "FF3C4053";
const MUTED = "FF6F7282";
const TINT = "FFF5F6FF";
const TINT2 = "FFEEF1FF";
const LINE = "FFDCDFED";
const FONT = "Arial";

const thin = { style: "thin" as const, color: { argb: LINE } };
const BOX: Partial<ExcelJS.Borders> = { top: thin, left: thin, bottom: thin, right: thin };

/** «Запрос информации — Кафе «Ромашка».xlsx». */
export function infoRequestFileName(companyName: string): string {
  const name = companyName.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return `Запрос информации СЕТАП — ${name || "клиент"}.xlsx`;
}

/** Колонка сетки по номеру (0 — A): B…M — поля. */
function col(index: number): string {
  return String.fromCharCode(65 + index);
}

function merge(ws: ExcelJS.Worksheet, row: number, from: number, to: number): ExcelJS.Cell {
  if (to > from) ws.mergeCells(`${col(from)}${row}:${col(to)}${row}`);
  return ws.getCell(`${col(from)}${row}`);
}

/**
 * Раздел не рвётся между листами: разрыв страницы перед разделом, который не
 * помещается в остаток листа. Высота листа A4 в пунктах строк при «вписать по
 * ширине» (~0,89) — с запасом на разницу Excel и LibreOffice.
 */
const PAGE_POINTS = 960;

function breakBetweenSections(ws: ExcelJS.Worksheet, blocks: ReadonlyArray<{ from: number; to: number }>): void {
  const height = (from: number, to: number) => {
    let sum = 0;
    for (let r = from; r <= to; r += 1) sum += ws.getRow(r).height || 15;
    return sum;
  };
  let used = height(1, blocks[0] ? blocks[0].from - 1 : 1);
  let prevEnd = blocks[0] ? blocks[0].from - 1 : 1;
  for (const block of blocks) {
    const gap = height(prevEnd + 1, block.from - 1);
    const size = height(block.from, block.to);
    if (used + gap + size > PAGE_POINTS && used > 0) {
      ws.getRow(block.from - 1).addPageBreak();
      used = size;
    } else {
      used += gap + size;
    }
    prevEnd = block.to;
  }
}

export async function renderInfoRequestXlsx(input: InfoRequestInput): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "СЕТАП";
  wb.title = "Запрос информации — электронные журналы СЕТАП";
  const ws = wb.addWorksheet("Запрос информации", {
    views: [{ showGridLines: false }],
    pageSetup: {
      paperSize: 9,
      orientation: "portrait",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.4, right: 0.4, top: 0.45, bottom: 0.55, header: 0.2, footer: 0.25 },
    },
    headerFooter: { oddFooter: `&L&8&K6F7282СЕТАП — ${COMPANY_TAGLINE}&R&8&K6F7282стр. &P из &N` },
  });
  ws.columns = [{ width: 4.5 }, ...Array.from({ length: GRID }, () => ({ width: 8.4 }))];
  const last = GRID; // M
  const phone = input.phone?.trim() || COMPANY_PHONES_LINE;

  // ── Шапка: знак и слоган слева, продавец справа, линия маршрута.
  ws.getRow(1).height = 22;
  ws.getRow(2).height = 16;
  ws.getRow(3).height = 14;
  const mark = brandAsset("wordmark-polnoch.png");
  if (mark) {
    const id = wb.addImage({ base64: mark.toString("base64"), extension: "png" });
    ws.addImage(id, { tl: { col: 0.15, row: 0.25 }, ext: { width: 150, height: 29 }, editAs: "absolute" });
  }
  const tagline = merge(ws, 3, 0, 4);
  tagline.value = COMPANY_TAGLINE;
  tagline.font = { name: FONT, size: 8.5, color: { argb: INK2 } };
  const seller = merge(ws, 1, 7, last);
  seller.value = input.seller.name;
  seller.font = { name: FONT, size: 11, bold: true, color: { argb: INK } };
  seller.alignment = { horizontal: "right", vertical: "middle" };
  const sellerLine = merge(ws, 2, 4, last);
  sellerLine.value = [input.seller.inn ? `ИНН ${input.seller.inn}` : null, `тел. ${phone}`, COMPANY_SITE].filter(Boolean).join("  ·  ");
  sellerLine.font = { name: FONT, size: 8.5, color: { argb: MUTED } };
  sellerLine.alignment = { horizontal: "right", vertical: "middle" };
  ws.getRow(4).height = 10;
  const route = brandAsset("route-header.png");
  if (route) {
    const id = wb.addImage({ base64: route.toString("base64"), extension: "png" });
    ws.addImage(id, { tl: { col: 0.15, row: 3.35 }, ext: { width: 735, height: 12 }, editAs: "absolute" });
  }

  // ── Заголовок и пояснение.
  let row = 6;
  ws.getRow(row).height = 26;
  const title = merge(ws, row, 0, last);
  title.value = "Электронные журналы СЕТАП — запрос информации";
  title.font = { name: FONT, size: 16, bold: true, color: { argb: INK } };
  title.alignment = { vertical: "middle" };
  row += 1;
  ws.getRow(row).height = 42;
  const lead = merge(ws, row, 0, last);
  lead.value =
    "Заполните, пожалуйста, таблицы ниже — по этим данным мы настроим электронные журналы под ваши объекты. Если чего-то нет, оставьте строку пустой; строк не хватает — добавьте. Готовый файл пришлите ответом на письмо.";
  lead.font = { name: FONT, size: 10, color: { argb: INK2 } };
  lead.alignment = { wrapText: true, vertical: "top" };

  // ── Организация, объект, режим работы.
  row += 1;
  const info: Array<[string, string]> = [
    ["Организация", input.companyName],
    ["Наименование объекта", ""],
    ["Режим работы объекта", ""],
  ];
  for (const [label, value] of info) {
    row += 1;
    ws.getRow(row).height = 22;
    const head = merge(ws, row, 0, 3);
    head.value = label;
    head.font = { name: FONT, size: 10, bold: true, color: { argb: INK } };
    head.alignment = { vertical: "middle" };
    const cell = merge(ws, row, 4, last);
    cell.value = value;
    cell.font = { name: FONT, size: 10, color: { argb: INK } };
    cell.alignment = { vertical: "middle", wrapText: true };
    for (let c = 4; c <= last; c += 1) {
      const target = ws.getCell(`${col(c)}${row}`);
      target.border = BOX;
      target.fill = { type: "pattern", pattern: "solid", fgColor: { argb: value ? TINT2 : "FFFFFFFF" } };
    }
  }

  // ── Разделы: синяя полоса с номером, шапка полей, пустые строки.
  const blocks: Array<{ from: number; to: number }> = [];
  INFO_REQUEST_SECTIONS.forEach((section, index) => {
    row += 2;
    const from = row;
    ws.getRow(row).height = 22;
    const band = merge(ws, row, 0, last);
    band.value = `${index + 1}. ${section.title}`;
    band.font = { name: FONT, size: 10.5, bold: true, color: { argb: "FFFFFFFF" } };
    band.alignment = { vertical: "middle", indent: 1, wrapText: true };
    band.fill = { type: "pattern", pattern: "solid", fgColor: { argb: INDIGO } };

    row += 1;
    const head = ws.getRow(row);
    head.height = section.fields.some((field) => field.label.length > 2.6 * field.span * 2) ? 30 : 20;
    const num = ws.getCell(`A${row}`);
    num.value = "№";
    let start = 1;
    for (const field of section.fields) {
      const cell = merge(ws, row, start, start + field.span - 1);
      cell.value = field.label;
      start += field.span;
    }
    for (let c = 0; c <= last; c += 1) {
      const cell = ws.getCell(`${col(c)}${row}`);
      cell.font = { name: FONT, size: 9, bold: true, color: { argb: INK2 } };
      cell.alignment = { vertical: "middle", horizontal: c === 0 ? "center" : "left", wrapText: true, indent: c === 0 ? 0 : 1 };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: TINT2 } };
      cell.border = BOX;
    }

    for (let r = 0; r < section.rows; r += 1) {
      row += 1;
      ws.getRow(row).height = 20;
      const n = ws.getCell(`A${row}`);
      n.value = r + 1;
      let from = 1;
      for (const [fieldIndex, field] of section.fields.entries()) {
        const cell = merge(ws, row, from, from + field.span - 1);
        if (fieldIndex === 0 && section.prefill?.[r]) cell.value = section.prefill[r];
        from += field.span;
      }
      for (let c = 0; c <= last; c += 1) {
        const cell = ws.getCell(`${col(c)}${row}`);
        cell.font = c === 0 ? { name: FONT, size: 8.5, color: { argb: MUTED } } : { name: FONT, size: 10, color: { argb: INK } };
        cell.alignment = { vertical: "middle", horizontal: c === 0 ? "center" : "left", wrapText: true, indent: c === 0 ? 0 : 1 };
        cell.border = BOX;
        if (c === 0) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: TINT } };
      }
    }
    blocks.push({ from, to: row });
  });

  // ── Подвал: куда вернуть и контакты.
  row += 2;
  ws.getRow(row).height = 30;
  const foot = merge(ws, row, 0, last);
  foot.value = `Вопросы по заполнению — ${phone} · ${SETUP_SALES_EMAIL} · ${COMPANY_SITE}. Спасибо!`;
  foot.font = { name: FONT, size: 9.5, color: { argb: MUTED } };
  foot.alignment = { vertical: "middle", wrapText: true };

  ws.pageSetup.printArea = `A1:${col(last)}${row}`;
  breakBetweenSections(ws, blocks);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
