import type { ArticleBlock } from "@/lib/article-blocks";
import type { Locale } from "@/i18n/locales";

import { semanticEntry, semanticH1 } from "./map";
import { SEMANTIC_PAGES } from "./pages";
import type { SemanticPageText } from "./types";
import { semanticParagraphs, textLinks, type LinkSegment } from "./links";

/**
 * Существующие статьи блога из семантического ядра: H1 по таблице и текст
 * продолжением статьи. Тело статьи в БД (prisma/seed-articles.ts) не трогаем —
 * к нему привязаны переводы (sourceHash), а дополнение показывается только
 * на русском.
 */
export function semanticBlogPage(slug: string, locale: Locale): { h1: string; title?: string; description?: string; page: SemanticPageText } | null {
  if (locale !== "ru") return null;
  const entry = semanticEntry(slug);
  if (entry?.kind !== "blog" || !Object.hasOwn(SEMANTIC_PAGES, slug)) return null;
  const page = SEMANTIC_PAGES[slug];
  return { h1: semanticH1(slug) ?? entry.h1, title: page.title, description: page.description, page };
}

/** Разделы и вопросы страницы ядра — блоками статьи. */
export function semanticArticleBlocks(page: SemanticPageText): ArticleBlock[] {
  const blocks: ArticleBlock[] = [];
  for (const section of page.sections) {
    blocks.push({ type: "h2", text: section.heading });
    for (const paragraph of section.paragraphs ?? []) blocks.push({ type: "p", text: paragraph });
    if (section.bullets?.length) blocks.push({ type: "ul", items: section.bullets });
  }
  if (page.faq?.length) blocks.push({ type: "faq", items: page.faq });
  return blocks;
}

/** Абзацы дополнения со ссылками перелинковки: текст абзаца → разрезанный абзац. */
export function semanticLinkedParagraphs(id: string): ReadonlyMap<string, ReadonlyArray<LinkSegment>> {
  const paragraphs = semanticParagraphs(id);
  const result = new Map<string, ReadonlyArray<LinkSegment>>();
  for (const [index, segments] of textLinks(id)) result.set(paragraphs[index], segments);
  return result;
}
