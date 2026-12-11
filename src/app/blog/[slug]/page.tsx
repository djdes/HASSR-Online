import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, Clock } from "lucide-react";
import { getSiteLocale } from "@/i18n/site-locale-server";
import { formatDate as localizedDate, type Locale } from "@/i18n/locales";
import { translatorFor } from "@/i18n/translator";
import { localizedHref } from "@/i18n/site-locale";
import { articleLanguageAlternates } from "@/lib/article-language-alternates";
import { alternateMarkdownPath, resolveBlogArticleView } from "@/lib/promo-cache";
import { loadMessages } from "@/i18n/messages";
import { journalTitle } from "@/i18n/journal-presentation";
import { PublicHeader, PublicFooter } from "@/components/public/public-chrome";
import { PublicBreadcrumbs } from "@/components/public/public-breadcrumbs";
import { ArticleRenderer } from "@/components/public/article-renderer";
import { semanticArticleBlocks, semanticBlogPage, semanticLinkedParagraphs } from "@/content/semantic-core/blog";
import { SemanticRelated } from "@/components/public/semantic-article";
import { articleTextLinks } from "@/content/semantic-core/links";
import { isArticleBlockArray } from "@/lib/article-blocks";
import { relatedJournalCodes } from "@/lib/blog-related-journals";
import { JOURNAL_INFO } from "@/content/journal-info";
import { ACTIVE_JOURNAL_CATALOG } from "@/lib/journal-catalog";
import { journalHeadline } from "@/lib/journal-headline";
import { JOURNAL_SEO } from "@/content/journal-seo";
import { jsonLdSafeString } from "@/lib/json-ld";
import {
  DEFAULT_TWITTER_CARD,
  } from "@/lib/meta-defaults";
import { ogImages, twitterImages } from "@/lib/og-image";
import { JOURNALS_TOTAL } from "@/lib/journal-catalog";
import { TRIAL_DAYS } from "@/lib/tariff-plans";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function formatDate(date: Date | null, locale: Locale) {
  if (!date) return "";
  return localizedDate(locale, date, "Europe/Moscow", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const locale = await getSiteLocale();
  const t = await translatorFor(locale);
  const resolved = await resolveBlogArticleView(slug, locale, new Date());
  if (!resolved) {
    return { title: { absolute: t("blogChrome.article.notFoundTitle") } };
  }
  const { source, article, scheduled } = resolved;
  const localizedPath = localizedHref(`/blog/${slug}`, locale);
  const url = `https://wesetup.ru${localizedPath}`;
  return {
    // article.title уже самостоятельный, layout.template добавит — WeSetup.
    // Статьи из семантического ядра: свои title и description (только RU).
    title: semanticBlogPage(slug, locale)?.title ?? article.title,
    description: semanticBlogPage(slug, locale)?.description ?? article.excerpt,
    keywords: article.displayTags,
    alternates: {
      canonical: url,
      languages: articleLanguageAlternates(source, source.translations),
      types: { "text/markdown": `https://wesetup.ru${alternateMarkdownPath(localizedPath)}` },
    },
    ...(article.translationMissing || scheduled ? { robots: { index: false, follow: true } } : {}),
    openGraph: {
      type: "article",
      locale: { ru: "ru_RU", en: "en_GB", uz: "uz_UZ", tg: "tg_TJ", hy: "hy_AM", ky: "ky_KG", de: "de_DE", fr: "fr_FR" }[article.contentLocale],
      siteName: "WeSetup",
      url,
      title: article.title,
      description: article.excerpt,
      images: ogImages({ title: article.title, subtitle: article.excerpt, kind: "article" }),
      publishedTime: article.publishedAt?.toISOString(),
    },
    twitter: {
      card: DEFAULT_TWITTER_CARD,
      title: article.title,
      description: article.excerpt,
      images: twitterImages({ title: article.title, subtitle: article.excerpt, kind: "article" }),
    },
  };
}

export default async function BlogArticlePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const locale = await getSiteLocale();
  const resolved = await resolveBlogArticleView(slug, locale, new Date());
  if (!resolved) notFound();
  const { article, related } = resolved;
  const t = await translatorFor(locale);
  const messages = await loadMessages(locale);

  const body = isArticleBlockArray(article.body) ? article.body : [];
  // Текст по семантическому ядру — продолжением статьи (спека semantic-core-2026-12).
  const semantic = semanticBlogPage(slug, locale);
  // Перелинковка: фразы с названиями журналов и документов ядра в абзацах
  // статьи становятся ссылками (RU). У статей ядра дополнение размечено
  // общим планом — его ссылки не повторяем в теле статьи.
  const semanticLinked = semantic ? semanticLinkedParagraphs(semantic.page.id) : undefined;
  const linked =
    locale === "ru"
      ? new Map([
          ...articleTextLinks(
            body.flatMap((block) => (block.type === "p" ? [block.text] : [])),
            `/blog/${slug}`,
            new Set([...(semanticLinked?.values() ?? [])].flatMap((segments) => segments.flatMap((segment) => (typeof segment === "string" ? [] : [segment.href])))),
          ),
          ...(semanticLinked ?? []),
        ])
      : semanticLinked;

  // Вопросы берём из блоков статьи, а не выводим из заголовков: в этих
  // статьях заголовки называют разделы, а не спрашивают.
  // Вопросы из дополнения по семантическому ядру видны в статье — и в разметке.
  const faqItems = [...body, ...(semantic ? semanticArticleBlocks(semantic.page) : [])].flatMap((block) =>
    block.type === "faq" ? block.items : []
  );
  const faqLd =
    faqItems.length > 0
      ? {
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: faqItems.map((item) => ({
            "@type": "Question",
            name: item.q,
            acceptedAnswer: { "@type": "Answer", text: item.a },
          })),
        }
      : null;

  // Журналы, о которых статья написана. Раньше единственная
  // перелинковка вела на другие статьи блога, и весь внутренний вес
  // оставался внутри блога — на страницах, которые не ранжируются.
  // Каталог, который ранжируется, из блога не получал ничего.
  const journalLinks = relatedJournalCodes(slug)
    .map((code) => {
      const info = JOURNAL_INFO[code];
      if (!info) return null;
      return {
        code,
        name: journalTitle(locale, messages.journals.names, code, journalHeadline(
          JOURNAL_SEO[code]?.title,
          ACTIVE_JOURNAL_CATALOG.find((j) => j.code === code)?.name,
          info.tagline
        )),
        tagline: Object.hasOwn(messages.journalInfoTaglines, code)
          ? messages.journalInfoTaglines[code as keyof typeof messages.journalInfoTaglines]
          : info.tagline,
      };
    })
    .filter((item): item is { code: string; name: string; tagline: string } => item !== null);

  // Похожие статьи уже отобраны по пересечению тегов из JSON-снапшота блога (0 SELECT).

  // E20: schema.org Article markup для расширенных snippet'ов в Google.
  // Per Google docs, Article requires `image` field — без него карточка
  // не попадает в Article rich result. /og-default — 1200×630 brand-hero,
  // лучше для Article rich-snippet чем квадрат icon-512. Когда у статей
  // появятся per-article designed hero-images, переключим.
  const articleJsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    inLanguage: article.contentLocale,
    headline: article.title,
    description: article.excerpt,
    image: ["https://wesetup.ru/og-default"],
    datePublished: article.publishedAt?.toISOString(),
    // dateModified берём из updatedAt, а не из даты публикации: иначе
    // правка статьи не видна поисковику как обновление, и в карте сайта
    // (sitemap.ts уже отдаёт updatedAt) стоит одна дата, а в разметке
    // страницы — другая. Расхождение снижает доверие к обеим.
    dateModified: (article.updatedAt ?? article.publishedAt)?.toISOString(),
    author: {
      "@type": "Organization",
      name: "WeSetup",
      url: "https://wesetup.ru",
    },
    publisher: {
      "@type": "Organization",
      name: "WeSetup",
      logo: {
        "@type": "ImageObject",
        url: "https://wesetup.ru/icons/icon-512.png",
        width: 512,
        height: 512,
      },
    },
    keywords: article.displayTags.join(", "),
    mainEntityOfPage: {
      "@type": "WebPage",
      "@id": `https://wesetup.ru${localizedHref(`/blog/${slug}`, locale)}`,
    },
  };

  return (
    <div className="min-h-screen bg-white text-[#0b1024]">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdSafeString(articleJsonLd) }}
      />
      {/* FAQPage только когда в статье реально есть блок вопросов:
          пустая или выдуманная разметка хуже её отсутствия. */}
      {faqLd ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdSafeString(faqLd) }}
        />
      ) : null}
      <PublicHeader activeSection="blog" />

      <main id="main-content">
      <article className="mx-auto max-w-[760px] px-6 py-10 md:py-14">
        <PublicBreadcrumbs
          tone="light"
          items={[{ name: t("blogChrome.article.blogBreadcrumb"), href: localizedHref("/blog", locale) }, { name: article.title }]}
        />

        <div className="mt-6 flex flex-wrap items-center gap-2 text-[12px] text-[#6f7282]">
          {article.displayTags.slice(0, 4).map((t) => (
            <span
              key={t}
              className="rounded-full bg-[#f5f6ff] px-2.5 py-1 text-[#3848c7]"
            >
              {t}
            </span>
          ))}
          <span className="inline-flex items-center gap-1">
            <Clock className="size-3.5" /> {t("blogChrome.article.readMinutes", { minutes: article.readMinutes })}
          </span>
          <span>· <time dateTime={article.publishedAt.toISOString()}>{formatDate(article.publishedAt, locale)}</time></span>
        </div>

        <h1 lang={article.contentLocale} className="mt-4 text-[36px] font-semibold leading-[1.1] tracking-[-0.02em] md:text-[44px]">
          {semantic?.h1 ?? article.title}
        </h1>
        <p lang={article.contentLocale} className="mt-5 text-[18px] leading-[1.6] text-[#3c4053]">
          {article.excerpt}
        </p>

        <div lang={article.contentLocale} className="mt-10 border-t border-[#ececf4] pt-8">
          <ArticleRenderer blocks={semantic ? [...body, ...semanticArticleBlocks(semantic.page)] : body} linked={linked} />
          {semantic ? <SemanticRelated id={semantic.page.id} className="mt-10 rounded-3xl border border-[#ececf4] bg-[#fafbff] p-5 sm:p-7" /> : null}
        </div>

        <div className="mt-10 rounded-3xl bg-gradient-to-br from-[#0b1024] via-[#1a234a] to-[#3848c7] p-5 text-center text-white shadow-[0_20px_60px_-30px_rgba(11,16,36,0.55)] sm:mt-14 sm:p-8">
          <div className="text-[22px] font-semibold tracking-tight">
            {t("blogChrome.article.ctaTitle")}
          </div>
          <p className="mx-auto mt-2 max-w-[480px] text-[14px] text-white/70">
            {t("blogChrome.article.ctaDescription", { journalCount: JOURNALS_TOTAL, trialDays: TRIAL_DAYS })}
          </p>
          <Link
            href={localizedHref("/register", locale)}
            className="mt-5 inline-flex items-center gap-2 rounded-2xl bg-white px-5 py-3 text-[14px] font-medium text-[#0b1024] shadow-[0_10px_30px_-12px_rgba(0,0,0,0.45)] transition-transform hover:-translate-y-0.5"
          >
            {t("blogChrome.article.ctaButton")}
            <ArrowRight className="size-4 text-[#5566f6]" />
          </Link>
        </div>
      </article>

      {journalLinks.length > 0 && (
        <section className="mx-auto max-w-[1200px] px-4 pb-10 sm:px-6">
          <h2 className="text-[13px] font-medium uppercase tracking-[0.18em] text-[#6f7282]">
            {t("blogChrome.article.journalsHeading")}
          </h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {journalLinks.map((item) => (
              <Link
                key={item.code}
                href={`/journals-info/${item.code}`}
                className="group rounded-3xl border border-[#ececf4] bg-white p-5 transition-all duration-150 hover:-translate-y-0.5 hover:border-[#5566f6]/40"
              >
                <div className="text-[15px] font-semibold leading-snug text-[#0b1024] group-hover:text-[#3848c7]">
                  {item.name}
                </div>
                <p className="mt-1.5 line-clamp-2 text-[13px] leading-[1.5] text-[#6f7282]">
                  {item.tagline}
                </p>
              </Link>
            ))}
          </div>
        </section>
      )}

      {related.length > 0 && (
        <section className="mx-auto max-w-[1200px] px-4 pb-10 sm:px-6 sm:pb-16">
          <h2 className="text-[13px] font-medium uppercase tracking-[0.18em] text-[#6f7282]">
            {t("blogChrome.article.relatedHeading")}
          </h2>
          <div className="mt-4 grid gap-5 md:grid-cols-3">
            {related.map((r) => (
              <Link
                key={r.slug}
                href={localizedHref(`/blog/${r.slug}`, locale)}
                className="group rounded-3xl border border-[#ececf4] bg-white p-6 transition-all hover:-translate-y-0.5 hover:border-[#5566f6]/40"
              >
                <div className="text-[12px] text-[#6f7282]">
                  {formatDate(r.publishedAt, locale)} · {t("blogChrome.article.readMinutes", { minutes: r.readMinutes })}
                </div>
                <div className="mt-2 text-[17px] font-semibold leading-snug group-hover:text-[#3848c7]">
                  {r.title}
                </div>
                <p className="mt-2 line-clamp-2 text-[13px] text-[#6f7282]">
                  {r.excerpt}
                </p>
              </Link>
            ))}
          </div>
        </section>
      )}
      </main>

      <PublicFooter />
    </div>
  );
}
