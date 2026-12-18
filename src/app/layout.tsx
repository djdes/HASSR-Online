import type { Metadata, Viewport } from "next";
import { getSiteLocale } from "@/i18n/site-locale-server";
import { loadMessages, pickMessages } from "@/i18n/messages";
import { SiteLocaleProvider } from "@/components/i18n/site-locale-provider";
import { ScrollToTop } from "@/components/layout/scroll-to-top";
import localFont from "next/font/local";
import { ServiceWorkerRegister } from "@/components/layout/sw-register";
import { BuildVersionWatcher } from "@/components/layout/build-version-watcher";
import { YandexMetrika } from "@/components/layout/yandex-metrika";
import { VisitSourceTracker } from "@/components/layout/visit-source-tracker";
import { CookieConsent } from "@/components/public/cookie-consent";
import { LiveGuideHost } from "@/components/live-guide/live-guide-host";
import { NativeStatusBar } from "@/app/mini/_components/native-status-bar";
import "./globals.css";
import "./app-theme.css";
// Motion of the product: press, fields, toggles, liquid selection (spec site-motion-2026-11-22).
// After app-theme.css: its theme-switch rule leaves only colour transitions on every element.
import "./motion.css";
import "./public-theme.css";
import "./view-prefs.css";
// Dropdowns: bottom sheet on phones, styled native pickers on desktop (owner, 2026-11-23).
import "./select-polish.css";
// Last: light theme repaints the old indigo classes to black and greys.
import "./neutral-palette.css";
// After the palettes: neutral box borders give way to fills (scripts/gen-borderless.mjs).
import "./borderless.css";
// Notifications panel: theme tokens only, its own enter / leave motion (notifications-bell.tsx).
import "./notifications-panel.css";
// Motion round 4 (2026-11-25): numbers/progress, disclosure/toasts/skeletons.
import "./motion-data.css";
import "./motion-disclosure.css";
// Weak devices (`data-lite`) and the page-to-page transition (spec app-native-smooth-2026-12-17).
import "./lite-mode.css";
import { publicMetadataFor } from "@/i18n/public-metadata";
import { headers } from "next/headers";
import { appViewportCover, isMobileAppUserAgent, parseMobileAppUserAgent } from "@/lib/mobile-app";
import { PARTNER_HEADER_PATH } from "@/lib/partners/request-context";
import { isPublicCacheablePage } from "@/lib/robots-txt";
import { readViewPrefs } from "@/lib/view-prefs.server";
import { viewPrefsBootstrapCode, viewPrefsHtmlAttributes } from "@/lib/view-prefs";
import { shellFlagsBootstrapCode } from "@/lib/shell-flags";
import { deviceLiteBootstrapCode } from "@/lib/device-lite";
import { ViewPrefsProvider } from "@/components/view-prefs/view-prefs-provider";
import { MotionRuntime } from "@/components/motion/motion-runtime";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Manrope — шрифт эталона (lk.haccp-online.ru). Подключаем как CSS-переменную
 * и НЕ ставим его на <body>: лендинг и публичные страницы должны остаться на
 * текущем системном стеке. Переменную потребляет только `.app-shell`
 * (см. `app-theme.css`), то есть дашборд и /root.
 *
 * Self-hosted (next/font/local): прод-сервер не имеет доступа к
 * fonts.gstatic.com, и next/font/google валил сборку («Failed to fetch
 * Manrope from Google Fonts»). Вариативный шрифт (латиница + кириллица,
 * веса 200–800) лежит в репозитории — сборка не зависит от сети.
 * Браузеру отдаём WOFF2 (54 КБ; тот же TTF — 165 КБ, 68 КБ в gzip), его
 * перепаковка без потерь из `manrope-variable.ttf` (fontTools, flavor=woff2).
 * TTF остаётся исходником для PDF (`src/lib/proposal/pdf-font.ts`).
 */
const manrope = localFont({
  src: "./fonts/manrope-variable.woff2",
  weight: "200 800",
  variable: "--font-manrope",
  display: "swap",
  // Без preload: файл 54 КБ качается только там, где шрифт реально
  // используется (кабинет), а публичные QR-формы на системном шрифте
  // не ждут его на медленной сети.
  preload: false,
});

export async function generateMetadata(): Promise<Metadata> {
  return publicMetadataFor(await getSiteLocale());
}

/**
 * Явный viewport вместо неявного Next-дефолта: раньше поведение
 * масштаба на телефоне было «как получится», и разбираться с
 * самопроизвольным зумом приходилось вслепую.
 *
 * maximumScale намеренно НЕ ставим: жёсткий запрет зума ломает
 * WCAG 1.4.4 (слабовидящие не смогут увеличить текст). Причина
 * авто-зума — шрифты полей меньше 16px, они подняты до 16px.
 */
const BASE_VIEWPORT: Viewport = {
  width: "device-width",
  initialScale: 1,
};

/**
 * В приложении WeSetup масштаб закреплён, а на iPhone страница рисуется под
 * строкой состояния и полоской «домой»: `viewport-fit=cover` включает
 * env(safe-area-inset-*), и отступы берёт сама вёрстка. На Android — без
 * него: приложение ставит страницу между системными панелями
 * (`appViewportCover`, владелец, 2026-12-17). В Telegram, браузере и на
 * домашнем экране всё как раньше.
 */
export async function generateViewport(): Promise<Viewport> {
  const userAgent = (await headers()).get("user-agent");
  if (!isMobileAppUserAgent(userAgent)) return BASE_VIEWPORT;
  return appViewportCover(userAgent) ? { ...BASE_VIEWPORT, maximumScale: 1, viewportFit: "cover" } : { ...BASE_VIEWPORT, maximumScale: 1 };
}

const PUBLIC_ROOT_NAMESPACES = [
  "common",
  "language",
  "auth",
  "landingComponents",
  "publicSupport",
  "publicUi",
  "errorSurface",
  "loadingSurfaces",
  "layoutUi",
  "sharedUi",
] as const;

const APP_ROOT_NAMESPACES = [
  ...PUBLIC_ROOT_NAMESPACES,
  "journals",
  "navigation",
  "journalControls",
  "notifications",
] as const;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getSiteLocale();
  const reqHeaders = await headers();
  const requestPath = reqHeaders.get(PARTNER_HEADER_PATH);
  const rootNamespaces =
    requestPath && isPublicCacheablePage(requestPath)
      ? PUBLIC_ROOT_NAMESPACES
      : APP_ROOT_NAMESPACES;
  const messages = pickMessages(await loadMessages(locale), rootNamespaces);
  // «Удобство чтения» этого устройства (размер текста, контраст, анимация,
  // пояснения) — атрибуты на <html> с первого кадра, без мигания.
  const viewPrefs = await readViewPrefs();
  // Приложение WeSetup: свои элементы страниц вне оболочки (кнопка «Назад»
  // в шапке QR-страниц) включаются стилем по этому атрибуту, с первого кадра.
  const appPlatform = parseMobileAppUserAgent(reqHeaders.get("user-agent"))?.platform;
  return (
    // suppressHydrationWarning: скрипт ниже до гидрации ставит флаги «как в
    // системе» (высокий контраст, без анимации) по настройкам устройства.
    <html lang={locale} {...viewPrefsHtmlAttributes(viewPrefs)} data-wesetup-app={appPlatform} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: viewPrefsBootstrapCode() }} />
        {/* Лёгкий режим слабого планшета (data-lite), пропуск перехода между
            страницами, заставка приложения — до первой отрисовки (lib/device-lite.ts). */}
        <script dangerouslySetInnerHTML={{ __html: deviceLiteBootstrapCode() }} />
        {/* Флаги оболочки (data-s-*) вместо body:has(...) в стилях — до <body>,
            чтобы видеть узлы парсера с первого кадра (lib/shell-flags.ts). */}
        <script dangerouslySetInnerHTML={{ __html: shellFlagsBootstrapCode() }} />
        {/* Иконки вкладки и домашнего экрана берёт App Router из
            src/app/icon.png и src/app/apple-icon.png — ручные <link>
            здесь дублировали бы их и расходились при замене. */}
        <meta name="theme-color" content="#0b1024" />
        {/* Манифест и apple-mobile-web-app-* переехали в
            src/app/mini/layout.tsx (2026-09-08). Устанавливается на
            домашний экран рабочий кабинет сотрудника, а не витрина: с
            манифестом в корне лендинг предлагал «установить приложение»,
            которое открывается на /mini и постороннему посетителю
            бесполезно. */}
      </head>
      {/* suppressHydrationWarning: на публичных страницах inline-скрипт
          темы вешает на body класс и data-атрибут до гидрации. */}
      <body
        className={`${manrope.variable} antialiased overflow-x-clip`}
        suppressHydrationWarning
      >
        <SiteLocaleProvider locale={locale} messages={messages}>
        <ViewPrefsProvider initial={viewPrefs}>
        <ScrollToTop />
        {/* Liquid selection, the toggle knob, the check mark, the page fade. */}
        <MotionRuntime />
        {/* Приложение WeSetup: значки строки состояния под цвет шапки на
            страницах вне оболочки (QR, удаление аккаунта, политика). */}
        <NativeStatusBar />
        {children}
        <ServiceWorkerRegister />
        <BuildVersionWatcher />
        <YandexMetrika />
        <VisitSourceTracker />
        <CookieConsent />
        <LiveGuideHost />
        </ViewPrefsProvider>
        </SiteLocaleProvider>
      </body>
    </html>
  );
}
