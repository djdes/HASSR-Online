"use client";
import { PersonalLanguageSelect } from "@/components/i18n/personal-language-select";
import { useTranslations } from "next-intl";

import Link from "next/link";
import { Loader2, Sparkles } from "lucide-react";

import {
  BottomSheet,
  SHEET_GROUP_LABEL_CLASS,
  SHEET_ROW_CLASS,
} from "@/components/ui/bottom-sheet";
import {
  OrganizationSwitcher,
  type CreateDialogKind,
} from "@/components/layout/organization-switcher";
import {
  BRANDING_SETTINGS_HREF,
  ThemeTiles,
} from "@/components/theme/theme-tiles";
import { useOpenMasterCabinet } from "@/components/master/use-open-master-cabinet";
import { NavIconChip } from "@/components/layout/nav-icons";
import { TextSizeGroup } from "@/components/view-prefs/text-size";
import { cn } from "@/lib/utils";
import { PLATFORM_PANEL_ENTRY } from "@/lib/platform-access";
import { CabinetPlanCardView } from "@/components/layout/cabinet-plan-card";
import type { CabinetPlanCard } from "@/lib/cabinet-plan";
import type { AccessibleOrganization } from "@/lib/organization-access";
import { useInsideMobileApp } from "@/lib/use-inside-mobile-app";

// Строка с плашкой 32px: отступы меньше общей строки листа, высота та же.
const CHIP_ROW = cn(SHEET_ROW_CLASS, "py-2 pl-2");
const CHIP = "size-8 rounded-[10px]";
const CHIP_ICON = "size-[18px]";

/**
 * Меню профиля на телефоне — лист снизу, как в мобильных приложениях.
 *
 * Раньше это было то же выпадающее меню, что и на компьютере: узкое
 * «облако» у правого края, мелкие пункты и подменю «Тема» вторым
 * уровнем, который на 360px уезжал за экран. Теперь пункты — крупными
 * строками, а тема — тремя карточками прямо в листе (как блок
 * Appearance в приложении Claude): нажал — тема сменилась сразу.
 *
 * Пункты те же, что в меню на компьютере, поэтому человек, привыкший к
 * одному, найдёт то же самое и в другом. Слева у пункта — цветная плашка
 * его иконки, как в меню кабинета (`lib/nav-tones.ts`).
 */
export function ProfileSheet({
  open,
  onClose,
  userName,
  userEmail,
  cabinetPlan,
  organizations,
  masterCabinets,
  activeOrganizationId,
  canCreateOrganization,
  onOpenCreate,
  partnerCabinet,
  balanceRub,
  canManagePlan,
  orgAdmin,
  canEditBranding,
  isRoot,
  platformPanel = isRoot,
  onLogout,
  onOpenReadability,
}: {
  open: boolean;
  onClose: () => void;
  userName: string;
  userEmail: string;
  /** Тариф организации: тариф, «Сменить», точки, сотрудники и сумма в месяц. */
  cabinetPlan: CabinetPlanCard;
  organizations: AccessibleOrganization[];
  /** Мастер-кабинеты справочников — строками в «Кабинете», открывают `/master`. */
  masterCabinets: AccessibleOrganization[];
  activeOrganizationId: string;
  canCreateOrganization: boolean;
  onOpenCreate: (kind: CreateDialogKind) => void;
  partnerCabinet: { brandName: string } | null;
  balanceRub: number | null;
  /** Тариф и оплата — «Администратор» компании, не руководитель точки. */
  canManagePlan: boolean;
  /** «Администратор» компании: шестерёнка настроек организации (этап 3, AC16). */
  orgAdmin: boolean;
  /** Может открыть настройки организации (логотип и цвет) — `admin.full`. */
  canEditBranding: boolean;
  isRoot: boolean;
  /**
   * Ссылка на панель платформы: владелец, сотрудник с разделами или
   * переводчик — переводы интерфейса стали вкладкой панели (2026-11-09).
   */
  platformPanel?: boolean;
  /** Открыть окно «Удобство чтения» (контраст, анимация, пояснения). */
  onOpenReadability: () => void;
  onLogout: () => void;
}) {
  const t = useTranslations("navigation");
  const tView = useTranslations("common.viewPrefs");
  const tOrgs = useTranslations("layoutUi.organizationSwitcher");
  // «Открыть демо-организацию» — внизу, под «Фирменным стилем» (владелец, 2026-11-22).
  const demoEntry = canCreateOrganization && !organizations.some((organization) => organization.isDemo);
  const inApp = useInsideMobileApp();
  const openMaster = useOpenMasterCabinet();
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={userName}
      // Имени нет — заголовком стоит почта; второй раз её не повторяем.
      subtitle={userEmail && userEmail !== userName ? userEmail : undefined}
      footer={
        // Язык — справа от «Выйти», всегда на виду (владелец, 2026-11-22).
        <div className="flex items-center gap-2" data-profile-footer>
          <button
            type="button"
            onClick={() => {
              onClose();
              onLogout();
            }}
            data-nav-row
            className={cn(CHIP_ROW, "min-w-0 flex-1 text-[#a13a32] hover:bg-[#fff4f2] active:bg-[#ffe9e5]")}
          >
            <NavIconChip name="LogOut" className={CHIP} iconClassName={CHIP_ICON} />
            {t("header.logout")}
          </button>
          <PersonalLanguageSelect />
        </div>
      }
    >
      {/* «Мой кабинет» сразу под именем и почтой: тариф, организации,
          сотрудники и сумма в месяц (владелец, 2026-10-01: «Моя организация»
          под «Организациями» путала). Нажатие — в свой кабинет. */}
      <CabinetPlanCardView card={cabinetPlan} variant="sheet" onNavigate={onClose} />

      <div onClick={onClose}>
        <OrganizationSwitcher
          organizations={organizations}
          activeId={activeOrganizationId}
          canCreate={canCreateOrganization}
          onOpenCreate={onOpenCreate}
          showSettings={orgAdmin}
          onNavigate={onClose}
          label={t("profile.organizationSwitcher")}
          demoEntry={false}
        />
      </div>

      {/* «Другие кабинеты»: партнёрский кабинет и мастер-кабинеты
          справочников (у них своя оболочка `/master`). Владельцу аккаунта
          под ними всегда «Создать мастер-кабинет». */}
      {partnerCabinet || masterCabinets.length > 0 || canCreateOrganization ? (
        <>
          <div className={SHEET_GROUP_LABEL_CLASS}>{t("profile.otherCabinets")}</div>
          {partnerCabinet ? (
            <Link href="/partner" onClick={onClose} className={CHIP_ROW} data-nav-row>
              <NavIconChip name="Handshake" className={CHIP} iconClassName={CHIP_ICON} />
              <span className="min-w-0 flex-1 truncate">{t("header.partnerCabinet")}</span>
              <span className="max-w-[110px] shrink-0 truncate text-[12px] text-[#6f7282]">
                {partnerCabinet.brandName}
              </span>
            </Link>
          ) : null}
          {masterCabinets.map((cabinet) => (
            <button
              key={cabinet.id}
              type="button"
              onClick={() => void openMaster.open(cabinet)}
              className={CHIP_ROW}
              data-testid="profile-master-cabinet"
              data-nav-row
            >
              <NavIconChip name="Library" className={CHIP} iconClassName={CHIP_ICON} />
              <span className="min-w-0 flex-1 truncate">{cabinet.name}</span>
              {openMaster.openingId === cabinet.id ? (
                <Loader2 className="size-5 shrink-0 animate-spin text-[#5566f6]" />
              ) : null}
            </button>
          ))}
          {canCreateOrganization ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenCreate("master-cabinet");
              }}
              className={cn(CHIP_ROW, "text-[#5566f6]")}
              data-testid="profile-create-master-cabinet"
              data-nav-row
            >
              <NavIconChip name="Plus" className={CHIP} iconClassName={CHIP_ICON} />
              <span className="min-w-0 flex-1">{t("profile.createMasterCabinet")}</span>
            </button>
          ) : null}
        </>
      ) : null}

      <div className={SHEET_GROUP_LABEL_CLASS}>{t("profile.accountGroup")}</div>
      <Link href="/settings/balance" onClick={onClose} className={CHIP_ROW} data-nav-row>
        <NavIconChip name="Coins" className={CHIP} iconClassName={CHIP_ICON} />
        <span className="min-w-0 flex-1">{t("profile.balanceBonuses")}</span>
        {balanceRub !== null ? (
          <span className="shrink-0 text-[13px] tabular-nums text-[#3848c7]">
            {balanceRub.toLocaleString("ru-RU")} ₽
          </span>
        ) : null}
      </Link>
      {/* Личный ключ ИИ-ассистента — у каждого, со своими правами (2026-12-15). */}
      <Link href="/settings/api" onClick={onClose} className={CHIP_ROW} data-nav-row data-testid="profile-ai-assistant">
        <NavIconChip name="KeyRound" className={CHIP} iconClassName={CHIP_ICON} />
        <span className="min-w-0 flex-1">{t("profile.aiAssistant")}</span>
      </Link>
      {inApp ? null : (
        <Link href="/baza-znaniy" onClick={onClose} className={CHIP_ROW} data-nav-row data-testid="profile-knowledge-base">
          <NavIconChip name="BookOpen" className={CHIP} iconClassName={CHIP_ICON} />
          <span className="min-w-0 flex-1">{t("profile.knowledgeBase")}</span>
        </Link>
      )}

      {/* Тариф меняют из карточки «Мой кабинет». В приложении WeSetup
          ссылки там нет (правила магазинов) — страница тарифа для
          просмотра остаётся отдельным пунктом. */}
      {canManagePlan && inApp ? (
        <Link href="/settings/subscription" onClick={onClose} className={CHIP_ROW} data-nav-row>
          <NavIconChip name="CreditCard" className={CHIP} iconClassName={CHIP_ICON} />
          <span className="min-w-0 flex-1">{t("profile.plan")}</span>
        </Link>
      ) : null}

      {platformPanel ? (
        <Link href={isRoot ? "/root" : PLATFORM_PANEL_ENTRY} prefetch={false} onClick={onClose} className={CHIP_ROW} data-nav-row>
          <NavIconChip name="ShieldCheck" className={CHIP} iconClassName={CHIP_ICON} />
          <span className="min-w-0 flex-1">{t("header.platformPanel")}</span>
        </Link>
      ) : null}

      {/* Тема — всем: это личная настройка, а не настройка организации.
          Лист при выборе не закрывается — видно, как перекрасился экран. */}
      <div className={SHEET_GROUP_LABEL_CLASS}>{t("profile.theme")}</div>
      <ThemeTiles className="px-2 pb-1 pt-1" />
      {/* Размер текста — в одно нажатие; контраст, анимация и пояснения —
          окном «Удобство чтения» (его открывает шапка). */}
      <div className={SHEET_GROUP_LABEL_CLASS}>{tView("textSize")}</div>
      <div className="px-2 pb-1 pt-1" data-testid="profile-readability">
        <TextSizeGroup size="compact" />
        <button
          type="button"
          onClick={onOpenReadability}
          data-testid="open-readability"
          data-nav-row
          className="mt-1 inline-flex items-center gap-2 rounded-xl px-2 py-2 text-[13px] font-medium text-[var(--app-indigo-deep)] transition-colors hover:bg-[var(--app-tint-indigo)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
        >
          <NavIconChip name="Eye" className="size-6 rounded-[7px]" iconClassName="size-3.5" />
          {tView("more")}
        </button>
      </div>
      {canEditBranding ? (
        <Link
          href={BRANDING_SETTINGS_HREF}
          onClick={onClose}
          data-testid="theme-branding-link"
          data-nav-row
          className="mx-1 mt-1 inline-flex items-center gap-2 rounded-xl px-2 py-2 text-[13px] font-medium text-[var(--app-indigo-deep)] transition-colors hover:bg-[var(--app-tint-indigo)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
        >
          <NavIconChip name="Palette" className="size-6 rounded-[7px]" iconClassName="size-3.5" />
          {t("profile.branding")}
        </Link>
      ) : null}
      {demoEntry ? (
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenCreate("demo");
          }}
          title={tOrgs("demoTitle")}
          data-testid="profile-open-demo"
          data-nav-row
          className="mx-1 mt-1 flex items-center gap-2 rounded-xl px-2 py-2 text-left text-[13px] font-medium text-[var(--app-indigo-deep)] transition-colors hover:bg-[var(--app-tint-indigo)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#5566f6]/15"
        >
          <span aria-hidden className="inline-flex size-6 items-center justify-center">
            <Sparkles className="size-3.5" />
          </span>
          {tOrgs("createDemo")}
        </button>
      ) : null}
    </BottomSheet>
  );
}
