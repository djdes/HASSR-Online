/** node --env-file=.env --import tsx scripts/collect-similarweb-intelligence.ts [--domains=a.ru,b.ru] */
import { db } from "../src/lib/db";
import { buildDefaultCandidateSitePages, normalizeDomainName } from "../src/lib/seo/gogetlinks-planner";
import { decodeSimilarwebClustersPayload, encodeSimilarwebClustersPayload } from "../src/lib/seo/similarweb-client";
import { fetchSimilarwebSnapshotViaApiAnything } from "../src/lib/seo/similarweb-client.server";
import { DEFAULT_SIMILARWEB_SNAPSHOTS } from "../src/lib/seo/similarweb-seed";
import type { Prisma } from "@prisma/client";

async function main() {
  const previous = await db.seoCompetitorSnapshot.findMany({ orderBy: { createdAt: "desc" } });
  const supplied = process.argv.find((arg) => arg.startsWith("--domains="))?.slice(10).split(",");
  const discovered = previous.flatMap((s) => decodeSimilarwebClustersPayload(s.clusters).telemetry.similarSites?.map((d) => d.domain) ?? []);
  const domains = [...new Set((supplied ?? [
    ...DEFAULT_SIMILARWEB_SNAPSHOTS.map((s) => s.domain),
    ...previous.map((s) => s.domain),
    ...discovered,
  ]).map(normalizeDomainName).filter(Boolean))].slice(0, 30);
  const articles = await db.article.findMany({ where: { publishedAt: { not: null } }, select: { slug: true, title: true, tags: true } });
  const candidatePages = buildDefaultCandidateSitePages(articles.map((a) => ({ url: `/blog/${a.slug}`, title: a.title, keywords: a.tags })));
  const results: Array<Record<string, unknown>> = [];
  for (const domain of domains) {
    try {
      const fetched = await fetchSimilarwebSnapshotViaApiAnything(domain, { candidatePages });
      const { sourceKind, telemetry, clusters, ...values } = fetched;
      const data = {
        ...values, sourceKind: sourceKind ?? "api_anything",
        clusters: encodeSimilarwebClustersPayload(clusters, telemetry) as Prisma.InputJsonValue,
      };
      await db.seoCompetitorSnapshot.upsert({
        where: { domain_periodLabel: { domain, periodLabel: data.periodLabel } },
        create: data, update: { ...data, createdAt: new Date() },
      });
      const row = { domain, status: "saved", keywords: clusters.length, ...telemetry?.collection };
      results.push(row);
      console.log(JSON.stringify(row));
    } catch (error) {
      const row = { domain, status: "failed", error: error instanceof Error ? error.message : "Collection failed" };
      results.push(row);
      console.log(JSON.stringify(row));
    }
  }
  console.log(JSON.stringify({ completedAt: new Date().toISOString(), domains: domains.length, results }));
  if (results.some((r) => r.status === "failed")) process.exitCode = 1;
}

main().catch((error) => { console.error(error instanceof Error ? error.message : "Collection failed"); process.exitCode = 1; }).finally(() => db.$disconnect());
