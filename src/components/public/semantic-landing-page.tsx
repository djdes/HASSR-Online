import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, FileDown } from "lucide-react";

import { PublicFooter, PublicHeader } from "@/components/public/public-chrome";
import { PublicBreadcrumbs, type PublicCrumb } from "@/components/public/public-breadcrumbs";
import { BlankDownloadButton } from "@/components/public/blank-download";
import { CallbackButton } from "@/components/public/callback-button";
import { SemanticFaq, SemanticSections } from "@/components/public/semantic-article";
import { SEMANTIC_PAGES } from "@/content/semantic-core/pages";
import { SEMANTIC_CORE, SEMANTIC_FOOTER_GROUPS, semanticEntry, semanticH1 } from "@/content/semantic-core/map";
import type { SemanticCoreEntry, SemanticGroup, SemanticPageText } from "@/content/semantic-core/types";
import { blankRegisterHref, type BlankTarget } from "@/lib/blank-download";
import { journalFaqJsonLd } from "@/lib/journal-faq";
import { jsonLdSafeString } from "@/lib/json-ld";
import { DEFAULT_OG_IMAGES, DEFAULT_TWITTER_CARD, DEFAULT_TWITTER_IMAGES } from "@/lib/meta-defaults";
import { semanticBlankId } from "@/lib/semantic-blanks";
import { TRIAL_DAYS } from "@/lib/tariff-plans";

/**
 * Новые страницы семантического ядра (спека semantic-core-2026-12): журналы
 * без шаблона в кабинете (`/journals-info/<слаг>`), акты, приказ, график,
 * чек-лист. Вся страница собирается из текста `src/content/semantic-core/pages`.
 * Только русская версия сайта.
 */

const SITE = "https://wesetup.ru";

/** Приказ со страницы ядра — PDF из каталога приказов (`/api/orders/<код>/pdf`). */
const ORDER_PDF: Readonly<Record<string, string>> = {
  "o-sozdanii-rabochey-gruppy-haccp": "haccp-team",
};

const GROUP_HUB: Readonly<Record<SemanticGroup, PublicCrumb>> = {
  home: { name: "Главная", href: "/" },
  journals: { name: "Журналы", href: "/journals-info" },
  orders: { name: "Приказы", href: "/prikazy" },
  acts: { name: "Бланки", href: "/blanki" },
  docs: { name: "Бланки", href: "/blanki" },
  checklists: { name: "Бланки", href: "/blanki" },
  blog: { name: "Блог", href: "/blog" },
};

/** Раздел в крошках вместо общего хаба группы: ППК — документ ХАССП, а не печатная форма. */
const HUB_OVERRIDE: Readonly<Record<string, PublicCrumb>> = {
  "programma-proizvodstvennogo-kontrolya": { name: "Документы ХАССП", href: "/dokumenty-haccp-dlya-obshchepita" },
};

export type SemanticLanding = { entry: SemanticCoreEntry; page: SemanticPageText; h1: string };

/** Новая страница ядра по адресу; существующие страницы сюда не попадают. */
export function semanticLandingByPath(pathname: string): SemanticLanding | null {
  const entry = SEMANTIC_CORE.find(
    (item) => item.path === pathname && (item.kind === "journal-new" || item.kind === "page-new"),
  );
  if (!entry || !Object.hasOwn(SEMANTIC_PAGES, entry.id)) return null;
  return { entry, page: SEMANTIC_PAGES[entry.id], h1: semanticH1(entry.id) ?? entry.h1 };
}

export function semanticLandingMetadata(landing: SemanticLanding | null): Metadata {
  if (!landing) return { title: "Страница не найдена" };
  const { entry, page, h1 } = landing;
  const title = page.title ?? h1;
  const description = page.description ?? page.lead ?? h1;
  const url = `${SITE}${entry.path}`;
  return {
    title,
    description,
    keywords: entry.queries.slice(0, 8).map(([query]) => query),
    alternates: { canonical: url },
    openGraph: { title, description, url, type: "article", locale: "ru_RU", siteName: "WeSetup", images: [...DEFAULT_OG_IMAGES] },
    twitter: { card: DEFAULT_TWITTER_CARD, title, description, images: [...DEFAULT_TWITTER_IMAGES] },
  };
}

/** Соседи по группе подвала — перелинковка внутри раздела. */
function siblingLinks(entry: SemanticCoreEntry): Array<{ href: string; label: string }> {
  const footerGroup = SEMANTIC_FOOTER_GROUPS.find((group) => group.groups.includes(entry.group));
  return SEMANTIC_CORE.filter(
    (item) => item.id !== entry.id && footerGroup?.groups.includes(item.group),
  ).map((item) => ({ href: item.path, label: semanticH1(item.id) ?? item.h1 }));
}

export function SemanticLandingPage({ landing }: { landing: SemanticLanding | null }) {
  if (!landing) notFound();
  const { entry, page, h1 } = landing;
  const target: BlankTarget | null = page.blank ? { kind: "paper", paperId: semanticBlankId(entry.id) } : null;
  const orderCode = Object.hasOwn(ORDER_PDF, entry.id) ? ORDER_PDF[entry.id] : null;
  const registerHref = target ? blankRegisterHref({ target }) : "/register?source=seo";
  const hub = Object.hasOwn(HUB_OVERRIDE, entry.id) ? HUB_OVERRIDE[entry.id] : GROUP_HUB[entry.group];
  const siblings = siblingLinks(entry);
  const isHub = entry.id === "zhurnaly-dlya-obschepita";
  const url = `${SITE}${entry.path}`;
  const articleLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: h1,
    description: page.description ?? page.lead ?? h1,
    url,
    mainEntityOfPage: url,
    inLanguage: "ru-RU",
    author: { "@type": "Organization", name: "Редакция WeSetup", url: SITE },
    publisher: {
      "@type": "Organization",
      name: "WeSetup",
      url: SITE,
      logo: { "@type": "ImageObject", url: `${SITE}/icons/icon-512.png`, width: 512, height: 512 },
    },
    image: [`${SITE}/og-default`],
  };

  return (
    <div className="min-h-screen bg-white text-[#0b1024]">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdSafeString(articleLd) }} />
      {page.faq?.length ? (
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdSafeString(journalFaqJsonLd(page.faq)) }} />
      ) : null}
      <PublicHeader activeSection={entry.group === "journals" ? "journals-info" : undefined} />

      <main id="main-content">
        <section className="mx-auto max-w-[1200px] px-4 sm:px-6">
          <div className="relative overflow-hidden rounded-3xl bg-[#0b1024] px-5 py-10 text-white sm:px-6 sm:py-14 md:px-12 md:py-16">
            <div className="pointer-events-none absolute inset-0">
              <div className="absolute -left-24 -top-24 size-[380px] rounded-full bg-[#5566f6] opacity-40 blur-[120px]" />
              <div className="absolute -bottom-32 -right-32 size-[420px] rounded-full bg-[#7a5cff] opacity-30 blur-[140px]" />
            </div>
            <div className="relative">
              <PublicBreadcrumbs items={[hub, { name: h1 }]} />
              <h1 className="mt-5 max-w-[820px] text-[32px] font-semibold leading-[1.1] tracking-[-0.02em] md:text-[44px]">
                {h1}
              </h1>
              {page.lead ? (
                <p className="mt-4 max-w-[720px] text-[16px] leading-[1.6] text-white/80 md:text-[18px]">{page.lead}</p>
              ) : null}
              <div id="semantic-hero-actions" className="mt-6 flex flex-wrap items-center gap-3">
                {target && page.blank ? (
                  <BlankDownloadButton
                    target={target}
                    format="pdf"
                    title={page.blank.name}
                    place="semantic-hero"
                    className="inline-flex h-12 items-center gap-2 rounded-2xl bg-white px-5 text-[15px] font-medium text-[#0b1024] transition-colors hover:bg-[#eef1ff]"
                  >
                    <FileDown className="size-4 text-[#5566f6]" />
                  </BlankDownloadButton>
                ) : null}
                {orderCode ? (
                  <a
                    href={`/api/orders/${orderCode}/pdf`}
                    className="inline-flex h-12 items-center gap-2 rounded-2xl bg-white px-5 text-[15px] font-medium text-[#0b1024] transition-colors hover:bg-[#eef1ff]"
                  >
                    <FileDown className="size-4 text-[#5566f6]" />
                    Скачать образец приказа (PDF)
                  </a>
                ) : null}
                <Link
                  href={registerHref}
                  className="inline-flex h-12 items-center gap-2 rounded-2xl bg-[#5566f6] px-5 text-[15px] font-medium text-white shadow-[0_12px_36px_-12px_rgba(85,102,246,0.65)] transition-colors hover:bg-[#4a5bf0]"
                >
                  Вести электронно бесплатно
                  <ArrowRight className="size-4" />
                </Link>
                <CallbackButton place="semantic-hero" topic={h1} />
              </div>
              <p className="mt-3 text-[13px] text-white/60">
                {TRIAL_DAYS} дней всех возможностей бесплатно, без карты.
              </p>
            </div>
          </div>
        </section>

        {page.blank ? (
          <section className="mx-auto max-w-[1200px] px-4 pt-8 sm:px-6" data-testid="semantic-blank-preview">
            <div className="rounded-3xl border border-[#5566f6]/20 bg-gradient-to-br from-[#f5f6ff] to-white p-5 sm:p-6">
              <h2 className="text-[15px] font-semibold text-[#0b1024]">Печатная форма: {page.blank.name}</h2>
              <p className="mt-1 text-[13px] leading-[1.55] text-[#6f7282]">{page.blank.why}</p>
              <div className="mt-4 overflow-x-auto rounded-2xl border border-[#dcdfed] bg-white">
                <table className="w-full min-w-[640px] border-collapse text-left text-[12px] text-[#3c4053]">
                  <thead>
                    <tr className="bg-[#f5f6ff]">
                      <th className="border-b border-r border-[#dcdfed] px-2 py-2 font-semibold">№</th>
                      {page.blank.columns.map((column) => (
                        <th key={column} className="border-b border-r border-[#dcdfed] px-2 py-2 font-semibold last:border-r-0">
                          {column}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[1, 2, 3].map((row) => (
                      <tr key={row}>
                        <td className="h-8 border-b border-r border-[#ececf4] px-2">{row}</td>
                        {page.blank!.columns.map((column) => (
                          <td key={column} className="border-b border-r border-[#ececf4] last:border-r-0" />
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        ) : null}

        <section className="mx-auto max-w-[1200px] px-4 py-8 sm:px-6 sm:py-12">
          <div className="grid gap-6 md:grid-cols-[1fr_320px]">
            <SemanticSections page={page} className="min-w-0 space-y-5" />
            <aside className="space-y-5">
              <div className="rounded-3xl border border-[#ececf4] bg-[#fafbff] p-6">
                <div className="text-[15px] font-semibold text-[#0b1024]">Вести без бумаги</div>
                <p className="mt-2 text-[13px] leading-[1.55] text-[#6f7282]">
                  Напоминания исполнителям, отметки с телефона и PDF для проверки — в WeSetup.
                </p>
                <Link
                  href={registerHref}
                  className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-[#5566f6] px-4 py-3 text-[14px] font-medium text-white transition-colors hover:bg-[#4a5bf0]"
                >
                  Попробовать бесплатно
                  <ArrowRight className="size-4" />
                </Link>
              </div>
              {siblings.length ? (
                <nav aria-label="В этом разделе" className="rounded-3xl border border-[#ececf4] bg-white p-6">
                  <div className="text-[13px] font-medium uppercase tracking-[0.14em] text-[#6f7282]">
                    {isHub ? "Журналы для общепита" : "В этом разделе"}
                  </div>
                  <ul className="mt-3 space-y-1">
                    {siblings.map((link) => (
                      <li key={link.href}>
                        <Link
                          href={link.href}
                          className="block rounded-xl p-2 text-[14px] leading-[1.4] text-[#0b1024] transition-colors hover:bg-[#f5f6ff] hover:text-[#3848c7]"
                        >
                          {link.label}
                        </Link>
                      </li>
                    ))}
                    <li>
                      <Link href={hub.href ?? "/"} className="block rounded-xl p-2 text-[14px] font-medium text-[#3848c7] hover:bg-[#f5f6ff]">
                        {hub.name}: весь раздел →
                      </Link>
                    </li>
                  </ul>
                </nav>
              ) : null}
            </aside>
          </div>
        </section>

        {page.faq?.length ? <SemanticFaq items={page.faq} /> : null}
      </main>

      <PublicFooter />
    </div>
  );
}

/** Для тестов и карты сайта: адреса новых страниц ядра. */
export function semanticLandingPaths(): string[] {
  return SEMANTIC_CORE.filter(
    (entry) => (entry.kind === "journal-new" || entry.kind === "page-new") && semanticEntry(entry.id),
  ).map((entry) => entry.path);
}
