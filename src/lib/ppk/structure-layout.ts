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
 * Свои пункты (spec `ppk-custom-items-2026-12-04`): пункт с id `c-…`, своим
 * названием (обязательно) и окном «текст и файлы». Удалить навсегда свой пункт
 * можно только отдельным запросом (`/structure/items/<id>`): правка структуры
 * свой пункт не теряет.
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
/** Своих пунктов в структуре области — не больше. */
export const PPK_CUSTOM_ITEM_MAX = 50;

/** Свой пункт: `c-` и 12 знаков `a-z0-9`. */
export type PpkCustomItemId = `c-${string}`;
/** Пункт структуры области — стандартный или свой. */
export type PpkLayoutItemId = PpkItemId | PpkCustomItemId;

export type PpkLayoutSection = { key: PpkSectionKey; title: string | null };
export type PpkLayoutItem = {
  id: PpkLayoutItemId;
  section: PpkSectionKey;
  /** Своё название; у своего пункта — всегда есть. */
  title: string | null;
  hidden: boolean;
  /** Свой пункт (окно — текст и файлы). */
  custom?: true;
};
/** Порядок разделов и пунктов (общий порядок массива — порядок внутри разделов), названия, удалённые. */
export type PpkLayout = { sections: PpkLayoutSection[]; items: PpkLayoutItem[] };

/** Стандартный пункт по структуре области: свои раздел и номер, `customTitle` — своё название или null. */
export type ResolvedStandardPpkItem = PpkStructureItem & { custom?: false; customTitle: string | null };
/** Свой пункт по структуре области. */
export type ResolvedCustomPpkItem = {
  id: PpkCustomItemId;
  custom: true;
  section: PpkSectionKey;
  number: string;
  customTitle: string;
  core?: false;
};
export type ResolvedPpkItem = ResolvedStandardPpkItem | ResolvedCustomPpkItem;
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
const CUSTOM_ID = /^c-[a-z0-9]{12}$/;
const CUSTOM_ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/** Id своего пункта по формату. */
export function isPpkCustomItemId(value: unknown): value is PpkCustomItemId {
  return typeof value === "string" && CUSTOM_ID.test(value);
}

/** Новый id своего пункта (клиент; сервер проверяет формат и повтор). */
export function newPpkCustomItemId(): PpkCustomItemId {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return `c-${Array.from(bytes, (byte) => CUSTOM_ID_ALPHABET[byte % CUSTOM_ID_ALPHABET.length]).join("")}`;
}

/** Свои пункты структуры (в программе и удалённые). */
export function customLayoutItems(layout: PpkLayout): PpkLayoutItem[] {
  return layout.items.filter((item) => item.custom === true);
}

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
  let customCount = 0;
  for (const entry of Array.isArray(value.items) ? value.items : []) {
    if (!isRecord(entry) || typeof entry.id !== "string" || itemSeen.has(entry.id)) continue;
    if (isPpkCustomItemId(entry.id)) {
      // Свой пункт: без названия или сверх предела — отбрасывается; неизвестный раздел — «Приложения».
      const title = cleanPpkTitle(entry.title);
      if (!title || customCount >= PPK_CUSTOM_ITEM_MAX) continue;
      itemSeen.add(entry.id);
      customCount += 1;
      items.push({
        id: entry.id,
        section: isSectionKey(entry.section) ? entry.section : APPENDIX,
        title,
        hidden: entry.hidden === true,
        custom: true,
      });
      continue;
    }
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

/** Структура стандартная — запись не нужна (свой пункт, даже удалённый, — уже не стандартная). */
export function isDefaultPpkLayout(layout: PpkLayout): boolean {
  return JSON.stringify(normalizePpkLayout(layout)) === JSON.stringify(defaultPpkLayout());
}

/** Программа как стандартная: удалённые свои пункты не в счёт (сброс уже нечего менять). */
export function isStandardPpkLayout(layout: PpkLayout): boolean {
  return isDefaultPpkLayout({ ...layout, items: layout.items.filter((item) => !(item.custom && item.hidden)) });
}

function resolveEntry(entry: PpkLayoutItem, section: PpkSectionKey, number: string): ResolvedPpkItem {
  if (entry.custom) return { id: entry.id as PpkCustomItemId, custom: true, section, number, customTitle: entry.title ?? "" };
  return { ...ITEM_BY_ID.get(entry.id)!, section, number, customTitle: entry.title };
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
      items: entries.map((entry, index) => resolveEntry(entry, section.key, appendix ? String(index + 1) : `${number}.${index + 1}`)),
    });
  }
  const hidden = layout.items.filter((item) => item.hidden).map((entry) => resolveEntry(entry, entry.section, ""));
  return { sections, items: sections.flatMap((section) => section.items), hidden };
}

/** Стандартный пункт (у своего пункта нет панели, блока, текста и редакций). */
export function isStandardResolvedItem(item: ResolvedPpkItem): item is ResolvedStandardPpkItem {
  return !item.custom;
}

/** Название пункта: своё, иначе стандартное (словарь — у вызывающего). */
export function resolvedPpkItemTitle(item: ResolvedPpkItem, standard: (id: PpkItemId) => string): string {
  return item.custom ? item.customTitle : item.customTitle || standard(item.id);
}

/** Пункт по id: в программе или удалённый; неизвестный — null. */
export function resolvedPpkItem(structure: ResolvedPpkStructure, id: string): { item: ResolvedPpkItem; hidden: boolean } | null {
  const visible = structure.items.find((item) => item.id === id);
  if (visible) return { item: visible, hidden: false };
  const hidden = structure.hidden.find((item) => item.id === id);
  return hidden ? { item: hidden, hidden: true } : null;
}

/** Свой пункт структуры области по id (в программе или удалённый); нет структуры или пункта — null. */
export function resolvedCustomPpkItem(
  structure: ResolvedPpkStructure | null,
  id: string,
): { item: ResolvedCustomPpkItem; hidden: boolean } | null {
  const found = structure && isPpkCustomItemId(id) ? resolvedPpkItem(structure, id) : null;
  return found && found.item.custom ? { item: found.item, hidden: found.hidden } : null;
}

// ─── Правка (режим «Изменить структуру»): каждая операция — новая структура; нечего менять — та же. ───

/**
 * Пункт — в раздел `section` на позицию `index` среди пунктов программы этого
 * раздела (за пределами — в конец). Удалённые пункты остаются на своих местах.
 */
export function moveLayoutItem(layout: PpkLayout, id: PpkLayoutItemId, section: PpkSectionKey, index: number): PpkLayout {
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
export function shiftLayoutItem(layout: PpkLayout, id: PpkLayoutItemId, delta: -1 | 1): PpkLayout {
  const entry = layout.items.find((item) => item.id === id);
  if (!entry || entry.hidden) return layout;
  const visible = layout.items.filter((item) => item.section === entry.section && !item.hidden);
  const position = visible.findIndex((item) => item.id === id);
  const target = position + delta;
  if (target < 0 || target >= visible.length) return layout;
  return moveLayoutItem(layout, id, entry.section, target);
}

/** Удалить из программы / вернуть. Основу удалить нельзя — без изменений. */
export function setLayoutItemHidden(layout: PpkLayout, id: PpkLayoutItemId, hidden: boolean): PpkLayout {
  const entry = layout.items.find((item) => item.id === id);
  if (!entry || entry.hidden === hidden || (hidden && isCorePpkItem(id))) return layout;
  return { ...layout, items: layout.items.map((item) => (item.id === id ? { ...item, hidden } : item)) };
}

/** Своё название пункта; пустое — стандартное (у своего пункта пустое нельзя — без изменений). */
export function setLayoutItemTitle(layout: PpkLayout, id: PpkLayoutItemId, title: string | null): PpkLayout {
  const entry = layout.items.find((item) => item.id === id);
  const next = cleanPpkTitle(title);
  if (!entry || entry.title === next || (entry.custom && !next)) return layout;
  return { ...layout, items: layout.items.map((item) => (item.id === id ? { ...item, title: next } : item)) };
}

/** Своё название раздела; пустое — стандартное. */
export function setLayoutSectionTitle(layout: PpkLayout, key: PpkSectionKey, title: string | null): PpkLayout {
  const entry = layout.sections.find((section) => section.key === key);
  const next = cleanPpkTitle(title);
  if (!entry || entry.title === next) return layout;
  return { ...layout, sections: layout.sections.map((section) => (section.key === key ? { ...section, title: next } : section)) };
}

/**
 * Свой пункт — в конец раздела. Без названия, с неверным или занятым id, сверх
 * предела — без изменений.
 */
export function addLayoutCustomItem(layout: PpkLayout, section: PpkSectionKey, id: PpkCustomItemId, title: string): PpkLayout {
  const name = cleanPpkTitle(title);
  if (
    !name ||
    !isPpkCustomItemId(id) ||
    !isSectionKey(section) ||
    layout.items.some((item) => item.id === id) ||
    customLayoutItems(layout).length >= PPK_CUSTOM_ITEM_MAX
  ) {
    return layout;
  }
  const last = layout.items.reduce((found, item, position) => (item.section === section ? position : found), -1);
  const at = last >= 0 ? last + 1 : layout.items.length;
  const entry: PpkLayoutItem = { id, section, title: name, hidden: false, custom: true };
  return { ...layout, items: [...layout.items.slice(0, at), entry, ...layout.items.slice(at)] };
}

/** Свой пункт — из структуры совсем («Удалить навсегда»); стандартный — без изменений. */
export function dropLayoutItem(layout: PpkLayout, id: PpkLayoutItemId): PpkLayout {
  if (!layout.items.some((item) => item.id === id && item.custom)) return layout;
  return { ...layout, items: layout.items.filter((item) => item.id !== id) };
}

/**
 * «Вернуть стандартную структуру»: стандартные разделы и пункты — как в
 * документе, свои пункты — в «Удалённые пункты» (со своими разделом и названием).
 */
export function resetPpkLayout(layout: PpkLayout): PpkLayout {
  const custom = customLayoutItems(layout).map((item) => ({ ...item, hidden: true }));
  if (custom.length === 0) return defaultPpkLayout();
  const standard = defaultPpkLayout();
  // Нормализация раскладывает свои пункты по их разделам (в конец раздела).
  return normalizePpkLayout({ ...standard, items: [...standard.items, ...custom] });
}

/**
 * Правка структуры не теряет свои пункты: свой пункт сохранённой структуры,
 * которого нет в новой (например, правка из другой вкладки), остаётся в конце
 * своего раздела. Удалить его можно только «Удалить навсегда». Предел своих
 * пунктов вызывающий проверяет заранее (PUT → 400): нормализация отбросила бы
 * лишние молча.
 */
export function keepCustomItems(next: PpkLayout, stored: PpkLayout): PpkLayout {
  const missing = customLayoutItems(stored).filter((item) => !next.items.some((entry) => entry.id === item.id));
  return missing.length === 0 ? next : normalizePpkLayout({ ...next, items: [...next.items, ...missing] });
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

export const PPK_CUSTOM_LIMIT_MESSAGE = `Своих пунктов — не больше ${PPK_CUSTOM_ITEM_MAX}`;

/** Тело PUT `/api/production-control/structure`: дальше — `normalizePpkLayout`. */
export const ppkLayoutInputSchema = z
  .object({
    sections: z.array(z.object({ key: z.enum(SECTION_KEYS), title: titleInput })).max(SECTION_KEYS.length, "Раздел повторяется"),
    items: z
      .array(
        z.object({
          id: z.union([z.enum(ITEM_IDS), z.string().regex(CUSTOM_ID)]),
          section: z.enum(SECTION_KEYS),
          title: titleInput,
          hidden: z.boolean().optional(),
        }),
      )
      .max(ITEM_IDS.length + PPK_CUSTOM_ITEM_MAX, PPK_CUSTOM_LIMIT_MESSAGE),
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
    let custom = 0;
    value.items.forEach((item, index) => {
      if (isPpkCustomItemId(item.id)) {
        custom += 1;
        if (!item.title) ctx.addIssue({ code: "custom", path: ["items", index, "title"], message: "У своего пункта должно быть название" });
      } else if (item.hidden && isCorePpkItem(item.id)) {
        ctx.addIssue({ code: "custom", path: ["items", index, "hidden"], message: "Этот пункт — основа программы, его нельзя удалить" });
      }
    });
    if (custom > PPK_CUSTOM_ITEM_MAX) ctx.addIssue({ code: "custom", path: ["items"], message: PPK_CUSTOM_LIMIT_MESSAGE });
  });

/** Текст ошибки ввода для ответа 400: свои сообщения схемы — как есть, прочее — общее. */
export function ppkLayoutInputError(error: { issues: { code: string; message: string }[] }): string {
  const issue = error.issues[0];
  return issue && (issue.code === "custom" || issue.code === "too_big") ? issue.message : "Проверьте структуру программы";
}
