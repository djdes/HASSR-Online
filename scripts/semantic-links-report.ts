/**
 * Отчёт перелинковки ядра: ссылки из текста и «связанные страницы».
 *   npx tsx scripts/semantic-links-report.ts [--verbose]
 */
import { SEMANTIC_CORE } from "../src/content/semantic-core/map";
import { relatedPages, textInbound, textLinks } from "../src/content/semantic-core/links";

const verbose = process.argv.includes("--verbose");
const t0 = Date.now();
const related = new Map<string, number>();
for (const entry of SEMANTIC_CORE) {
  for (const segments of textLinks(entry.id).values()) {
    for (const segment of segments) if (typeof segment !== "string" && verbose) console.log(`${entry.id} → ${segment.href} «${segment.text}»`);
  }
  const rel = relatedPages(entry.id);
  if (verbose) console.log(`${entry.id} связанные: ${rel.map((r) => r.href).join(", ")}`);
  for (const r of rel) related.set(r.href, (related.get(r.href) ?? 0) + 1);
}
console.log(`план за ${Date.now() - t0} мс`);
for (const entry of SEMANTIC_CORE) {
  console.log(`текст ${String(textInbound(entry.id)).padStart(2)}  связ ${String(related.get(entry.path) ?? 0).padStart(2)}  ${entry.path}`);
}
