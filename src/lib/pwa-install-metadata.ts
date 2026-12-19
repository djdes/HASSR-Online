import type { Metadata } from "next";

import type { Locale } from "@/i18n/locales";
import { iosStartupImages } from "@/lib/pwa-assets";
import { pwaManifestHref } from "@/lib/pwa-manifest-localization";

/**
 * Теги, по которым телефон ставит WeSetup на экран «Домой» как приложение:
 * манифест (имя, значок, запуск во весь экран на `/mini?src=pwa`) и теги
 * Apple для iPhone.
 *
 * Стоят только там, где установку и предлагаем: рабочий кабинет
 * (`src/app/mini/layout.tsx`) и страница установки на iPhone
 * (`src/app/iphone/page.tsx`). Витрина их не получает, иначе лендинг
 * предлагал бы «установить приложение», бесполезное постороннему посетителю.
 */
export function pwaInstallMetadata(locale: Locale): Pick<Metadata, "manifest" | "appleWebApp" | "other"> {
  return {
    manifest: pwaManifestHref(locale),
    appleWebApp: {
      capable: true,
      // Подпись под значком на экране «Домой» — бренд, на всех языках один.
      title: "WeSetup",
      // Шапка приложения тёмно-синяя в обеих темах — статус-бар в тон,
      // иначе на iOS сверху остаётся светлая полоса над шапкой.
      statusBarStyle: "black-translucent",
      // Заставка при запуске с экрана «Домой»: без неё iPhone показывает
      // белый экран, пока грузится кабинет. Картинка на каждый размер экрана —
      // iOS берёт только совпадающую до пикселя (src/lib/pwa-assets.ts).
      startupImage: iosStartupImages(),
    },
    // Next 16 выводит только `mobile-web-app-capable`. iOS до 16.4 манифест не
    // читает и без старого тега открывал бы кабинет с экрана «Домой» вкладкой
    // Safari — без полноэкранного режима и без заставки.
    other: { "apple-mobile-web-app-capable": "yes" },
  };
}
