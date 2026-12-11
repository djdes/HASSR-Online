import { baseLocale } from "@/i18n/locales";
import Link from "@/components/i18n/localized-link";
import { notFound } from "next/navigation";
import {
  ArrowRight,
  BookOpenCheck,
  CheckCircle2,
  FileDown,
  Lightbulb,
  ScrollText,
} from "lucide-react";
import { PublicHeader, PublicFooter } from "@/components/public/public-chrome";
import { JournalScreenshot } from "@/components/public/journal-screenshot";
import { PublicBreadcrumbs } from "@/components/public/public-breadcrumbs";
import { journalFaqJsonLd } from "@/lib/journal-faq";
import { jsonLdSafeString } from "@/lib/json-ld";
import {
  DOCX_BLANK_CODES,
} from "@/lib/document-docx";
import { SAMPLE_JOURNAL_CODES } from "@/lib/journal-sample-fixtures";
import { getFillingGuide } from "@/lib/journal-filling-guides";
import { TRIAL_DAYS } from "@/lib/tariff-plans";
import { ogImageUrl } from "@/lib/og-image";
import { BlankDownloadButton } from "@/components/public/blank-download";
import { blankRegisterHref } from "@/lib/blank-download";
import { JOURNAL_PAGES_PUBLISHED, JOURNAL_PAGES_UPDATED, journalPageContent } from "@/content/journal-page-content";
import { journalFaqExtra } from "@/content/journal-faq-extra";
import { NICHES } from "@/content/niches";
import { defaultEnabledCodesFor, rulesFor } from "@/lib/sphere-journal-rules";
import {
  alternateMarkdownPath,
  readPromoJournalUsageCount,
  readPromoPublicReviews,
} from "@/lib/promo-cache";
import { Testimonials } from "@/components/landing/testimonials";
import { JournalStickyBar } from "@/components/public/journal-sticky-bar";
import { CallbackButton } from "@/components/public/callback-button";
import { BlankConstructor } from "@/components/public/blank-constructor";
import { journalCtaRu } from "@/content/journal-cta-ru";
import {
  JournalAudienceChips,
  JournalFinalCta,
  JournalFines,
  JournalSampleTable,
  JournalTextSections,
  JournalVideo,
} from "@/components/public/journal-page-sections";

import { createTranslator } from "use-intl/core";
import { getSiteLocale } from "@/i18n/site-locale-server";
import { loadMessages } from "@/i18n/messages";
import { localizedHref } from "@/i18n/site-locale";
import { presentPublicJournalDetail } from "@/i18n/public-journal-detail-presentation";
import { publicJournalDetailMetadata } from "@/i18n/public-journal-detail-metadata";
import { publicJournalDetailFaq } from "@/i18n/public-journal-detail-faq";
import { SemanticSections } from "@/components/public/semantic-article";
import {
  SemanticLandingPage,
  semanticLandingByPath,
  semanticLandingMetadata,
} from "@/components/public/semantic-landing-page";
import { SEMANTIC_PAGES } from "@/content/semantic-core/pages";
import { semanticH1 } from "@/content/semantic-core/map";
import {
  primarySeoLandingSlugForJournal,
  relatedBlogArticlesForJournal,
} from "@/lib/journal-crosslinks";

/** Журнал нужен нише: включён по умолчанию или рекомендован её сфере. */
function nicheUsesJournal(sphere: Parameters<typeof rulesFor>[0], code: string): boolean {
  return defaultEnabledCodesFor(sphere).includes(code) || rulesFor(sphere).electronicRecommended.includes(code);
}

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  const locale = await getSiteLocale();
  const { code } = await params;
  // Новые страницы семантического ядра в /journals-info/<слаг> — только RU.
  const landing = locale === "ru" ? semanticLandingByPath(`/journals-info/${code}`) : null;
  if (landing) return semanticLandingMetadata(landing);
  const meta = await publicJournalDetailMetadata(locale, code);
  if (!meta.alternates) return meta;
  // Title и description по семантическому ядру (русская версия).
  const semantic = locale === "ru" && Object.hasOwn(SEMANTIC_PAGES, code) ? SEMANTIC_PAGES[code] : null;
  if (semantic?.title) meta.title = semantic.title;
  if (semantic?.description) meta.description = semantic.description;
  const mdHref = `https://wesetup.ru${alternateMarkdownPath(localizedHref(`/journals-info/${code}`, locale))}`;
  return {
    ...meta,
    alternates: {
      ...meta.alternates,
      types: { ...meta.alternates.types, "text/markdown": mdHref },
    },
  };
}

/** Журналы с публичным образцом — страница серверная, импорт безопасен. */
const SAMPLE_CODES = new Set<string>(SAMPLE_JOURNAL_CODES);
/** «Этот журнал ведут N организаций» — от этого числа (меньше звучит слабо). */
const USAGE_SHOW_FROM = 20;
const DOCX_CODES = new Set<string>(DOCX_BLANK_CODES);

export default async function JournalInfoDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ download?: string; expired?: string }>;
}) {
  const { code } = await params;
  const locale = await getSiteLocale();
  const landing = locale === "ru" ? semanticLandingByPath(`/journals-info/${code}`) : null;
  if (landing) return <SemanticLandingPage landing={landing} />;
  const messages = await loadMessages(locale);
  const detail = presentPublicJournalDetail(messages, locale, code);
  if (!detail) notFound();
  const { info, seo, catalogName, related } = detail;
  // H1 и текст по семантическому ядру (спека semantic-core-2026-12) — RU.
  const semantic = locale === "ru" && Object.hasOwn(SEMANTIC_PAGES, code) ? SEMANTIC_PAGES[code] : null;
  const journalName = (locale === "ru" ? semanticH1(code) : null) ?? detail.name;
  const t = createTranslator({ locale, messages, namespace: "publicJournalIndex.detailCommon" });
  // Призывы с названием журнала вместо одной фразы на все 45 страниц — RU.
  const cta = locale === "ru" ? journalCtaRu(journalName, TRIAL_DAYS) : null;
  const relatedArticles = relatedBlogArticlesForJournal(code, locale);
  const primaryLandingSlug = locale === "ru" ? primarySeoLandingSlugForJournal(code) : null;
  const primaryLandingLabel =
    primaryLandingSlug && Object.hasOwn(messages.publicNavigation.journals, primaryLandingSlug)
      ? messages.publicNavigation.journals[primaryLandingSlug as keyof typeof messages.publicNavigation.journals]
      : null;
  const { download, expired } = await searchParams;
  // Общие вопросы шаблона + вопросы именно этого журнала в тех формулировках,
  // в каких их ищут (seo-speed-pack-2026-11, п. 14).
  const faq = [
    ...publicJournalDetailFaq(info, journalName, locale, messages),
    ...journalFaqExtra(code, baseLocale(locale)),
    ...(semantic?.faq ?? []),
  ];
  // Блоки вовлечения (спеки journal-page-engagement-2026-11,
  // journal-page-content-i18n-2026-11): образец, разделы и штрафы — на языке
  // сайта; ниши — только на ru; отзывы и счётчик — на всех языках.
  const pageContent = journalPageContent(code, baseLocale(locale));
  const audience =
    locale === "ru"
      ? Object.values(NICHES)
          .filter((niche) => nicheUsesJournal(niche.sphere, code))
          .slice(0, 8)
          .map((niche) => ({ slug: niche.slug, label: niche.navLabel }))
      : [];
  const [reviews, usage] = await Promise.all([
    readPromoPublicReviews(6).catch(() => []),
    readPromoJournalUsageCount(code).catch(() => 0),
  ]);
  const registerHref = blankRegisterHref({ target: { kind: "code", code } });
  // «Вам также пригодятся» в окне после скачивания (п. 20).
  const relatedForDownload = related.slice(0, 3).map((item) => ({ code: item.code, name: messages.journals.names[item.code as keyof typeof messages.journals.names] ?? item.tagline }));
  const hasSample = SAMPLE_CODES.has(code);
  const canonical = `https://wesetup.ru${localizedHref(`/journals-info/${code}`, locale)}`;
  const language = { ru: "ru-RU", en: "en-GB", uz: "uz-Latn", tg: "tg-TJ", hy: "hy-AM", ky: "ky-KG", de: "de-DE", fr: "fr-FR" }[locale];
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: seo?.title ?? info.tagline,
    description: seo?.description ?? info.why,
    // Article.image is required per Google rich-results spec — без него
    // карточка не попадает в Article rich result. /og-default — 1200×630
    // landscape brand-hero, лучше для rich-snippet чем квадрат
    // icon-512.png. См. blog/[slug] для идентичного фикса.
    image: [
      ogImageUrl({ title: seo?.title ?? info.tagline, subtitle: seo?.description ?? info.why, kind: "journal", locale }),
      // Сам бланк картинкой — для поиска по картинкам «бланк журнала …» (п. 10).
      ...(hasSample
        ? [{
            "@type": "ImageObject",
            url: `https://wesetup.ru/journal-preview/${code}.webp${locale === "ru" ? "" : `?locale=${locale}`}`,
            width: 1100,
            height: 778,
            caption: t("sampleImageAlt", { title: catalogName }),
          }]
        : []),
    ],
    // Дата и автор (п. 17): страницы журналов ведёт редакция WeSetup.
    datePublished: JOURNAL_PAGES_PUBLISHED,
    dateModified: JOURNAL_PAGES_UPDATED,
    author: { "@type": "Organization", name: t("editorialName"), url: "https://wesetup.ru" },
    url: canonical,
    inLanguage: language,
    keywords: seo?.keywords?.join(", "),
    mainEntityOfPage: canonical,
    publisher: {
      "@type": "Organization",
      name: "WeSetup",
      url: "https://wesetup.ru",
      logo: {
        "@type": "ImageObject",
        url: "https://wesetup.ru/icons/icon-512.png",
        width: 512,
        height: 512,
      },
    },
  };

  // HowTo — расширенный сниппет «как заполнять»: шаги и материалы из гайда
  // для новых сотрудников, того же, что показывается внутри формы.
  const guideCopy = createTranslator({ locale, messages, namespace: "journalFillingGuides" });
  const walkthroughCopy = createTranslator({ locale, messages, namespace: "journalControls.walkthroughs" });
  const guide = getFillingGuide(code, { guide: key => guideCopy(key), walkthrough: key => walkthroughCopy(key) });
  const howToLd = guide
    ? {
        "@context": "https://schema.org",
        "@type": "HowTo",
        name: t("howToTitle", { title: seo?.title ?? info.tagline }),
        description: guide.summary,
        inLanguage: language,
        supply: guide.materials.map((name) => ({ "@type": "HowToSupply", name })),
        step: guide.steps.map((step, index) => ({
          "@type": "HowToStep",
          position: index + 1,
          name: step.title,
          text: step.detail,
          url: `${canonical}#step-${index + 1}`,
        })),
      }
    : null;

  return (
    <div className="min-h-screen bg-white text-[#0b1024]">
      {howToLd ? (
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdSafeString(howToLd) }} />
      ) : null}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdSafeString(jsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLdSafeString(journalFaqJsonLd(faq)),
        }}
      />
      <PublicHeader activeSection="journals-info" />

      <main id="main-content">
      <section className="mx-auto max-w-[1200px] px-4 sm:px-6">
        <div className="relative overflow-hidden rounded-3xl bg-[#0b1024] px-5 py-10 text-white sm:px-6 sm:py-14 md:px-12 md:py-16">
          <div className="pointer-events-none absolute inset-0">
            <div className="absolute -left-24 -top-24 size-[380px] rounded-full bg-[#5566f6] opacity-40 blur-[120px]" />
            <div className="absolute -bottom-32 -right-32 size-[420px] rounded-full bg-[#7a5cff] opacity-30 blur-[140px]" />
          </div>
          <div className="relative">
            <PublicBreadcrumbs
              home={{ name: messages.publicFeatures.detail.home, href: localizedHref("/", locale) }}
              ariaLabel={messages.publicFeatures.detail.breadcrumbAria}
              items={[
                { name: t("breadcrumb"), href: localizedHref("/journals-info", locale) },
                { name: journalName },
              ]}
            />
            <div className="mt-5 inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[12px] font-medium uppercase tracking-[0.18em] text-white/80 backdrop-blur">
              <BookOpenCheck className="size-3.5" />
              {messages.publicJournalIndex.categories[info.category]}
            </div>
            {/* h1 — название журнала, а не tagline. Раньше здесь стояло
                описательное предложение с точкой («Акт списания
                продукции.»), в котором слова «журнал» не было вовсе,
                хотя <title> у страницы ключ-первый. Из-за расхождения
                Яндекс по запросам «журнал X» показывал сводную /blanki,
                а не саму страницу журнала (съём 2026-09-10). */}
            <h1 className="mt-4 max-w-[780px] text-[32px] font-semibold leading-[1.1] tracking-[-0.02em] md:text-[44px]">
              {journalName}
            </h1>
            <p className="mt-4 max-w-[720px] text-[16px] leading-[1.6] text-white/80 md:text-[18px]">
              {info.tagline} {info.why}
            </p>
            {/* Главные действия — на первом экране (анализ конкурентов
                2026-11-17): у haccp-online и well-clean «Скачать бланк» и
                «Попробовать» стоят в шапке, у нас до них нужно было листать. */}
            <div id="journal-hero-actions" className="mt-6 flex flex-wrap items-center gap-3" data-testid="journal-hero-actions">
              {SAMPLE_CODES.has(code) ? (
                <BlankDownloadButton
                related={relatedForDownload}
                  target={{ kind: "code", code }}
                  format="pdf"
                  title={catalogName}
                  place="journal-hero"
                  className="inline-flex h-12 items-center gap-2 rounded-2xl bg-white px-5 text-[15px] font-medium text-[#0b1024] transition-colors hover:bg-[#eef1ff]"
                >
                  <FileDown className="size-4 text-[#5566f6]" />
                </BlankDownloadButton>
              ) : null}
              <Link
                href={blankRegisterHref({ target: { kind: "code", code } })}
                data-testid="journal-hero-register"
                className="inline-flex h-12 items-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[15px] font-medium text-white shadow-[0_12px_36px_-12px_rgba(85,102,246,0.65)] transition-colors hover:bg-[#4a5bf0]"
              >
                {t("heroTry")}
                <ArrowRight className="size-4" />
              </Link>
              {/* Звонок — для тех, кому проще поговорить (conversion-pack-2026-11). */}
              <CallbackButton place="journal-hero" topic={catalogName} />
            </div>
            <p className="mt-3 text-[13px] text-white/60">
              {t("heroTrust", { trialDays: TRIAL_DAYS })}
              {usage >= USAGE_SHOW_FROM ? <> · {t("usageCount", { count: usage })}</> : null}
            </p>
            <p className="mt-1 text-[12px] text-white/45" data-testid="journal-updated">
              <time dateTime={JOURNAL_PAGES_UPDATED}>
                {t("updatedLine", {
                  date: new Intl.DateTimeFormat({ ru: "ru-RU", en: "en-GB", uz: "uz-Latn", tg: "tg-TJ", hy: "hy-AM", ky: "ky-KG", de: "de-DE", fr: "fr-FR" }[locale], { day: "numeric", month: "long", year: "numeric" }).format(new Date(`${JOURNAL_PAGES_UPDATED}T12:00:00Z`)),
                  author: t("editorialName"),
                })}
              </time>
            </p>
          </div>
        </div>
      </section>

      {audience.length ? (
        <section className="mx-auto max-w-[1200px] px-4 pt-6 sm:px-6">
          <JournalAudienceChips heading={t("audienceHeading")} niches={audience} />
        </section>
      ) : null}

      {seo?.seoIntro ? (
        <section className="mx-auto max-w-[1200px] px-4 pt-8 sm:px-6 sm:pt-10">
          <div className="rounded-3xl border border-[#ececf4] bg-[#fafbff] p-5 sm:p-7 md:p-8">
            <h2 className="mb-3 text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">
              {t("aboutHeading")}
            </h2>
            <p className="text-[16px] leading-[1.7] text-[#3c4053]">
              {seo.seoIntro}
            </p>
          </div>
        </section>
      ) : null}

      {/* Live screenshot of the authenticated journal page, captured by
          scripts/capture-screenshots.ts nightly. Falls back to a neutral
          skeleton when the file isn't on disk yet. */}
      <section className="mx-auto max-w-[1200px] px-4 pt-8 sm:px-6 sm:pt-10">
        <h2 className="mb-4 text-[12px] font-semibold uppercase tracking-[0.16em] text-[#6f7282]">
          {t("screenHeading")}
        </h2>
        <JournalScreenshot code={code} label={info.tagline} pendingLabel={t("screenshotPending")} />
      </section>

      {/* ОБРАЗЕЦ — показываем сам PDF, а не картинку с него. Встроенный
          файл всегда совпадает с тем, что скачается: отдельное превью
          пришлось бы перегенерировать при каждой правке бланка, и оно
          бы тихо разъехалось. На телефонах встроенный просмотр PDF
          работает не везде, поэтому под рамкой всегда есть кнопки. */}
      {SAMPLE_CODES.has(code) ? (
        <section className="mx-auto max-w-[1200px] px-4 pt-8 sm:px-6">
          <div className="overflow-hidden rounded-3xl border border-[#5566f6]/20 bg-gradient-to-br from-[#f5f6ff] to-white p-5 sm:p-6">
            <div className="flex flex-wrap items-start gap-4">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#5566f6] text-white">
                <FileDown className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-[15px] font-semibold text-[#0b1024]">
                  {t("sampleHeading")}
                </h2>
                <p className="mt-1 text-[13px] leading-[1.55] text-[#6f7282]">
                  {cta?.sampleDescription ?? t("sampleDescription")}
                </p>
              </div>
              <div className="flex gap-2">
                {/* Скачивание — после email (окно «Куда прислать шаблон?»);
                    встроенный просмотр ниже остаётся без почты. */}
                <BlankDownloadButton
                related={relatedForDownload}
                  target={{ kind: "code", code }}
                  format="pdf"
                  title={catalogName}
                  autoOpen={download === "pdf"}
                  expired={download === "pdf" && expired === "1"}
                  place="journal-page"
                  className="inline-flex h-11 items-center gap-1.5 rounded-2xl bg-[#5566f6] px-4 text-[14px] font-medium text-white shadow-[0_10px_30px_-12px_rgba(85,102,246,0.55)] transition-colors hover:bg-[#4a5bf0]"
                >
                  <FileDown className="size-4" />
                  PDF
                </BlankDownloadButton>
                {DOCX_CODES.has(code) ? (
                  <BlankDownloadButton
                related={relatedForDownload}
                    target={{ kind: "code", code }}
                    format="docx"
                    title={catalogName}
                    autoOpen={download === "docx"}
                    expired={download === "docx" && expired === "1"}
                    place="journal-page"
                    className="inline-flex h-11 items-center gap-1.5 rounded-2xl border border-[#dcdfed] bg-white px-4 text-[14px] font-medium text-[#0b1024] transition-colors hover:border-[#5566f6]/40 hover:bg-[#f5f6ff]"
                  >
                    <FileDown className="size-4 text-[#5566f6]" />
                    DOCX
                  </BlankDownloadButton>
                ) : null}
              </div>
            </div>

            {/* Предпросмотр — картинкой первой страницы (2026-11-17): встроенный
                PDF на телефонах не показывался, а на компьютере тянул весь
                файл. Картинка видна везде; целиком бланк — по ссылке. */}
            <a
              href={`/api/journal-samples/${code}/pdf?inline=1&blank=1&v=2${locale === "ru" ? "" : `&locale=${locale}`}`}
              target="_blank"
              rel="noopener"
              className="group mt-5 block overflow-hidden rounded-2xl border border-[#dcdfed] bg-white"
              data-testid="journal-sample-preview"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- отдаёт наш роут, размеры заданы */}
              <img
                src={`/journal-preview/${code}.webp${locale === "ru" ? "" : `?locale=${locale}`}`}
                alt={t("sampleImageAlt", { title: catalogName })}
                width={1100}
                height={778}
                loading="lazy"
                className="aspect-[1.414/1] w-full object-cover transition-opacity group-hover:opacity-90"
              />
            </a>
            <p className="mt-2 text-[12px] text-[#9b9fb3]">
              {t("sampleHelp")}
            </p>
          </div>
        </section>
      ) : null}

      {/* Конструктор бланка: свои колонки, строки и название — PDF через то же
          окно с почтой (спека journal-page-engagement-2026-11). */}
      {locale === "ru" && hasSample ? (
        <section className="mx-auto max-w-[1200px] px-4 pt-8 sm:px-6">
          <BlankConstructor code={code} title={catalogName} lead={cta?.constructorLead} />
        </section>
      ) : null}

      <section className="mx-auto max-w-[1200px] px-4 py-8 sm:px-6 sm:py-12">
        <div className="grid gap-6 md:grid-cols-[1fr_320px]">
          {/* MAIN */}
          <div className="min-w-0 space-y-8">
            {/* WHAT TO FILL */}
            <div className="rounded-3xl border border-[#ececf4] bg-white p-5 sm:p-7">
              <h2 className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.14em] text-[#3848c7]">
                <CheckCircle2 className="size-4" />
                {t("fieldsHeading")}
              </h2>
              <ul className="mt-4 space-y-2.5 text-[15px] leading-[1.6] text-[#3c4053]">
                {info.whatToFill.map((item, i) => (
                  <li key={i} className="flex gap-3">
                    <span className="mt-2 inline-block size-1.5 shrink-0 rounded-full bg-[#5566f6]" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>

            {pageContent?.sample ? <JournalSampleTable sample={pageContent.sample} heading={t("sampleRowsHeading")} /> : null}

            <JournalTextSections sections={pageContent?.sections} />

            {semantic ? <SemanticSections page={semantic} /> : null}

            {/* NORMATIVE */}
            <div className="rounded-3xl border border-[#ececf4] bg-white p-5 sm:p-7">
              <h2 className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.14em] text-[#3848c7]">
                <ScrollText className="size-4" />
                {t("normativeHeading")}
              </h2>
              <ul className="mt-4 space-y-2 text-[15px] text-[#3c4053]">
                {info.normative.map((n, i) => (
                  <li key={i}>
                    <span className="font-medium text-[#0b1024]">
                      {n.title}
                    </span>
                    {n.pointer ? (
                      <span className="text-[#6f7282]">, {n.pointer}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>

            {/* HOW TO FILL STEP-BY-STEP */}
            {guide && guide.steps.length > 0 && (
              <div className="rounded-3xl border border-[#ececf4] bg-white p-5 sm:p-7">
                <h2 className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.14em] text-[#3848c7]">
                  <BookOpenCheck className="size-4" />
                  {t("howToTitle", { title: journalName })}
                </h2>
                <p className="mt-3 text-[15px] leading-[1.6] text-[#3c4053]">
                  {guide.summary}
                </p>
                <ol className="mt-4 space-y-3 text-[15px] leading-[1.6] text-[#3c4053]">
                  {guide.steps.map((step, index) => (
                    <li
                      key={index}
                      id={`step-${index + 1}`}
                      className="flex gap-3 rounded-2xl border border-[#ececf4] bg-[#fafbff] p-3.5"
                    >
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[#5566f6] text-[12px] font-semibold text-white">
                        {index + 1}
                      </span>
                      <div>
                        <div className="font-semibold text-[#0b1024]">{step.title}</div>
                        <div className="mt-1 text-[14px] text-[#3c4053]">{step.detail}</div>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {/* TIPS */}
            {info.tips.length > 0 && (
              <div className="rounded-3xl border border-[#c8f0d5] bg-[#ecfdf5] p-5 sm:p-7">
                <div className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.14em] text-[#116b2a]">
                  <Lightbulb className="size-4" />
                  {t("benefitsHeading")}
                </div>
                <ul className="mt-4 space-y-2.5 text-[15px] leading-[1.6] text-[#116b2a]">
                  {info.tips.map((t, i) => (
                    <li key={i} className="flex gap-3">
                      <span className="mt-2 inline-block size-1.5 shrink-0 rounded-full bg-[#116b2a]" />
                      {t}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {pageContent?.fines ? <JournalFines fines={pageContent.fines} heading={t("finesHeading")} /> : null}

            {locale === "ru" ? <JournalVideo heading={t("videoHeading")} lead={cta?.videoLead ?? t("videoLead")} /> : null}
          </div>

          {/* SIDEBAR */}
          <aside className="space-y-5">
            <div className="rounded-3xl border border-[#ececf4] bg-[#fafbff] p-6">
              <div className="text-[15px] font-semibold text-[#0b1024]">
                {t("sidebarTitle")}
              </div>
              <Link
                href={blankRegisterHref({ target: { kind: "code", code } })}
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-[#5566f6] px-4 py-3 text-[14px] font-medium text-white shadow-[0_10px_30px_-12px_rgba(85,102,246,0.55)] transition-colors hover:bg-[#4a5bf0]"
              >
                {t("tryFree")}
                <ArrowRight className="size-4" />
              </Link>
              <p className="mt-3 text-[12px] leading-[1.5] text-[#6f7282]">
                {cta?.freeDescription ?? t("freeDescription", { trialDays: TRIAL_DAYS })}
              </p>
            </div>

            {related.length > 0 && (
              <div className="rounded-3xl border border-[#ececf4] bg-white p-6">
                <div className="text-[13px] font-medium uppercase tracking-[0.14em] text-[#6f7282]">
                  {t("relatedHeading")}
                </div>
                <ul className="mt-3 space-y-2">
                  {related.map((r) => (
                    <li key={r.code}>
                      <Link
                        href={`/journals-info/${r.code}`}
                        className="group flex flex-col gap-0.5 rounded-xl p-2 transition-colors hover:bg-[#f5f6ff]"
                      >
                        {/* Текст ссылки — название журнала, без служебного кода
                            (аудит SEO 2026-12-10, п. 4: код попадал в анкор). */}
                        <span className="text-[14px] font-medium text-[#0b1024] group-hover:text-[#3848c7]">
                          {(locale === "ru" ? semanticH1(r.code) : null) ??
                            messages.journals.names[r.code as keyof typeof messages.journals.names] ??
                            r.tagline}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {relatedArticles.length > 0 && (
              <div className="rounded-3xl border border-[#ececf4] bg-white p-6">
                <div className="text-[13px] font-medium uppercase tracking-[0.14em] text-[#6f7282]">
                  {t("articlesHeading")}
                </div>
                <ul className="mt-3 space-y-2">
                  {relatedArticles.map((art) => (
                    <li key={art.slug}>
                      <Link
                        href={`/blog/${art.slug}`}
                        className="group flex items-start justify-between gap-2 rounded-xl p-2 text-[14px] font-medium leading-[1.45] text-[#0b1024] transition-colors hover:bg-[#f5f6ff] hover:text-[#3848c7]"
                      >
                        <span>{art.title}</span>
                        <ArrowRight className="mt-0.5 size-4 shrink-0 text-[#9b9fb3] transition-transform group-hover:translate-x-0.5 group-hover:text-[#5566f6]" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="rounded-3xl border border-[#ececf4] bg-white p-6">
              <div className="text-[13px] font-medium uppercase tracking-[0.14em] text-[#6f7282]">
                {t("toolsHeading")}
              </div>
              <ul className="mt-3 space-y-1.5 text-[14px]">
                {primaryLandingSlug && primaryLandingLabel ? (
                  <li>
                    <Link
                      href={`/${primaryLandingSlug}`}
                      className="flex items-center justify-between gap-2 rounded-xl p-2 font-medium text-[#0b1024] transition-colors hover:bg-[#f5f6ff] hover:text-[#3848c7]"
                    >
                      <span>{t("landingGuidePrefix", { label: primaryLandingLabel })}</span>
                      <ArrowRight className="size-4 shrink-0 text-[#5566f6]" />
                    </Link>
                  </li>
                ) : null}
                <li>
                  <Link
                    href="/calc/journals"
                    className="flex items-center justify-between gap-2 rounded-xl p-2 font-medium text-[#0b1024] transition-colors hover:bg-[#f5f6ff] hover:text-[#3848c7]"
                  >
                    <span>{t("calcJournalsLink")}</span>
                    <ArrowRight className="size-4 shrink-0 text-[#9b9fb3]" />
                  </Link>
                </li>
                <li>
                  <Link
                    href="/blanki"
                    className="flex items-center justify-between gap-2 rounded-xl p-2 font-medium text-[#0b1024] transition-colors hover:bg-[#f5f6ff] hover:text-[#3848c7]"
                  >
                    <span>{t("printFormsLink")}</span>
                    <ArrowRight className="size-4 shrink-0 text-[#9b9fb3]" />
                  </Link>
                </li>
                <li>
                  <Link
                    href="/sanpin-2-3-2-4-4282-26"
                    className="flex items-center justify-between gap-2 rounded-xl p-2 font-medium text-[#0b1024] transition-colors hover:bg-[#f5f6ff] hover:text-[#3848c7]"
                  >
                    <span>{t("sanpinGuideLink")}</span>
                    <ArrowRight className="size-4 shrink-0 text-[#9b9fb3]" />
                  </Link>
                </li>
                <li>
                  <Link
                    href={locale === "ru" ? "/avtozapolnenie" : "/features/autofill"}
                    className="flex items-center justify-between gap-2 rounded-xl p-2 font-medium text-[#0b1024] transition-colors hover:bg-[#f5f6ff] hover:text-[#3848c7]"
                  >
                    <span>{t("autofillFeatureLink")}</span>
                    <ArrowRight className="size-4 shrink-0 text-[#9b9fb3]" />
                  </Link>
                </li>
              </ul>
            </div>
          </aside>
        </div>
      </section>

      {/* Вопросы собираются из полей самого журнала — графы, норматив,
          периодичность. Одинаковый блок на всех страницах журналов был бы дублем и
          только усилил бы причину, по которой поисковик выбирал сводную
          /blanki вместо профильных страниц. */}
      {reviews.length ? (
        <div data-testid="journal-reviews">
          <Testimonials reviews={reviews} locale={locale} sectionClassName="mx-auto max-w-[1200px] px-4 pb-12 sm:px-6" />
        </div>
      ) : null}

      <section className="mx-auto max-w-[860px] px-4 pb-12 sm:px-6">
        <h2 className="text-[26px] font-semibold tracking-[-0.02em]">
          {t("faqHeading")}
        </h2>
        <div className="mt-6 space-y-3">
          {faq.map((item) => (
            <details
              key={item.q}
              className="group rounded-2xl border border-[#ececf4] bg-white p-5 open:bg-[#fafbff]"
            >
              <summary className="cursor-pointer list-none text-[15px] font-medium text-[#0b1024] transition-colors duration-150 group-hover:text-[#5566f6]">
                {item.q}
              </summary>
              <p className="mt-3 text-[15px] leading-[1.65] text-[#3c4053]">
                {item.a}
              </p>
            </details>
          ))}
        </div>
      </section>

      <div id="journal-final-cta">
        <JournalFinalCta
          title={t("finalTitle")}
          body={cta?.finalBody ?? t("finalBody")}
          tryLabel={t("heroTry")}
          tryHref={registerHref}
          download={
            hasSample ? (
              <BlankDownloadButton
                related={relatedForDownload}
                target={{ kind: "code", code }}
                format="pdf"
                title={catalogName}
                place="journal-final"
                className="inline-flex h-12 items-center gap-2 rounded-2xl bg-white px-5 text-[15px] font-medium text-[#0b1024] transition-colors hover:bg-[#eef1ff]"
              >
                <FileDown className="size-4 text-[#5566f6]" />
              </BlankDownloadButton>
            ) : null
          }
        />
      </div>

      <JournalStickyBar watchId="journal-hero-actions" endId="journal-final-cta">
        {hasSample ? (
          <BlankDownloadButton
                related={relatedForDownload}
            target={{ kind: "code", code }}
            format="pdf"
            title={catalogName}
            place="journal-sticky"
            className="inline-flex h-11 items-center justify-center gap-1.5 rounded-2xl border border-[#dcdfed] bg-white px-3 text-[14px] font-medium text-[#0b1024]"
          >
            <FileDown className="size-4 text-[#5566f6]" />
          </BlankDownloadButton>
        ) : null}
        <Link
          href={registerHref}
          className="inline-flex h-11 items-center justify-center gap-1.5 rounded-2xl bg-[#5566f6] px-3 text-[14px] font-medium text-white"
        >
          {t("stickyTry")}
          <ArrowRight className="size-4" />
        </Link>
      </JournalStickyBar>
      </main>

      <PublicFooter />
    </div>
  );
}
