import { Suspense } from "react";
import { OrgTimeZoneProvider } from "@/components/shared/org-time-zone";
import { getTranslations } from "next-intl/server";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { isImpersonating, requireAuth, getActiveOrgId, signInHrefFor } from "@/lib/auth-helpers";
import { KioskSessionGuard } from "@/components/layout/kiosk-session-guard";
import { getViewedPointId, listOrganizationBuildings, loadBuildingContext } from "@/lib/active-building";
import { resolveHeaderPoint } from "@/lib/header-point";
import { sortPinnedFirst } from "@/lib/pinned-buildings";
import { ORGANIZATION_VIEW_ID, isOfficeBuilding, viewedPointId } from "@/lib/building-scope";
import { syncOrganizationPointDocumentsSoon } from "@/lib/point-document-rows-sync";
import { mergePointBrand } from "@/lib/point-brand";
import { loadPointBrand } from "@/lib/point-brand.server";
import { AuthSessionProvider } from "@/components/layout/session-provider";
import { Header } from "@/components/layout/header";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { DASHBOARD_SITE_NAMESPACES } from "@/i18n/dashboard-namespaces";
import { ImpersonationBanner } from "@/components/dashboard/impersonation-banner";
import { CompleteProfileNudge } from "@/components/dashboard/complete-profile-nudge";
import { WelcomeOrgBanner } from "@/components/organizations/welcome-org-banner";
import { DemoOrgBanner } from "@/components/organizations/demo-org-banner";
import { DashboardFooter } from "@/components/dashboard/dashboard-footer";
import { LegalUpdateModal } from "@/components/legal/legal-update-modal";
import { LEGAL_VERSION } from "@/lib/legal-consent";
import { FabDockProvider } from "@/components/layout/fab-dock";
import { Toaster } from "@/components/ui/sonner";
import {
  SiteThemeBootstrap,
  SiteThemeProvider,
} from "@/components/theme/site-theme";
import { SanpinChatWidget } from "@/components/ai/sanpin-chat-widget";
import { SupportWidget } from "@/components/support/support-widget";
import { ContactsFabAction } from "@/components/contact/contacts-fab-action";
import { contactTelegramUrl } from "@/lib/contact-us";
import { BugReportLauncher } from "@/components/support/bug-report-launcher";
import { CommandPalette } from "@/components/layout/command-palette";
import { SkipToContent } from "@/components/layout/skip-to-content";
import { BackToTop } from "@/components/today/back-to-top";
import { MobileTabBar } from "@/components/layout/mobile-tab-bar";
import { HotkeysHelp } from "@/components/today/hotkeys-help";
import { MAIN_CONTENT_ID } from "@/lib/view-prefs";
import { UrgentJournalHotkey } from "@/components/layout/urgent-journal-hotkey";
import { WhatsNewModal } from "@/components/dashboard/whats-new-modal";
import { AnnouncementBanner } from "@/components/layout/announcement-banner";
import { DeletionBanner } from "@/components/layout/deletion-banner";
import { NpsBanner } from "@/components/layout/nps-banner";
import { NPS_HIDDEN } from "@/lib/nps";
import { npsVisibilityFor } from "@/lib/nps-data";
import { deletionDueAt } from "@/lib/org-deletion";
import { currentAnnouncement } from "@/lib/platform-status";
import { effectivePlatformSections, isSupportStaff } from "@/lib/platform-access";
import { SupportStaffAlerts } from "@/components/support/support-staff-alerts";
import { WHATS_NEW_NOTES, notesWithoutPartnerProgram, whatsNewVersion } from "@/lib/whats-new-notes";
import { THEME_COOKIE, pickInitialTheme } from "@/lib/theme-cookie";
import { WHATS_NEW_COOKIE, whatsNewMode } from "@/lib/whats-new-seen";
import {
  canAdministerOrganization,
  canAdministerOrganizationDirectly,
  canManageWorkspace,
  getWebHomeHref,
  hasFullWorkspaceAccess,
} from "@/lib/role-access";
import { HOME_HREF, canSeeHomePage } from "@/lib/home-page";
import { sidebarOrgIdentity } from "@/lib/sidebar-org-identity";
import { isPointScoped } from "@/lib/point-scope";
import { orgDisplayName } from "@/lib/org-display-name";
import { isObserverMember, isReadOnlyMember } from "@/lib/permission-presets";
import { getBalance } from "@/lib/balance/ledger";
import { db } from "@/lib/db";
import { DEFAULT_ORG_NAME } from "@/lib/org-profile";
import { listAccessibleOrganizations } from "@/lib/organization-access";
import { BILLING_TEST_MODE } from "@/lib/plan-limits";
import { loadBillingView } from "@/lib/billing-view.server";
import { isVipEquipmentState } from "@/lib/vip-kit";
import { buildCabinetPlanCard } from "@/lib/cabinet-plan";
import { readActivePromotion } from "@/lib/promo/offer";
import { DEFAULT_PLAN_RATES } from "@/lib/tariff-plans";
import { readActiveLifetimeDiscount } from "@/lib/promo/checkout";
import { isMobileAppRequest } from "@/lib/mobile-app-payments";
import { BillingAnnouncement } from "@/components/billing/billing-announcement";
import { BillingTransitionGate } from "@/components/billing/billing-transition-gate";
import { BillingStaffNotice } from "@/components/billing/billing-staff-notice";
import { OrgTrialNotice } from "@/components/billing/org-trial-notice";
import { OrgTrialLockGate } from "@/components/billing/org-trial-lock-gate";
import { cabinetMaintenanceScreen } from "@/components/maintenance/cabinet-maintenance";
import { PageNav, PageNavProvider } from "@/components/layout/page-nav";
import { SectionMenuButton } from "@/components/layout/section-menu-button";
import { SectionTabs } from "@/components/layout/section-tabs";
import { SectionFrame } from "@/components/layout/section-frame";
import { ContentTransitionProvider } from "@/components/layout/content-transition";
import { ScopeBoundary } from "@/components/layout/scope-boundary";
import { cabinetScopeKeys } from "@/lib/cabinet-scope";
import { PointSectionSync } from "@/components/layout/point-section-sync";
import { SectionTopMenu } from "@/components/layout/section-top-menu";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { AppNavProvider } from "@/components/layout/app-nav-context";
import { FavoritesProvider } from "@/components/favorites/favorites-context";
import { buildNavModel, loadNavFacts } from "@/lib/app-nav.server";
import { JournalUndoProvider } from "@/components/journals/journal-undo-slot";
import { PartnerAccessBanner } from "@/components/dashboard/partner-access-banner";
import { ObserverBanner } from "@/components/layout/observer-banner";
import { cabinetHomeHref, observerHomeHref, parseObserverSections } from "@/lib/observer-access";
import {
  getPartnerBrandById,
  getVisibleOrgBranding,
  isPartnerHiddenForOrg,
} from "@/lib/partners/branding";
import { toConsultantContact } from "@/lib/partners/consultant-contact";
import { brandAccent } from "@/lib/qr-page-brand";
import { getPartnerMembership } from "@/lib/partners/service";
import { getPartnerHintRates } from "@/lib/partners/partner-hint";
import { getServerSession } from "@/lib/server-session";
import { authOptions } from "@/lib/auth";
import {
  MINI_SHELL_COOKIE,
  isMiniShellValue,
  miniShellSignInHref,
} from "@/lib/mini-shell-cookie";
import { PARTNER_HEADER_PATH } from "@/lib/partners/request-context";
import { MiniAppShell } from "@/app/mini/_components/mini-app-shell";
import { MiniRoleBar } from "@/app/mini/_components/mini-role-bar";
import { loadMiniShellData } from "@/app/mini/_components/mini-shell-data";
import { CustomNamesProvider } from "@/components/shared/custom-names-provider";
import { getOrgCustomNames } from "@/lib/org-custom-names";
import "@/app/app-theme.css";
// Оболочка мини-приложения показывает эти же страницы в телефоне, и её
// стили должны быть загружены вместе с ними. Все правила файла
// заскоуплены на `.mini-root` / `.mini-scope`, поэтому обычный вид
// кабинета они не трогают.
import "@/app/mini/mini-theme.css";

export const dynamic = "force-dynamic";
export const revalidate = 0;

// Все (dashboard) routes — приватные. Дублирует robots.txt, но также
// влияет на кэшированную HTML-копию у юзера (если кто-то поделится
// скриншотом dev-tools или пробросит deep-link через WhatsApp web preview).
export const metadata = {
  robots: { index: false, follow: false },
};

/**
 * Где окно закрытой организации не показываем тому, кто решает про тариф:
 * оплата точки, баланс и настройки организации (там её можно удалить) — то,
 * ради чего человек туда и идёт.
 */
const ORG_TRIAL_DELETE_HREF = "/settings/organization";
const ORG_TRIAL_LOCK_OPEN_PATHS = ["/settings/subscription", "/settings/balance", "/order", ORG_TRIAL_DELETE_HREF];

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Режим оболочки мини-приложения: человек пришёл из Telegram или из
  // установленного на телефон приложения. Страница остаётся ТОЙ ЖЕ —
  // со всеми своими проверками прав, — меняется только хром вокруг неё
  // (П-3: мини-приложение это сайт в Telegram). Куку ставит и снимает
  // клиент мини-приложения, см. `lib/mini-shell-cookie.ts`.
  const cookieStore = await cookies();
  if (isMiniShellValue(cookieStore.get(MINI_SHELL_COOKIE)?.value)) {
    return <MiniShellDashboard>{children}</MiniShellDashboard>;
  }

  const session = await requireAuth();
  const tAnnouncement = await getTranslations("common.announcementBanner");
  const tLayout = await getTranslations("layoutUi.dashboardLayout");

  const activeOrgId =
    isImpersonating(session) && session.user.actingAsOrganizationId
      ? session.user.actingAsOrganizationId
      : getActiveOrgId(session);
  // «Режим работ»: платформа настраивает аккаунт — сотрудникам вместо
  // кабинета экран с телефоном (ROOT и партнёр работают как обычно).
  const maintenance = await cabinetMaintenanceScreen(session.user, activeOrgId, "cabinet");
  if (maintenance) return maintenance;
  // Документы точек, собранные до разделения по точкам, и журналы УФ-ламп —
  // на свои точки (без ожидания, не чаще раза в 10 минут на организацию).
  syncOrganizationPointDocumentsSoon(activeOrgId);

  const partnerAccess = session.user.partnerAccess ?? null;

  const [
    impersonatedOrg,
    profile,
    organizationRow,
    organizations,
    ownedAccount,
    partnerBranding,
    partnerMembership,
    partnerAccessBrand,
  ] = await Promise.all([
    isImpersonating(session) && session.user.actingAsOrganizationId
      ? db.organization.findUnique({
          where: { id: session.user.actingAsOrganizationId },
          select: { name: true },
        })
      : Promise.resolve(null),
    db.user.findUnique({
      where: { id: session.user.id },
      select: {
        positionTitle: true,
        themePreference: true,
        showWhatsNew: true,
        // Признаки незавершённой анкеты после мгновенной регистрации:
        // имя равно почте и/или не заполнен телефон.
        email: true,
        name: true,
        phone: true,
        legalVersion: true,
        // Разделы панели платформы — из БД, а не из токена: доступ могли
        // выдать после входа (ссылка в шапке обновит токен сама). Переводчик
        // тоже входит в панель: «Переводы» — её вкладка.
        platformSections: true,
        canEditTranslations: true,
        // Скрепка у объектов (2026-11-23) и звёздочки «Избранного» в меню.
        pinnedBuildingIds: true,
        homeFavorites: true,
        // Пароль выдал администратор — сначала свой (/set-password).
        mustChangePassword: true,
      },
    }),
    // H1 — white-label: читаем brandColor для override основного
    // indigo и logoUrl для замены WESETUP-лейбла в шапке.
    db.organization.findUnique({
      where: { id: activeOrgId },
      select: {
        brandColor: true,
        // «Кабинет в цветах компании» (2026-11-21): акцент из основного цвета.
        brandCabinet: true,
        logoUrl: true,
        name: true,
        // Краткое название и ИНН под логотипом в меню (`inn` — ниже).
        journalShortName: true,
        legalProfileJson: true,
        // E2: тариф и численность едут в меню профиля пропсами —
        // клиентского fetch'а за этим ради одной строки не заводим.
        subscriptionPlan: true,
        type: true,
        accountId: true,
        account: { select: { subscriptionPlan: true } },
        // Анкета «Завершите регистрацию» перезаписывает организацию
        // целиком, поэтому стартовать она должна от уже известного —
        // иначе владелец готового кабинета сотрёт настроенное.
        ownershipKind: true,
        locationsCount: true,
        inn: true,
        address: true,
        // Демо-организация: баннер «данные тестовые» и срок переустановки.
        isDemo: true,
        demoExpiresAt: true,
        // Пояс организации — время в журналах и чек-листах (OrgTimeZoneProvider).
        timezone: true,
      },
    }),
      listAccessibleOrganizations(session.user.id),
      db.account.findUnique({
        where: { ownerUserId: session.user.id },
        select: { id: true },
      }),
      // White-label партнёра: бренд, акцент и контакты консультанта для
      // кабинета клиента. null — если партнёра нет или клиент выбрал
      // стандартный интерфейс WeSetup.
      getVisibleOrgBranding(activeOrgId),
      // Переключатель контекста «Моя организация / Партнёрский кабинет»
      // нужен только участнику партнёра в своей организации; внутри
      // кабинета клиента (partnerAccess) он и так видит баннер партнёра.
      partnerAccess ? Promise.resolve(null) : getPartnerMembership(session.user.id),
      // Имя партнёра для баннера «вы здесь как партнёр» — независимо от
      // того, скрыл клиент брендинг или нет.
      partnerAccess ? getPartnerBrandById(partnerAccess.partnerId) : Promise.resolve(null),
    ]);

  // Пароль выдал администратор (кабинет создан в панели платформы): прежде
  // всего остального человек задаёт свой. ROOT в чужом кабинете и партнёр —
  // не сам человек, их не останавливаем.
  if (profile?.mustChangePassword && !isImpersonating(session) && !partnerAccess) redirect("/set-password");

  // «Что нового»: показывать ли — решаем здесь, до первой отрисовки, по
  // куке устройства (lib/whats-new-seen.ts). Версия — по ПОЛНОМУ тексту
  // заметок: одна на все организации, иначе смена организации «обновляла»
  // заметки и окно появлялось снова.
  const whatsNewCurrent = whatsNewVersion(WHATS_NEW_NOTES);
  const whatsNewState = whatsNewMode({
    enabled: hasFullWorkspaceAccess(session.user) && profile?.showWhatsNew !== false,
    version: whatsNewCurrent,
    seenCookie: cookieStore.get(WHATS_NEW_COOKIE)?.value,
  });
  if (whatsNewState === "show") {
    console.info(`[whats-new] окно в разметке сразу открыто user=${session.user.id} version=${whatsNewCurrent}`);
  }
  // Консультант скрыл себя — в «Что нового» нет заметок о партнёрской программе.
  const whatsNewNotes =
    whatsNewState === "hide"
      ? []
      : (await isPartnerHiddenForOrg(activeOrgId))
        ? notesWithoutPartnerProgram(WHATS_NEW_NOTES)
        : WHATS_NEW_NOTES;

  // Точки: список для переключателя в шапке и активная точка запроса.
  // Тот же контекст (кэш на запрос) читают страницы журналов.
  const buildingContext = await loadBuildingContext(session);
  // Свой фирменный стиль объекта (2026-12-13): выбран объект — логотип слева
  // сверху и цвета кабинета его (что не задано у объекта — организации);
  // «Вся организация» и офис — стиль организации.
  const viewedPointBrand = await loadPointBrand(activeOrgId, viewedPointId(buildingContext)).catch(() => null);
  const brandedOrg = organizationRow ? mergePointBrand(organizationRow, viewedPointBrand) : null;
  // Центр шапки — точка, а не компания (эскиз руководителя 2026-10-18):
  // название компании уже стоит слева вверху. Без режима «журналы по точкам»
  // контекст точек пуст — тогда смотрим все точки организации.
  const companyName =
    orgDisplayName(impersonatedOrg?.name ?? session.user.organizationName ?? "", "") || "WeSetup";
  // Закреплённые скрепкой объекты — первыми (личное, 2026-11-23).
  const pinnedBuildingIds = profile?.pinnedBuildingIds ?? [];
  const pinnedFirstBuildings = sortPinnedFirst(buildingContext.buildings, pinnedBuildingIds);
  // Создать точку — «Администратор» компании (этап 3, AC16): то же правило,
  // что у POST /api/settings/buildings и страницы новой точки.
  const canCreatePoint = canAdministerOrganization(session.user) && !isPointScoped(session.user);
  const headerPoint = resolveHeaderPoint({
    companyName,
    organizationBuildings: buildingContext.enabled
      ? pinnedFirstBuildings
      : sortPinnedFirst(await listOrganizationBuildings(activeOrgId).catch(() => []), pinnedBuildingIds),
    context: { ...buildingContext, buildings: pinnedFirstBuildings },
    canCreate: canCreatePoint,
  });
  // Объекты переключателя — без офиса: офис не объект (владелец, 2026-11-23).
  const switcherBuildings = pinnedFirstBuildings.filter((building) => !isOfficeBuilding(building));

  // Область данных (2026-11-12): другая организация — оболочка собирается
  // заново, другая точка — заново только страница (`lib/cabinet-scope.ts`).
  const scope = cabinetScopeKeys({ userId: session.user.id, organizationId: activeOrgId, points: buildingContext });

  // Объект в шапке и раздел согласованы (`PointSectionSync`, 2026-11-10):
  // куда переключать в разделах всей компании («Выберите объект»: офис, а без
  // офиса — «вся организация») и какие объекты можно выбрать.
  const officeBuilding = buildingContext.buildings.find((building) => isOfficeBuilding(building)) ?? null;
  const pointSync =
    headerPoint.kind === "switch"
      ? {
          viewedPointId: viewedPointId(buildingContext),
          canViewOrganization: buildingContext.canViewOrganization,
          organizationTarget: buildingContext.canViewOrganization
            ? officeBuilding
              ? { id: officeBuilding.id, name: officeBuilding.name }
              : { id: ORGANIZATION_VIEW_ID, name: "" }
            : null,
          points: switcherBuildings.map((building) => ({ id: building.id, name: building.name })),
        }
      : null;

  // Тариф живёт на аккаунте: у сети из трёх кафе один договор. Пока
  // организация не привязана к аккаунту — тариф самой организации.
  const accountPlan =
    brandedOrg?.account?.subscriptionPlan ??
    brandedOrg?.subscriptionPlan ??
    "free";

  // Бесплатный период и переход на оплату (2026-10): анонс, окно решения
  // руководителю, плашка сотруднику, строка тарифа в шапке. Сбой расчёта
  // не должен ронять кабинет — тогда просто без них.
  const inMobileApp = await isMobileAppRequest();
  const billing = await loadBillingView({
    organizationId: activeOrgId,
    user: session.user,
    impersonating: isImpersonating(session),
    partnerAccess: Boolean(partnerAccess),
    inMobileApp,
  }).catch((error) => {
    console.error("[billing] layout view failed", error);
    return null;
  });

  // Карточка «Мой кабинет» в меню профиля: тариф, организации и сотрудники
  // (как считает тариф — `loadBillingUnit`), сумма в месяц с акцией и
  // скидкой навсегда. Цену и ссылку видит тот, кто может менять тариф, и
  // не в приложении WeSetup (правила сторов). Тариф и оплата — у
  // «Администратора» без партнёра (этап 3, AC16, P3-R18), как и API оплаты.
  const canManagePlan = canAdministerOrganizationDirectly(session.user) && !isPointScoped(session.user);
  const showPlanDetails = canManagePlan && !inMobileApp;
  const lifetimeDiscount =
    showPlanDetails && billing?.unit.accountId
      ? await readActiveLifetimeDiscount(billing.unit.accountId).catch((error) => {
          console.error("[billing] cabinet card lifetime discount failed", error);
          return null;
        })
      : null;
  // Действующая акция (ROOT → «Акции») — та же, что на странице тарифа.
  const promotion = showPlanDetails && billing ? await readActivePromotion().catch(() => null) : null;
  const cabinetPlan = buildCabinetPlanCard({
    state: billing?.state ?? null,
    plan: billing?.header.plan ?? accountPlan,
    // Без расчёта тарифа — только название и ссылка.
    exempt: billing ? billing.unit.exempt : true,
    employees: billing?.unit.activeUsers ?? 0,
    rates: billing?.pricing.rates ?? DEFAULT_PLAN_RATES,
    promotion,
    personal: lifetimeDiscount,
    canManagePlan,
    inMobileApp,
    testMode: billing ? billing.testModeActive : BILLING_TEST_MODE,
  });

  // Баллы в шапке видит только тот, кто может ими распорядиться:
  // сумма — это деньги организации. Остальным пункт меню всё равно
  // показываем: отзыв пишет и повар, просто без цифры.
  const orgAdmin = canAdministerOrganization(session.user);
  const balanceRub = orgAdmin
    ? await getBalance(activeOrgId).catch(() => null)
    : null;

  const announcement = await currentAnnouncement();
  const [nps, deletionState, customNames, maxIdentity] = await Promise.all([
    npsVisibilityFor(session).catch(() => NPS_HIDDEN),
    db.organization.findUnique({ where: { id: activeOrgId }, select: { deletionRequestedAt: true } }).catch(() => null),
    // Свои названия разделов и журналов — один раз на запрос, дальше их
    // берут меню, крошки и страницы через CustomNamesProvider.
    getOrgCustomNames(activeOrgId),
    // Привязан ли MAX — галочка или цепь на значке MAX в шапке (2026-11-22).
    db.maxIdentity.findUnique({ where: { userId: session.user.id }, select: { id: true } }).catch(() => null),
  ]);
  // Меню кабинета (дерево разделов, 2026-10-28): что человек откроет — то и
  // показываем. Один расчёт на сайдбар, вкладки, крошки, мобильное меню и ⌘K.
  const navFacts = await loadNavFacts(session);
  const navModel = await buildNavModel({
    user: session.user,
    facts: navFacts,
    customNames,
  });
  // «Домой» кабинета — у логотипа в меню и у нижнего меню телефона: главная
  // тем, кому она открыта, остальным — раздел журналов (или первый раздел).
  // Наблюдатель — на первый свой раздел: общая главная ему закрыта.
  const observerSections = parseObserverSections(session.user.observerSections);
  const shellHomeHref = observerSections
    ? observerHomeHref(observerSections)
    : canSeeHomePage(session.user)
    ? HOME_HREF
    : ((navModel.sections.find((s) => s.key === "journals") ?? navModel.sections[0])?.rootHref ??
      getWebHomeHref(session.user));
  const deletionDue = deletionState?.deletionRequestedAt ? deletionDueAt(deletionState.deletionRequestedAt).toISOString() : null;
  const impersonatedName = impersonatedOrg?.name ?? null;
  // Тема первого кадра — та, что сейчас на этом устройстве (кука), иначе
  // тема профиля. Так же и при router.refresh(): сервер не «возвращает»
  // тему профиля поверх выбора устройства.
  const initialTheme = pickInitialTheme(
    cookieStore.get(THEME_COOKIE)?.value,
    profile?.themePreference,
  );

  // Анкета считается незаполненной, если нет телефона или организация
  // всё ещё называется заглушкой из мгновенной регистрации. На имя
  // больше не смотрим: оно стало необязательным, и сервер подставляет
  // туда название организации — старая проверка `name === email`
  // никогда бы не сработала.
  //
  // ROOT и платформенная организация исключены: это служебный аккаунт
  // владельца, у него нет и не должно быть анкеты заведения. Демо —
  // тоже: `/api/profile/complete` пишет в активную организацию и
  // переименовал бы песочницу вместо своей.
  //
  // Партнёр в кабинете клиента — тоже: `isImpersonating` ловит только
  // ROOT, поэтому консультанта без своего телефона анкета встречала бы
  // в чужом кабинете и её отправка перезаписала бы название, сферу, ИНН
  // и адрес организации клиента. Анкету заведения заполняет клиент.
  const platformOrgId = (process.env.PLATFORM_ORG_ID ?? "platform").trim();
  // Кому анкета заведения доступна вообще (условия выше). Тем же людям
  // открывается мастер настройки новой организации аккаунта — см. ниже.
  // «Наблюдатель» читает как руководство, но ничего не сохраняет: окна,
  // где нужно что-то сохранить, ему не показываем (ревью 2026-12-16).
  const observer = isObserverMember(session.user);
  // Анкета — реквизиты компании: только «Администратор» (этап 3, AC16/AC17),
  // то же правило, что у POST /api/profile/complete. Наблюдателя и
  // контроль-группу «Администратор» уже исключает.
  const canFillCompanyProfile =
    canAdministerOrganization(session.user) &&
    // Анкету заведения заполняет компания, не руководитель точки.
    !isPointScoped(session.user) &&
    !isImpersonating(session) &&
    !session.user.partnerAccess &&
    session.user.isRoot !== true &&
    activeOrgId !== platformOrgId &&
    !brandedOrg?.isDemo &&
    Boolean(profile);
  const needsProfileCompletion =
    canFillCompanyProfile && (!profile?.phone || brandedOrg?.name === DEFAULT_ORG_NAME);

  // Validate hex color (#RRGGBB) — иначе CSS injection-vector.
  const brandColor =
    brandedOrg?.brandColor && /^#[0-9a-fA-F]{6}$/.test(brandedOrg.brandColor)
      ? brandedOrg.brandColor
      : null;

  // Партнёрский брендинг. Собственные настройки организации (цвет,
  // логотип) старше партнёрских: если клиент задал свой цвет — акцент
  // партнёра не трогаем. Акцент уже проверен на формат и контраст при
  // сохранении (`checkAccent`), но hex-формат перепроверяем перед
  // вставкой в <style>.
  const consultant = toConsultantContact(partnerBranding);

  // Иконка «партнёрская программа» у логотипа. Считается после брендинга:
  // под чужим (white-label) логотипом звать под свой бренд неуместно.
  const headerLogoUrl = brandedOrg?.logoUrl ?? consultant?.logoUrl ?? null;
  // Под логотипом в меню (сайдбар и лист на телефоне): краткое название и ИНН.
  const orgIdentity = sidebarOrgIdentity(brandedOrg, companyName);
  const partnerHint = await getPartnerHintRates({
    organizationId: activeOrgId,
    userId: session.user.id,
    hasWhiteLabelLogo: Boolean(headerLogoUrl),
  });
  const partnerAccent =
    !brandColor &&
    consultant?.accentColor &&
    /^#[0-9a-fA-F]{6}$/.test(consultant.accentColor) &&
    consultant.accentHover &&
    /^#[0-9a-fA-F]{6}$/.test(consultant.accentHover)
      ? { color: consultant.accentColor, hover: consultant.accentHover }
      : null;
  // «Кабинет в цветах компании» (2026-11-21, `qr-page-brand.ts`): основной цвет
  // организации, затемнённый до читаемости белого текста, — важнее акцента
  // партнёра. Те же правила перекраски (`data-partner-accent` в app-theme.css).
  const ownAccent = brandedOrg?.brandCabinet ? brandAccent(brandedOrg.brandColor) : null;
  const cabinetAccent = ownAccent ? { color: ownAccent.accent, hover: ownAccent.hover } : partnerAccent;
  const partnerCabinet =
    partnerMembership && partnerMembership.partner.status === "active"
      ? { brandName: partnerMembership.partner.brandName }
      : null;

  return (
    <DomainMessagesBoundary namespaces={DASHBOARD_SITE_NAMESPACES}>
    <OrgTimeZoneProvider timeZone={brandedOrg?.timezone}>
    <AuthSessionProvider session={session}>
      <CustomNamesProvider names={customNames}>
      <KioskSessionGuard />
      <SiteThemeProvider initialTheme={initialTheme}>
        {/* H1 — white-label brand color через CSS-vars. Подменяет
            основной indigo (#5566f6) если org указала свой цвет. */}
        {brandColor ? (
          <style
            dangerouslySetInnerHTML={{
              __html: `.app-shell { --brand-color: ${brandColor}; }`,
            }}
          />
        ) : null}
        {/* Акцент партнёра: переменные подхватывают правила
            `.app-shell[data-partner-accent]` в app-theme.css — кнопки и
            активные элементы перекрашиваются без правки компонентов. */}
        {cabinetAccent ? (
          <style
            dangerouslySetInnerHTML={{
              __html: `.app-shell { --brand-accent: ${cabinetAccent.color}; --brand-accent-hover: ${cabinetAccent.hover}; }`,
            }}
          />
        ) : null}
        <div
          className="app-shell flex min-h-screen flex-col bg-gray-50"
          data-app-theme={initialTheme}
          data-partner-accent={cabinetAccent ? "" : undefined}
          suppressHydrationWarning
        >
          {/* Первым ребёнком: скрипт видит уже открытую оболочку и красит её
              в тему устройства до первого кадра. */}
          <SiteThemeBootstrap />
          {/* «Перейти к содержимому» — первая остановка Tab (клавиатура,
              экранный диктор). */}
          <SkipToContent />
          {/* Смена точки/организации — один переход на шапку и страницу:
              пока новая страница не пришла, контент — скелет. Провайдер —
              над границей организации: переход и тост после него переживают
              пересборку оболочки. */}
          <ContentTransitionProvider>
          {/* Другая организация — оболочка (шапка, меню, баннеры, виджеты)
              собирается заново, как после перезагрузки: ничьё состояние не
              остаётся от прежней (2026-11-12). Смена точки её не трогает —
              заново только страница (`SectionFrame`). */}
          <ScopeBoundary scopeKey={scope.organization}>
          {/* Док плавающих кнопок: AI-помощник, поддержка и «Как
              заполнять» регистрируются в нём вместо собственных круглых
              кнопок. На телефоне их было три, и они закрывали правый
              нижний угол страницы. */}
          <FabDockProvider withTabBar>
          <AppNavProvider model={navModel}>
          {/* «Избранное» главной — звёздочки и правая кнопка в меню (2026-11-23). */}
          <FavoritesProvider enabled={canSeeHomePage(session.user)} initial={profile?.homeFavorites ?? []}>
          {/* Сайдбар слева во всю высоту, справа — колонка: баннеры, шапка,
              страница, футер. Сайдбар — только когда разделов два и больше. */}
          <div className="flex min-h-screen flex-1 print:block">
          {navModel.showSidebar ? (
            <AppSidebar
              logoUrl={headerLogoUrl}
              organizationName={companyName}
              identity={orgIdentity}
              homeHref={shellHomeHref}
              canEditBranding={orgAdmin}
            />
          ) : null}
          <div className="flex min-w-0 flex-1 flex-col">
          {impersonatedName ? (
            <ImpersonationBanner organizationName={impersonatedName} />
          ) : null}
          {/* Одна полоса «только смотрю» для наблюдателя и контроль-группы
              (этап 3, AC17); партнёру «на просмотр» — его PartnerAccessBanner. */}
          {isReadOnlyMember(session.user) ? (
            <ObserverBanner kind={isObserverMember(session.user) ? "observer" : "control_group"} />
          ) : null}
          {partnerAccess ? (
            <PartnerAccessBanner
              organizationName={brandedOrg?.name ?? tLayout("fallbackOrganization")}
              brandName={partnerAccessBrand?.brandName ?? tLayout("fallbackPartner")}
              level={partnerAccess.level}
            />
          ) : null}
          {canFillCompanyProfile ? (
            // Suspense — компонент читает `?welcome=1` и `?welcome-org=1`
            // через useSearchParams.
            <Suspense fallback={null}>
              <CompleteProfileNudge
                email={profile?.email ?? ""}
                // Анкета заполнена — баннера нет, окно открывается только у
                // новой организации аккаунта (`?welcome-org=1`): короткая
                // анкета организации и те же шаги настройки.
                mode={needsProfileCompletion ? "registration" : "organization"}
                organizationId={activeOrgId}
                initial={{
                  // Заглушку мгновенной регистрации за название не выдаём.
                  organizationName:
                    brandedOrg?.name && brandedOrg.name !== DEFAULT_ORG_NAME
                      ? brandedOrg.name
                      : null,
                  sphere: brandedOrg?.type ?? null,
                  ownershipKind: brandedOrg?.ownershipKind ?? null,
                  locationsCount: brandedOrg?.locationsCount ?? null,
                  inn: brandedOrg?.inn ?? null,
                  address: brandedOrg?.address ?? null,
                  // Мгновенная регистрация кладёт в имя почту — это
                  // маркер незаполненной анкеты, а не имя человека.
                  personName:
                    profile?.name && profile.name !== profile.email ? profile.name : null,
                  // Анкета новой организации телефон не спрашивает — берёт этот.
                  phone: profile?.phone ?? null,
                }}
              />
            </Suspense>
          ) : null}
          {/* Провайдер обнимает и шапку, и страницу: кнопки отмены
              рендерятся наверху, а их состояние живёт в клиенте открытого
              документа — иначе они друг друга не видят. */}
          <JournalUndoProvider>
          <DomainMessagesBoundary namespaces={["masterCabinetUi"]}>
          {pointSync ? (
            <Suspense fallback={null}>
              <PointSectionSync {...pointSync} />
            </Suspense>
          ) : null}
          <Header
            userName={session.user.name ?? tLayout("fallbackUser")}
            userEmail={session.user.email ?? ""}
            organizationName={impersonatedName ?? session.user.organizationName ?? ""}
            organizationLogoUrl={headerLogoUrl}
            organizationIdentity={orgIdentity}
            userRole={session.user.role ?? ""}
            isRoot={session.user.isRoot === true}
            platformPanel={session.user.isRoot === true || (profile ? effectivePlatformSections(profile).length > 0 : false)}
            orgAdmin={orgAdmin}
            canManagePlan={canManagePlan}
            balanceRub={balanceRub}
            cabinetPlan={cabinetPlan}
            organizations={organizations}
            activeOrganizationId={activeOrgId}
            currentPoint={{
              // Что в центре шапки — `resolveHeaderPoint`: точка, «+ Добавить
              // точку» руководителю или ничего; название компании — никогда.
              point: headerPoint,
              buildings: buildingContext.canSwitch ? switcherBuildings : [],
              activeBuildingId: headerPoint.kind === "switch" ? headerPoint.activeId : buildingContext.activeBuildingId,
              // «+ Добавить точку» — «Администратору», «Управление точками» —
              // тем, кто ведёт кабинет; переход по точкам после выбора — всем,
              // кому открыта страница точек (этап 3, AC17).
              createHref: canCreatePoint ? "/settings/buildings/new" : null,
              manageHref: canManageWorkspace(session.user) ? "/settings/buildings" : null,
              canOpenPoints: hasFullWorkspaceAccess(session.user),
              pinnedIds: pinnedBuildingIds,
            }}
            canCreateOrganization={Boolean(ownedAccount)}
            organizationSphere={brandedOrg?.type ?? "restaurant"}
            partnerCabinet={partnerCabinet}
            partnerHint={partnerHint}
            whiteLabel={Boolean(consultant)}
            canEditBranding={orgAdmin}
            maxLinked={Boolean(maxIdentity)}
            homeHref={cabinetHomeHref(session.user, observerSections)}
            vipEquipment={canManagePlan && !inMobileApp && isVipEquipmentState(billing?.state, accountPlan)}
          />
          </DomainMessagesBoundary>
          {/* Шаблон меню «Новый» (компьютер), прежний дизайн: третий уровень
              меню — строкой под шапкой. В «Новой» теме уровни — в дереве. */}
          <SectionTopMenu />
          {/* Быстрый старт только что созданной точки. Живёт в layout'е,
              а не на странице дашборда: баннер сам решает показываться
              по `?welcome-org=1`, и дашборд о нём знать не обязан. */}
          <Suspense fallback={null}>
            <WelcomeOrgBanner
              organizationId={activeOrgId}
              organizationName={brandedOrg?.name ?? tLayout("fallbackOrganization")}
            />
          </Suspense>
          {/* Общая демо: постоянная полоса «данные тестовые» с выходом в
              свою организацию. Только владельцу аккаунта — у него есть
              домашняя организация, куда возвращаться. */}
          {/* Личная демо лида — его домашняя организация: «вернуться в свою» некуда. */}
          {brandedOrg?.isDemo && ownedAccount && !isImpersonating(session) && activeOrgId !== session.user.organizationId ? (
            <Suspense fallback={null}>
              <DemoOrgBanner
                organizationId={activeOrgId}
                organizationName={brandedOrg.name}
                nextResetAt={brandedOrg.demoExpiresAt?.toISOString() ?? null}
                homeOrganizationId={session.user.organizationId}
              />
            </Suspense>
          ) : null}
          {/* Контент во всю ширину экрана (R1: владельцу было «узко»
              на 1296px). Ограничение max-w-[1800px] оставлено только ради
              сверхшироких мониторов, где строка таблицы иначе теряет глаз.
              Вертикальный ритм: 24px сверху, как на эталоне.

              ВАЖНО: горизонтальные паддинги живут ВНУТРИ коробки 1800px
              (px-4 md:px-8), ровно как в <Header>. Раньше padding был на
              <main> (снаружи коробки), из-за чего левая граница контента
              оказывалась на 24px левее левой границы шапки. Единственное
              место, где задаётся горизонтальная геометрия страницы. */}
          {/* Главная (`data-home-page`) на компьютере занимает ровно высоту
              окна: <main> и коробка становятся колонкой и отдают странице
              оставшуюся высоту. Остальных страниц это не касается. */}
          <main
            id={MAIN_CONTENT_ID}
            tabIndex={-1}
            className="flex-1 py-4 outline-none max-md:has-[[data-home-page]]:py-2.5 md:py-6 lg:has-[[data-home-page]]:flex lg:has-[[data-home-page]]:flex-col"
          >
            <div className="mx-auto w-full max-w-[1800px] px-4 md:px-8 lg:has-[[data-home-page]]:flex lg:has-[[data-home-page]]:flex-1 lg:has-[[data-home-page]]:flex-col">
              {/* Провайдер оборачивает и навигацию, и контент: страницы
                  уточняют крошки через <PageCrumbs>, а рисует их PageNav. */}
              <PageNavProvider>
                {/* Вкладки раздела на его корневых страницах; глубже —
                    крошки (PageNav). Вместе не показываются. Точка —
                    в центре шапки. */}
                <SectionTabs />
                <PageNav
                  organizationName={
                    impersonatedName ?? session.user.organizationName ?? ""
                  }
                />
                {/* Объявление ROOT (плановые работы, инцидент) — над контентом,
                    закрывается и запоминается по id. */}
                <AnnouncementBanner
                  announcement={announcement}
                  moreLabel={tAnnouncement("more")}
                  dismissLabel={tAnnouncement("dismiss")}
                />
                {/* Анонс бесплатного периода — наверху главной у всех
                    ролей (дашборд руководителя, журналы сотрудника),
                    закрывается на день. */}
                {billing?.announcement ? (
                  <BillingAnnouncement
                    lead={billing.announcement.lead}
                    tail={billing.announcement.tail}
                    tailParts={billing.announcement.tailParts}
                    href={billing.announcement.href}
                    dayKey={billing.announcement.dayKey}
                    onlyOnPaths={["/dashboard", "/control-board", "/journals"]}
                  />
                ) : null}
                {billing?.staffNotice ? <BillingStaffNotice /> : null}
                {/* Свои 14 дней этой организации: руководству — сколько осталось. */}
                {billing?.orgTrial && !billing.orgTrial.gate ? (
                  <OrgTrialNotice
                    name={billing.orgTrial.name}
                    lastDayIso={billing.orgTrial.lastDayIso}
                    daysLeft={billing.orgTrial.daysLeft}
                    payHref={billing.orgTrial.payHref}
                  />
                ) : null}
                {deletionDue ? (
                  <DeletionBanner dueAt={deletionDue} canCancel={canAdministerOrganizationDirectly(session.user)} />
                ) : null}
                {/* Всегда в дереве: начатый ответ переживает router.refresh(),
                    когда после оценки ask становится false. `?nps=1` —
                    показать руководителю сразу (canPreview); Suspense —
                    блок читает адрес через useSearchParams. */}
                <Suspense fallback={null}>
                  <NpsBanner ask={nps.ask} canPreview={nps.eligible} />
                </Suspense>
                <SectionFrame homeHref={cabinetHomeHref(session.user, observerSections)} scopeKey={scope.data}>{children}</SectionFrame>
              </PageNavProvider>
            </div>
          </main>
          </JournalUndoProvider>
          {/* Футер дашборда — виден на каждой странице (требование
              владельца: «наш футер на каждой странице»). `mt-auto`
              прижимает его к низу на коротких экранах. */}
          <DashboardFooter partnerBrandName={consultant?.brandName ?? null} />
          {/* Место под плавающее нижнее меню телефона: низ страницы и подвал
              не прячутся под ним (`--app-tabbar-space`, на компьютере 0). */}
          <div aria-hidden className="h-[var(--app-tabbar-space)] shrink-0 print:hidden" />
          </div>
          </div>
          {/* AI помощник — доступен ВСЕМ авторизованным (решение
              владельца 2026-09-02): отвечает по текущей странице и данным
              организации, действия предлагает карточкой с подтверждением.
              Права на действия режутся на сервере (ACL, «своя строка /
              сегодня»), поэтому виджет безопасен и для рядовых ролей. */}
          <SanpinChatWidget />
          {/* «Контакты» — телефон, Telegram, MAX и почта в доке справа внизу (07.11.2026). */}
          <ContactsFabAction telegramUrl={contactTelegramUrl(process.env)} />
          {/* «Сообщить о проблеме» — ярлык с жуком у правого края, для
              любого авторизованного: скриншот страницы, файлы и текст
              уходят обращением-ошибкой (`/api/feedback`). */}
          <DomainMessagesBoundary namespaces={["bugReport", "feedbackDialog"]}>
            <BugReportLauncher />
          </DomainMessagesBoundary>
          {/* Команде поддержки — всплывашка о новых обращениях и сообщениях
              чатов, где бы человек ни был (владелец, 2026-11-23). */}
          {isSupportStaff(session.user.isRoot === true, profile ? effectivePlatformSections(profile) : []) ? (
            <SupportStaffAlerts />
          ) : null}
          {/* Поддержка — доступна management+ из любого экрана. */}
          {hasFullWorkspaceAccess(session.user) ? (
            <SupportWidget
              consultant={consultant}
              hideChat={Boolean(partnerAccess)}
            />
          ) : null}
          {/* «Что нового» — короткий список изменений при первом заходе
              после обновления. Только для руководства: рядовому
              сотруднику это шум.

              Окно выключали в августе, потому что оно было привязано к
              SHA сборки: SHA менялся, текст оставался прежним, и люди
              при каждом входе видели одно и то же как новость. Теперь
              показ зависит от самого текста (`whatsNewVersion`) — не
              изменили заметки, окно не появится. Плюс человек может
              выключить его совсем в «Настройки → Внешний вид». */}
          {/* Новая редакция документов — руководитель принимает один раз.
              Не при входе ROOT «как организация» и не из кабинета партнёра. */}
          {hasFullWorkspaceAccess(session.user) &&
          !observer &&
          !isImpersonating(session) &&
          !partnerAccess &&
          profile &&
          profile.legalVersion !== LEGAL_VERSION ? (
            <LegalUpdateModal />
          ) : null}
          {/* Бесплатный период подписки закончился — руководителю с
              правом на тариф окно на любой странице, пока не решит.
              На странице тарифа вместо окна карточка (там же оплата). */}
          {billing?.gate ? (
            <BillingTransitionGate
              copy={billing.gate.copy}
              payHref={billing.gate.payHref}
              blocking={billing.gate.blocking}
              hideOnPaths={["/settings/subscription"]}
            />
          ) : null}
          {/* Бесплатные 14 дней этой организации закончились, точки на неё
              нет — окно всем, кто в ней работает: руководителю — добавить
              точку или удалить организацию, остальным — объяснение. */}
          {billing?.orgTrial?.gate ? (
            <OrgTrialLockGate
              name={billing.orgTrial.name}
              lastDayIso={billing.orgTrial.lastDayIso}
              canDecide={billing.orgTrial.gate.canDecide}
              payHref={billing.orgTrial.gate.payHref}
              deleteHref={ORG_TRIAL_DELETE_HREF}
              organizations={organizations
                .filter((organization) => organization.id !== activeOrgId && organization.kind !== "directory")
                .map((organization) => ({ id: organization.id, name: organization.name }))}
              hideOnPaths={ORG_TRIAL_LOCK_OPEN_PATHS}
            />
          ) : null}
          {whatsNewState !== "hide" ? (
            <WhatsNewModal
              buildSha={whatsNewCurrent}
              notes={whatsNewNotes}
              mode={whatsNewState}
            />
          ) : null}
          {/* Телефон и планшет: плавающее нижнее меню «Домой · Журналы ·
              Контакты · Настройки» (владелец, 2026-11-23); вместо круглой
              кнопки контактов — вкладка «Контакты». */}
          <MobileTabBar homeHref={shellHomeHref} />
          {/* «Наверх» на телефоне и «?» — список горячих клавиш (08.11.2026). */}
          <BackToTop />
          <HotkeysHelp />
          {/* ⌘K — палитра-навигатор. Один глобальный listener на keydown,
              ноль cost когда не открыт. Доступна всем кто видит dashboard. */}
          <CommandPalette />
          {/* P2.A.1 — Ctrl+Shift+N → срочный журнал → /journals/[code]/new */}
          <UrgentJournalHotkey />
          </FavoritesProvider>
          </AppNavProvider>
          </FabDockProvider>
          </ScopeBoundary>
          </ContentTransitionProvider>
        </div>
        {/* Под шапкой и по центру контента (2026-11-11): тост о смене точки
            не закрывает сам переключатель (`dashboard-toaster` в globals.css).
            Телефон (до 600px, 2026-11-22): у верхнего края, поверх строки
            шапки — не над страницей и не над открытым листом меню, у
            которого сверху свободная полоса (лист не выше 88% экрана). */}
        <Toaster
          className="toaster group dashboard-toaster"
          offset={{ top: 84 }}
          mobileOffset={{ top: "calc(env(safe-area-inset-top, 0px) + 8px)" }}
        />
      </SiteThemeProvider>
      </CustomNamesProvider>
    </AuthSessionProvider>
    </OrgTimeZoneProvider>
    </DomainMessagesBoundary>
  );
}

/**
 * Та же страница кабинета, но в оболочке мини-приложения.
 *
 * Здесь НЕТ ни одной проверки прав — и это главное свойство решения:
 * страница и её серверные guard'ы остаются прежними, поэтому у каждого
 * человека в телефоне ровно те же возможности, что на сайте (П-3, П-4).
 * Меняется только хром: шапка приложения, нижнее меню, кнопка «назад»
 * Telegram, тема.
 *
 * Сайтовый хром не рисуем вовсе: ни Header (он не помещается в телефон
 * и дублировал бы нижнее меню), ни хлебные крошки, ни футер, ни ⌘K, ни
 * «Что нового». Провайдеры, без которых страницы кабинета не работают,
 * остаются: сессия, тема сайта, док плавающих кнопок, крошки (их
 * публикуют страницы) и отмена правок журнала (её слот живёт в шапке
 * приложения).
 */
async function MiniShellDashboard({ children }: { children: React.ReactNode }) {
  // requireAuth() увёл бы на `/login` — в приложении вход происходит сам
  // (по Telegram initData), и форма с паролем там выглядит поломкой.
  const session = await getServerSession(authOptions).catch(() => null);
  const tLayout = await getTranslations("layoutUi.dashboardLayout");
  if (!session?.user) {
    // Куда человек шёл, знает только прокси — он кладёт путь в заголовок.
    // Без этого ссылка из бота на журнал после входа теряла цель и
    // высаживала человека на домашнем экране.
    const requestPath = (await headers()).get(PARTNER_HEADER_PATH);
    // Общий планшет: без сессии — к списку сотрудников и ПИН, а не ко входу.
    const kioskHref = await signInHrefFor();
    redirect(kioskHref === "/mini/kiosk" ? kioskHref : miniShellSignInHref(requestPath));
  }

  const activeOrgId =
    isImpersonating(session) && session.user.actingAsOrganizationId
      ? session.user.actingAsOrganizationId
      : getActiveOrgId(session);
  const maintenance = await cabinetMaintenanceScreen(session.user, activeOrgId, "cabinet");
  if (maintenance) return maintenance;
  syncOrganizationPointDocumentsSoon(activeOrgId);
  const partnerAccess = session.user.partnerAccess ?? null;

  const [shell, impersonatedOrg, orgRow, ownedAccount, partnerAccessBrand, customNames] =
    await Promise.all([
      loadMiniShellData(session),
      isImpersonating(session) && session.user.actingAsOrganizationId
        ? db.organization
            .findUnique({
              where: { id: session.user.actingAsOrganizationId },
              select: { name: true },
            })
            .catch(() => null)
        : Promise.resolve(null),
      db.organization
        .findUnique({
          where: { id: activeOrgId },
          select: {
            name: true,
            logoUrl: true,
            // Краткое название и ИНН под логотипом в листе меню — как на сайте (П-3).
            inn: true,
            journalShortName: true,
            legalProfileJson: true,
            isDemo: true,
            demoExpiresAt: true,
            timezone: true,
          },
        })
        .catch(() => null),
      db.account
        .findUnique({
          where: { ownerUserId: session.user.id },
          select: { id: true },
        })
        .catch(() => null),
      partnerAccess
        ? getPartnerBrandById(partnerAccess.partnerId).catch(() => null)
        : Promise.resolve(null),
      // Свои названия — те же, что на сайте (П-3).
      getOrgCustomNames(activeOrgId),
    ]);

  const impersonatedName = impersonatedOrg?.name ?? null;
  const brandName = orgDisplayName(impersonatedName ?? orgRow?.name ?? "", "") || "WeSetup";
  // Логотип выбранного объекта в листе меню — как на сайте (2026-12-13).
  const miniPointBrand = await loadPointBrand(activeOrgId, await getViewedPointId(session).catch(() => null)).catch(
    () => null,
  );
  const miniLogoUrl = mergePointBrand({ logoUrl: orgRow?.logoUrl ?? null }, miniPointBrand).logoUrl ?? null;
  // Те же разделы и вкладки, что на сайте (П-3): вкладки раздела — над
  // страницей и в приложении.
  const navModel = await buildNavModel({
    user: session.user,
    facts: await loadNavFacts(session),
    customNames,
  });

  // Окно решения и плашка сотруднику — те же, что на сайте (П-3); анонс
  // периода в приложении живёт в профиле.
  const billing = await loadBillingView({
    organizationId: activeOrgId,
    user: session.user,
    impersonating: isImpersonating(session),
    partnerAccess: Boolean(partnerAccess),
    inMobileApp: await isMobileAppRequest(),
  }).catch((error) => {
    console.error("[billing] mini shell view failed", error);
    return null;
  });

  // «Избранное» главной: список из аккаунта для общего провайдера.
  const favoritesRow = await db.user
    .findUnique({ where: { id: session.user.id }, select: { homeFavorites: true } })
    .catch(() => null);

  return (
    // Сообщения пространства miniHome нужны навигации мини-приложения
    // (mini-nav); без них next-intl пишет MISSING_MESSAGE в консоль.
    // Страницы сайта в оболочке получают те же пространства, что на сайте
    // (DASHBOARD_SITE_NAMESPACES, П-3): без dashboardUi на «Сегодня» вместо
    // подписей были ключи вида dashboardUi.closeDayCard.qrCodes.
    <DomainMessagesBoundary namespaces={["miniHome", "miniUi", ...DASHBOARD_SITE_NAMESPACES]}>
    <OrgTimeZoneProvider timeZone={orgRow?.timezone}>
    <AuthSessionProvider session={session}>
      <CustomNamesProvider names={customNames}>
      <KioskSessionGuard />
      {/* Тему в оболочке ведёт MiniThemeProvider (смена по времени и
          «как на устройстве» этого устройства → профиль → выбор на
          устройстве → Telegram → по умолчанию). Страницам внутри оболочки,
          которые читают `useSiteTheme` — например «Внешний вид», — он
          отвечает сам (мост `SiteThemeBridge`): там та же тема, что в
          профиле приложения, со всеми тремя карточками. SiteThemeProvider
          снаружи — в режиме `controlled`: он ничего не пересчитывает и не
          пишет в localStorage, только повторяет тему по событию. Раньше он
          считал источником правды свой ключ `wesetup-theme-mode` и
          возвращал страницы к светлой. Его pre-hydration скрипт не рисуем:
          `#mini-root` уже красит MiniThemeBootstrap, два скрипта дрались
          бы за атрибут. */}
      <SiteThemeProvider initialTheme={shell.initialTheme} controlled>
        <MiniAppShell {...shell}>
            <AppNavProvider model={navModel}>
            {/* «Избранное» главной — тот же общий список, что на сайте (2026-11-24). */}
            <FavoritesProvider enabled={canSeeHomePage(session.user)} initial={favoritesRow?.homeFavorites ?? []}>
            <ContentTransitionProvider>
            {/* Другая организация (выход из демо) — всё ниже заново, как на
                сайте; переход и тост — выше границы. */}
            <ScopeBoundary scopeKey={shell.scope.organization}>
            <PageNavProvider>
              {/* Человек должен видеть, что он в чужом кабинете или в
                  песочнице, — в телефоне это важнее, чем на сайте:
                  адресной строки тут нет. */}
              {impersonatedName ? (
                <ImpersonationBanner organizationName={impersonatedName} />
              ) : null}
              {partnerAccess ? (
                <PartnerAccessBanner
                  organizationName={orgRow?.name ?? tLayout("fallbackOrganization")}
                  brandName={partnerAccessBrand?.brandName ?? tLayout("fallbackPartner")}
                  level={partnerAccess.level}
                />
              ) : null}
              {isReadOnlyMember(session.user) ? (
                <ObserverBanner kind={isObserverMember(session.user) ? "observer" : "control_group"} variant="mini" />
              ) : null}
              {orgRow?.isDemo && ownedAccount && !isImpersonating(session) && activeOrgId !== session.user.organizationId ? (
                <Suspense fallback={null}>
                  <DemoOrgBanner
                    organizationId={activeOrgId}
                    organizationName={orgRow.name}
                    nextResetAt={orgRow.demoExpiresAt?.toISOString() ?? null}
                    homeOrganizationId={session.user.organizationId}
                  />
                </Suspense>
              ) : null}
              {billing?.staffNotice ? <BillingStaffNotice variant="mini" /> : null}
              {billing?.orgTrial && !billing.orgTrial.gate ? (
                <OrgTrialNotice
                  name={billing.orgTrial.name}
                  lastDayIso={billing.orgTrial.lastDayIso}
                  daysLeft={billing.orgTrial.daysLeft}
                  payHref={billing.orgTrial.payHref}
                  variant="mini"
                />
              ) : null}
              {/* Меню раздела — с логотипом компании клиента, как на сайте (П-3). */}
              <SectionMenuButton
                brand={{
                  logoUrl: miniLogoUrl,
                  name: brandName,
                  identity: sidebarOrgIdentity(orgRow, brandName),
                  homeHref: shell.homeHref,
                  canEditBranding: canAdministerOrganization(session.user),
                }}
              />
              <SectionTabs />
              <MiniRoleBar
                roleKind={shell.roleKind}
                roleGroup={shell.roleGroup}
                quickActions={shell.roleQuickActions}
              />
              <SectionFrame shell="mini" homeHref={shell.homeHref} scopeKey={shell.scope.data}>{children}</SectionFrame>
              {billing?.gate ? (
                <BillingTransitionGate
                  copy={billing.gate.copy}
                  payHref={billing.gate.payHref}
                  blocking={billing.gate.blocking}
                  hideOnPaths={["/settings/subscription"]}
                />
              ) : null}
              {billing?.orgTrial?.gate ? (
                <OrgTrialLockGate
                  name={billing.orgTrial.name}
                  lastDayIso={billing.orgTrial.lastDayIso}
                  canDecide={billing.orgTrial.gate.canDecide}
                  payHref={billing.orgTrial.gate.payHref}
                  deleteHref={ORG_TRIAL_DELETE_HREF}
                  organizations={(await listAccessibleOrganizations(session.user.id))
                    .filter((organization) => organization.id !== activeOrgId && organization.kind !== "directory")
                    .map((organization) => ({ id: organization.id, name: organization.name }))}
                  hideOnPaths={ORG_TRIAL_LOCK_OPEN_PATHS}
                />
              ) : null}
            </PageNavProvider>
            </ScopeBoundary>
            </ContentTransitionProvider>
            </FavoritesProvider>
            </AppNavProvider>
        </MiniAppShell>
      </SiteThemeProvider>
      </CustomNamesProvider>
    </AuthSessionProvider>
    </OrgTimeZoneProvider>
    </DomainMessagesBoundary>
  );
}
