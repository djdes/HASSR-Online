import { isValidInn } from "@/lib/inn";
import { ORG_SPHERES, type OrgSphere } from "@/lib/org-profile";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/platform-profile";

/**
 * Список аккаунтов из Excel/CSV (владелец, 2026-12-11): строка — организация
 * с руководителем. Колонки узнаются по заголовку (рус./англ., регистр и
 * пробелы не важны), порядок свободный. Ошибки — по строкам: плохая строка
 * не мешает остальным.
 */

export const BULK_MAX_ROWS = 100;

export const BULK_COLUMNS = ["organizationName", "email", "ownerName", "phone", "inn", "spheres", "password"] as const;
export type BulkColumn = (typeof BULK_COLUMNS)[number];

/** Заголовки шаблона — первая строка CSV, который отдаёт страница. */
export const BULK_TEMPLATE_HEADERS: Record<BulkColumn, string> = {
  organizationName: "Организация",
  email: "Почта",
  ownerName: "Руководитель",
  phone: "Телефон",
  inn: "ИНН",
  spheres: "Сферы",
  password: "Пароль",
};

const HEADER_ALIASES: Record<BulkColumn, string[]> = {
  organizationName: ["организация", "название", "название организации", "компания", "organization", "company", "name"],
  email: ["почта", "e-mail", "email", "эл. почта", "электронная почта", "логин", "login"],
  ownerName: ["руководитель", "владелец", "фио", "имя", "owner", "manager", "director"],
  phone: ["телефон", "phone", "мобильный"],
  inn: ["инн", "inn"],
  spheres: ["сферы", "сфера", "sphere", "spheres", "тип"],
  password: ["пароль", "password"],
};

/** `emailTaken` ставит сервер при предпросмотре (почта уже есть на платформе). */
export type BulkRowError = "organizationName" | "email" | "ownerName" | "inn" | "spheres" | "password" | "duplicateEmail" | "emailTaken";

export type BulkRow = {
  /** Номер строки в файле (с заголовком — 2, 3, …). */
  line: number;
  organizationName: string;
  email: string;
  ownerName: string;
  phone: string;
  inn: string;
  /** Сферы строки; пусто — общие сферы формы. */
  spheres: OrgSphere[];
  /** Пароль строки; пусто — сгенерирует страница. */
  password: string;
  errors: BulkRowError[];
};

export type BulkParse =
  | { ok: true; rows: BulkRow[] }
  | { ok: false; error: "missingColumns" | "empty" | "tooMany"; missing?: BulkColumn[] };

function clean(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    const v = value as { text?: unknown; result?: unknown; richText?: Array<{ text?: unknown }>; hyperlink?: unknown };
    if (Array.isArray(v.richText)) return v.richText.map((part) => String(part.text ?? "")).join("").trim();
    if (v.text !== undefined) return clean(v.text);
    if (v.result !== undefined) return clean(v.result);
    return "";
  }
  return String(value).replace(/\s+/g, " ").trim();
}

function headerKey(value: string): string {
  return value.toLowerCase().replace(/ё/g, "е").replace(/[*:]/g, "").replace(/\s+/g, " ").trim();
}

/** Код сферы, её подпись и части подписи («Кафе / Кофейня» → «кафе», «кофейня»). */
const SPHERE_ALIASES: Array<[string, OrgSphere]> = ORG_SPHERES.flatMap((sphere) =>
  [sphere.value, ...sphere.label.split("/")].map((alias) => [headerKey(alias), sphere.value] as [string, OrgSphere]),
);

/** Сферы строки: коды (`restaurant`) или подписи (`Ресторан`) через запятую / «;». */
export function parseBulkSpheres(value: string, labels: ReadonlyMap<string, OrgSphere>): { spheres: OrgSphere[]; bad: boolean } {
  const parts = value.split(/[,;/]+/).map((part) => headerKey(part)).filter(Boolean);
  const spheres: OrgSphere[] = [];
  let bad = false;
  for (const part of parts) {
    const found = SPHERE_ALIASES.find(([alias]) => alias === part)?.[1] ?? labels.get(part);
    if (!found) bad = true;
    else if (!spheres.includes(found)) spheres.push(found);
  }
  return { spheres, bad };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Таблица (первая строка — заголовки) → строки с ошибками. `sphereLabels` —
 * подписи сфер на языке панели в нижнем регистре → код.
 */
export function parseBulkSheet(table: readonly (readonly unknown[])[], sphereLabels: ReadonlyMap<string, OrgSphere> = new Map()): BulkParse {
  const headerIndex = table.findIndex((row) => row.some((cell) => clean(cell) !== ""));
  if (headerIndex < 0) return { ok: false, error: "empty" };
  const header = table[headerIndex].map((cell) => headerKey(clean(cell)));
  const column = new Map<BulkColumn, number>();
  for (const key of BULK_COLUMNS) {
    const aliases = [headerKey(BULK_TEMPLATE_HEADERS[key]), ...HEADER_ALIASES[key]];
    const index = header.findIndex((cell) => aliases.includes(cell));
    if (index >= 0) column.set(key, index);
  }
  const required: BulkColumn[] = ["organizationName", "email", "ownerName"];
  const missing = required.filter((key) => !column.has(key));
  if (missing.length > 0) return { ok: false, error: "missingColumns", missing };

  const rows: BulkRow[] = [];
  const seen = new Map<string, number>();
  for (let i = headerIndex + 1; i < table.length; i += 1) {
    const cells = table[i];
    const get = (key: BulkColumn) => {
      const index = column.get(key);
      return index === undefined ? "" : clean(cells[index]);
    };
    const organizationName = get("organizationName");
    const email = get("email").toLowerCase();
    const ownerName = get("ownerName");
    if (!organizationName && !email && !ownerName) continue;
    const inn = get("inn").replace(/\D/g, "");
    const sphereCell = get("spheres");
    const sphereParse = parseBulkSpheres(sphereCell, sphereLabels);
    const password = get("password");
    const errors: BulkRowError[] = [];
    if (organizationName.length < 2 || organizationName.length > 200) errors.push("organizationName");
    if (!EMAIL_RE.test(email) || email.length > 200) errors.push("email");
    else if (seen.has(email)) errors.push("duplicateEmail");
    if (ownerName.length < 2 || ownerName.length > 120) errors.push("ownerName");
    if (inn && !isValidInn(inn)) errors.push("inn");
    if (sphereParse.bad) errors.push("spheres");
    if (password && (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX)) errors.push("password");
    if (email) seen.set(email, i + 1);
    rows.push({
      line: i + 1,
      organizationName,
      email,
      ownerName,
      phone: get("phone"),
      inn,
      spheres: sphereParse.spheres,
      password,
      errors,
    });
  }
  if (rows.length === 0) return { ok: false, error: "empty" };
  if (rows.length > BULK_MAX_ROWS) return { ok: false, error: "tooMany" };
  return { ok: true, rows };
}

/** CSV: «;» или «,» (по первой строке), поля в кавычках, BOM. */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^﻿/, "");
  const firstLine = source.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && field === "") quoted = true;
    else if (char === delimiter) {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += char;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Значение для CSV-ячейки (разделитель «;»). Формулы обезвреживаются апострофом. */
export function csvCell(value: string): string {
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return /[;"\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function bulkTemplateCsv(): string {
  const header = BULK_COLUMNS.map((key) => BULK_TEMPLATE_HEADERS[key]).join(";");
  const example = ["ООО «Пример»", "owner@example.ru", "Иванов Иван", "+7 900 000-00-00", "", "Кафе", ""].map(csvCell).join(";");
  return `﻿${header}\n${example}\n`;
}
