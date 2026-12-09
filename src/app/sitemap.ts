import { JOURNAL_PAGES_UPDATED } from "@/content/journal-page-content";
import { SAMPLE_JOURNAL_CODES } from "@/lib/journal-sample-fixtures";
import type { MetadataRoute } from "next";
import { JOURNAL_INFO } from "@/content/journal-info";
import { FEATURES_ORDER } from "@/content/features";
import { NICHES } from "@/components/landing/niche-landing";
import { SEO_LANDINGS } from "@/components/landing/seo-journal-landing";
import { SEMANTIC_CORE } from "@/content/semantic-core/map";
import { CITY_ORDER } from "@/content/cities";
import { COMPARISON_ORDER } from "@/content/comparisons";
import { GLOSSARY } from "@/content/glossary";
import { KB_ARTICLES } from "@/content/kb/articles";
import { publicLocaleRoute, indexedLocalesForPath, localizedHref, siteLanguageAlternates } from "@/i18n/site-locale";
import { articleLanguageAlternates } from "@/lib/article-language-alternates";
import { articleLastModified, newestArticleDate } from "@/lib/article-visibility";
import { readPromoSitemapArticles } from "@/lib/promo-cache";

/**
 * Dynamic sitemap for crawlers. Combines:
 * - Static public pages (landing, blog list, journals-info list)
 * - All 34 /journals-info/[code] entries
 * - /features index + 8 /features/[slug] entries
 * - Every published blog article
 *
 * Rebuilt on each request because `dynamic = "force-dynamic"` is set
 * across the app — sitemap would otherwise cache stale article lists.
 *
 * `lastModified` — только настоящая дата: у статей — правка или публикация,
 * у /blog — самая свежая статья. У страниц из кода даты нет, и выдумывать её
 * нельзя: раньше здесь стояло время старта процесса, и каждая выкладка
 * «меняла» все 300+ страниц — поисковики перестают верить такому полю.
 * Статьи с будущей датой публикации появляются здесь в свой день.
 */
export const dynamic = "force-dynamic";
export const revalidate = 0;

const SITE = "https://wesetup.ru";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const articles = await readPromoSitemapArticles(new Date()).catch(() => []);

  const staticPages: MetadataRoute.Sitemap = [
    { url: `${SITE}/`, changeFrequency: "weekly", priority: 1.0 },
    { url: `${SITE}/blog`, ...lastModifiedOf(newestArticleDate(articles)), changeFrequency: "weekly", priority: 0.8 },
    { url: `${SITE}/journals-info`, changeFrequency: "monthly", priority: 0.9 },
    { url: `${SITE}/about` },
    { url: `${SITE}/delete-account`, changeFrequency: "yearly", priority: 0.2 },
    // Хаб бланков: закрывает запросы «журнал X бланк скачать». Сами
    // файлы лежат под /api/ и закрыты в robots.ts — это намеренно,
    // иначе в выдачу попадал бы PDF вместо страницы.
    { url: `${SITE}/blanki`, changeFrequency: "monthly", priority: 0.9 },
    { url: `${SITE}/prikazy`, changeFrequency: "monthly", priority: 0.9 },
    { url: `${SITE}/uslugi`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${SITE}/whats-new`, changeFrequency: "weekly", priority: 0.6 },
    { url: `${SITE}/developers`, changeFrequency: "monthly", priority: 0.6 },
    // Индекс возможностей: до 2026-09-08 страницы `/features` не
    // существовало (были только детальные `/features/[slug]`), и ссылка
    // с /pricing вела в 404.
    { url: `${SITE}/features`, changeFrequency: "monthly", priority: 0.8 },
    // /pricing — высоко-конверсионная страница (ROI калькулятор + тарифы),
    // высокий приоритет для индексации. Раньше отсутствовала в sitemap'е.
    { url: `${SITE}/pricing`, changeFrequency: "monthly", priority: 0.85 },
    { url: `${SITE}/partners`, changeFrequency: "monthly", priority: 0.6 },
    // Оффер «журналы заполняются сами» и ответ про безопасность данных (2026-11-01).
    { url: `${SITE}/avtozapolnenie`, changeFrequency: "monthly", priority: 0.85 },
    { url: `${SITE}/security`, changeFrequency: "yearly", priority: 0.5 },
    { url: `${SITE}/reestr-po`, changeFrequency: "monthly", priority: 0.7 },
    // Норматив, под который ведутся журналы (2026-11-01).
    { url: `${SITE}/sanpin-2-3-2-4-4282-26`, changeFrequency: "monthly", priority: 0.8 },
    // /login и /register в sitemap не входят: это служебные экраны без
    // контента под запрос. Их присутствие размывает краулинговый бюджет
    // и тянет вниз среднее качество набора страниц. Индексации они не
    // требуют — вход всегда происходит по прямой ссылке или из шапки.
    { url: `${SITE}/oferta`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${SITE}/privacy`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${SITE}/setup-helper/privacy`, changeFrequency: "yearly", priority: 0.2 },
    { url: `${SITE}/setup-helper/google-play-authorization`, changeFrequency: "yearly", priority: 0.2 },
    { url: `${SITE}/terms`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${SITE}/consent`, changeFrequency: "yearly", priority: 0.3 },
  ];

  // Страницы журналов: дата — последняя правка их текстов (не время сборки),
  // картинка — сам бланк для поиска по картинкам (seo-speed-pack-2026-11).
  const sampleCodes = new Set<string>(SAMPLE_JOURNAL_CODES);
  const journalPages: MetadataRoute.Sitemap = Object.keys(JOURNAL_INFO).map(
    (code) => ({
      url: `${SITE}/journals-info/${code}`,
      lastModified: new Date(`${JOURNAL_PAGES_UPDATED}T00:00:00Z`),
      changeFrequency: "monthly",
      priority: 0.75,
      ...(sampleCodes.has(code) ? { images: [`${SITE}/journal-preview/${code}.webp`] } : {}),
    })
  );

  const featurePages: MetadataRoute.Sitemap = FEATURES_ORDER.map((slug) => ({
    url: `${SITE}/features/${slug}`,
    changeFrequency: "monthly",
    priority: 0.65,
  }));

  const articlePages: MetadataRoute.Sitemap = articles.map((a) => ({
    url: `${SITE}/blog/${a.slug}`,
    ...lastModifiedOf(articleLastModified(a)),
    changeFrequency: "monthly",
    priority: 0.6,
    alternates: { languages: articleLanguageAlternates(a, a.translations) },
  }));

  // E19 — niche-лендинги (/dlya-kafe, /dlya-bara, /dlya-otelya, /dlya-azs
  // и т.д.). Итерируем весь словарь NICHES, поэтому новые сферы
  // (посадочные /dlya-*) попадают в sitemap автоматически при добавлении
  // записи в NICHES — отдельно перечислять URL не нужно.
  const nichePages: MetadataRoute.Sitemap = Object.keys(NICHES).map((slug) => ({
    url: `${SITE}/${slug}`,
    changeFrequency: "monthly",
    priority: 0.85,
  }));

  // E17 — SEO-лендинги под ключевые запросы (журнал ХАССП и т.д.)
  const seoPages: MetadataRoute.Sitemap = Object.keys(SEO_LANDINGS).map(
    (slug) => ({
      url: `${SITE}/${slug}`,
      changeFrequency: "monthly",
      priority: 0.85,
    }),
  );

  // Контентные SEO-страницы: города, глоссарий, сравнения, калькуляторы.
  const contentPages: MetadataRoute.Sitemap = [
    { url: `${SITE}/glossary`, changeFrequency: "monthly", priority: 0.7 },
    ...GLOSSARY.map((t) => ({ url: `${SITE}/glossary/${t.slug}`, changeFrequency: "yearly" as const, priority: 0.5 })),
    { url: `${SITE}/baza-znaniy`, changeFrequency: "monthly", priority: 0.7 },
    ...KB_ARTICLES.map((a) => ({ url: `${SITE}/baza-znaniy/${a.slug}`, changeFrequency: "monthly" as const, priority: 0.5 })),
    { url: `${SITE}/compare`, changeFrequency: "monthly", priority: 0.7 },
    ...COMPARISON_ORDER.map((slug) => ({ url: `${SITE}/compare/${slug}`, changeFrequency: "monthly" as const, priority: 0.75 })),
    { url: `${SITE}/calc/journals`, changeFrequency: "monthly", priority: 0.75 },
    { url: `${SITE}/calc/fines`, changeFrequency: "monthly", priority: 0.75 },
    ...CITY_ORDER.map((slug) => ({ url: `${SITE}/v/${slug}`, changeFrequency: "monthly" as const, priority: 0.7 })),
  ];

  // Новые страницы семантического ядра (спека semantic-core-2026-12): только
  // русская версия — у других языков этих адресов нет.
  const semanticPages: MetadataRoute.Sitemap = SEMANTIC_CORE.filter(
    (entry) => entry.kind === "journal-new" || entry.kind === "page-new",
  ).map((entry) => ({
    url: `${SITE}${entry.path}`,
    changeFrequency: "monthly",
    priority: entry.group === "journals" ? 0.85 : 0.75,
    alternates: { languages: { ru: `${SITE}${entry.path}` } },
  }));

  const pages: MetadataRoute.Sitemap = [
    ...staticPages,
    ...semanticPages,
    ...journalPages,
    ...featurePages,
    ...articlePages,
    ...nichePages,
    ...seoPages,
    ...contentPages,
  ];
  return pages.flatMap((page) => {
    const pathname = new URL(page.url).pathname;
    if (!publicLocaleRoute(pathname)) return [page];
    const alternates = page.alternates ?? { languages: siteLanguageAlternates(pathname) };
    return indexedLocalesForPath(pathname)
      .filter(locale => Boolean(alternates.languages?.[locale]))
      .map(locale => ({ ...page, url: `${SITE}${localizedHref(pathname, locale)}`, alternates }));
  });
}

/** Поле `lastModified` только при известной дате — иначе тега <lastmod> нет. */
function lastModifiedOf(date: Date | undefined): { lastModified?: Date } {
  return date ? { lastModified: date } : {};
}
