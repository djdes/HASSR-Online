import Link from "@/components/i18n/localized-link";
import { COMPANY_EMAIL, COMPANY_MAX_URL, COMPANY_PHONE, COMPANY_TELEGRAM } from "@/lib/company-contacts";
import { getSiteLocale } from "@/i18n/site-locale-server";
import { translatorFor } from "@/i18n/translator";
import type { Messages } from "@/i18n/messages";
import { FORMAT_LOCALES, formatDate } from "@/i18n/locales";
import { localizedHref, siteLanguageAlternates, type SiteLocale } from "@/i18n/site-locale";
import { LanguageSwitch } from "@/components/i18n/language-switch";
import { SiteSearch } from "@/components/public/site-search";
import { publicMetadataFor } from "@/i18n/public-metadata";
import {
  ArrowRight,
  Baby,
  BellRing,
  Check,
  CircleUserRound,
  ConciergeBell,
  Croissant,
  Download,
  Dumbbell,
  Factory,
  FileText,
  Fuel,
  Hospital,
  Hotel,
  LogIn,
  Plug,
  RotateCcw,
  Sandwich,
  Scissors,
  ShoppingBasket,
  Soup,
  UtensilsCrossed,
  Wand2,
  WifiOff,
  Wine,
  type LucideIcon,
} from "lucide-react";
import { VipKitStrip } from "@/components/landing/vip-kit-strip";
import { readVipKitPrices } from "@/lib/equipment-settings.server";
import { Testimonials } from "@/components/landing/testimonials";
import { LANDING_SECTION_CLASS, LandingSectionHeader } from "@/components/landing/landing-section";
import { buildAggregateRating } from "@/lib/seo/aggregate-rating";
import { NICHES } from "@/content/niches";
import { BrandWithTagline } from "@/components/brand/brand-with-tagline";
import { PublicFooter } from "@/components/public/public-chrome";
import { SemanticArticleBlock } from "@/components/public/semantic-article";
import { SEMANTIC_PAGES } from "@/content/semantic-core/pages";
import { PublicThemeBootstrap, PublicThemeScope } from "@/components/theme/site-theme";
import { QrIndustryPlayer, type QrIndustryMedia } from "@/components/landing/qr-player/qr-industry-player";
import { QR_INDUSTRIES, type QrIndustry } from "@/components/landing/qr-player/industries";
import { InterfaceShowcase, type ShowcaseIcon } from "@/components/landing/interface-showcase";
import { SHOWCASE_SCREENS_DIR } from "@/components/landing/showcase-screens";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { buildQrMatrix } from "@/components/landing/qr-player/qr-matrix";
import { narratedVideoFor, presentationPdfFor } from "@/components/landing/qr-player/narrated-video";
import { QrSticker } from "@/components/landing/qr-player/qr-sticker";
import { LandingMotion } from "@/components/public/landing-motion";
import { AnchorScrollLink } from "@/components/public/anchor-scroll-link";
import { HeroEmailStart } from "@/components/landing/hero-email-start";
import { HaccpGoldSeal } from "@/components/landing/haccp-gold-seal";
import { DemoRequestButton } from "@/components/public/demo-request-button";
import { NavStartButton } from "@/components/landing/nav-start-button";
import { redirect } from "next/navigation";
import { isMobileAppRequest, MOBILE_APP_HOME } from "@/lib/mobile-app-payments";
import { readPublicSessionBadge } from "@/lib/public-session-badge";
import { getWebHomeHref } from "@/lib/role-access";
import { jsonLdSafeString } from "@/lib/json-ld";
import {
  alternateMarkdownPath,
  readPromoActivePromotion,
  readPromoPlanPricing,
  readPromoPublicReviews,
} from "@/lib/promo-cache";
import { TariffComparison } from "@/components/pricing/tariff-comparison";
import { applyPromotion } from "@/lib/promo/promotions";
import { contactTelegramUrl } from "@/lib/contact-us";
import { SEATS_PER_POINT, STORAGE_BYTES, TRIAL_DAYS, planMonthlyRub } from "@/lib/tariff-plans";
import { VIP_HOTLINE_HOURS } from "@/lib/plan-catalog";
import { JOURNALS_TOTAL } from "@/lib/journal-catalog";

const MB = 1024 * 1024;

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function generateMetadata() {
  const locale = await getSiteLocale();
  const t = await translatorFor(locale);
  const base = await publicMetadataFor(locale);
  const title = t("landing.metadata.title");
  const description = t("landing.metadata.description", { journalCount: JOURNALS_TOTAL, trialDays: TRIAL_DAYS });
  const url = `https://wesetup.ru${localizedHref("/", locale)}`;
  const image = `https://wesetup.ru/og/landing/${locale}`;
  return {
    ...base, title: { absolute: title }, description,
    alternates: {
      ...base.alternates,
      canonical: url,
      languages: siteLanguageAlternates("/"),
      types: { "text/markdown": `https://wesetup.ru${alternateMarkdownPath(localizedHref("/", locale))}` },
    },
    openGraph: { title, description, url, locale: { ru: "ru_RU", en: "en_GB", uz: "uz_UZ", tg: "tg_TJ", hy: "hy_AM", ky: "ky_KG", de: "de_DE", fr: "fr_FR" }[locale], siteName: "WeSetup", images: [image] },
    twitter: { card: "summary_large_image" as const, title, description, images: [image] },
  };
}

/*
 * Главная «упакована» (спека .agent/tasks/landing-pack-2026-09): первый
 * экран → QR-ролик → что ещё умеет → журналы для сферы → тарифы → отзывы
 * → вопросы → финальный призыв → подвал. Убраны дубли: второй
 * интерактивный журнал и «планшет» (то же показывает QR-ролик), баннер
 * «Бесплатно навсегда» (третья форма почты подряд), карусель «было/стало»
 * и сетка сфер на два экрана (сферы — одной сеткой ссылок на /dlya-*),
 * галерея образцов (бланки — на /blanki), блок блога (он в шапке и
 * подвале). Восемь карточек «Что внутри» сжаты до четырёх строк.
 */

/**
 * Что сервис делает кроме QR — по одной строке. Карточки ведут на
 * /features/*, полный список возможностей есть в подвале.
 */
const CAPABILITIES = [
  {
    icon: BellRing,
    slug: "reminders",
    title: "landing.capabilities.reminders.title",
    text: "landing.capabilities.reminders.text",
  },
  {
    icon: Wand2,
    slug: "autofill",
    title: "landing.capabilities.autofill.title",
    text: "landing.capabilities.autofill.text",
  },
  {
    icon: FileText,
    slug: "paperless",
    title: "landing.capabilities.paperless.title",
    text: "landing.capabilities.paperless.text",
  },
  {
    icon: Plug,
    slug: "sync-iiko-1c",
    title: "landing.capabilities.syncIiko1c.title",
    text: "landing.capabilities.syncIiko1c.text",
  },
] as const;

/**
 * Экраны кабинета для слайдера «Кабинет руководителя». Снимки — настоящие
 * страницы на демо-данных (`SHOWCASE_SCREENS_DIR`: desktop 1440×900,
 * mobile 390×800 при плотности 2×; «Сотрудники» — нейтральная организация). Порядок — от «что видно каждый день»
 * к «что нужно раз в квартал».
 */
const SHOWCASE_SLIDES: ReadonlyArray<{ id: "dashboard" | "monitoring" | "journals" | "grid" | "qr" | "inspection" | "staff"; icon: ShowcaseIcon; address: string }> = [
  { id: "dashboard", icon: "dashboard", address: "wesetup.ru/dashboard" },
  { id: "monitoring", icon: "monitoring", address: "wesetup.ru/monitoring" },
  { id: "journals", icon: "journals", address: "wesetup.ru/journals" },
  { id: "grid", icon: "grid", address: "wesetup.ru/journals/cold_equipment_control" },
  { id: "qr", icon: "qr", address: "wesetup.ru/settings/qr-posters" },
  { id: "inspection", icon: "inspection", address: "wesetup.ru/inspection" },
  { id: "staff", icon: "staff", address: "wesetup.ru/settings/users" },
];

/**
 * Значок сферы на плитке (правки 18.11.2026: «с иконками, и понятно, что
 * кликается»). Сфера без значка в карте получает общий — столовые приборы.
 */
const NICHE_ICONS: Record<string, LucideIcon> = {
  "dlya-kafe": UtensilsCrossed,
  "dlya-pekarni": Croissant,
  "dlya-stolovoy": Soup,
  "dlya-proizvodstva": Factory,
  "dlya-bara": Wine,
  "dlya-fastfuda": Sandwich,
  "dlya-keyteringa": ConciergeBell,
  "dlya-otelya": Hotel,
  "dlya-medcentra": Hospital,
  "dlya-azs": Fuel,
  "dlya-magazina": ShoppingBasket,
  "dlya-detskogo-sada": Baby,
  "dlya-fitnes-centra": Dumbbell,
  "dlya-salona-krasoty": Scissors,
};

/** Самые частые журналы — ссылками в строку под сферами. */
const POPULAR_JOURNALS = [
  { code: "hygiene", name: "landing.popularJournals.hygiene" },
  { code: "health_check", name: "landing.popularJournals.health_check" },
  { code: "cold_equipment_control", name: "landing.popularJournals.cold_equipment_control" },
  { code: "finished_product", name: "landing.popularJournals.finished_product" },
  { code: "cleaning", name: "landing.popularJournals.cleaning" },
  { code: "incoming_control", name: "landing.popularJournals.incoming_control" },
] as const;

/**
 * Вопросы — от возражений к справке. Было 12: «Можно попробовать
 * бесплатно?» отвечают тарифы прямо над блоком, «Где указано, что можно
 * вести журналы в электронном виде?» слит с «Что такое электронный
 * журнал» (оба цитировали один СанПиН), «Подходит ли для школ и больниц»
 * отвечает сетка сфер. Список уходит и в разметку FAQPage.
 *
 * `more` — ссылка «подробнее» под ответом (перелинковка, правки 18.11.2026):
 * главная отдаёт вес профильной странице, а текст ссылки называет её тему, а
 * не «читать далее». В разметку FAQPage ссылки не идут — там только ответ.
 *
 * Шесть вопросов (правки 21.11.2026): про iiko/1С, Excel, проверку и «что
 * такое электронный журнал» — в базе знаний; ссылки на эти страницы есть в подвале.
 */
const FAQ = [
  { q: "landing.faq.refund.question", a: "landing.faq.refund.answer", more: { href: "/oferta", label: "landing.faqMore.refund" } },
  { q: "landing.faq.employeeAccess.question", a: "landing.faq.employeeAccess.answer", more: { href: "/features/qr", label: "landing.faqMore.employeeAccess" } },
  { q: "landing.faq.missedEntry.question", a: "landing.faq.missedEntry.answer", more: { href: "/features/reminders", label: "landing.faqMore.missedEntry" } },
  { q: "landing.faq.qrSecurity.question", a: "landing.faq.qrSecurity.answer", more: { href: "/features/role-access", label: "landing.faqMore.qrSecurity" } },
  { q: "landing.faq.offline.question", a: "landing.faq.offline.answer", more: null },
  { q: "landing.faq.dataSecurity.question", a: "landing.faq.dataSecurity.answer", more: { href: "/security", label: "landing.faqMore.dataSecurity" } },
] as const;

/**
 * Пункты первого экрана. Появляются по очереди — см. `.hero-point`.
 * Порядок не случайный: сверху то, ради чего сервис и покупают.
 * Пункта «Бесплатный доступ ко всем журналам» больше нет: строкой ниже
 * то же самое сказано с цифрами («1 сотрудник — бесплатно»).
 * На телефоне строки 16 px и могут переноситься — список выровнен по
 * левому краю, галочка стоит у первой строки.
 */
const HERO_POINTS = [
  "landing.heroPoints.scan",
  "landing.heroPoints.automation",
  "landing.heroPoints.paper",
] as const;

/**
 * `**слово**` → <strong>. На первом экране читают не строки, а ключевые
 * слова, поэтому суть выделена жирным. Markdown ради трёх строк не
 * тащим.
 */
function emphasize(text: string) {
  return text.split("**").map((part, index) =>
    index % 2 ? (
      <strong key={index} className="font-semibold text-[#0b1024]">
        {part}
      </strong>
    ) : (
      part
    ),
  );
}

/** «Сегодня» для бланков в QR-ролике — по Москве. */
function moscowSceneDay(now: Date, locale: SiteLocale) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const pick = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? "0");
  const year = pick("year");
  const month = pick("month");
  const day = pick("day");
  const monthName = new Intl.DateTimeFormat(FORMAT_LOCALES[locale], { month: "long", timeZone: "UTC" }).format(
    new Date(Date.UTC(year, month - 1, 15))
  );
  return {
    day,
    month,
    year,
    daysInMonth: new Date(Date.UTC(year, month, 0)).getUTCDate(),
    monthLabel: `${monthName} ${year}`,
  };
}

/** Три шага блока «QR-код»: скан — PIN — запись (правки 19.11.2026). */
const QR_SCAN_STEPS = [
  "landing.qrScanSteps.scan",
  "landing.qrScanSteps.pin",
  "landing.qrScanSteps.entry",
] as const;

/** Три шага финального блока: как завести QR у себя. */
const QR_START_STEPS = [
  { title: "landing.qrSteps.equipment.title", text: "landing.qrSteps.equipment.text" },
  { title: "landing.qrSteps.stickers.title", text: "landing.qrSteps.stickers.text" },
  { title: "landing.qrSteps.scan.title", text: "landing.qrSteps.scan.text" },
] as const;

/** Контурная кнопка-ссылка: 48 px на телефоне, как все кнопки главной. */
const OUTLINE_BUTTON_CLASS =
  "inline-flex h-12 items-center justify-center gap-2 rounded-2xl border border-[#dcdfed] bg-white px-5 text-[16px] font-medium text-[#0b1024] transition-colors duration-150 hover:border-[#5566f6]/40 hover:bg-[#f5f6ff] sm:text-[15px]";

export default async function LandingPage() {
  const locale = await getSiteLocale();
  const copy = await translatorFor(locale);
  const homeSemantic = locale === "ru" ? SEMANTIC_PAGES.home : null;
  const nicheLabel = (slug: string) => {
    const key = `publicNavigation.niches.${slug}` as `publicNavigation.niches.${keyof Messages["publicNavigation"]["niches"]}`;
    return copy(key);
  };
  const freePlanTitle = copy("landing.pricing.freePlanTitle", { trialDays: TRIAL_DAYS });
  // В приложении лендинг с тарифами и кнопками оплаты не показываем
  // (правила магазинов) — сразу главный экран приложения.
  if (await isMobileAppRequest()) redirect(MOBILE_APP_HOME);
  // Auth state — из проверенного JWT-бейджа без SELECT к БД. Лендинг остаётся
  // публичным, но залогиненный видит «Открыть кабинет» вместо «Войти/Начать».
  const badge = await readPublicSessionBadge().catch(() => null);
  const isAuthed = Boolean(badge);
  const homeHref = badge
    ? getWebHomeHref({
        role: badge.role,
        isRoot: badge.isRoot,
      })
    : "/dashboard";
  const userInitials = (badge?.name ?? "")
    .split(" ")
    .map((p) => p[0])
    .filter(Boolean)
    .join("")
    .toUpperCase()
    .slice(0, 2);

  // Цены тарифов, акции и одобренные отзывы читаются из атомарных JSON-снапшотов
  // на диске (0 SELECT к PostgreSQL; обновляются мгновенно при правках в /root/*).
  const publicReviews = await readPromoPublicReviews().catch((error) => {
    console.error("[landing] Failed to load reviews", error);
    return [];
  });
  const rating = buildAggregateRating(publicReviews);

  const [pricing, promotion, kitPrices] = await Promise.all([
    readPromoPlanPricing(),
    readPromoActivePromotion().catch(() => null),
    readVipKitPrices().catch(() => null),
  ]);
  const standardFrom = applyPromotion(planMonthlyRub(pricing.rates, "standard", "year"), promotion);
  const premiumFrom = applyPromotion(planMonthlyRub(pricing.rates, "premium", "year"), promotion);
  const vipFrom = applyPromotion(planMonthlyRub(pricing.rates, "vip", "year"), promotion);
  // Первый экран (правки 19.11 и 20.11.2026): строки с ценой больше нет, под
  // формой — «14 дней всё бесплатно (до даты)». Дата = сегодня по Москве плюс
  // пробный период; страница динамическая, поэтому дата всегда свежая.
  const trialUntil = formatDate(locale, Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000, "Europe/Moscow", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });

  // «от N ₽» в карточке оборудования — самый дешёвый готовый комплект.
  // Считаем, а не хардкодим: состав комплектов меняется в
  // lib/hardware-pricing.ts, и цена на лендинге обязана идти следом.

  // QR-ролик: дата «сегодня» по Москве считается здесь, чтобы первый кадр
  // на сервере и после гидрации совпадал. QR на наклейках ролика и CTA —
  // настоящий, ведёт на этот блок.
  const qrMatrix = await buildQrMatrix(`https://wesetup.ru${localizedHref("/#qr", locale)}`, locale);
  const sceneToday = moscowSceneDay(new Date(), locale);
  // Видео со звуком и PDF — у каждого вида деятельности свои (правки
  // 20.11.2026); файлы медцентра и отеля подхватятся, когда их положат.
  const qrIndustryMedia = Object.fromEntries(
    QR_INDUSTRIES.map((industry) => {
      const pdf = presentationPdfFor(locale, industry);
      return [
        industry,
        {
          video: narratedVideoFor(locale, undefined, industry),
          presentation: pdf
            ? { href: pdf, label: copy("landing.presentationPdf"), short: copy("landing.presentationPdfShort") }
            : null,
        },
      ];
    }),
  ) as Record<QrIndustry, QrIndustryMedia>;

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": "https://wesetup.ru/#org",
        name: "WeSetup",
        url: "https://wesetup.ru",
        logo: "https://wesetup.ru/icons/icon-512.png",
        // Официальные каналы (п. 11): бот, поддержка, MAX.
        sameAs: ["https://t.me/wesetupbot", COMPANY_TELEGRAM.url, COMPANY_MAX_URL],
        email: COMPANY_EMAIL,
        telephone: COMPANY_PHONE.tel,
        contactPoint: [
          { "@type": "ContactPoint", contactType: "customer support", telephone: COMPANY_PHONE.tel, email: COMPANY_EMAIL, areaServed: "RU", availableLanguage: ["ru", "en", "uz", "tg", "hy", "ky", "de", "fr"] },
        ],
      },
      {
        "@type": "WebSite",
        "@id": "https://wesetup.ru/#website",
        url: "https://wesetup.ru",
        name: "WeSetup",
        publisher: { "@id": "https://wesetup.ru/#org" },
        inLanguage: FORMAT_LOCALES[locale],
      },
      {
        "@type": "SoftwareApplication",
        name: "WeSetup",
        applicationCategory: "BusinessApplication",
        // Native iOS/Android apps пока не выпущены — у нас Web + Telegram
        // Mini App. Не врём в JSON-LD: «Telegram Mini App» — это Web,
        // фактически работает на iOS/Android внутри Telegram, но это не
        // отдельные native приложения. Когда они появятся, поменяем.
        operatingSystem: "Web",
        description:
          copy("landing.seo.softwareDescription", { journalCount: JOURNALS_TOTAL }),
        // image — required для SoftwareApplication rich result в Google.
        // Раньше отдавали icon-512 (квадрат), но Google рекомендует
        // landscape для product/app rich-результатов. /og-default —
        // 1200×630 brand-hero, лучше карточка в выдаче.
        image: [`https://wesetup.ru/og/landing/${locale}`],
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "RUB",
          description: freePlanTitle,
        },
        // Звёзды в выдаче: только из одобренных отзывов с оценкой, не меньше трёх.
        ...(rating ?? {}),
      },
      {
        "@type": "FAQPage",
        mainEntity: [
          ...FAQ.map((item) => ({
            "@type": "Question",
            name: copy(item.q),
            acceptedAnswer: { "@type": "Answer", text: copy(item.a) },
          })),
          // Вопросы семантического ядра видны на главной (RU) — и в разметке тоже.
          ...(homeSemantic?.faq ?? []).map((item) => ({
            "@type": "Question",
            name: item.q,
            acceptedAnswer: { "@type": "Answer", text: item.a },
          })),
        ],
      },
      {
        "@type": "Product",
        name: copy("landing.productName"),
        description:
          copy("landing.seo.productDescription", { journalCount: JOURNALS_TOTAL }),
        // image — required для Product rich result. Без него Google не
        // показывает Offer-карточку с ценой/доступностью в выдаче.
        // 1200×630 landscape лучше квадрата для Product rich snippet.
        image: [`https://wesetup.ru/og/landing/${locale}`],
        brand: { "@id": "https://wesetup.ru/#org" },
        offers: [
          {
            "@type": "Offer",
            name: copy("landing.freePlan"),
            price: "0",
            priceCurrency: "RUB",
            description: copy("landing.seo.freeOfferDescription", { trialDays: TRIAL_DAYS, journalCount: JOURNALS_TOTAL }),
            availability: "https://schema.org/InStock",
          },
          // Цена в разметке = цена на странице («от» — при оплате за год):
          // в период акции — со скидкой и с датой, до которой она действует.
          ...([
            {
              name: copy("landingComponents.tariffs.tiers.standard.name"),
              price: standardFrom,
              description: copy("landing.seo.standardDescription", { employees: SEATS_PER_POINT.standard, mb: STORAGE_BYTES.standard / MB }),
            },
            {
              name: copy("landingComponents.tariffs.tiers.premium.name"),
              price: premiumFrom,
              description: copy("landing.seo.premiumDescription", { employees: SEATS_PER_POINT.premium, gb: STORAGE_BYTES.premium / (1024 * MB) }),
            },
            {
              name: copy("landingComponents.tariffs.tiers.vip.name"),
              price: vipFrom,
              description: copy("landing.seo.vipDescription", {
                employees: SEATS_PER_POINT.vip,
                gb: STORAGE_BYTES.vip / (1024 * MB),
                hotlineHours: VIP_HOTLINE_HOURS,
              }),
            },
          ].map((tier) => ({
            "@type": "Offer",
            name: tier.name,
            price: String(tier.price.priceRub),
            ...(tier.price.promotion ? { priceValidUntil: tier.price.promotion.endsAt.slice(0, 10) } : {}),
            priceCurrency: "RUB",
            priceSpecification: {
              "@type": "UnitPriceSpecification",
              price: String(tier.price.priceRub),
              priceCurrency: "RUB",
              unitText: copy("landing.month"),
            },
            description: tier.description,
            availability: "https://schema.org/InStock",
          }))),
        ],
      },
    ],
  };

  return (
    <div className="min-h-screen bg-white text-[#0b1024]">
      {/* Ночная тема: скрипт до гидрации + хук, который держит её актуальной. */}
      <PublicThemeBootstrap />
      <PublicThemeScope />
      <LandingMotion />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdSafeString(jsonLd) }}
      />
      {/* NAV — solid white, sticky so hero blobs don't bleed through on scroll.
          На телефоне кнопки и «Тарифы» — 48 px в высоту: в них попадают
          пальцем, а не курсором. */}
      <header className="landing-nav sticky top-0 z-40 border-b border-[#ececf4] bg-white/95 backdrop-blur supports-[backdrop-filter]:bg-white/80">
        {/* Телефон (правки 18.11.2026): одна строка — знак с подписью слева,
            справа поиск, «Тарифы» и вход. Язык на телефоне — в подвале. */}
        <nav className="mx-auto flex max-w-[1200px] items-center justify-between gap-2 px-4 py-2.5 sm:px-6 sm:py-5">
          <Link href="/" className="shrink-0 text-[#0b1024]" aria-label={copy("landing.homeLink")}>
            <BrandWithTagline tagline={copy("landing.brandTagline")} />
          </Link>
          <div className="ml-auto flex items-center gap-1 sm:gap-3 lg:gap-4">
            {/* Уже 390 px поиск прячем: иначе «Тарифы» и «Войти» не влезают и
                шапка упирается в край экрана (правки 21.11.2026). */}
            <span className="hidden min-[390px]:contents">
              <SiteSearch />
            </span>
            <LanguageSwitch className="hidden lg:inline-flex" />
            <Link
              href="/journals-info"
              className="hidden whitespace-nowrap text-[14px] font-medium text-[#6f7282] transition-colors hover:text-[#0b1024] lg:inline"
            >
              {copy("landing.logsLink")}</Link>
            <Link
              href="/blog"
              className="hidden whitespace-nowrap text-[14px] font-medium text-[#6f7282] transition-colors hover:text-[#0b1024] lg:inline"
            >
              {copy("landing.blogLink")}</Link>
            <Link
              href="/baza-znaniy"
              className="hidden whitespace-nowrap text-[14px] font-medium text-[#6f7282] transition-colors hover:text-[#0b1024] lg:inline"
            >
              {copy("landing.knowledgeBaseLink")}</Link>
            {/* «Сколько это стоит» спрашивают раньше всего остального —
                пункт стоит рядом с входом, а не в подвале. Якорь, а не
                отдельная страница: тарифы тут же, ниже по этой же. */}
            <AnchorScrollLink
              href="#pricing"
              className="inline-flex h-10 items-center px-1 text-[15px] font-medium text-[#6f7282] transition-colors hover:text-[#0b1024] sm:h-auto sm:px-0 sm:text-[14px]"
            >
              {copy("landing.pricingLink")}</AnchorScrollLink>
            {isAuthed ? (
              <>
                {/* Уже 375 px — только значок; на телефоне — «Кабинет». */}
                <Link
                  href={homeHref}
                  aria-label={copy("landing.openWorkspace")}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-2xl bg-[#5566f6] px-3 text-[15px] font-medium text-white shadow-[0_10px_30px_-12px_rgba(85,102,246,0.55)] transition-colors hover:bg-[#4a5bf0] sm:gap-2 sm:px-4 sm:text-[14px]"
                >
                  <CircleUserRound className="size-[18px] min-[375px]:hidden" aria-hidden="true" />
                  <span className="hidden min-[375px]:inline sm:hidden">{copy("landing.workspaceShort")}</span>
                  <span className="hidden sm:inline">{copy("landing.openWorkspace")}</span>
                  <ArrowRight className="hidden size-4 sm:block" aria-hidden="true" />
                </Link>
                <Link
                  href={homeHref}
                  title={badge?.name ?? copy("landing.profile")}
                  aria-label={`${copy("landing.profile")} · ${badge?.name ?? ""}`}
                  className="hidden size-10 items-center justify-center rounded-full border border-[#dcdfed] bg-[#f5f6ff] text-[12px] font-semibold text-[#3848c7] transition-colors hover:border-[#5566f6]/50 hover:bg-[#eef1ff] sm:inline-flex"
                >
                  {userInitials}
                </Link>
              </>
            ) : (
              <>
                {/* Кнопка «Начать бесплатно» показывается, только когда hero
                    с формой ушёл из вьюпорта: на первом экране она бы
                    конкурировала с полем почты, а ниже по странице без
                    неё единственное действие в шапке — «Войти». */}
                <NavStartButton />
                <Link
                  href="/login"
                  aria-label={copy("landing.signIn")}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-2xl border border-[#dcdfed] bg-white px-2.5 text-[15px] font-medium text-[#0b1024] transition-colors hover:border-[#5566f6]/40 hover:bg-[#f5f6ff] sm:gap-2 sm:px-4 sm:text-[14px]"
                >
                  <span className="hidden min-[375px]:inline">{copy("landing.signIn")}</span>
                  <LogIn className="size-4 text-[#5566f6]" aria-hidden="true" />
                </Link>
              </>
            )}
          </div>
        </nav>
      </header>

      <main id="main-content" className="landing-page">
      {/* HERO. Отметка о реестре и заголовок — по центру на любой ширине
          (правки 18.11.2026; раньше на телефоне всё стояло от левого края).
          Список пунктов — блоком по центру, строки внутри от левого края:
          галочки в одну колонку. overflow-x-clip держит фоновые пятна по
          горизонтали, не обрезая тени по вертикали. */}
      <section className="landing-hero relative overflow-x-clip pb-8 sm:pb-12">
        {/* Soft ambient gradient wash */}
        <div
          className="pointer-events-none absolute inset-0 -z-0"
          aria-hidden="true"
        >
          <div className="absolute left-[10%] top-[-8%] size-[720px] rounded-full bg-[#5566f6] opacity-[0.08] blur-[140px]" />
          <div className="absolute right-[5%] top-[40%] size-[620px] rounded-full bg-[#7a5cff] opacity-[0.07] blur-[140px]" />
          <div
            className="absolute inset-0 opacity-[0.35]"
            style={{
              backgroundImage:
                "radial-gradient(circle at 1px 1px, rgba(11,16,36,0.10) 1px, transparent 0)",
              backgroundSize: "28px 28px",
              maskImage:
                "radial-gradient(ellipse at 50% 40%, black 30%, transparent 75%)",
            }}
          />
          {/* Smooth fade to white at both ends so the hero "breathes" into
              the page instead of cutting abruptly */}
          <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-white to-transparent" />
          <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-b from-transparent to-white" />
        </div>

        <div className="relative mx-auto max-w-[1100px] px-4 pt-6 text-center sm:px-6 sm:pt-16">
          {/* Отметка о реестре — рукописной заметкой со стрелкой на
              заголовок, а не пилюлей: пилюля на первом экране читалась
              как ещё одна кнопка и конкурировала с призывом к действию.
              Буквы запечены в контуры SVG, потому что прод не ходит в
              Google Fonts (см. layout.tsx) — держать ради одной строки
              ещё один self-hosted шрифт дороже, чем статика с кешем. */}
          <div className="hero-mark mx-auto w-[210px] max-w-[64vw] sm:w-[340px]">
            {locale !== "ru" ? <p className="text-[13px] font-medium leading-snug text-[#3848c7] sm:text-[18px]">{copy("landing.registry.softwareRegistryLabel")}</p> : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src="/brand/registry-mark.svg"
              alt={copy("landing.softwareRegistry")}
              width={340}
              height={73}
              // Картинка стоит выше H1 и попадает в первый экран, поэтому
              // грузим её с высоким приоритетом: браузер иначе ставит её в
              // общую очередь и она успевает сдвинуть заголовок.
              // next/image здесь не нужен — это SVG фиксированного размера,
              // оптимизировать в нём нечего.
              fetchPriority="high"
              decoding="async"
              className="h-auto w-full"
            />
            )}
          </div>

          {/* Headline — fluid scale: 26 px at 320 → 30 px at 390 → 72 px
              on desktop. «Электронные журналы» на телефоне — одной
              строкой (≈10.9em в Segoe UI при tracking -0.02em). */}
          <h1 className="hero-title mx-auto mt-3 max-w-[920px] text-[clamp(1.625rem,7.6vw,4.5rem)] font-semibold leading-[1.08] tracking-[-0.02em] text-[#0b1024] sm:mt-8">
            {/* RU: H1 по семантическому ядру (спека semantic-core-2026-12) —
                точная фраза «Электронные журналы ХАССП», СанПиН остаётся. */}
            {locale === "ru" ? <>Электронные журналы {heroHighlight("ХАССП и СанПиН")}</> : copy.rich("landing.hero.title", { highlight: heroHighlight })}
          </h1>

          {/* Вместо абзаца — пункты, появляющиеся по очереди: человек на
              первом экране не читает, а сканирует. Анимация на чистом CSS
              тем же keyframe'ом, что и остальной hero. На десктопе список
              стоит по центру блоком (`w-fit`), строки внутри — от левого
              края: галочки в одну колонку, а не «лесенкой». */}
          <ul className="mx-auto mt-5 flex w-fit max-w-full flex-col items-start gap-2 text-left sm:mt-7">
            {HERO_POINTS.map((point, index) => (
              <li
                key={point}
                className="hero-point flex items-start gap-2.5 text-[16px] leading-[1.45] text-[#3c4053]"
                style={{ animationDelay: `${190 + index * 80}ms` }}
              >
                <span className="mt-px inline-flex size-[22px] shrink-0 items-center justify-center rounded-full bg-[#eef1ff] text-[#5566f6]">
                  <Check className="size-3" strokeWidth={3} />
                </span>
                <span>{emphasize(copy(point))}</span>
              </li>
            ))}
          </ul>

          {/* Single big CTA — для залогиненного «Открыть кабинет»,
              для анонимного — «Начать бесплатно» (регистрация) */}
          <div className="hero-cta mt-6 flex flex-col items-stretch gap-3 sm:mt-10 sm:items-center">
            {isAuthed ? (
              <>
                <Link
                  href={homeHref}
                  className="group inline-flex h-14 items-center justify-center gap-2 rounded-2xl bg-[#5566f6] px-6 text-[16px] font-semibold text-white shadow-[0_20px_50px_-20px_rgba(85,102,246,0.55)] transition-all hover:-translate-y-0.5 hover:bg-[#4a5bf0] hover:shadow-[0_24px_55px_-18px_rgba(85,102,246,0.65)] sm:px-8"
                >
                  {copy("landing.openWorkspace")}<ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
                </Link>
                <div className="text-[16px] text-[#6f7282] sm:text-[13px]">
                  {copy("landing.account.signedInAs", { name: badge?.name ?? "" })}
                </div>
              </>
            ) : (
              <>
                {/* Почта спрашивается прямо здесь: так первый шаг —
                    одно поле, а не переход на отдельную страницу. */}
                <HeroEmailStart
                  place="hero"
                  layout="stack"
                  buttonLabel={copy("landing.tryFree")}
                  showLoginLink={false}
                  showLiveGuide={false}
                />
                {/* «14 дней всё бесплатно (до ДД.ММ.ГГГГ). Подробнее» — одной
                    строкой по центру (правки 20.11.2026): это свои 14 дней
                    после регистрации, а не общая акция до даты, поэтому дата —
                    в скобках. Условия после пробного периода — по «Подробнее».
                    Шрифт на телефоне идёт от ширины строки ((100vw − 32px) / 25.6:
                    строка ≈ 25 кеглей в Inter / Helvetica Neue), чтобы она
                    помещалась в одну от 360 px; уже — `text-balance` делит её
                    поровну. */}
                <p className="mx-auto max-w-full text-balance text-center text-[clamp(13px,3.906vw-1.25px,15px)] leading-[1.5] text-[#3c4053] sm:text-[14px]">
                  {copy.rich("landing.hero.trialUntil", {
                    date: trialUntil,
                    trialDays: TRIAL_DAYS,
                    strong: (chunks) => <strong className="font-semibold text-[#0b1024]">{chunks}</strong>,
                    link: (chunks) => (
                      <AnchorScrollLink
                        href="#pricing"
                        ariaLabel={copy("landing.viewPricing")}
                        className="whitespace-nowrap font-medium text-[#3848c7] underline decoration-[#3848c7]/30 underline-offset-4 transition-colors duration-150 hover:decoration-[#3848c7]"
                      >
                        {chunks}
                      </AnchorScrollLink>
                    ),
                  })}
                </p>
              </>
            )}
          </div>

          {/* «Разработан при консультации…» — плашкой с фоном (правки
              18.11.2026): строка серым текстом терялась под формой, а это
              главный довод доверия на первом экране. Слева — золотая печать
              «ХАССП / сертифицировано» с лентами и бликом (правки 20.11.2026)
              вместо синего значка. */}
          <div className="hero-trust mx-auto mt-6 flex w-full max-w-[480px] items-center gap-3.5 rounded-2xl border border-[#dfe3ff] bg-[#f5f6ff] py-3 pl-3 pr-4 text-left sm:mt-8 sm:w-fit sm:max-w-[640px] sm:gap-5 sm:py-3.5 sm:pl-4 sm:pr-6">
            <HaccpGoldSeal
              title={copy("landing.hero.sealTitle")}
              caption={copy("landing.hero.sealCaption")}
              className="h-auto w-[84px] shrink-0 min-[400px]:w-[92px]"
            />
            <p className="text-balance text-[15px] font-semibold leading-[1.4] tracking-[-0.005em] text-[#0b1024] sm:max-w-[420px] sm:text-[16px]">
              {copy("landing.hero.consultationNote")}
            </p>
          </div>
        </div>
      </section>

      {/* QR-РОЛИК — сразу после героя и отдельной секцией верхнего уровня:
          LandingMotion даёт ей data-inview, иначе stagger-правило
          globals.css спрятало бы детей. Внутри блока ничего не меняем
          (спека): только общий вертикальный ритм снаружи. */}
      <section id="qr" className={`${LANDING_SECTION_CLASS} scroll-mt-[72px] sm:scroll-mt-24`}>
        <div className="relative overflow-hidden rounded-3xl border border-[#ececf4] bg-[#0b1024] text-white shadow-[0_20px_60px_-30px_rgba(11,16,36,0.55)]">
          <div className="pointer-events-none absolute inset-0" aria-hidden="true">
            <div className="absolute -left-24 -top-24 size-[420px] rounded-full bg-[#5566f6] opacity-40 blur-[120px]" />
            <div className="absolute -bottom-40 -right-32 size-[460px] rounded-full bg-[#7a5cff] opacity-30 blur-[140px]" />
            <div className="absolute left-1/3 top-1/2 size-[280px] rounded-full bg-[#3d4efc] opacity-25 blur-[100px]" />
          </div>
          <div className="relative z-10 p-4 pt-7 sm:p-8 md:p-10">
            <div className="max-w-[760px] px-1 sm:px-0">
              {/* Без надстрочника «QR-код» (правки 20.11.2026): блок компактнее,
                  о QR говорит сам заголовок и первый шаг. */}
              <h2 className="text-[clamp(1.625rem,2.4vw+1rem,2.5rem)] font-semibold leading-[1.1] tracking-[-0.02em]">
                {copy("landing.qrScanHeadline")}</h2>
              {/* Три шага вместо абзаца — то же, что в заголовке, по одному
                  действию на строку; действие шага — жирным. */}
              <ol className="mt-4 space-y-2.5">
                {QR_SCAN_STEPS.map((step, index) => (
                  <li key={step} className="flex items-start gap-3 text-[15px] leading-[1.45] text-white/80 sm:text-[16px]">
                    <span className="mt-px inline-flex h-6 shrink-0 items-center rounded-full bg-white/10 px-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#aab4ff] ring-1 ring-inset ring-white/15">
                      {copy("landing.qrScanSteps.label", { step: index + 1 })}
                    </span>
                    <span className="min-w-0">
                      {copy(step).split("**").map((part, partIndex) =>
                        partIndex % 2 ? (
                          <strong key={partIndex} className="font-semibold text-white">
                            {part}
                          </strong>
                        ) : (
                          part
                        ),
                      )}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
            {/* Работа без сети — отдельной плашкой во всю ширину блока, а не
                хвостом третьего шага (правки 20.11.2026). */}
            <p
              data-qr-offline=""
              className="mt-4 flex items-center gap-2.5 rounded-2xl bg-[rgba(124,245,192,0.12)] px-3 py-2.5 text-[16px] font-semibold leading-[1.35] text-white ring-1 ring-inset ring-[rgba(124,245,192,0.4)] sm:mt-5 sm:gap-3 sm:px-5 sm:py-3 sm:text-[17px]"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-[rgba(124,245,192,0.16)] sm:size-9">
                <WifiOff className="size-5 text-[#7cf5c0]" aria-hidden="true" />
              </span>
              {copy("landing.qrOffline")}
            </p>
            <div className="mt-6 sm:mt-8">
              <DomainMessagesBoundary namespaces={["qrPlayer", "qrScene", "hygiene", "journals"]}>
                {/* Вкладки вида деятельности над главами; видео со звуком и
                    PDF — у каждого вида свои, кнопки — под роликом. */}
                <QrIndustryPlayer qr={qrMatrix} today={sceneToday} media={qrIndustryMedia} />
              </DomainMessagesBoundary>
            </div>
          </div>
        </div>
      </section>

      {/* КАБИНЕТ РУКОВОДИТЕЛЯ — настоящие экраны слайдером. Ролик выше
          показывает сотрудника у оборудования, здесь — что видит
          заведующая. Скриншотов на главной не было с упаковки лендинга. */}
      <section id="interface" className={`${LANDING_SECTION_CLASS} scroll-mt-[72px] sm:scroll-mt-24`}>
        <LandingSectionHeader title={copy("landing.showcase.title")} />
        <InterfaceShowcase
          slides={SHOWCASE_SLIDES.map((slide) => ({
            id: slide.id,
            icon: slide.icon,
            address: slide.address,
            tab: copy(`landing.showcase.slides.${slide.id}.tab`),
            title: copy(`landing.showcase.slides.${slide.id}.title`),
            text: copy(`landing.showcase.slides.${slide.id}.text`),
            desktop: { src: `${SHOWCASE_SCREENS_DIR}/${slide.id}-desktop.webp`, width: 1440, height: 900 },
            mobile: { src: `${SHOWCASE_SCREENS_DIR}/${slide.id}-mobile.webp`, width: 390, height: 800 },
          }))}
          labels={{
            region: copy("landing.showcase.region"),
            tabs: copy("landing.showcase.tabs"),
            previous: copy("landing.showcase.previous"),
            next: copy("landing.showcase.next"),
            positions: SHOWCASE_SLIDES.map((_, index) =>
              copy("landing.showcase.position", { current: index + 1, total: SHOWCASE_SLIDES.length }),
            ),
          }}
        />
      </section>

      {/* ЧТО ЕЩЁ УМЕЕТ — вместо восьми карточек «Что внутри» (2 200 px на
          телефоне): четыре строки о том, чего не показывает ролик. «Всё в
          облаке» и «Экономия времени» ничего не добавляли, «Напоминания» и
          «Алерты» — одна мысль, QR уже рассказан выше. Остальные
          возможности — в подвале, ряд «Возможности». */}
      <section className={LANDING_SECTION_CLASS}>
        <LandingSectionHeader
          title={copy("landing.automationHeadline")}
          lead={copy("landing.automationLead")}
        />
        <ul className="grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
          {CAPABILITIES.map((item) => (
            <li key={item.slug}>
              <Link
                href={`/features/${item.slug}`}
                className="motion-card group flex h-full items-start gap-4 rounded-2xl border border-[#ececf4] bg-white p-4 shadow-[0_0_0_1px_rgba(240,240,250,0.45)] hover:border-[#5566f6]/40 hover:shadow-[0_14px_32px_-16px_rgba(85,102,246,0.28)] sm:flex-col sm:gap-3 sm:p-5"
              >
                <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#5566f6]">
                  <item.icon className="size-5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[17px] font-semibold leading-snug tracking-[-0.01em] text-[#0b1024] group-hover:text-[#3848c7]">
                    {copy(item.title)}
                  </span>
                  <span className="mt-1 block text-[16px] leading-[1.5] text-[#3c4053] sm:text-[15px]">
                    {copy(item.text)}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
        {/* Хаб возможностей: четыре карточки — не весь список (перелинковка). */}
        <div className="mt-5 sm:mt-6">
          <Link href="/features" className={OUTLINE_BUTTON_CLASS}>
            {copy("landing.allFeaturesLink")}
            <ArrowRight className="motion-card-arrow size-4 text-[#5566f6]" />
          </Link>
        </div>
      </section>

      {/* ЖУРНАЛЫ ДЛЯ СФЕРЫ — вместо четырёх блоков: «Какие журналы уже
          внутри» (12 строк), «Кому подходит» (9 групп чипов, 2 200 px на
          телефоне), карусель «было/стало» и галерея образцов. Сферы —
          одной сеткой ссылок на /dlya-* (тот же список, что в подвале),
          самые частые журналы — ссылками в строку, весь каталог и бланки —
          двумя кнопками. Ссылки нужны и для поиска. */}
      <section id="journals" className={`${LANDING_SECTION_CLASS} scroll-mt-[72px] sm:scroll-mt-24`}>
        <LandingSectionHeader
          title={copy("landing.logsForIndustry")}
          lead={copy("landing.journals.sectionLead", { journalCount: JOURNALS_TOTAL })}
        />
        {/* Плитка сферы (правки 18.11.2026): значок сверху, стрелка в углу на
            любой ширине — видно, что плитка ведёт на страницу сферы. Название
            под значком во всю ширину плитки и не рвётся на три строки. */}
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4">
          {Object.values(NICHES).map((niche) => {
            const Icon = NICHE_ICONS[niche.slug] ?? UtensilsCrossed;
            return (
              <li key={niche.slug}>
                <Link
                  href={`/${niche.slug}`}
                  className="motion-card group flex h-full flex-col gap-2.5 rounded-2xl border border-[#ececf4] bg-white p-3 text-[15px] font-medium leading-snug text-[#0b1024] shadow-[0_0_0_1px_rgba(240,240,250,0.45)] hover:border-[#5566f6]/40 hover:bg-[#f5f6ff] hover:text-[#3848c7] sm:flex-row sm:items-center sm:gap-3 sm:p-3.5"
                >
                  <span className="flex items-center justify-between sm:contents">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#eef1ff] text-[#5566f6]">
                      <Icon className="size-5" aria-hidden="true" />
                    </span>
                    <ArrowRight className="motion-card-arrow size-4 shrink-0 text-[#9b9fb3] group-hover:text-[#5566f6] sm:order-last sm:ml-auto" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">{nicheLabel(niche.slug)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
        <p className="mt-6 max-w-[860px] text-[16px] leading-[1.75] text-[#3c4053]">
          {copy("landing.popularLogsIntro")}{" "}
          {POPULAR_JOURNALS.map((journal, index) => (
            <span key={journal.code}>
              <Link
                href={`/journals-info/${journal.code}`}
                className="font-medium text-[#3848c7] underline decoration-[#3848c7]/30 underline-offset-4 transition-colors duration-150 hover:decoration-[#3848c7]"
              >
                {copy(journal.name)}
              </Link>
              {index < POPULAR_JOURNALS.length - 1 ? ", " : "."}
            </span>
          ))}
        </p>
        <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:gap-3">
          <Link href="/journals-info" className={OUTLINE_BUTTON_CLASS}>
            {copy("publicNavigation.allLogsLink", { journalCount: JOURNALS_TOTAL })}
            <ArrowRight className="size-4 text-[#5566f6]" />
          </Link>
          <Link href="/blanki" className={OUTLINE_BUTTON_CLASS}>
            <Download className="size-4 text-[#5566f6]" />
            {copy("landing.logTemplates")}</Link>
        </div>
      </section>

      {/* PRICING */}
      <section
        id="pricing"
        className={`${LANDING_SECTION_CLASS} scroll-mt-[72px] sm:scroll-mt-24`}
      >
        {/* Тарифы 2026-10: три колонки, как у подписок на ИИ, — переключатель
            «Помесячно / За год», точки, таблица сравнения и ППК под ними. */}
        <LandingSectionHeader title={copy("landing.pricingTitle")} />

        <TariffComparison
          mode="public"
          rates={pricing.rates}
          available={pricing.available}
          promotion={promotion}
          ppkHref="/uslugi#ppk-development"
          contactTelegramUrl={contactTelegramUrl(process.env)}
          startHref="#start"
          showTable
          tableCollapsed
          className="mt-2"
        />

        {/* Комплект ВИП (11.12.2026): что входит в тариф и докупка датчиков
            счётчиками. Прежняя полоса «Оборудование для Премиума» —
            `HardwareStrip`, снята с лендинга. */}
        <div className="mt-5">
          <VipKitStrip
            vipMonthRub={planMonthlyRub(pricing.rates, "vip", "month")}
            vipYearMonthRub={planMonthlyRub(pricing.rates, "vip", "year")}
            addonPrices={kitPrices?.sale}
          />
        </div>

        {/* ГАРАНТИЯ — одной строкой под тарифами. Раньше это был блок в
            полэкрана с иконкой 64 px и чипами «Всё включено» (их содержание
            уже есть в карточках тарифов); риск снимается там же, где цена. */}
        <div className="mt-4 flex items-start gap-4 rounded-2xl border border-[#5566f6]/20 bg-gradient-to-br from-[#f5f6ff] to-white p-4 sm:items-center sm:px-6 sm:py-5">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#5566f6] text-white shadow-[0_12px_30px_-14px_rgba(85,102,246,0.65)]">
            <RotateCcw className="size-5" />
          </span>
          <div className="min-w-0 flex-1 sm:flex sm:items-center sm:justify-between sm:gap-6">
            <div className="min-w-0">
              <div className="text-[18px] font-semibold leading-snug tracking-[-0.01em] text-[#0b1024]">
                {copy("landing.refundHeading")}</div>
              <p className="mt-1 text-[16px] leading-[1.5] text-[#3c4053] sm:text-[15px]">
                {copy("landing.refundDetails")}</p>
            </div>
            <Link
              href="/oferta"
              className="mt-1 inline-flex min-h-12 shrink-0 items-center gap-1.5 text-[16px] font-medium text-[#3848c7] underline-offset-4 hover:underline sm:mt-0 sm:text-[14px]"
            >
              {copy("landing.refundTerms")}<ArrowRight className="size-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* Отзывы — только одобренные и разрешённые к публикации; нет таких —
          секции нет. Сеткой в общей колонке, а не каруселью во всю ширину. */}
      <Testimonials reviews={publicReviews} locale={locale} />

      {/* FAQ */}
      <section className={LANDING_SECTION_CLASS}>
        <LandingSectionHeader title={copy("landing.faqHeading")} />
        <div className="divide-y divide-[#ececf4] overflow-hidden rounded-2xl border border-[#ececf4] bg-white shadow-[0_0_0_1px_rgba(240,240,250,0.45)]">
          {FAQ.map((item) => (
            <details key={item.q} className="motion-faq group">
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 px-4 py-4 text-[16px] font-medium leading-snug text-[#0b1024] transition-colors duration-150 hover:bg-[#fafbff] sm:px-5 sm:py-5 [&::-webkit-details-marker]:hidden">
                <span>{copy(item.q)}</span>
                <span className="motion-faq-plus flex size-7 shrink-0 items-center justify-center rounded-full bg-[#f5f6ff] text-[#5566f6]">
                  <svg
                    viewBox="0 0 24 24"
                    width="16"
                    height="16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  >
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                </span>
              </summary>
              <div className="motion-faq-body px-4 pb-5 text-[16px] leading-[1.6] text-[#3c4053] sm:px-5 sm:text-[15px]">
                {copy(item.a)}
                {item.more ? (
                  <>
                    {" "}
                    <Link
                      href={item.more.href}
                      className="font-medium text-[#3848c7] underline decoration-[#3848c7]/30 underline-offset-4 transition-colors duration-150 hover:decoration-[#3848c7]"
                    >
                      {copy(item.more.label)}
                    </Link>
                  </>
                ) : null}
              </div>
            </details>
          ))}
        </div>
        {/* Не нашёлся ответ — в базу знаний (перелинковка на раздел-хаб). */}
        <p className="mt-4 text-[15px] leading-[1.6] text-[#3c4053]">
          {copy.rich("landing.faqKnowledgeBase", {
            link: (chunks) => (
              <Link
                href="/baza-znaniy"
                className="font-medium text-[#3848c7] underline decoration-[#3848c7]/30 underline-offset-4 transition-colors duration-150 hover:decoration-[#3848c7]"
              >
                {chunks}
              </Link>
            ),
          })}
        </p>
      </section>

      {/* FINAL CTA — акцент на QR: три шага и золотая наклейка (золото
          в дизайн-системе — только QR, одно на экран). id="start" — сюда
          ведут «Начать бесплатно» из тарифов. Наклейка — только на
          широком экране: навести на неё камеру можно лишь с другого
          устройства, на телефоне это просто картинка на полэкрана. */}
      <section
        id="start"
        className={`${LANDING_SECTION_CLASS} scroll-mt-[72px] sm:scroll-mt-24`}
      >
        <div className="overflow-hidden rounded-3xl border border-[#ececf4] bg-[#f5f6ff] p-5 sm:p-10 md:p-14">
          <div className="flex flex-col gap-8 lg:flex-row lg:items-center lg:gap-14">
            <div className="min-w-0 flex-1">
              <h2 className="text-[clamp(1.5rem,2vw+1rem,2.25rem)] font-semibold leading-tight tracking-[-0.02em] text-[#0b1024]">
                {copy("landing.finalCtaHeading")}</h2>
              <p className="mt-3 max-w-[560px] text-[16px] leading-[1.6] text-[#3c4053]">
                {copy("landing.finalCtaDetails", { trialDays: TRIAL_DAYS })}</p>
              <ol className="mt-6 grid gap-3 sm:grid-cols-3">
                {QR_START_STEPS.map((step, index) => (
                  <li key={step.title} className="flex items-start gap-3 rounded-2xl border border-[#ececf4] bg-white p-4">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#5566f6] text-[16px] font-semibold tabular-nums text-white">
                      {index + 1}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[16px] font-semibold leading-snug text-[#0b1024]">{copy(step.title)}</span>
                      <span className="mt-1 block text-[16px] leading-[1.5] text-[#3c4053] sm:text-[14px]">{copy(step.text)}</span>
                    </span>
                  </li>
                ))}
              </ol>
              <div className="mt-6">
                {isAuthed ? (
                  <Link
                    href={homeHref}
                    className="inline-flex h-12 items-center gap-2 rounded-2xl bg-[#5566f6] px-6 text-[16px] font-medium text-white shadow-[0_12px_36px_-12px_rgba(85,102,246,0.65)] transition-colors hover:bg-[#4a5bf0]"
                  >
                    {copy("landing.openWorkspace")}<ArrowRight className="size-4" />
                  </Link>
                ) : (
                  // Тот же одношаговый старт, что и в hero — человек
                  // дочитал страницу, не надо снова вести его на форму.
                  <HeroEmailStart place="final" align="start" showLoginLink={false} showLiveGuide={false} />
                )}
                {/* Второй путь для тех, кто не готов регистрироваться сам:
                    показ по видеосвязи. Звонят по-русски — только в ru. */}
                {!isAuthed && locale === "ru" ? (
                  <DemoRequestButton place="home:final" variant="link" className="mt-3">
                    {copy("landing.demoOffer")}
                  </DemoRequestButton>
                ) : null}
              </div>
            </div>
            {/* Наклейка — как её увидит сотрудник. Код настоящий: ведёт
                к ролику на этой странице. */}
            <div className="hidden w-[240px] shrink-0 lg:block">
              <div className="rotate-[-3deg] text-[30px]">
                <QrSticker qr={qrMatrix} caption={copy("landing.qr.scanCaption")} />
              </div>
              <p className="mt-5 text-center text-[13px] leading-[1.5] text-[#6f7282]">
                {copy("landing.qrCameraInstruction")}</p>
            </div>
          </div>
        </div>
      </section>
      {homeSemantic ? <SemanticArticleBlock page={homeSemantic} /> : null}
      </main>

      {/* FOOTER — юридические ссылки, реквизиты и перелинковка: /blanki,
          /journals-info, все /dlya-*, возможности. */}
      <PublicFooter omitRows={["niches"]} />
    </div>
  );
}

/** Выделение в H1 главной — подчёркивание полупрозрачной плашкой. */
function heroHighlight(chunks: React.ReactNode) {
  return (
    <span className="relative inline-block">
      <span className="relative z-10">{chunks}</span>
      <span
        aria-hidden="true"
        className="absolute inset-x-0 bottom-[0.08em] -z-0 h-[0.28em] bg-[#5566f6]/15"
      />
    </span>
  );
}
