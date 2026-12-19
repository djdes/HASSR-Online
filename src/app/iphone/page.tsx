import type { Metadata, Viewport } from "next";
import { createTranslator } from "use-intl/core";
import {
  ArrowLeft,
  BookOpen,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Compass,
  Copy,
  Download,
  Ellipsis,
  Loader2,
  RotateCcw,
  Share,
  SquarePlus,
  Store,
} from "lucide-react";

import "@/app/mini/mini-theme.css";
import "./iphone-install.css";
import { loadMessages } from "@/i18n/messages";
import { localizedHref } from "@/i18n/site-locale";
import { getSiteLocale } from "@/i18n/site-locale-server";
import { ANDROID_APK_PAGE, ANDROID_RUSTORE_URL, appDownloadQrImagePath } from "@/lib/app-links";
import { brandQrHeightFor } from "@/lib/brand-qr-shared";
import { IPHONE_INSTALL_ROOT_ID, iphoneInstallBootstrapCode, iphoneInstallHref } from "@/lib/iphone-install";
import { pwaInstallMetadata } from "@/lib/pwa-install-metadata";
import { resolveQrPosterOrigin } from "@/lib/qr-poster-origin";

import { CopyLinkButton, IphoneInstallDeviceSync } from "./iphone-install-client";

export const dynamic = "force-dynamic";

/** Значок приложения — тот же, что встанет на экран «Домой» (`src/app/apple-icon.png`). */
const APP_ICON = "/apple-icon.png";
/** Ширина QR этой страницы на компьютере, px. */
const QR_WIDTH = 200;

/**
 * `/iphone` — установка WeSetup на iPhone с сайта на экран «Домой»
 * (спека `.agent/tasks/iphone-install-2026-12-18`). Сюда ведёт QR «iPhone»
 * в окне «QR-код для скачивания» и подвал сайта.
 *
 * Страница в оформлении приложения (как `/delete-account`) и одинакова для
 * всех: что показать именно этому устройству, решает скрипт в её начале
 * (`lib/iphone-install.ts`) — до первой отрисовки. С экрана «Домой» он сразу
 * открывает кабинет, поэтому значок работает, какой бы адрес iOS ни сохранила.
 *
 * Те же теги установки, что у кабинета (`pwaInstallMetadata`): значок,
 * название «WeSetup», запуск во весь экран и заставка.
 */
export async function generateMetadata(): Promise<Metadata> {
  const locale = await getSiteLocale();
  const messages = await loadMessages(locale);
  const t = createTranslator({ locale, messages, namespace: "iphoneInstall.metadata" });
  return {
    title: { absolute: t("title") },
    description: t("description"),
    // Служебная инструкция, не страница витрины: в поиск не идёт, ссылки с неё — да.
    robots: { index: false, follow: true },
    ...pwaInstallMetadata(locale),
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0b1024",
};

export default async function IphoneInstallPage() {
  const locale = await getSiteLocale();
  const messages = await loadMessages(locale);
  const t = createTranslator({ locale, messages, namespace: "iphoneInstall" });
  const stores = createTranslator({ locale, messages, namespace: "publicUi.appStores" });
  // Публичный адрес сайта, как в QR (`/api/app-qr/iphone`), а не localhost за nginx.
  const origin = resolveQrPosterOrigin({
    configured: process.env.NEXTAUTH_URL ?? null,
    production: process.env.NODE_ENV === "production",
  });
  const pageUrl = `${origin}${iphoneInstallHref(locale)}`;
  const qrSrc = appDownloadQrImagePath("iphone", locale);

  return (
    <div
      id={IPHONE_INSTALL_ROOT_ID}
      className="mini-root min-h-dvh"
      // Тему устройства ставит скрипт ниже до первой отрисовки.
      data-theme="light"
      suppressHydrationWarning
    >
      <script dangerouslySetInnerHTML={{ __html: iphoneInstallBootstrapCode() }} />
      <IphoneInstallDeviceSync />

      {/* Запуск с экрана «Домой»: вместо инструкции — переход в кабинет. */}
      <div data-iphone-block="standalone" className="iphone-opening" role="status">
        <Loader2 className="size-7 animate-spin" style={{ color: "var(--mini-accent)" }} aria-hidden />
        <span className="text-[16px] font-medium">{t("standalone")}</span>
      </div>

      <main
        data-iphone-guide
        className="mx-auto flex w-full max-w-[560px] flex-col gap-4 px-4"
        style={{
          paddingTop: "calc(16px + var(--safe-area-inset-top, env(safe-area-inset-top, 0px)))",
          paddingBottom: "calc(48px + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))",
        }}
      >
        <a href={localizedHref("/", locale)} className="mini-btn-ghost mini-press -ml-3.5 w-fit">
          <ArrowLeft className="size-5" aria-hidden />
          {t("back")}
        </a>

        <section className="relative overflow-hidden rounded-3xl bg-[#0b1024] text-white" data-iphone-hero>
          <div className="pointer-events-none absolute inset-0" aria-hidden>
            <div className="absolute -left-20 -top-24 size-[260px] rounded-full bg-[#5566f6] opacity-40 blur-[90px]" />
          </div>
          <div className="relative z-10 p-6">
            <div className="flex items-center gap-4">
              {/* eslint-disable-next-line @next/next/no-img-element -- значок экрана «Домой», 180 px, оптимизатор не нужен */}
              <img src={APP_ICON} alt="" width={64} height={64} className="iphone-app-icon size-16 shrink-0" />
              <div className="min-w-0">
                <div className="text-[12px] font-semibold uppercase tracking-[0.16em] text-white/60">{t("hero.eyebrow")}</div>
                <h1 className="mt-1 text-[26px] font-semibold leading-tight tracking-[-0.02em] text-balance">
                  {t("hero.title")}
                </h1>
              </div>
            </div>
            <p className="mt-4 text-[15px] leading-[1.55] text-white/75">{t("hero.lead")}</p>
            <ul className="mt-4 grid gap-2 text-[14.5px] leading-snug text-white/90">
              {(["factFullscreen", "factUpdates", "factNoStore"] as const).map((key) => (
                <li key={key} className="flex items-start gap-2.5">
                  <Check className="mt-0.5 size-4 shrink-0 text-[#c3c9ff]" aria-hidden />
                  <span>{t(`hero.${key}`)}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Другой браузер или окно мессенджера: «На экран «Домой»» есть только в Safari. */}
        <section data-iphone-block="ios-other" className="iphone-notice p-5">
          <h2 className="mini-card-title flex items-center gap-2">
            <Compass className="size-5 shrink-0" style={{ color: "var(--mini-accent-ink)" }} aria-hidden />
            {t("otherBrowser.title")}
          </h2>
          <p className="mt-2 text-[15px] leading-[1.5]" style={{ color: "var(--mini-text-secondary)" }}>
            {t("otherBrowser.text")}
          </p>
          <CopyLinkButton
            url={pageUrl}
            label={t("otherBrowser.copy")}
            copiedLabel={t("otherBrowser.copied")}
            failedLabel={t("otherBrowser.copyFailed")}
          />
          <a href={pageUrl} className="iphone-address mt-3" data-iphone-address>
            {pageUrl.replace(/^https?:\/\//, "")}
          </a>
        </section>

        {/* Android: для него есть настоящее приложение. */}
        <section data-iphone-block="android" className="mini-card p-5">
          <h2 className="mini-card-title">{t("android.title")}</h2>
          <p className="mt-2 text-[15px] leading-[1.5]" style={{ color: "var(--mini-text-secondary)" }}>
            {t("android.text")}
          </p>
          <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
            <a
              href={ANDROID_RUSTORE_URL}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={stores("rustoreLabel")}
              className="mini-btn-primary mini-press"
            >
              <Store className="size-5" aria-hidden />
              RuStore
            </a>
            <a href={ANDROID_APK_PAGE} className="mini-btn-secondary mini-press">
              <Download className="size-5" aria-hidden />
              {stores("apk")}
            </a>
          </div>
        </section>

        {/* Компьютер: код этой страницы — навести камеру iPhone. */}
        <section data-iphone-block="desktop" className="mini-card p-5">
          <div className="iphone-desktop">
            {/* eslint-disable-next-line @next/next/no-img-element -- SVG с сервера; грузится, только когда блок показан */}
            <img
              src={qrSrc}
              alt={t("desktop.qrAlt")}
              width={QR_WIDTH}
              height={brandQrHeightFor(QR_WIDTH)}
              loading="lazy"
              className="iphone-qr"
              data-iphone-qr
            />
            <div className="min-w-0">
              <h2 className="mini-card-title">{t("desktop.title")}</h2>
              <p className="mt-2 text-[15px] leading-[1.5]" style={{ color: "var(--mini-text-secondary)" }}>
                {t("desktop.text")}
              </p>
              <a
                href={qrSrc}
                download="wesetup-iphone-qr.svg"
                className="mt-3 inline-flex items-center gap-2 text-[15px] font-semibold underline-offset-4 hover:underline"
                style={{ color: "var(--mini-accent-ink)" }}
              >
                <Download className="size-4" aria-hidden />
                {t("desktop.print")}
              </a>
            </div>
          </div>
        </section>

        <section aria-labelledby="iphone-steps-title" className="flex flex-col gap-3">
          <h2 id="iphone-steps-title" className="mt-2 px-1 text-[20px] font-semibold tracking-[-0.01em]">
            {t("steps.title")}
          </h2>
          <ol className="flex flex-col gap-3">
            <Step
              number={1}
              title={t("steps.share.title")}
              text={
                <>
                  <p data-iphone-when="classic">{t("steps.share.classic")}</p>
                  <p data-iphone-when="ios26">{t("steps.share.ios26")}</p>
                </>
              }
              mock={
                <Mock>
                  <div data-iphone-when="classic">
                    <div className="iphone-bar">
                      <ChevronLeft className="size-5" />
                      <ChevronRight className="size-5" />
                      <span className="iphone-target">
                        <Share className="size-5" />
                      </span>
                      <BookOpen className="size-5" />
                      <Copy className="size-5" />
                    </div>
                  </div>
                  <div data-iphone-when="ios26">
                    <div className="iphone-bar">
                      <ChevronLeft className="size-5" />
                      <span className="iphone-url">wesetup.ru</span>
                      <span className="iphone-target">
                        <Ellipsis className="size-5" />
                      </span>
                    </div>
                  </div>
                </Mock>
              }
            />
            <Step
              number={2}
              title={t("steps.homeScreen.title")}
              text={<p>{t("steps.homeScreen.text")}</p>}
              mock={
                <Mock>
                  <div className="iphone-sheet">
                    <div className="iphone-sheet-row">
                      <span className="iphone-skeleton w-28" />
                      <span className="iphone-skeleton-icon" />
                    </div>
                    <div className="iphone-sheet-row">
                      <span className="iphone-skeleton w-20" />
                      <span className="iphone-skeleton-icon" />
                    </div>
                    <div className="iphone-sheet-row" data-target>
                      <span>{t("steps.homeScreen.action")}</span>
                      <SquarePlus className="size-5 shrink-0" />
                    </div>
                  </div>
                </Mock>
              }
            />
            <Step
              number={3}
              title={t("steps.add.title")}
              text={<p>{t("steps.add.text")}</p>}
              mock={
                <Mock>
                  <div className="iphone-dialog">
                    <div className="flex justify-end">
                      <span className="iphone-pill-target">{t("steps.add.button")}</span>
                    </div>
                    <div className="flex items-center gap-3">
                      {/* eslint-disable-next-line @next/next/no-img-element -- тот же значок, что встанет на экран */}
                      <img src={APP_ICON} alt="" width={44} height={44} className="iphone-app-icon size-11 shrink-0" />
                      <span className="iphone-field">WeSetup</span>
                    </div>
                    <div className="iphone-toggle-row">
                      <span>{t("steps.add.webApp")}</span>
                      <span className="iphone-switch" />
                    </div>
                  </div>
                </Mock>
              }
            />
            <Step
              number={4}
              title={t("steps.open.title")}
              text={<p>{t("steps.open.text")}</p>}
              mock={
                <Mock dark>
                  <div className="iphone-home">
                    {[0, 1, 2].map((slot) => (
                      <span key={slot} className="iphone-home-slot" />
                    ))}
                    <span className="iphone-home-app">
                      {/* eslint-disable-next-line @next/next/no-img-element -- значок на экране «Домой» */}
                      <img src={APP_ICON} alt="" width={52} height={52} className="iphone-app-icon" />
                      <span>WeSetup</span>
                    </span>
                  </div>
                </Mock>
              }
            />
          </ol>
        </section>

        <section className="mini-card p-5" data-iphone-tips>
          <h2 className="mini-card-title">{t("tips.title")}</h2>
          <ul className="mt-3 space-y-3 text-[15px] leading-[1.5]" style={{ color: "var(--mini-text-secondary)" }}>
            <li className="flex gap-3">
              <Compass className="mt-0.5 size-5 shrink-0" style={{ color: "var(--mini-accent-ink)" }} aria-hidden />
              <span>{t("tips.noButton")}</span>
            </li>
            <li className="flex gap-3">
              <RotateCcw className="mt-0.5 size-5 shrink-0" style={{ color: "var(--mini-accent-ink)" }} aria-hidden />
              <span>{t("tips.openedInSafari")}</span>
            </li>
            <li className="flex gap-3">
              <Camera className="mt-0.5 size-5 shrink-0" style={{ color: "var(--mini-accent-ink)" }} aria-hidden />
              <span>{t("tips.camera")}</span>
            </li>
          </ul>
        </section>
      </main>
    </div>
  );
}

/** Шаг инструкции: номер, заголовок, текст и под ними — схема экрана iPhone во всю ширину. */
function Step({ number, title, text, mock }: { number: number; title: string; text: React.ReactNode; mock: React.ReactNode }) {
  return (
    <li className="mini-card overflow-hidden" data-iphone-step={number}>
      <div className="flex items-start gap-3 px-5 pt-5">
        <span className="iphone-step-number" aria-hidden>
          {number}
        </span>
        <div className="iphone-step-body min-w-0">
          <h3 className="mini-card-title">{title}</h3>
          {text}
        </div>
      </div>
      {mock}
    </li>
  );
}

/** Схема кнопки или окна iPhone — подсказка глазам; читатель экрана берёт текст шага. */
function Mock({ children, dark = false }: { children: React.ReactNode; dark?: boolean }) {
  return (
    <div className={dark ? "iphone-mock iphone-mock-dark" : "iphone-mock"} aria-hidden>
      {children}
    </div>
  );
}
