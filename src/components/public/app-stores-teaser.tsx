"use client";

import { useRef, useState } from "react";
import { Download, QrCode, RefreshCw, Smartphone, Store } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  ANDROID_APK_PAGE,
  ANDROID_RUSTORE_URL,
  APP_DOWNLOAD_QR_TARGETS,
  appDownloadQrImagePath,
  type AppDownloadQrTarget,
} from "@/lib/app-links";
import { brandQrHeightFor } from "@/lib/brand-qr-shared";
import { iphoneInstallHref } from "@/lib/iphone-install";
import { ymGoal } from "@/lib/signup-source";
import { cn } from "@/lib/utils";

/** Ширина плитки QR в окне, px: телефон уверенно ловит код с экрана ноутбука. */
const QR_WIDTH = 220;

/**
 * Мобильное приложение WeSetup: подвал публичных страниц (левая колонка,
 * внизу) и карточка в настройках уведомлений — намеренно один компонент,
 * чтобы тексты не разъезжались.
 *
 * Android (владелец, 15.12.2026): основное приложение — то, которым сканируют
 * QR, — в RuStore и файлом APK по постоянной ссылке сайта. Google Play —
 * словом «скоро» в описании, без кнопки-пустышки: рядом с настоящими ссылками
 * она читалась бы как сломанная.
 *
 * iPhone (владелец, 18.12.2026): приложения в App Store нет — WeSetup ставится
 * с сайта на экран «Домой». Кнопка и QR ведут на инструкцию `/iphone`
 * (`lib/iphone-install.ts`).
 *
 * «QR-код для скачивания» (владелец, 16.12.2026): чтобы не пересылать себе
 * ссылку, код открывается в окне сайта и сканируется телефоном. Это анкор, а
 * не третья кнопка: кнопки ведут по адресу, анкор открывает окно.
 */
export function AppStoresTeaser({
  tone = "footer",
}: {
  /// "footer" — компактно в подвале, "card" — в настройках уведомлений.
  tone?: "footer" | "card";
}) {
  const t = useTranslations("publicUi.appStores");
  const locale = useLocale();
  const card = tone === "card";
  // В кабинете поверхности отличаются заливкой, а не рамкой (AGENTS.md, «без рамок»).
  const linkClass =
    "inline-flex h-9 items-center gap-2 rounded-xl px-3 text-[12.5px] font-medium text-[#0b1024] transition-colors " +
    (card
      ? "bg-[var(--app-veil)] hover:bg-[var(--app-veil-hover)]"
      : "border border-[#dcdfed] bg-white hover:border-[#5566f6]/50 hover:bg-[#f5f6ff]");

  return (
    <div className={card ? "" : "mt-5"} data-app-links>
      <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#9b9fb3]">
        {t("title")}
      </div>
      <p
        className={
          "mt-1.5 text-[12.5px] leading-snug text-[#6f7282] " +
          (card ? "max-w-[520px]" : "max-w-[280px]")
        }
      >
        {t("description")}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <a
          href={ANDROID_RUSTORE_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t("rustoreLabel")}
          className={linkClass}
        >
          <Store className="size-3.5 shrink-0" aria-hidden="true" />
          RuStore
        </a>
        <a href={ANDROID_APK_PAGE} className={linkClass}>
          <Download className="size-3.5 shrink-0" aria-hidden="true" />
          {t("apk")}
        </a>
        {/* Обычная ссылка, не переход внутри сайта: скрипт инструкции должен
            выполниться до её отрисовки. */}
        <a href={iphoneInstallHref(locale)} aria-label={t("iphoneLabel")} className={linkClass} data-app-iphone>
          <Smartphone className="size-3.5 shrink-0" aria-hidden="true" />
          iPhone
        </a>
      </div>
      <AppDownloadQr place={tone} />
    </div>
  );
}

/**
 * Анкор «QR-код для скачивания» и фирменное окно сайта (как «Перезвоните
 * мне» и «Записаться на демо»): переключатель «RuStore / Файл APK / iPhone»
 * и фирменный QR WeSetup под ним. Анкор — `DialogTrigger`: после закрытия
 * фокус возвращается на него.
 */
function AppDownloadQr({ place }: { place: string }) {
  const t = useTranslations("publicUi.appStores");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<AppDownloadQrTarget>("rustore");
  // Адрес сайта под кодом APK берём при нажатии: окно рисуется только в браузере.
  const [siteHost, setSiteHost] = useState("");
  const sourceRef = useRef<HTMLDivElement>(null);
  const rustore = target === "rustore";
  const iphone = target === "iphone";
  // Ссылка под кодом ведёт туда же, куда код: кто уже с телефона, просто нажмёт.
  const href = rustore ? ANDROID_RUSTORE_URL : iphone ? iphoneInstallHref(locale) : ANDROID_APK_PAGE;
  const address = rustore ? ANDROID_RUSTORE_URL.replace(/^https:\/\/(www\.)?/, "") : `${siteHost}${href}`;
  const copy = {
    rustore: { lead: t("qrLeadRustore"), alt: t("qrAltRustore") },
    apk: { lead: t("qrLeadApk"), alt: t("qrAltApk") },
    iphone: { lead: t("qrLeadIphone"), alt: t("qrAltIphone") },
  }[target];

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          onClick={() => {
            ymGoal("app_qr_open", { place });
            setSiteHost(window.location.host);
          }}
          className="mt-2.5 inline-flex items-center gap-1.5 rounded-md text-[12.5px] font-medium text-[#3848c7] underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5566f6]/40"
          data-app-qr-open
        >
          <QrCode className="size-3.5 shrink-0" aria-hidden="true" />
          {t("qr")}
        </button>
      </DialogTrigger>
      <DialogContent
        className="rounded-3xl border-[#ececf4] bg-white text-[#0b1024] sm:max-w-[420px]"
        // Фокус — на выбранный вариант, а не на крестик: иначе вокруг крестика
        // при открытии мышью висит кольцо фокуса.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          sourceRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
        }}
        data-app-qr-dialog
      >
        <DialogHeader className="text-left">
          <DialogTitle className="pr-10 text-[22px] font-semibold leading-tight tracking-[-0.02em] text-balance">
            {t("qrTitle")}
          </DialogTitle>
          <DialogDescription className="text-[14px] leading-[1.55] text-[#6f7282]">
            {copy.lead}
          </DialogDescription>
        </DialogHeader>
        <div
          ref={sourceRef}
          role="radiogroup"
          aria-label={t("qrSource")}
          className="grid grid-cols-3 gap-1 rounded-2xl border border-[#dcdfed] bg-white p-1"
        >
          {APP_DOWNLOAD_QR_TARGETS.map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={target === option}
              onClick={() => setTarget(option)}
              className={cn(
                "min-h-10 rounded-xl px-2 text-[14px] font-medium transition-colors duration-150",
                target === option ? "bg-[#5566f6] text-white" : "text-[#0b1024] hover:bg-[#f5f6ff]",
              )}
              data-app-qr-target={option}
            >
              {option === "rustore" ? "RuStore" : option === "apk" ? t("qrApkTab") : "iPhone"}
            </button>
          ))}
        </div>
        <div className="flex flex-col items-center gap-3 pb-1">
          <QrImage key={`${target}-${locale}`} src={appDownloadQrImagePath(target, locale)} alt={copy.alt} />
          <a
            href={href}
            {...(rustore ? { target: "_blank", rel: "noopener noreferrer" } : {})}
            className="max-w-full break-all text-center text-[13px] leading-snug text-[#6f7282] underline-offset-4 hover:text-[#0b1024] hover:underline"
            data-app-qr-address
          >
            {address}
          </a>
        </div>
        {/* Владелец, 2026-12-17: «где QR для APK — напиши, что с автообновлением».
            Экраны и функции приложение берёт с сайта — новое приходит само,
            без переустановки. У RuStore свои обновления — строки у него нет.
            У iPhone — чем установка с сайта не хуже приложения из магазина. */}
        {target === "apk" ? (
          <QrNote icon={RefreshCw} title={t("qrAutoUpdateTitle")} text={t("qrAutoUpdate")} data-app-qr-autoupdate />
        ) : iphone ? (
          <QrNote icon={Smartphone} title={t("qrIphoneTitle")} text={t("qrIphone")} data-app-qr-iphone />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** Сведения под кодом: светло-голубая полоса с пометкой «i»-цвета (AGENTS.md, «Новая»). */
function QrNote({
  icon: Icon,
  title,
  text,
  ...data
}: {
  icon: typeof RefreshCw;
  title: string;
  text: string;
  [dataAttribute: `data-${string}`]: boolean;
}) {
  return (
    <p
      className="-mt-1 flex items-start gap-2.5 rounded-2xl bg-[#eef6fd] px-3.5 py-3 text-[13.5px] leading-[1.5] text-[#3c4053]"
      {...data}
    >
      <Icon className="mt-0.5 size-4 shrink-0 text-[#2f80c9]" aria-hidden="true" />
      <span>
        <span className="font-semibold text-[#0b1024]">{title}</span>
        {" · "}
        {text}
      </span>
    </p>
  );
}

/** Картинка кода: пока SVG грузится, на её месте — серая плашка того же размера. */
function QrImage({ src, alt }: { src: string; alt: string }) {
  const [loaded, setLoaded] = useState(false);
  return (
    // eslint-disable-next-line @next/next/no-img-element -- SVG с сервера, оптимизатор картинок ему не нужен
    <img
      src={src}
      alt={alt}
      width={QR_WIDTH}
      height={brandQrHeightFor(QR_WIDTH)}
      onLoad={() => setLoaded(true)}
      className={cn("block h-auto max-w-full rounded-[10px]", loaded ? "" : "animate-pulse bg-[var(--app-veil)]")}
      style={{ width: QR_WIDTH }}
      data-app-qr-image
    />
  );
}
