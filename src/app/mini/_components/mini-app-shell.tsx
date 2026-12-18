import { headers } from "next/headers";
import { SkipToContent } from "@/components/layout/skip-to-content";
import { MAIN_CONTENT_ID } from "@/lib/view-prefs";
import Script from "next/script";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { Suspense, type ReactNode } from "react";
import { getTranslations } from "next-intl/server";

import { AnnouncementBanner } from "@/components/layout/announcement-banner";
import { DeletionBanner } from "@/components/layout/deletion-banner";
import { NpsBanner } from "@/components/layout/nps-banner";
import { LiveConnectionIndicator } from "@/components/live/live-connection-indicator";
import { SanpinChatWidget } from "@/components/ai/sanpin-chat-widget";
import { ContactsFabAction } from "@/components/contact/contacts-fab-action";
import { contactTelegramUrl } from "@/lib/contact-us";
import { FabDockProvider } from "@/components/layout/fab-dock";
import { JournalUndoProvider } from "@/components/journals/journal-undo-slot";
import { Toaster } from "@/components/ui/sonner";
import { ScopeBoundary } from "@/components/layout/scope-boundary";
import type { CabinetScope } from "@/lib/cabinet-scope";
import { appStoreUrl, appUpdateRequirement, isMobileAppUserAgent, needsTelegramSdk } from "@/lib/mobile-app";
import type { PartnerHintRates } from "@/lib/partners/partner-hint";
import type { MiniRoleGroup } from "@/lib/mini-role";

import type { MiniNavItem } from "@/app/mini/_lib/nav-items";

import { AppUpdateGate } from "./app-update-gate";
import { AndroidUpdateOffer } from "./android-update-offer";
import { EdgeBack } from "./edge-back";
import { MiniNav } from "./mini-nav";
import { MiniServiceWorkerRegister } from "./mini-sw-register";
import { IosStatusBarBackdrop } from "./ios-status-bar-backdrop";
import { NativeAppBridge } from "./native-app-bridge";
import { MiniTelegramRuntime, MiniTopBar } from "./mini-shell";
import { MiniThemeBootstrap, MiniThemeProvider } from "./mini-theme";
import { OfflineIndicator } from "./offline-indicator";
import { OfflineSyncAgent } from "@/components/offline/offline-sync-agent";
import { RefreshProvider } from "./refresh-provider";

// Сообщения — сразу под шапкой приложения. Android-приложение отдаёт вырез
// экрана переменной `--safe-area-inset-top`, остальные — через env().
const TOAST_TOP =
  "calc(var(--safe-area-inset-top, env(safe-area-inset-top, 0px)) + var(--mini-topbar-h, 56px) + 8px)";

type AnnouncementProp = React.ComponentProps<
  typeof AnnouncementBanner
>["announcement"];

/**
 * Оболочка мини-приложения.
 *
 * Один и тот же хром для двух layout'ов:
 *   • `/mini/*` — собственные экраны приложения;
 *   • `(dashboard)/*` в режиме оболочки (кука `ws-shell=mini`) — страницы
 *     сайта, показанные в телефоне «как приложение».
 *
 * Вынесено в общий компонент намеренно: две копии шапки, меню, тостов и
 * безопасных зон разъехались бы в первый же месяц, и мини-приложение
 * перестало бы быть зеркалом сайта (П-3).
 */
export async function MiniAppShell({
  children,
  initialTheme,
  profileTheme,
  homeHref,
  navItems,
  partnerHint = null,
  locationName = null,
  announcement = null,
  deletionDue = null,
  canCancelDeletion = false,
  askNps = false,
  canPreviewNps = false,
  authed = false,
  roleGroup = null,
  scope = null,
}: {
  children: ReactNode;
  /** Тема, в которой отрисован сервер. */
  initialTheme: "light" | "dark";
  /** `User.themePreference`; null — сессии на сервере не было. */
  profileTheme: "light" | "dark" | null;
  /** «Корень» приложения: домашний адрес кабинета (`role-access.ts`). */
  homeHref: string;
  /** Вкладки нижнего меню, посчитанные на сервере (`nav-items.ts`). */
  navItems: MiniNavItem[];
  partnerHint?: PartnerHintRates | null;
  locationName?: string | null;
  announcement?: AnnouncementProp;
  deletionDue?: string | null;
  canCancelDeletion?: boolean;
  askNps?: boolean;
  /** Опрос можно показать по `?nps=1` (руководитель, которому его задают). */
  canPreviewNps?: boolean;
  /** Есть серверная сессия: живые индикаторы и помощник имеют смысл. */
  authed?: boolean;
  /** Группа роли кабинета для шапки и стилизации (`manager` | `staff`). */
  roleGroup?: MiniRoleGroup | null;
  /**
   * Область данных (`lib/cabinet-scope.ts`): другая организация — помощник
   * начинает с чистого листа (переписка и карточки действий были про прежнюю).
   * Содержимое ключуют сами layout'ы: провайдер перехода должен быть выше.
   */
  scope?: CabinetScope | null;
}) {
  // Приложение WeSetup старше `MOBILE_APP_MIN_VERSION` — вместо любого
  // экрана просим обновиться. Переменная серверная и читается на каждом
  // запросе: поднять минимальную версию можно без пересборки сайта.
  // Без переменной не проверяем ничего. Оболочка общая для `/mini/*` и
  // страниц кабинета — а в приложении кабинет всегда в оболочке (кука по
  // User-Agent в `proxy.ts`), так что экран закрывает всё.
  const userAgent = (await headers()).get("user-agent");
  const outdated = appUpdateRequirement(userAgent, process.env.MOBILE_APP_MIN_VERSION);
  if (outdated) {
    return (
      <AppUpdateGate
        platform={outdated.platform}
        version={outdated.version}
        storeUrl={appStoreUrl(outdated.platform, process.env.APPLE_APP_ID)}
      />
    );
  }
  const tAnnouncement = await getTranslations("common.announcementBanner");
  return (
    <DomainMessagesBoundary namespaces={["miniOffline", "miniAppUpdates", "offlineApp"]}>
      {/* В приложении WeSetup Telegram нет: скрипт с telegram.org только
          задерживал бы запуск (до него страница не оживает). */}
      {needsTelegramSdk(userAgent) ? (
        <Script
          src="https://telegram.org/js/telegram-web-app.js"
          strategy="beforeInteractive"
        />
      ) : null}
      {/* Шрифт — системный, как у QR-страниц: внешний Geist Mono (часы и
          моноширинные подписи прежней темы) больше не нужен и не грузится. */}
      <MiniThemeProvider initialTheme={initialTheme} profileTheme={profileTheme}>
        <MiniTelegramRuntime homeHref={homeHref} />
        {/* Приложение WeSetup для телефона: печать, файлы, ссылки,
            «назад», push. Вне приложения ничего не делает. */}
        <NativeAppBridge homeHref={homeHref} />
        <IosStatusBarBackdrop />
        <MiniServiceWorkerRegister />
        {/* `id="mini-root"` ищут pre-hydration скрипт темы и
            `applyThemeToDOM`. `class="app-shell"` + `data-app-theme`
            мирорят тему на уровень сайта — встроенные компоненты
            кабинета подхватывают правильную палитру. */}
        <div
          id="mini-root"
          className="mini-root app-shell min-h-dvh"
          data-theme={initialTheme}
          data-app-theme={initialTheme}
          data-mini-role={roleGroup ?? undefined}
          suppressHydrationWarning
        >
          <MiniThemeBootstrap hasProfileTheme={profileTheme !== null} />
          {/* Провайдер обнимает и шапку, и содержимое: кнопки отмены
              рисуются наверху, а их состояние живёт в клиенте открытого
              документа — иначе они друг друга не видят. Тот же приём,
              что в шапке сайта. */}
          {/* Док подсказок: AI-помощник и «Как заполнять» — одной кнопкой в
              шапке, а не круглыми кнопками поверх правого края содержимого. */}
          <FabDockProvider slotId="mini-fab-slot">
          <JournalUndoProvider>
            <SkipToContent />
            <MiniTopBar
              homeHref={homeHref}
              partnerHint={partnerHint}
              locationName={locationName}
              showNotifications={authed}
              roleGroup={authed ? roleGroup : null}
              inApp={isMobileAppUserAgent(userAgent)}
            />
            {/* Безопасные зоны iPhone: сверху notch, снизу
                home-indicator плюс высота нижнего меню. */}
            <main
              id={MAIN_CONTENT_ID}
              tabIndex={-1}
              className="mx-auto flex w-full max-w-lg flex-col px-4 outline-none"
              style={{
                // Шапка — её высота плюс поле под часами: иначе короткий
                // экран (планшет, вход) прокручивался на высоту этого поля
                // (владелец, 2026-12-15: «странно скролится»).
                minHeight:
                  "calc(100dvh - var(--mini-topbar-h, 56px) - var(--safe-area-inset-top, env(safe-area-inset-top, 0px)))",
                // Безопасное поле сверху уже в шапке — здесь только
                // отступ от неё, как у `main` QR-страниц.
                paddingTop: "16px",
                paddingBottom: "max(7rem, calc(var(--mini-safe-b) + 6rem))",
              }}
            >
              <AndroidUpdateOffer />
              <AnnouncementBanner
                announcement={announcement}
                variant="mini"
                moreLabel={tAnnouncement("more")}
                dismissLabel={tAnnouncement("dismiss")}
              />
              {deletionDue ? (
                <DeletionBanner
                  dueAt={deletionDue}
                  canCancel={canCancelDeletion}
                  variant="mini"
                />
              ) : null}
              {/* Всегда в дереве: начатый ответ переживает «потянуть,
                  чтобы обновить», когда после оценки askNps становится false.
                  Suspense — блок читает `?nps=1` через useSearchParams. */}
              <Suspense fallback={null}>
                <NpsBanner variant="mini" ask={askNps} canPreview={canPreviewNps} />
              </Suspense>
              {/* «Потянуть, чтобы обновить» — на всех экранах сразу. */}
              <RefreshProvider>{children}</RefreshProvider>
            </main>
          </JournalUndoProvider>
          {/* Сообщения — ниже шапки приложения. По умолчанию sonner
              кладёт их в самый верх экрана, и они закрывали логотип,
              название экрана и колокольчик. */}
          {/* Обёртка — свой слой над шапкой и меню. Правило
              `.mini-root > * { z-index: 1 }` клало контейнер сообщений
              на первый слой, и шапка (40) закрывала их целиком: ошибки
              и подтверждения в мини-приложении не видел никто. */}
          <div className="mini-toaster" style={{ zIndex: "var(--mini-z-toast)" }}>
            <Toaster
              // На экранах уже 600px sonner берёт `mobileOffset`, а не
              // `offset`: без него сообщение вставало в 16px от верха — на
              // шапку, под часы.
              offset={{ top: TOAST_TOP }}
              mobileOffset={{ top: TOAST_TOP }}
            />
          </div>
          <OfflineIndicator />
          {/* Работа без связи: скачивает данные и экран на устройство, отправляет записи. */}
          <OfflineSyncAgent />
          {authed ? <LiveConnectionIndicator variant="mini" /> : null}
          <MiniNav items={navItems} />
          {/* Жест «назад» от левого края — только внутри Telegram. */}
          <EdgeBack homeHref={homeHref} />
          {authed ? (
            <ScopeBoundary scopeKey={scope?.organization ?? "anonymous"}>
              <SanpinChatWidget bottomOffset={96} />
            </ScopeBoundary>
          ) : null}
          {authed ? <ContactsFabAction telegramUrl={contactTelegramUrl(process.env)} /> : null}
          </FabDockProvider>
        </div>
      </MiniThemeProvider>
    </DomainMessagesBoundary>
  );
}
