import type { Session } from "next-auth";
import { getTranslations } from "next-intl/server";

import { loadBuildingContext } from "@/lib/active-building";
import { cabinetScopeKeys } from "@/lib/cabinet-scope";
import { miniLocationLabel } from "@/lib/header-point";
import { getActiveOrgId } from "@/lib/auth-helpers";
import { db } from "@/lib/db";
import { NPS_HIDDEN } from "@/lib/nps";
import { npsVisibilityFor } from "@/lib/nps-data";
import { deletionDueAt } from "@/lib/org-deletion";
import { getPartnerHintRates } from "@/lib/partners/partner-hint";
import { currentAnnouncement } from "@/lib/platform-status";
import { canAdministerOrganizationDirectly } from "@/lib/role-access";
import { resolveMiniRole } from "@/lib/mini-role";
import { miniHomeHref, miniNavItems } from "@/app/mini/_lib/nav-items";
import { customSectionNameByHref } from "@/lib/custom-names";
import { getOrgCustomNames } from "@/lib/org-custom-names";

/**
 * Данные, которые нужны оболочке мини-приложения.
 *
 * Читаются одинаково для собственных экранов `/mini/*` и для страниц
 * сайта, открытых в оболочке: шапка, тема и баннеры должны выглядеть
 * одинаково, откуда бы человек ни пришёл (П-3).
 *
 * Здесь НЕТ ничего из того, что нужно только шапке сайта (тариф, число
 * сотрудников, список организаций, брендинг партнёра): в оболочке этой
 * шапки нет, и запрашивать их «на всякий случай» — лишние запросы на
 * каждой странице.
 */
export async function loadMiniShellData(session: Session | null) {
  const userId = session?.user?.id ?? null;

  // Тема из профиля — она же выбор человека. До входа её нет вовсе:
  // тогда разметка идёт со значением по умолчанию, а клиент подставит
  // тему самого Telegram (см. MiniThemeBootstrap / MiniThemeProvider).
  const [announcement, profileRow, nps, deletionState] = await Promise.all([
    currentAnnouncement(),
    userId
      ? db.user
          .findUnique({
            where: { id: userId },
            select: { themePreference: true },
          })
          .catch(() => null)
      : Promise.resolve(null),
    session?.user ? npsVisibilityFor(session).catch(() => NPS_HIDDEN) : Promise.resolve(NPS_HIDDEN),
    session?.user
      ? db.organization
          .findUnique({
            where: { id: getActiveOrgId(session) },
            select: { deletionRequestedAt: true },
          })
          .catch(() => null)
      : Promise.resolve(null),
  ]);

  const profileTheme: "light" | "dark" | null = profileRow
    ? profileRow.themePreference === "light"
      ? "light"
      : "dark"
    : null;

  // Точки: название активной точки в верхней панели на всех экранах —
  // зеркало пилюли в шапке сайта.
  const buildingContext =
    session && userId ? await loadBuildingContext(session).catch(() => null) : null;

  // Та же иконка партнёрской программы, что на сайте. В оболочке
  // white-label логотипа нет, поэтому условие про него всегда false.
  const partnerHint =
    session && userId
      ? await getPartnerHintRates({
          organizationId: getActiveOrgId(session),
          userId,
          hasWhiteLabelLogo: false,
        }).catch(() => null)
      : null;

  // «Корень» приложения — домашний адрес кабинета: собственной главной
  // у приложения нет (П-3). Меню считаем здесь же, на сервере: права
  // уже в сессии, и первый кадр не должен показывать чужой набор
  // вкладок, а потом перерисовываться.
  //
  // Адрес берём из того же `nav-items.ts`, что и первая вкладка меню:
  // иначе логотип в шапке и жест «назад» уводили бы на `/journals`, а
  // оттуда человека сразу перекидывало дальше — лишний прыжок и
  // мигающий экран.
  const actor = session?.user ?? null;
  const role = resolveMiniRole(actor);
  // Свои названия разделов организации (вкладка «Журналы» и т. п.).
  const customNames = session?.user
    ? await getOrgCustomNames(getActiveOrgId(session))
    : null;

  return {
    authed: Boolean(session?.user),
    homeHref: miniHomeHref(actor),
    roleKind: role.kind,
    roleGroup: role.group,
    roleQuickActions: role.quickActions,
    navItems: miniNavItems(actor).map((item) => {
      const customLabel = customSectionNameByHref(customNames, item.href);
      return {
        ...item,
        label: customLabel ?? item.label,
        customLabel: customLabel !== null,
      };
    }),
    initialTheme: (profileTheme ?? "dark") as "light" | "dark",
    profileTheme,
    announcement,
    askNps: nps.ask,
    // Руководитель, которому опрос задают: по `?nps=1` блок — сразу.
    canPreviewNps: nps.eligible,
    deletionDue: deletionState?.deletionRequestedAt
      ? deletionDueAt(deletionState.deletionRequestedAt).toISOString()
      : null,
    // Отменить удаление — «Администратор» без партнёра, как DELETE
    // /api/settings/organization/deletion и полоса на сайте (этап 3, P3-R17).
    canCancelDeletion: session?.user
      ? canAdministerOrganizationDirectly(session.user)
      : false,
    locationName: miniLocationLabel(
      buildingContext,
      (await getTranslations("navigation.shell.point"))("choose"),
    ),
    partnerHint,
    // Область данных (2026-11-12): смена организации/точки собирает экран
    // заново из данных новой — как на сайте (`lib/cabinet-scope.ts`).
    scope: cabinetScopeKeys(
      session?.user && userId
        ? { userId, organizationId: getActiveOrgId(session), points: buildingContext }
        : null,
    ),
  };
}
