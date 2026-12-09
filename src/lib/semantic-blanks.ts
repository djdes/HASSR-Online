import { SEMANTIC_BLANK_PREFIX } from "@/lib/blank-download";
import { SEMANTIC_PAGES } from "@/content/semantic-core/pages";
import { semanticEntry } from "@/content/semantic-core/map";
import { paperJournalById, TR_TS_021, type PaperJournal } from "@/lib/sphere-journal-rules";

/**
 * Бланки новых страниц семантического ядра (ППР, акты, график уборки
 * туалета…): скачиваются тем же окном «Куда прислать шаблон?», что и
 * бумажные журналы, — как `paper`-цель с id `seo-<id страницы>`.
 *
 * Серверный модуль: тянет тексты страниц. В кабинетные настройки бумажных
 * журналов эти бланки не попадают — там по-прежнему только PAPER_JOURNALS.
 */

export function semanticBlankId(pageId: string): string {
  return `${SEMANTIC_BLANK_PREFIX}${pageId}`;
}

export function semanticPaperBlank(id: string): PaperJournal | null {
  if (!id.startsWith(SEMANTIC_BLANK_PREFIX)) return null;
  const pageId = id.slice(SEMANTIC_BLANK_PREFIX.length);
  const page = Object.hasOwn(SEMANTIC_PAGES, pageId) ? SEMANTIC_PAGES[pageId] : null;
  if (!page?.blank || !semanticEntry(pageId)) return null;
  return {
    id,
    name: page.blank.name,
    why: page.blank.why,
    law: TR_TS_021,
    fineHint: "",
    columns: page.blank.columns,
    pdfNote: "Печатная форма — wesetup.ru",
  };
}

/** Бумажный бланк по id: журналы из PAPER_JOURNALS и бланки страниц ядра. */
export function publicPaperBlankById(id: string): PaperJournal | null {
  return paperJournalById(id) ?? semanticPaperBlank(id);
}
