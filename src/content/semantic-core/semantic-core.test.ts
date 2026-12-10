import assert from "node:assert/strict";
import test from "node:test";

import { readSeedArticles } from "../../../scripts/lib/read-seed-articles";
import { publicPaperBlankById, semanticBlankId } from "@/lib/semantic-blanks";
import { MAX_BIGRAM_DENSITY, coverage, overstuffedSentences, repeatedSentences, textChunks, topBigram } from "./coverage";
import { SEMANTIC_CORE, SEMANTIC_FOOTER_GROUPS, SEMANTIC_H1 } from "./map";
import { SEMANTIC_PAGES } from "./pages";
import { MAX_RELATED_INBOUND, MAX_TEXT_INBOUND, relatedPages, semanticParagraphs, textInbound, textLinks } from "./links";
import type { SemanticPageText } from "./types";

/**
 * Семантическое ядро (спека semantic-core-2026-12): у каждой страницы карты
 * есть текст, и каждый её запрос в нём встречается.
 */

function skipLimit(total: number): number {
  return Math.max(2, Math.floor(total * 0.1));
}

/** Новая статья блога — текст в prisma/seed-articles.ts, приводим к формату страницы. */
async function seedPage(slug: string): Promise<SemanticPageText | null> {
  const article = (await readSeedArticles()).find((item) => item.slug === slug);
  if (!article) return null;
  const body = article.body as Array<{ type: string; text?: string; items?: Array<string | { q: string; a: string }> }>;
  const chunks: string[] = [];
  for (const block of body) {
    if (block.text) chunks.push(block.text);
    for (const item of block.items ?? []) chunks.push(typeof item === "string" ? item : `${item.q}\n${item.a}`);
  }
  return { id: slug, title: article.title, description: article.excerpt, sections: [{ heading: "", paragraphs: chunks }] };
}

async function pageOf(id: string, kind: string): Promise<SemanticPageText | null> {
  if (kind === "blog-new") return seedPage(id);
  return Object.hasOwn(SEMANTIC_PAGES, id) ? SEMANTIC_PAGES[id] : null;
}

test("у каждой страницы карты есть H1 и текст", async () => {
  for (const entry of SEMANTIC_CORE) {
    assert.ok(Object.hasOwn(SEMANTIC_H1, entry.id), `${entry.id}: нет H1`);
    const page = await pageOf(entry.id, entry.kind);
    assert.ok(page, `${entry.id}: нет текста`);
    if (entry.kind !== "blog-new") assert.equal(page.id, entry.id);
  }
});

test("каждый запрос ядра встречается в тексте своей страницы", async () => {
  const problems: string[] = [];
  for (const entry of SEMANTIC_CORE) {
    const page = await pageOf(entry.id, entry.kind);
    if (!page) continue;
    const queries = entry.queries.map(([query]) => query);
    const report = coverage(queries, textChunks(page, [SEMANTIC_H1[entry.id]]), page.skipped);
    if (report.missing.length) problems.push(`${entry.id}: нет ${report.missing.length} — ${report.missing.slice(0, 5).join(" | ")}`);
    if (report.skipped.length > skipLimit(queries.length)) problems.push(`${entry.id}: пропущено ${report.skipped.length}`);
    const unknown = Object.keys(page.skipped ?? {}).filter((query) => !queries.includes(query));
    if (unknown.length) problems.push(`${entry.id}: skipped не из ядра — ${unknown.join(" | ")}`);
  }
  assert.deepEqual(problems, []);
});

test("без повторов: внутри страницы и между страницами", async () => {
  const problems: string[] = [];
  const owner = new Map<string, string>();
  for (const entry of SEMANTIC_CORE) {
    const page = await pageOf(entry.id, entry.kind);
    if (!page) continue;
    const chunks = textChunks(page);
    for (const sentence of repeatedSentences(chunks)) problems.push(`${entry.id}: «${sentence}»`);
    for (const chunk of chunks) {
      for (const sentence of chunk.split(/(?<=[.!?…])\s+/)) {
        const key = sentence.trim().toLowerCase();
        if (key.length < 60) continue;
        const other = owner.get(key);
        if (other && other !== entry.id) problems.push(`${entry.id} и ${other}: «${sentence}»`);
        owner.set(key, entry.id);
      }
    }
  }
  assert.deepEqual(problems, []);
});

test("без переспама: «поисковые» слова не кучей, главная фраза не чаще 3%", async () => {
  // Аудит 2026-12-10, п. 6: запросы остаются в тексте, но разнесены по разным
  // предложениям, а главная фраза разбавлена синонимами — иначе Баден-Баден.
  const problems: string[] = [];
  for (const entry of SEMANTIC_CORE) {
    const page = await pageOf(entry.id, entry.kind);
    if (!page) continue;
    const chunks = textChunks(page);
    for (const sentence of overstuffedSentences(chunks)) problems.push(`${entry.id}: «${sentence}»`);
    const bigram = topBigram(chunks);
    if (bigram.words >= 300 && bigram.percent > MAX_BIGRAM_DENSITY) problems.push(`${entry.id}: «${bigram.bigram}» ${bigram.percent}%`);
  }
  assert.deepEqual(problems, []);
});

test("title и description — по длине для выдачи", () => {
  for (const page of Object.values(SEMANTIC_PAGES)) {
    if (page.title) assert.ok(`${page.title} — WeSetup`.length <= 60, `${page.id}: title ${page.title.length}`);
    if (page.description) {
      assert.ok(page.description.length >= 70 && page.description.length <= 160, `${page.id}: description ${page.description.length}`);
    }
  }
});

test("новые журналы, акты, графики и чек-лист скачиваются бланком", () => {
  const withoutBlank = new Set(["zhurnaly-dlya-obschepita", "zhurnaly-dlya-shkolnoy-stolovoy", "o-sozdanii-rabochey-gruppy-haccp"]);
  for (const entry of SEMANTIC_CORE) {
    if (entry.kind !== "journal-new" && entry.kind !== "page-new") continue;
    if (withoutBlank.has(entry.id)) continue;
    const blank = publicPaperBlankById(semanticBlankId(entry.id));
    assert.ok(blank, `${entry.id}: нет бланка`);
    assert.ok(blank.columns.length >= 4 && blank.columns.length <= 9, `${entry.id}: колонок ${blank.columns.length}`);
  }
  assert.equal(publicPaperBlankById("seo-unknown"), null);
  assert.ok(publicPaperBlankById("ot_intro"), "бумажные журналы находятся как раньше");
});

test("подвал показывает все разделы карты", () => {
  const grouped = new Set(SEMANTIC_FOOTER_GROUPS.flatMap((group) => group.groups));
  for (const entry of SEMANTIC_CORE) {
    if (entry.group === "home") continue;
    assert.ok(grouped.has(entry.group), `${entry.id}: группа ${entry.group} не в подвале`);
  }
});

test("перелинковка: без ссылок на себя, без поисковых хвостов в анкорах, с потолком на страницу", () => {
  const paths = new Set(SEMANTIC_CORE.map((entry) => entry.path));
  const relatedInbound = new Map<string, number>();
  for (const entry of SEMANTIC_CORE) {
    const paragraphs = semanticParagraphs(entry.id);
    for (const [index, segments] of textLinks(entry.id)) {
      assert.equal(segments.map((segment) => (typeof segment === "string" ? segment : segment.text)).join(""), paragraphs[index], `${entry.id}: абзац ${index} изменился`);
      for (const segment of segments) {
        if (typeof segment === "string") continue;
        assert.notEqual(segment.href, entry.path, `${entry.id}: ссылка на себя`);
        assert.ok(paths.has(segment.href), `${entry.id}: ${segment.href} не из ядра`);
        assert.doesNotMatch(segment.text, /скач|бесплат|образ|бланк|word|excel|pdf|2026/i, `${entry.id}: анкор «${segment.text}»`);
      }
    }
    assert.ok(textInbound(entry.id) <= MAX_TEXT_INBOUND, `${entry.id}: ${textInbound(entry.id)} ссылок из текстов`);
    const related = relatedPages(entry.id);
    assert.ok(related.length <= 5, `${entry.id}: связанных ${related.length}`);
    for (const link of related) {
      assert.notEqual(link.href, entry.path);
      relatedInbound.set(link.href, (relatedInbound.get(link.href) ?? 0) + 1);
    }
  }
  for (const [href, count] of relatedInbound) assert.ok(count <= MAX_RELATED_INBOUND, `${href}: в «связанных» ${count} раз`);
  // Ни одной страницы ядра без ссылки из текста или «связанных» (кроме главной).
  for (const entry of SEMANTIC_CORE) {
    if (entry.path === "/") continue;
    assert.ok(textInbound(entry.id) > 0 || relatedInbound.has(entry.path), `${entry.path}: на страницу нет ссылок`);
  }
});

test("подвал ведёт на хабы разделов, а не на каждую страницу", () => {
  const paths = new Set([...SEMANTIC_CORE.map((entry) => entry.path), "/blog"]);
  for (const group of SEMANTIC_FOOTER_GROUPS) assert.ok(paths.has(group.hub), `${group.id}: хаб ${group.hub}`);
});
