import type { Metadata, Viewport } from "next";
import { getTranslations } from "next-intl/server";
import { getSiteLocale } from "@/i18n/site-locale-server";
import { pwaManifestHref } from "@/lib/pwa-manifest-localization";
import { getServerSession } from "@/lib/server-session";
import { authOptions } from "@/lib/auth";
import { cookies, headers } from "next/headers";
import { appViewportCover } from "@/lib/mobile-app";
import { iosStartupImages } from "@/lib/pwa-assets";
import { MiniSessionProvider } from "./_components/mini-session-provider";
import { MiniAppShell } from "./_components/mini-app-shell";
import { MiniRoleBar } from "./_components/mini-role-bar";
import { loadMiniShellData } from "./_components/mini-shell-data";
import { ContentTransitionProvider } from "@/components/layout/content-transition";
import { ScopeBoundary } from "@/components/layout/scope-boundary";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { KioskSessionGuard } from "@/components/layout/kiosk-session-guard";
import { KIOSK_DEVICE_COOKIE } from "@/lib/kiosk-device";
import { KioskReturn } from "./_components/kiosk-return";
import { cabinetMaintenanceScreen } from "@/components/maintenance/cabinet-maintenance";
import { getActiveOrgId } from "@/lib/auth-helpers";
import "./mini-theme.css";
// app-theme.css scopes site dashboard styles to `.app-shell` — needed
// here because the Mini App embeds site components (e.g. document
// editor in /mini/documents/[id]). We mirror `.app-shell` onto
// `#mini-root` so those embedded components pick up the right theme.
import "@/app/app-theme.css";

/**
 * Mini App layout.
 *
 * Intentionally separate from the dashboard layout — no sidebar, no nav
 * chrome, no AuthSessionProvider (which requires a non-null session and
 * thus redirects unauthenticated users). Mini App routes accept anonymous
 * visits because the initData-based sign-in happens client-side inside
 * `/mini` itself.
 *
 * Оформление — как у QR-страниц заполнения: тёмно-синяя шапка, белые
 * карточки, индиго #5566f6, крупные кнопки. См. `mini-theme.css`.
 */

const BASE_METADATA: Metadata = {
  // title.absolute обходит root layout's template "%s — WeSetup". Без
  // absolute получали бы "WeSetup — Mini App — WeSetup" (бренд дублируется).
  title: { absolute: "WeSetup — Mini App" },
  robots: { index: false, follow: false },
  // Манифест живёт здесь, а не в корневом layout: на домашний экран
  // ставится рабочий кабинет, а не маркетинговый сайт.
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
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

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getSiteLocale();
  const t = await getTranslations({ locale, namespace: "pwaManifest" });
  return {
    ...BASE_METADATA,
    title: { absolute: t("metadataTitle") },
    manifest: pwaManifestHref(locale),
  };
}

const BASE_VIEWPORT: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Цвет фирменной шапки — тот же `theme-color`, что у QR-страниц.
  themeColor: "#0b1024",
};

/** В приложении WeSetup на iPhone — во весь экран, отступы считает вёрстка; на Android — между системными панелями (см. корневой layout). */
export async function generateViewport(): Promise<Viewport> {
  return appViewportCover((await headers()).get("user-agent")) ? { ...BASE_VIEWPORT, viewportFit: "cover" } : BASE_VIEWPORT;
}

export default async function MiniLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Тему читаем на сервере, чтобы первый кадр был в правильном цвете.
  // До входа (он происходит на клиенте по initData) её ещё нет —
  // тогда идёт значение по умолчанию, а клиент подставит тему Telegram.
  const session = await getServerSession(authOptions).catch(() => null);
  // «Режим работ» организации — как на сайте: вместо приложения экран с телефоном.
  const maintenance = session?.user ? await cabinetMaintenanceScreen(session.user, getActiveOrgId(session), "mini") : null;
  if (maintenance) return maintenance;
  const shell = await loadMiniShellData(session);
  // Привязанный общий планшет без входа (кука устройства httpOnly — видна только серверу).
  const kioskDevice = Boolean((await cookies()).get(KIOSK_DEVICE_COOKIE)?.value);

  return (
    <DomainMessagesBoundary namespaces={["miniHome", "miniUi", "billingUi", "layoutUi"]}>
      <MiniSessionProvider initialSession={session}>
        {/* Сотрудник вошёл на общем планшете по ПИН: плашка «Выйти к планшету»,
            продление входа, пока он работает, и возврат на экран планшета,
            когда вход закрылся по бездействию. Раньше её не было на вкладках
            приложения («Сегодня», «Разделы», «Профиль»): вход закрывался
            молча, и вкладки показывали «Войти», которое никуда не вело. */}
        <KioskSessionGuard />
        {!session && kioskDevice ? <KioskReturn /> : null}
        <MiniAppShell {...shell}>
          {/* Смена организации/точки в профиле — общий переход, как на сайте:
              пока экран новой не пришёл — «…» у пункта, тост — после. Экран
              собирается заново из данных новой (`lib/cabinet-scope.ts`). */}
          <ContentTransitionProvider>
            <ScopeBoundary scopeKey={shell.scope.data}>
              {shell.authed ? (
                <MiniRoleBar
                  roleKind={shell.roleKind}
                  roleGroup={shell.roleGroup}
                  quickActions={shell.roleQuickActions}
                />
              ) : null}
              {children}
            </ScopeBoundary>
          </ContentTransitionProvider>
        </MiniAppShell>
      </MiniSessionProvider>
    </DomainMessagesBoundary>
  );
}
