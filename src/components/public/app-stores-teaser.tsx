"use client";

import { Download, Store } from "lucide-react";
import { useTranslations } from "next-intl";

import { ANDROID_APK_PAGE, ANDROID_RUSTORE_URL } from "@/lib/app-links";

/**
 * Мобильное приложение WeSetup: подвал публичных страниц (левая колонка,
 * внизу) и карточка в настройках уведомлений — намеренно один компонент,
 * чтобы тексты не разъезжались.
 *
 * Android (владелец, 15.12.2026): основное приложение — то, которым сканируют
 * QR, — в RuStore и файлом APK по постоянной ссылке сайта. iPhone и Google Play
 * — словом «скоро» в описании, без кнопок-пустышек: рядом с настоящими
 * ссылками они читались бы как сломанные.
 */
export function AppStoresTeaser({
  tone = "footer",
}: {
  /// "footer" — компактно в подвале, "card" — в настройках уведомлений.
  tone?: "footer" | "card";
}) {
  const t = useTranslations("publicUi.appStores");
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
      </div>
    </div>
  );
}
