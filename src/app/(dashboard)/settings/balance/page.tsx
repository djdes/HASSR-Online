import { MoreText } from "@/components/ui/more-text";
import { Coins } from "lucide-react";

import { requireAuth, getActiveOrgId, isImpersonating } from "@/lib/auth-helpers";
import { accountBalancesForPage } from "@/lib/balance/account-transfer.server";
import { loadBalanceOverview } from "@/lib/balance/overview";
import { loadTopupBlockConfig } from "@/lib/balance/topup";
import { BalanceClient } from "@/components/balance/balance-client";
import { isMobileAppRequest } from "@/lib/mobile-app-payments";
import { isPointScoped } from "@/lib/point-scope";
import { canAdministerOrganizationDirectly } from "@/lib/role-access";
import { getTranslations } from "next-intl/server";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";

export const dynamic = "force-dynamic";

/**
 * Настройки → «Баланс и бонусы».
 *
 * Доступ у любого сотрудника организации: отзыв пишет и повар, и ему
 * важно видеть, сколько за это начислят. Баланс и историю списаний
 * внутри показываем только «Администратору» — это решает
 * `loadBalanceOverview`, а не страница.
 *
 * «Пополнить баланс» и «Баланс по аккаунту» — только «Администратору» без
 * партнёра (этап 3, те же правила, что у маршрутов оплаты), который видит
 * баланс, не ROOT в режиме «войти как» (чужие деньги) и не в приложении
 * WeSetup. Шеф видит только отзыв и «как заработать».
 */
export default async function BalanceSettingsPage() {
  const t = await getTranslations("settingsManagement.balance");
  const session = await requireAuth();
  const organizationId = getActiveOrgId(session);
  const overview = await loadBalanceOverview(organizationId, session.user);
  // Приложение WeSetup: только баланс и история, без оплаты и без
  // заработка баллов на скидку к оплате (правила магазинов).
  const inApp = await isMobileAppRequest();
  const canTopUp =
    !inApp &&
    overview.canSeeBalance &&
    canAdministerOrganizationDirectly(session.user) &&
    !isImpersonating(session);
  const topup = canTopUp
    ? await loadTopupBlockConfig(organizationId).catch((error) => {
        console.error("[balance] topup block load failed", error);
        return null;
      })
    : null;
  // «Баланс по аккаунту» (Р10.1): владельцу аккаунта с двумя организациями и
  // больше, не в «войти как» и не руководителю точки; в приложении — нет.
  const account =
    !inApp &&
    overview.canSeeBalance &&
    canAdministerOrganizationDirectly(session.user) &&
    !isImpersonating(session) &&
    !isPointScoped(session.user)
      ? await accountBalancesForPage(session.user.id, organizationId)
      : null;

  return (
    <DomainMessagesBoundary namespaces={["settingsManagement"]}>
    <div className="space-y-5">
      <div className="flex items-start gap-4">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[#eef1ff] text-[#3848c7]">
          <Coins className="size-5" />
        </span>
        <div>
          <h1 className="text-[clamp(1.75rem,2vw+1rem,2rem)] leading-tight font-semibold tracking-[-0.02em] text-[#0b1024]">
            {t("title")}
          </h1>
          <p className="mt-1.5 max-w-[680px] text-[14px] leading-relaxed text-[#6f7282]">
            {inApp
              ? t("inAppDescription")
              : <MoreText text={t("description")} />}
          </p>
        </div>
      </div>

      <BalanceClient initial={overview} variant="site" inApp={inApp} topup={topup} account={account} />
    </div>
    </DomainMessagesBoundary>
  );
}
