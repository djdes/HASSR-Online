/**
 * Проверка текстов семантического ядра: какие запросы страницы ещё не
 * встретились в тексте, повторы предложений, длина title/description.
 *
 *   npx tsx scripts/semantic-core-check.ts               — сводка по всем
 *   npx tsx scripts/semantic-core-check.ts finished_product cleaning
 *                                                        — подробно по страницам
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import core from "../src/content/semantic-core/core.json";
import { MAX_BIGRAM_DENSITY, coverage, overstuffedSentences, repeatedSentences, textChunks, topBigram } from "../src/content/semantic-core/coverage";
import { SEMANTIC_H1 } from "../src/content/semantic-core/map";
import type { SemanticCoreEntry, SemanticPageText } from "../src/content/semantic-core/types";

const entries = core as SemanticCoreEntry[];

async function loadPage(id: string): Promise<SemanticPageText | null> {
  const file = path.resolve("src/content/semantic-core/pages", `${id}.ts`);
  if (!existsSync(file)) return null;
  const mod = (await import(pathToFileURL(file).href)) as { PAGE?: SemanticPageText; default?: { PAGE?: SemanticPageText } };
  return mod.PAGE ?? mod.default?.PAGE ?? null;
}

async function main() {
  const wanted = process.argv.slice(2);
  const detailed = wanted.length > 0;
  const list = detailed ? entries.filter((entry) => wanted.includes(entry.id)) : entries;
  let totalMissing = 0;
  for (const entry of list) {
    const page = await loadPage(entry.id);
    if (!page) {
      console.log(`✗ ${entry.id}: нет файла pages/${entry.id}.ts`);
      totalMissing += entry.queries.length;
      continue;
    }
    const chunks = textChunks(page, [SEMANTIC_H1[entry.id] ?? entry.h1]);
    const report = coverage(entry.queries.map(([query]) => query), chunks, page.skipped);
    const repeats = repeatedSentences(chunks);
    const words = chunks.join(" ").split(/\s+/).length;
    const skipLimit = Math.max(2, Math.floor(entry.queries.length * 0.1));
    const problems: string[] = [];
    if (report.missing.length) problems.push(`не хватает ${report.missing.length}`);
    if (report.skipped.length > skipLimit) problems.push(`пропущено ${report.skipped.length} > ${skipLimit}`);
    if (repeats.length) problems.push(`повторов ${repeats.length}`);
    const stuffed = overstuffedSentences(chunks);
    if (stuffed.length) problems.push(`переспам в предложениях: ${stuffed.length}`);
    const bigram = topBigram(chunks);
    if (bigram.words >= 300 && bigram.percent > MAX_BIGRAM_DENSITY) problems.push(`«${bigram.bigram}» ${bigram.percent}%`);
    if (page.title && page.title.length > 50) problems.push(`title ${page.title.length} > 50`);
    if (page.description && (page.description.length < 70 || page.description.length > 160)) problems.push(`description ${page.description.length}`);
    const unknownSkips = Object.keys(page.skipped ?? {}).filter((query) => !entry.queries.some(([q]) => q === query));
    if (unknownSkips.length) problems.push(`в skipped запросы не из ядра: ${unknownSkips.length}`);
    totalMissing += report.missing.length;
    console.log(
      `${problems.length ? "✗" : "✓"} ${entry.id}: ${report.covered.length}/${entry.queries.length} запросов, ${words} слов${problems.length ? ` — ${problems.join(", ")}` : ""}`,
    );
    if (detailed) {
      for (const query of report.missing) console.log(`    нет: ${query}`);
      for (const sentence of repeats) console.log(`    повтор: ${sentence}`);
      for (const sentence of stuffed) console.log(`    переспам: ${sentence}`);
      console.log(`    частая пара: «${bigram.bigram}» ${bigram.count} раз, ${bigram.percent}% из ${bigram.words} слов`);
      for (const query of unknownSkips) console.log(`    лишний skip: ${query}`);
    }
  }
  if (!detailed) console.log(`\nВсего не хватает: ${totalMissing}`);
}

void main();
