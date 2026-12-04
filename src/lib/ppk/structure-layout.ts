/**
 * Своя структура ППК (владелец 2026-12-04, spec `ppk-structure-edit-2026-12-04`):
 * свои названия пунктов и разделов, удаление пунктов из программы (кроме
 * основы — `core` в `structure.ts`), перенос в другой раздел и порядок.
 *
 * Хранится одной записью `PpkRecord` области (блок `structure-layout`,
 * одиночный): порядок разделов и пунктов, свои названия, удалённые пункты.
 * Удаление только убирает пункт из программы: данные пункта не трогаются,
 * пункт возвращается на своё место. Номера считаются по положению:
 * нумерованные разделы — 1…n (пустой раздел не печатается и номера не
 * получает), пункты — «<раздел>.<позиция>», приложения — 1…k.
 *
 * Чистый модуль без БД, React и словарей: им пользуются сервер (обзор, окно
 * пункта, печать, API) и клиент (режим правки).
 */
import { z } from "zod";
import {
  PPK_STRUCTURE,
  PPK_STRUCTURE_ITEMS,
  type PpkItemId,
  type PpkSectionKey,
  type PpkStructureItem,
} from "./structure";

/** Блок записи `PpkRecord` со структурой области (вне `PPK_RECORD_BLOCKS`: пишет только свой API). */
export const PPK_LAYOUT_BLOCK = "structure-layout";
/** Своё название пункта или раздела — не длиннее (знаков после схлопывания пробелов). */
export const PPK_TITLE_MAX = 300;

export type PpkLayoutSection = { key: PpkSectionKey; title: string | null };
export type PpkLayoutItem = { id: PpkItemId; section: PpkSectionKey; title: string | null; hidden: boolean };
/** Порядок разделов и пунктов (общий порядок массива — порядок внутри разделов), названия, удалённые. */
export type PpkLayout = { sections: PpkLayoutSection[]; items: PpkLayoutItem[] };

/** Пункт по структуре области: свои раздел и номер, `customTitle` — своё название или null. */
export type ResolvedPpkItem = PpkStructureItem & { customTitle: string | null };
export type ResolvedPpkSection = {
  key: PpkSectionKey;
  /** Номер раздела по порядку; у «Приложений» — null. */
  number: string | null;
  customTitle: string | null;
  items: ResolvedPpkItem[];
};
export type ResolvedPpkStructure = {
  /** Разделы с пунктами программы — пустые не попадают. */
  sections: ResolvedPpkSection[];
  /** Пункты программы в порядке документа. */
  items: ResolvedPpkItem[];
  /** Удалённые из программы пункты (номера нет). */
  hidden: ResolvedPpkItem[];
};

const SECTION_KEYS = PPK_STRUCTURE.map((section) => section.key) as [PpkSectionKey, ...PpkSectionKey[]];
const ITEM_IDS = PPK_STRUCTURE_ITEMS.map((item) => item.id) as [PpkItemId, ...PpkItemId[]];
const ITEM_BY_ID = new Map<string, PpkStructureItem>(PPK_STRUCTURE_ITEMS.map((item) => [item.id, item]));
const APPENDIX: PpkSectionKey = "appendix";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isSectionKey = (value: unknown): value is PpkSectionKey =>
  typeof value === "string" && (SECTION_KEYS as readonly string[]).includes(value);

/** Своё название: пробелы и переносы схлопываются; пусто — стандартное (null). */
export function cleanPpkTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const title = value.replace(/\s+/g, " ").trim().slice(0, PPK_TITLE_MAX).trim();
  return title.length > 0 ? title : null;
}

/** Основа программы: удалить нельзя. */
export function isCorePpkItem(id: string): boolean {
  return ITEM_BY_ID.get(id)?.core === true;
}

/** Структура как в документе владельца. */
export function defaultPpkLayout(): PpkLayout {
  return {
    sections: PPK_STRUCTURE.map((section) => ({ key: section.key, title: null })),
    items: PPK_STRUCTURE_ITEMS.map((item) => ({ id: item.id, section: item.section, title: null, hidden: false })),
  };
}

/** «Приложения» — всегда последние. */
function appendixLast(sections: PpkLayoutSection[]): PpkLayoutSection[] {
  return [...sections.filter((section) => section.key !== APPENDIX), ...sections.filter((section) => section.key === APPENDIX)];
}

/**
 * Сохранённая структура — в рабочую. Устойчиво к старым и битым данным:
 * неизвестное и повторы отбрасываются, основа всегда в программе, «Приложения»
 * последние, пункт, которого в записи нет (появился позже), встаёт в свой
 * раздел после ближайшего предшественника. Пункты разложены по разделам в
 * порядке документа (внутри раздела — порядок записи): одна и та же структура
 * даёт одну и ту же запись, а стандартная — отсутствие записи.
 */
export function normalizePpkLayout(raw: unknown): PpkLayout {
  const value = isRecord(raw) ? raw : {};

  const sections: PpkLayoutSection[] = [];
  const sectionSeen = new Set<string>();
  for (const entry of Array.isArray(value.sections) ? value.sections : []) {
    if (!isRecord(entry) || !isSectionKey(entry.key) || sectionSeen.has(entry.key)) continue;
    sectionSeen.add(entry.key);
    sections.push({ key: entry.key, title: cleanPpkTitle(entry.title) });
  }
  for (const section of PPK_STRUCTURE) {
    if (!sectionSeen.has(section.key)) sections.push({ key: section.key, title: null });
  }

  const items: PpkLayoutItem[] = [];
  const itemSeen = new Set<string>();
  for (const entry of Array.isArray(value.items) ? value.items : []) {
    if (!isRecord(entry) || typeof entry.id !== "string" || itemSeen.has(entry.id)) continue;
    const base = ITEM_BY_ID.get(entry.id);
    if (!base) continue;
    itemSeen.add(base.id);
    items.push({
      id: base.id,
      section: isSectionKey(entry.section) ? entry.section : base.section,
      title: cleanPpkTitle(entry.title),
      hidden: base.core ? false : entry.hidden === true,
    });
  }
  for (const section of PPK_STRUCTURE) {
    section.items.forEach((base, index) => {
      if (itemSeen.has(base.id)) return;
      itemSeen.add(base.id);
      let at = -1;
      for (let previous = index - 1; previous >= 0 && at < 0; previous -= 1) {
        const found = items.findIndex((item) => item.id === section.items[previous].id && item.section === section.key);
        if (found >= 0) at = found + 1;
      }
      if (at < 0) {
        const first = items.findIndex((item) => item.section === section.key);
        at = first >= 0 ? first : items.length;
      }
      items.splice(at, 0, { id: base.id, section: section.key, title: null, hidden: false });
    });
  }

  return {
    sections: appendixLast(sections),
    items: PPK_STRUCTURE.flatMap((section) => items.filter((item) => item.section === section.key)),
  };
}

/** Структура стандартная — запись не нужна. */
export function isDefaultPpkLayout(layout: PpkLayout): boolean {
  return JSON.stringify(normalizePpkLayout(layout)) === JSON.stringify(defaultPpkLayout());
}

/** Номера по положению, удалённые — отдельно. */
export function resolvePpkStructure(layout: PpkLayout): ResolvedPpkStructure {
  const sections: ResolvedPpkSection[] = [];
  let sectionNumber = 0;
  for (const section of layout.sections) {
    const entries = layout.items.filter((item) => item.section === section.key && !item.hidden);
    if (entries.length === 0) continue;
    const appendix = section.key === APPENDIX;
    const number = appendix ? null : String((sectionNumber += 1));
    sections.push({
      key: section.key,
      number,
      customTitle: section.title,
      items: entries.map((entry, index) => ({
        ...ITEM_BY_ID.get(entry.id)!,
        section: section.key,
        number: appendix ? String(index + 1) : `${number}.${index + 1}`,
        customTitle: entry.title,
      })),
    });
  }
  const hidden = layout.items
    .filter((item) => item.hidden)
    .map((entry) => ({ ...ITEM_BY_ID.get(entry.id)!, section: entry.section, number: "", customTitle: entry.title }));
  return { sections, items: sections.flatMap((section) => section.items), hidden };
}

/** Пункт по id: в программе или удалённый; неизвестный — null. */
export function resolvedPpkItem(structure: ResolvedPpkStructure, id: string): { item: ResolvedPpkItem; hidden: boolean } | null {
  const visible = structure.items.find((item) => item.id === id);
  if (visible) return { item: visible, hidden: false };
  const hidden = structure.hidden.find((item) => item.id === id);
  return hidden ? { item: hidden, hidden: true } : null;
}

// ─── Правка (режим «Изменить структуру»): каждая операция — новая структура; нечего менять — та же. ───

/**
 * Пункт — в раздел `section` на позицию `index` среди пунктов программы этого
 * раздела (за пределами — в конец). Удалённые пункты остаются на своих местах.
 */
export function moveLayoutItem(layout: PpkLayout, id: PpkItemId, section: PpkSectionKey, index: number): PpkLayout {
  const from = layout.items.findIndex((item) => item.id === id);
  if (from < 0 || !isSectionKey(section)) return layout;
  const moving = { ...layout.items[from], section };
  const rest = layout.items.filter((_, position) => position !== from);
  const visible = rest.flatMap((item, position) => (item.section === section && !item.hidden ? [position] : []));
  let at: number;
  if (index >= 0 && index < visible.length) {
    at = visible[index];
  } else {
    const last = rest.reduce((found, item, position) => (item.section === section ? position : found), -1);
    at = last >= 0 ? last + 1 : rest.length;
  }
  const items = [...rest.slice(0, at), moving, ...rest.slice(at)];
  const unchanged = items.every((item, position) => item.id === layout.items[position].id && item.section === layout.items[position].section);
  return unchanged ? layout : { ...layout, items };
}

/** «Выше» / «Ниже» — среди пунктов программы своего раздела; у края — без изменений. */
export function shiftLayoutItem(layout: PpkLayout, id: PpkItemId, delta: -1 | 1): PpkLayout {
  const entry = layout.items.find((item) => item.id === id);
  if (!entry || entry.hidden) return layout;
  const visible = layout.items.filter((item) => item.section === entry.section && !item.hidden);
  const position = visible.findIndex((item) => item.id === id);
  const target = position + delta;
  if (target < 0 || target >= visible.length) return layout;
  return moveLayoutItem(layout, id, entry.section, target);
}

/** Удалить из программы / вернуть. Основу удалить нельзя — без изменений. */
export function setLayoutItemHidden(layout: PpkLayout, id: PpkItemId, hidden: boolean): PpkLayout {
  const entry = layout.items.find((item) => item.id === id);
  if (!entry || entry.hidden === hidden || (hidden && isCorePpkItem(id))) return layout;
  return { ...layout, items: layout.items.map((item) => (item.id === id ? { ...item, hidden } : item)) };
}

/** Своё название пункта; пустое — стандартное. */
export function setLayoutItemTitle(layout: PpkLayout, id: PpkItemId, title: string | null): PpkLayout {
  const entry = layout.items.find((item) => item.id === id);
  const next = cleanPpkTitle(title);
  if (!entry || entry.title === next) return layout;
  return { ...layout, items: layout.items.map((item) => (item.id === id ? { ...item, title: next } : item)) };
}

/** Своё название раздела; пустое — стандартное. */
export function setLayoutSectionTitle(layout: PpkLayout, key: PpkSectionKey, title: string | null): PpkLayout {
  const entry = layout.sections.find((section) => section.key === key);
  const next = cleanPpkTitle(title);
  if (!entry || entry.title === next) return layout;
  return { ...layout, sections: layout.sections.map((section) => (section.key === key ? { ...section, title: next } : section)) };
}

/** Раздел выше / ниже среди нумерованных; «Приложения» не двигаются и остаются последними. */
export function shiftLayoutSection(layout: PpkLayout, key: PpkSectionKey, delta: -1 | 1): PpkLayout {
  if (key === APPENDIX) return layout;
  const numbered = layout.sections.filter((section) => section.key !== APPENDIX);
  const position = numbered.findIndex((section) => section.key === key);
  const target = position + delta;
  if (position < 0 || target < 0 || target >= numbered.length) return layout;
  const next = [...numbered];
  [next[position], next[target]] = [next[target], next[position]];
  return { ...layout, sections: appendixLast([...next, ...layout.sections.filter((section) => section.key === APPENDIX)]) };
}

// ─── Ввод API ───

const titleInput = z
  .string()
  .transform((value) => value.replace(/\s+/g, " ").trim())
  .pipe(z.string().max(PPK_TITLE_MAX, `Название — не длиннее ${PPK_TITLE_MAX} знаков`))
  .nullable()
  .optional();

/** Тело PUT `/api/production-control/structure`: дальше — `normalizePpkLayout`. */
export const ppkLayoutInputSchema = z
  .object({
    sections: z.array(z.object({ key: z.enum(SECTION_KEYS), title: titleInput })).max(SECTION_KEYS.length, "Раздел повторяется"),
    items: z
      .array(z.object({ id: z.enum(ITEM_IDS), section: z.enum(SECTION_KEYS), title: titleInput, hidden: z.boolean().optional() }))
      .max(ITEM_IDS.length, "Пункт повторяется"),
  })
  .superRefine((value, ctx) => {
    const sectionKeys = value.sections.map((section) => section.key);
    if (new Set(sectionKeys).size !== sectionKeys.length) {
      ctx.addIssue({ code: "custom", path: ["sections"], message: "Раздел повторяется" });
    }
    const ids = value.items.map((item) => item.id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: "custom", path: ["items"], message: "Пункт повторяется" });
    }
    value.items.forEach((item, index) => {
      if (item.hidden && isCorePpkItem(item.id)) {
        ctx.addIssue({ code: "custom", path: ["items", index, "hidden"], message: "Этот пункт — основа программы, его нельзя удалить" });
      }
    });
  });

/** Текст ошибки ввода для ответа 400: свои сообщения схемы — как есть, прочее — общее. */
export function ppkLayoutInputError(error: { issues: { code: string; message: string }[] }): string {
  const issue = error.issues[0];
  return issue && (issue.code === "custom" || issue.code === "too_big") ? issue.message : "Проверьте структуру программы";
}
