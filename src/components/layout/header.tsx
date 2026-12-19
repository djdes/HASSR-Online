"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { BrandLogo } from "@/components/brand/logo";
import { PartnerHint } from "@/components/partner/partner-hint";
import type { PartnerHintRates } from "@/lib/partners/partner-hint";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { toast } from "sonner";
import { Handshake, Loader2, Menu, Search, ShieldCheck } from "lucide-react";
import { useNewDesign } from "@/components/view-prefs/view-prefs-provider";
import { NewProfileMenu } from "@/components/layout/new-profile-menu";
import { openCommandPalette } from "@/components/layout/command-palette";
import { cn } from "@/lib/utils";
import { NavIconChip } from "@/components/layout/nav-icons";
import { PLATFORM_PANEL_ENTRY } from "@/lib/platform-access";
import { getWebHomeHref } from "@/lib/role-access";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { ProfileSheet } from "@/components/layout/profile-sheet";
import {
  BRANDING_SETTINGS_HREF,
  ThemeTilesMenu,
} from "@/components/theme/theme-tiles";
import { useIsNarrowViewport } from "@/components/ui/spotlight-tour";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NotificationsBell } from "@/components/layout/notifications-bell";
import { PersonalLanguageSelect } from "@/components/i18n/personal-language-select";
import { MaxConnectButton } from "@/components/max/max-connect-button";
import { UndoRedoButtons } from "@/components/journals/undo-redo-buttons";
import { useHeaderUndo } from "@/components/journals/journal-undo-slot";
import { OfflineIndicator } from "@/components/layout/offline-indicator";
import { LiveConnectionIndicator } from "@/components/live/live-connection-indicator";
import { CabinetPlanCardView } from "@/components/layout/cabinet-plan-card";
import type { CabinetPlanCard } from "@/lib/cabinet-plan";
import { useInsideMobileApp } from "@/lib/use-inside-mobile-app";
import { orgDisplayName } from "@/lib/org-display-name";
import type { BuildingOption } from "@/lib/building-scope";
import type { HeaderPoint } from "@/lib/header-point";
import {
  OrganizationSwitcher,
  type CreateDialogKind,
} from "@/components/layout/organization-switcher";
import { CreateOrganizationDialog } from "@/components/layout/create-organization-dialog";
import { CreateDemoDialog } from "@/components/layout/create-demo-dialog";
import { CreateMasterCabinetDialog } from "@/components/master/create-master-cabinet-dialog";
import { TextSizeMenu } from "@/components/view-prefs/text-size";
import { ReadabilityDialog } from "@/components/view-prefs/readability-dialog";
import type { AccessibleOrganization } from "@/lib/organization-access";
import { signOutAndOpen } from "@/lib/sign-out";
import { splitCabinetMenu } from "@/lib/cabinet-menu";
import { useOpenMasterCabinet } from "@/components/master/use-open-master-cabinet";
import { useAppNav } from "@/components/layout/app-nav-context";
import { CurrentPointSwitcher } from "@/components/layout/current-point-switcher";
import { MOBILE_SHEET_EVENT, MobileNavSheet, type MobileSheetKind } from "@/components/layout/mobile-nav-sheet";
import { OrganizationMark } from "@/components/layout/organization-brand";
import type { SidebarOrgIdentity } from "@/lib/sidebar-org-identity";

/** Плашка пункта меню профиля — цвет по иконке, как в меню кабинета. */
const MENU_CHIP = "size-7 rounded-[9px]";

function getInitials(name: string): string {
  return name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

type HeaderProps = {
  userName: string;
  userEmail: string;
  organizationName: string;
  organizationLogoUrl?: string | null;
  /** Краткое название и ИНН под логотипом в листе меню на телефоне (как в сайдбаре). */
  organizationIdentity: SidebarOrgIdentity;
  userRole: string;
  isRoot: boolean;
  /** Ссылка на панель платформы: владелец или сотрудник с разделами /root. */
  platformPanel?: boolean;
  /**
   * «Администратор» компании (`canAdministerOrganization`, считает сервер):
   * шестерёнка настроек организации у переключателя (этап 3, AC16/AC17).
   */
  orgAdmin?: boolean;
  /**
   * Может менять тариф: «Администратор», не руководитель точки — то же,
   * что `canManagePlan` в layout и API оплаты.
   */
  canManagePlan?: boolean;
  /**
   * Баллы организации. `null` — у пользователя нет прав на деньги
   * организации: пункт меню он видит, сумму — нет.
   */
  balanceRub?: number | null;
  /** Организации аккаунта — для переключателя в меню профиля. */
  organizations: AccessibleOrganization[];
  activeOrganizationId: string;
  /**
   * Текущая точка в центре шапки. `point` — что показать
   * (`resolveHeaderPoint`: точка, переключатель, «+ Добавить точку» или
   * ничего — название компании там не повторяется), `buildings` — точки для
   * переключения в листе меню на телефоне (меньше двух — переключателя нет).
   */
  currentPoint: {
    point: HeaderPoint;
    buildings: BuildingOption[];
    activeBuildingId: string | null;
    /** «+ Добавить точку» — «Администратору» компании (этап 3, AC16). */
    createHref?: string | null;
    /** «Управление точками» — тем, кто ведёт кабинет. */
    manageHref: string | null;
    /** Открыта страница точек: после выбора — на страницы точки. */
    canOpenPoints?: boolean;
    /** Закреплённые скрепкой объекты (личное, 2026-11-23). */
    pinnedIds?: string[];
  };
  /** Заводить новые точки может только владелец аккаунта. */
  canCreateOrganization: boolean;
  organizationSphere: string;
  /**
   * Карточка «Мой кабинет» наверху меню профиля: тариф, организации и
   * сотрудники, сумма в месяц, «Изменить тариф» (`buildCabinetPlanCard`).
   */
  cabinetPlan: CabinetPlanCard;
  /**
   * Пользователь состоит в активном партнёре — в шапке появляется вход
   * в партнёрский кабинет и переключатель контекста «Моя организация /
   * Партнёрский кабинет» в меню профиля.
   */
  partnerCabinet?: { brandName: string } | null;
  /**
   * Ставки партнёрской программы для еле заметной иконки у логотипа.
   * `null` — не показывать (клиент партнёра, сам партнёр, white-label,
   * платформенная организация). См. `getPartnerHintRates`.
   */
  partnerHint?: PartnerHintRates | null;
  /** Кабинет под брендом партнёра — знак WeSetup справа не показываем. */
  whiteLabel?: boolean;
  /**
   * Может открыть настройки организации — там логотип и цвет
   * (`admin.full`, как у самой страницы). Тогда под карточками темы —
   * ссылка «Логотип и цвета».
   */
  canEditBranding?: boolean;
  /** MAX привязан к аккаунту: на значке MAX галочка, иначе — цепь (2026-11-22). */
  maxLinked?: boolean;
  /**
   * «Домой» у логотипа (2026-12-17): наблюдателю — первый его раздел сразу,
   * без перехода через `/home`. Нет — по роли (`getWebHomeHref`).
   */
  homeHref?: string;
  /** Действует ВИП и есть права: пункт «Оборудование» в меню профиля (2026-12-17). */
  vipEquipment?: boolean;
};

/**
 * Шапка кабинета (схема владельца 2026-10-16): по центру — текущая
 * объект, справа — знак WeSetup, колокольчик, выход и аватар.
 * Разделы — в сайдбаре слева (≥1024px) или в меню-листе (бургер).
 */
export function Header({
  userName,
  userEmail,
  organizationName: rawOrganizationName,
  organizationLogoUrl,
  organizationIdentity,
  userRole,
  isRoot,
  platformPanel = isRoot,
  orgAdmin = false,
  canManagePlan = false,
  balanceRub = null,
  organizations,
  activeOrganizationId,
  currentPoint,
  canCreateOrganization,
  organizationSphere,
  cabinetPlan,
  partnerCabinet = null,
  partnerHint = null,
  whiteLabel = false,
  canEditBranding = false,
  maxLinked = false,
  homeHref: homeHrefProp,
  vipEquipment = false,
}: HeaderProps) {
  const t = useTranslations("navigation");
  const newDesign = useNewDesign();
  const tSearch = useTranslations("layoutUi.commandPalette");
  const tView = useTranslations("common.viewPrefs");
  const pathname = usePathname();
  const headerUndo = useHeaderUndo();
  const nav = useAppNav();
  // На телефоне меню профиля — лист снизу (как в приложениях), на
  // компьютере остаётся выпадающее меню.
  const narrowViewport = useIsNarrowViewport();
  const [profileSheetOpen, setProfileSheetOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  // Меню профиля управляемое: модалка создания организации/демо живёт
  // вне Radix-меню (внутри её обрезает transform), а меню при этом
  // нужно закрыть — иначе оно останется висеть под оверлеем.
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [createDialog, setCreateDialog] = useState<CreateDialogKind | null>(null);
  // «Удобство чтения» (контраст, анимация, пояснения) — окно вне меню, как
  // окна создания: открыть может любой сотрудник.
  const [readabilityOpen, setReadabilityOpen] = useState(false);
  const openReadability = () => {
    setProfileMenuOpen(false);
    setProfileSheetOpen(false);
    setReadabilityOpen(true);
  };
  const openCreateDialog = (kind: CreateDialogKind) => {
    setProfileMenuOpen(false);
    setCreateDialog(kind);
  };
  // Мастер-кабинеты справочников — не в «Организациях», а в «Кабинете»
  // (`lib/cabinet-menu.ts`): у них своя оболочка `/master`.
  const { organizations: regularOrganizations, masterCabinets } =
    splitCabinetMenu(organizations);
  const openMaster = useOpenMasterCabinet();

  // Общий полный выход (`lib/sign-out.ts`): все куки сессии, next-auth,
  // соседние вкладки. Раньше ответ сервера не проверялся — при сбое
  // человек попадал на /login, оставаясь в аккаунте.
  const handleLogout = () => {
    signOutAndOpen("/login").catch(() => {
      toast.error(t("header.logoutFailed"));
    });
  };

  // Почта в названии организации (следствие мгновенной регистрации)
  // не должна попадать в шапку — показываем нейтральную заглушку.
  const organizationName = orgDisplayName(rawOrganizationName, "");
  const homeHref = homeHrefProp ?? getWebHomeHref({ role: userRole, isRoot });
  // Тариф меняют из карточки «Мой кабинет» (там же сумма и расшифровка).
  // В приложении WeSetup ссылки на оплату в карточке нет (правила
  // магазинов) — страница тарифа для просмотра остаётся пунктом «Тариф».
  // Кто может менять тариф и видеть шестерёнку организации, решает сервер
  // (`canManagePlan`, `orgAdmin`), а не роль в шапке (этап 3).
  const inApp = useInsideMobileApp();
  // Меню есть, когда разделов хотя бы два. Иначе (повар, уборщица) —
  // ни сайдбара, ни бургера: только логотип и шапка.
  const hasMenu = nav.showSidebar;

  // «Настройки» нижнего меню телефона открывают лист меню; у кого меню нет —
  // лист профиля (`openMobileSheet`).
  useEffect(() => {
    const open = (event: Event) => {
      const kind = (event as CustomEvent<MobileSheetKind>).detail;
      if (kind === "menu" && hasMenu) setMobileNavOpen(true);
      else setProfileSheetOpen(true);
    };
    window.addEventListener(MOBILE_SHEET_EVENT, open);
    return () => window.removeEventListener(MOBILE_SHEET_EVENT, open);
  }, [hasMenu]);

  return (
    <>
    <header className="sticky top-0 z-30 border-b bg-white print:hidden">
      {/* Высота шапки — 72px (на телефоне 56px с рамкой): от неё отсчитаны
          липкие панели журналов (`top-[72px]`). Горизонтальная геометрия
          ДОЛЖНА совпадать с контейнером контента ((dashboard)/layout.tsx):
          max-w-[1800px] + px-4 md:px-8. */}
      {/* Телефон: края по содержимому, середина сжимается — раньше правый
          край (MAX, колокольчик, профиль) не помещался в свою половину и
          заезжал на «+ Добавить точку», а с крупным текстом — ещё сильнее.
          Компьютер (2026-11-24): с полем «Поиск… Ctrl K» правая группа шире
          своей трети на 1280–1440px и заезжала на «Выберите объект» — правая
          колонка не уже своего содержимого: на широком экране центр ровно
          посередине, на узком сдвигается влево, а не под кнопки. */}
      <div className="mx-auto grid h-[55px] w-full max-w-[1800px] grid-cols-[minmax(0,1fr)_minmax(0,auto)_minmax(max-content,1fr)] items-center gap-2 px-4 max-sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:h-[72px] md:gap-4 md:px-8">
        <div className="flex min-w-0 items-center gap-2">
          {hasMenu ? (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setMobileNavOpen(true)}
              className="size-11 shrink-0 rounded-lg bg-[#5566f6]/[0.04] text-[#5566f6] transition-colors duration-200 sm:size-10 lg:hidden hover:bg-[#5566f6]/[0.09] hover:text-[#5566f6]"
              data-nav-burger
            >
              <Menu className="size-5" />
              <span className="sr-only">{t("shell.menu")}</span>
            </Button>
          ) : null}
          {/* Без сайдбара логотип организации — здесь, слева. */}
          <Link
            href={homeHref}
            className={cn(
              "flex min-w-0 shrink items-center rounded-lg focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 max-sm:min-h-11",
              hasMenu && "hidden",
            )}
            aria-label={t("header.homeAria", { organization: organizationName || "WeSetup" })}
          >
            <OrganizationMark key={organizationLogoUrl ?? "none"} logoUrl={organizationLogoUrl ?? null} name={organizationName || "WeSetup"} compact />
          </Link>
          {/* На телефоне зона нажатия 44×44 — значок тот же, еле заметный. */}
          {partnerHint ? <PartnerHint rates={partnerHint} className="max-sm:size-11" /> : null}
          {/* Отмена и повтор открытого журнала. Стоят здесь, а не в
              заголовке документа: журнал длинный, и когда человек
              промахнулся мимо ячейки где-то внизу таблицы, кнопки должны
              быть под рукой. Состояние приезжает из клиента документа. */}
          {headerUndo ? (
            <UndoRedoButtons undo={headerUndo} className="ml-1 hidden items-center gap-1.5 md:flex" />
          ) : null}
        </div>

        {/* Телефон: точка — отдельной полосой под шапкой (ниже), здесь её нет. */}
        {/* «Новая» тема: точка не шире трети шапки — длинное название
            обрезается и не наезжает на логотип справа. */}
        <div className="flex min-w-0 justify-center max-sm:hidden newd:max-w-[min(360px,28vw)] newd:justify-self-center newd:[&>*]:min-w-0 newd:[&>*]:max-w-full">
          <CurrentPointSwitcher
            point={currentPoint.point}
            buildings={currentPoint.buildings}
            activeBuildingId={currentPoint.activeBuildingId}
            createHref={currentPoint.createHref}
            manageHref={currentPoint.manageHref}
            canOpenPoints={currentPoint.canOpenPoints}
            pinnedIds={currentPoint.pinnedIds}
          />
        </div>

        <div className="flex min-w-0 items-center justify-end gap-2 sm:gap-1.5 md:gap-2">
          {whiteLabel ? null : (
            <span
              className={cn(
                "hidden sm:inline-flex",
                newDesign ? "mr-2 items-center text-[#111114]" : "mr-1 text-[#0b1024] opacity-70",
              )}
              data-brand-mark
            >
              <BrandLogo height={newDesign ? 22 : 16} title={t("shell.brand")} />
            </span>
          )}
          <OfflineIndicator />
          <LiveConnectionIndicator />
          {/* Глобальный поиск (Ctrl+K): разделы, сотрудники, журналы,
              документы, оборудование, помещения, продукты. Классический вид
              (владелец, 2026-11-23): на компьютере — поле «Поиск…» с Ctrl K,
              уже — значок; «Новая» тема — как была. */}
          {newDesign ? (
          <button
            type="button"
            onClick={openCommandPalette}
            aria-label={t("header.search")}
            title={t("header.searchTitle")}
            data-header-search
            className="hidden size-10 shrink-0 items-center justify-center gap-2 rounded-[10px] border border-[#e7e7ec] bg-white text-[#3c3d48] transition-colors duration-150 hover:bg-[#f1f1f4] hover:text-[#111114] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#111114]/10 sm:inline-flex 2xl:w-[180px] 2xl:justify-start 2xl:px-3"
          >
            <Search className="size-[18px] shrink-0 stroke-[1.75]" aria-hidden />
            <span className="hidden flex-1 text-left text-[14.5px] text-[#9a9ca8] 2xl:inline">{tSearch("field")}</span>
          </button>
          ) : (
          <button
            type="button"
            onClick={openCommandPalette}
            aria-label={t("header.search")}
            title={t("header.searchTitle")}
            data-header-search
            className="hidden h-10 w-10 shrink-0 items-center justify-center gap-2 rounded-lg bg-[#f4f5fb] text-[#6f7282] transition-colors duration-200 hover:bg-[#eef1ff] hover:text-[#3848c7] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15 sm:inline-flex lg:w-[220px] lg:justify-start lg:px-3 xl:w-[260px]"
          >
            <Search className="size-[18px] shrink-0" aria-hidden />
            <span className="hidden flex-1 truncate text-left text-[14px] lg:inline">{tSearch("field")}</span>
            <kbd className="hidden shrink-0 rounded-md bg-white px-1.5 py-0.5 font-sans text-[11.5px] font-medium text-[#6f7282] lg:inline">
              Ctrl K
            </kbd>
          </button>
          )}
          <MaxConnectButton linked={maxLinked} />
          <NotificationsBell triggerClassName="max-sm:size-11" />

          {/* Кнопки шапки — одного нейтрального вида с «Выходом»
              (владелец, 2026-11-21): своих цветов, свечения и подъёма при
              наведении у них нет. */}
          {partnerCabinet ? (
            <Link
              href="/partner"
              aria-label={t("header.partnerCabinet")}
              title={t("header.partnerTitle", { brand: partnerCabinet.brandName })}
              className="hidden h-10 shrink-0 items-center justify-center rounded-lg px-2.5 bg-[#f4f5fb] text-[#6f7282] transition-colors duration-200 hover:bg-[#eef1ff] hover:text-[#3848c7] md:inline-flex"
            >
              <Handshake className="size-5 shrink-0" />
            </Link>
          ) : null}

          {platformPanel ? (
            <Link
              href={isRoot ? "/root" : PLATFORM_PANEL_ENTRY}
              prefetch={false}
              aria-label={t("header.platformPanel")}
              title={t("header.platformPanel")}
              className={cn(
                "hidden h-10 shrink-0 items-center justify-center rounded-lg px-2.5 bg-[#f4f5fb] text-[#6f7282] transition-colors duration-200 hover:bg-[#eef1ff] hover:text-[#3848c7] md:inline-flex",
                pathname.startsWith("/root") && "ring-2 ring-[#5566f6]/35"
              )}
            >
              <ShieldCheck className="size-5 shrink-0" />
            </Link>
          ) : null}

          {/* Отдельной кнопки «Выйти» в шапке нет (владелец, 2026-11-23):
              выход — внизу меню профиля, справа от языка. */}

          {narrowViewport ? (
            <Button
              variant="ghost"
              type="button"
              onClick={() => setProfileSheetOpen(true)}
              className="relative size-11 shrink-0 rounded-full p-0 sm:size-10"
              aria-label={t("header.profile")}
            >
              <Avatar size="lg" className="max-sm:data-[size=lg]:size-11">
                <AvatarFallback className="bg-[#5566f6] text-[13px] font-bold text-white newd:bg-[#111114]">
                  {getInitials(userName)}
                </AvatarFallback>
              </Avatar>
            </Button>
          ) : newDesign ? (
            <NewProfileMenu
              open={profileMenuOpen}
              onOpenChange={setProfileMenuOpen}
              userName={userName}
              userEmail={userEmail}
              initials={getInitials(userName)}
              onReadability={openReadability}
              onLogout={handleLogout}
              organizations={
                <OrganizationSwitcher
                  organizations={organizations}
                  activeId={activeOrganizationId}
                  canCreate={canCreateOrganization}
                  onOpenCreate={openCreateDialog}
                  showSettings={orgAdmin}
                  onNavigate={() => setProfileMenuOpen(false)}
                  label={t("profile.organizationSwitcher")}
                />
              }
              vipEquipment={vipEquipment}
              plan={
                <CabinetPlanCardView
                  card={cabinetPlan}
                  variant="menu"
                  onNavigate={() => setProfileMenuOpen(false)}
                />
              }
            />
          ) : (
          <DropdownMenu open={profileMenuOpen} onOpenChange={setProfileMenuOpen}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                className="relative size-11 shrink-0 rounded-full p-0 sm:size-10"
                aria-label={t("header.profile")}
              >
                {/* Аватар остаётся кругом (это аватар), но размер
                    согласован с остальными контролами шапки — size-10
                    (на телефоне size-11, как все кнопки шапки). */}
                <Avatar size="lg" className="max-sm:data-[size=lg]:size-11">
                  <AvatarFallback className="bg-[#5566f6] text-[13px] font-bold text-white newd:bg-[#111114]">
                    {getInitials(userName)}
                  </AvatarFallback>
                </Avatar>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72 p-0">
              {/* Шапка меню: кто вошёл + строка тарифа. Тариф здесь, а
                  не отдельной пилюлей в header'е: это редко нужная,
                  но важная справка — ровно формат меню аккаунта. */}
              <DropdownMenuLabel className="block px-3 py-3 font-normal normal-case tracking-normal">
                <div className="min-w-0 space-y-1">
                  <p className="truncate text-[14px] font-semibold leading-tight text-[#0b1024]">
                    {userName}
                  </p>
                  <p className="truncate text-[12px] leading-tight text-[#6f7282]">
                    {userEmail}
                  </p>
                </div>
              </DropdownMenuLabel>

              <DropdownMenuSeparator className="my-0" />

              <div className="p-1">
                {/* Тариф организации (как в листе на телефоне): тариф,
                    «Сменить», точки, сотрудники и сумма. */}
                <CabinetPlanCardView
                  card={cabinetPlan}
                  variant="menu"
                  onNavigate={() => setProfileMenuOpen(false)}
                />
                {/* Другие юрлица аккаунта — здесь; точки одной компании —
                    в центре шапки. */}
                <OrganizationSwitcher
                  organizations={organizations}
                  activeId={activeOrganizationId}
                  canCreate={canCreateOrganization}
                  onOpenCreate={openCreateDialog}
                  showSettings={orgAdmin}
                  onNavigate={() => setProfileMenuOpen(false)}
                  label={t("profile.organizationSwitcher")}
                />
                {regularOrganizations.length > 1 || canCreateOrganization ? (
                  <DropdownMenuSeparator className="my-1" />
                ) : null}
                {partnerCabinet || masterCabinets.length > 0 || canCreateOrganization ? (
                  <>
                    {/* «Другие кабинеты»: партнёрский — /partner,
                        мастер-кабинеты справочников — /master. Владельцу
                        аккаунта под ними всегда «Создать мастер-кабинет». */}
                    <div className="px-2 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#9b9fb3]">
                      {t("profile.otherCabinets")}
                    </div>
                    {partnerCabinet ? (
                      <DropdownMenuItem asChild className="focus:bg-[#f5f6ff]" data-nav-row>
                        <Link href="/partner">
                          <NavIconChip name="Handshake" className={MENU_CHIP} iconClassName="size-4" />
                          <span className="flex-1 truncate">{t("header.partnerCabinet")}</span>
                          <span className="max-w-[120px] truncate text-[11px] text-[#6f7282]">
                            {partnerCabinet.brandName}
                          </span>
                        </Link>
                      </DropdownMenuItem>
                    ) : null}
                    {masterCabinets.map((cabinet) => (
                      <DropdownMenuItem
                        key={cabinet.id}
                        className="focus:bg-[#f5f6ff]"
                        title={t("header.masterCabinetTitle")}
                        data-testid="profile-master-cabinet"
                        data-nav-row
                        onSelect={(event) => {
                          // Меню не закрываем: видно, что идёт переключение,
                          // дальше — полная загрузка /master.
                          event.preventDefault();
                          void openMaster.open(cabinet);
                        }}
                      >
                        <NavIconChip name="Library" className={MENU_CHIP} iconClassName="size-4" />
                        <span className="flex-1 truncate">{cabinet.name}</span>
                        {openMaster.openingId === cabinet.id ? (
                          <Loader2 className="size-4 shrink-0 animate-spin text-[#5566f6]" />
                        ) : null}
                      </DropdownMenuItem>
                    ))}
                    {canCreateOrganization ? (
                      <DropdownMenuItem
                        className="text-[#5566f6] focus:bg-[#f5f6ff] focus:text-[#5566f6]"
                        title={t("header.backOfficeTitle")}
                        data-testid="profile-create-master-cabinet"
                        data-nav-row
                        onSelect={() => openCreateDialog("master-cabinet")}
                      >
                        <NavIconChip name="Plus" className={MENU_CHIP} iconClassName="size-4" />
                        {t("profile.createMasterCabinet")}
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuSeparator className="my-1" />
                  </>
                ) : null}
                {/* Баланс и бонусы — над «Тарифами и оплатой»: баллы
                    тратятся именно там, и порядок повторяет сценарий. */}
                <DropdownMenuItem asChild className="focus:bg-[#f5f6ff]" data-nav-row>
                  <Link href="/settings/balance">
                    <NavIconChip name="Coins" className={MENU_CHIP} iconClassName="size-4" />
                    <span className="flex-1">{t("profile.balanceBonuses")}</span>
                    {balanceRub !== null ? (
                      <span className="text-[11px] tabular-nums text-[#3848c7]">
                        {balanceRub.toLocaleString("ru-RU")} ₽
                      </span>
                    ) : null}
                  </Link>
                </DropdownMenuItem>
                {/* ВИП: докупка оборудования с доставкой СДЭК (2026-12-17). */}
                {vipEquipment ? (
                  <DropdownMenuItem asChild className="focus:bg-[#f5f6ff]" data-nav-row>
                    <Link href="/settings/vip-equipment" data-testid="header-vip-equipment">
                      <NavIconChip name="Package" className={MENU_CHIP} iconClassName="size-4" />
                      <span className="flex-1">{t("profile.vipEquipment")}</span>
                    </Link>
                  </DropdownMenuItem>
                ) : null}
                {/* Личный ключ ИИ-ассистента — у каждого, со своими правами. */}
                <DropdownMenuItem asChild className="focus:bg-[#f5f6ff]" data-nav-row>
                  <Link href="/settings/api" data-testid="header-ai-assistant">
                    <NavIconChip name="KeyRound" className={MENU_CHIP} iconClassName="size-4" />
                    <span className="flex-1">{t("profile.aiAssistant")}</span>
                  </Link>
                </DropdownMenuItem>
                {/* База знаний — публичная, с ценами; в приложении (правила
                    магазинов) пункта нет. */}
                {inApp ? null : (
                  <DropdownMenuItem asChild className="focus:bg-[#f5f6ff]" data-nav-row>
                    <Link href="/baza-znaniy" data-testid="profile-knowledge-base">
                      <NavIconChip name="BookOpen" className={MENU_CHIP} iconClassName="size-4" />
                      {t("profile.knowledgeBase")}
                    </Link>
                  </DropdownMenuItem>
                )}
                {canManagePlan && inApp ? (
                  <DropdownMenuItem asChild className="focus:bg-[#f5f6ff]" data-nav-row>
                    <Link href="/settings/subscription">
                      <NavIconChip name="CreditCard" className={MENU_CHIP} iconClassName="size-4" />
                      {t("profile.plan")}
                    </Link>
                  </DropdownMenuItem>
                ) : null}

                {/* Переводы интерфейса — вкладка панели (2026-11-09). */}
                {platformPanel ? (
                  <DropdownMenuItem asChild className="md:hidden" data-nav-row>
                    <Link href={isRoot ? "/root" : PLATFORM_PANEL_ENTRY} prefetch={false}>
                      <NavIconChip name="ShieldCheck" className={MENU_CHIP} iconClassName="size-4" />
                      {t("header.platformPanel")}
                    </Link>
                  </DropdownMenuItem>
                ) : null}
              </div>

              <DropdownMenuSeparator className="my-0" />

              {/* Тема — три карточки, как блок Appearance в приложении
                  Claude, всем (личная настройка). Меню при выборе не
                  закрывается: видно, как перекрасился кабинет. */}
              <div className="px-2 pb-2 pt-1.5" data-testid="profile-theme">
                <div className="px-1 pb-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#9b9fb3]">
                  {t("profile.theme")}
                </div>
                <ThemeTilesMenu />
                {canEditBranding ? (
                  <DropdownMenuItem
                    asChild
                    className="mt-1 w-fit gap-1.5 px-2 py-1.5 text-[13px]"
                    data-nav-row
                  >
                    <Link href={BRANDING_SETTINGS_HREF} data-testid="theme-branding-link">
                      <NavIconChip name="Palette" className="size-6 rounded-[7px]" iconClassName="size-3.5" />
                      <span className="font-medium text-[var(--app-indigo-deep)]">
                        {t("profile.branding")}
                      </span>
                    </Link>
                  </DropdownMenuItem>
                ) : null}
              </div>

              <DropdownMenuSeparator className="my-0" />

              {/* Размер текста — всем, в одно нажатие: человеку, который
                  плохо видит, не искать настройку. Остальное (контраст,
                  анимация, пояснения) — окном «Удобство чтения». */}
              <div className="px-2 pb-2 pt-1.5" data-testid="profile-readability">
                <div className="px-1 pb-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#9b9fb3]">
                  {tView("textSize")}
                </div>
                <TextSizeMenu />
                <DropdownMenuItem
                  className="mt-1 w-fit gap-1.5 px-2 py-1.5 text-[13px]"
                  data-nav-row
                  data-testid="open-readability"
                  onSelect={openReadability}
                >
                  <NavIconChip name="Eye" className="size-6 rounded-[7px]" iconClassName="size-3.5" />
                  <span className="font-medium text-[var(--app-indigo-deep)]">{tView("more")}</span>
                </DropdownMenuItem>
              </div>

              <DropdownMenuSeparator className="my-0" />

              {/* Низ меню (владелец, 2026-11-23): слева — язык, справа — «Выйти». */}
              <div className="flex items-center justify-between gap-2 p-1.5" data-testid="profile-menu-footer">
                <PersonalLanguageSelect compact />
                <DropdownMenuItem
                  onClick={handleLogout}
                  className="w-auto shrink-0 text-[#a13a32] focus:bg-[#fff4f2] focus:text-[#a13a32]"
                  data-nav-row
                  data-testid="profile-logout"
                >
                  <NavIconChip name="LogOut" className={MENU_CHIP} iconClassName="size-4" />
                  {t("header.logout")}
                </DropdownMenuItem>
              </div>
            </DropdownMenuContent>
          </DropdownMenu>
          )}
        </div>
      </div>

      {hasMenu ? (
        <MobileNavSheet
          open={mobileNavOpen}
          onClose={() => setMobileNavOpen(false)}
          brand={{
            logoUrl: organizationLogoUrl ?? null,
            name: organizationName || "WeSetup",
            identity: organizationIdentity,
            homeHref,
            canEditBranding,
          }}
        />
      ) : null}

      <ProfileSheet
        open={profileSheetOpen}
        onClose={() => setProfileSheetOpen(false)}
        userName={userName}
        userEmail={userEmail}
        cabinetPlan={cabinetPlan}
        organizations={regularOrganizations}
        masterCabinets={masterCabinets}
        activeOrganizationId={activeOrganizationId}
        canCreateOrganization={canCreateOrganization}
        onOpenCreate={openCreateDialog}
        partnerCabinet={partnerCabinet}
        balanceRub={balanceRub}
        canManagePlan={canManagePlan}
        orgAdmin={orgAdmin}
        canEditBranding={canEditBranding}
        isRoot={isRoot}
        platformPanel={platformPanel}
        onLogout={handleLogout}
        onOpenReadability={openReadability}
      />

      <ReadabilityDialog open={readabilityOpen} onOpenChange={setReadabilityOpen} />

      {createDialog === "demo" ? (
        <CreateDemoDialog onClose={() => setCreateDialog(null)} />
      ) : null}
      {createDialog === "master-cabinet" ? (
        <CreateMasterCabinetDialog onClose={() => setCreateDialog(null)} />
      ) : null}
      {createDialog === "organization" ? (
        <CreateOrganizationDialog
          currentSphere={organizationSphere}
          currentId={activeOrganizationId}
          currentName={
            organizations.find((item) => item.id === activeOrganizationId)?.name ?? ""
          }
          onClose={() => setCreateDialog(null)}
          organizationsCount={regularOrganizations.length}
        />
      ) : null}
    </header>
      {/* Телефон: выбор точки — полосой во всю ширину сразу под шапкой. Не
          липкая: уезжает с прокруткой и не сдвигает липкие панели журналов. */}
      <CurrentPointSwitcher
        bar
        point={currentPoint.point}
        buildings={currentPoint.buildings}
        activeBuildingId={currentPoint.activeBuildingId}
        createHref={currentPoint.createHref}
        manageHref={currentPoint.manageHref}
        canOpenPoints={currentPoint.canOpenPoints}
        pinnedIds={currentPoint.pinnedIds}
      />
    </>
  );
}
