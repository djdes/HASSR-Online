/**
 * Хэш русского исходника статьи блога для переводов
 * (`src/content/article-translations/<locale>/<slug>.json`, поле `sourceHash`).
 *
 *   npx tsx scripts/article-source-hash.ts <slug>   — хэш и исходник статьи JSON-ом
 */
import { readSeedArticles } from "./lib/read-seed-articles";
import { articleSourceHash } from "../src/lib/article-localization";

async function main() {
  const slug = process.argv[2];
  const article = (await readSeedArticles()).find((item) => item.slug === slug);
  if (!article) throw new Error(`Статья ${slug} не найдена в prisma/seed-articles.ts`);
  console.log(JSON.stringify({ sourceHash: articleSourceHash(article), title: article.title, excerpt: article.excerpt, tags: article.tags, body: article.body }, null, 2));
}

void main();
