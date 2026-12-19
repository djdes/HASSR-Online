import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { getServerSession } from "@/lib/server-session";
import { getActiveOrgId, isImpersonating } from "@/lib/auth-helpers";
import { loadBillingView } from "@/lib/billing-view.server";
import { isMobileAppRequest } from "@/lib/mobile-app-payments";
import { effectivePlatformSections } from "@/lib/platform-access";
import { resolveMiniRole } from "@/lib/mini-role";
import { isPointScoped } from "@/lib/point-scope";
import { canAdministerOrganization, canAdministerOrganizationDirectly } from "@/lib/role-access";

import { MiniMeClient } from "./me-client";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";

export const dynamic = "force-dynamic";

/**
 * Тонкая server-обёртка над клиентским экраном профиля.
 *
 * Нужна ради `TELEGRAM_BOT_USERNAME` — серверной переменной (не
 * NEXT_PUBLIC), которую просит форма обратной связи, и ради должности с
 * телефоном: в сессии их нет, а человеку важно видеть, какие данные о нём
 * записаны — с них идёт связка с задачами (П-8).
 */
export default async function MiniMePage() {
  const session = await getServerSession(authOptions).catch(() => null);
  const profile = session?.user?.id
    ? await db.user
        .findUnique({
          where: { id: session.user.id },
          select: {
            phone: true,
            positionTitle: true,
            telegramChatId: true,
            // «Панель платформы»: разделы владельца и «Переводы» переводчика.
            platformSections: true,
            canEditTranslations: true,
            // Должность почти всегда задана справочником, а не строкой:
            // раньше читали только `positionTitle`, и у всех, кого
            // завели правильно, в профиле стояло «не указана».
            jobPosition: { select: { name: true } },
          },
        })
        .catch(() => null)
    : null;

  // Анонс бесплатного периода: в мини-приложении — здесь, в профиле.
  const billing = session?.user
    ? await loadBillingView({
        organizationId: getActiveOrgId(session),
        user: session.user,
        impersonating: isImpersonating(session),
        partnerAccess: Boolean(session.user.partnerAccess),
        inMobileApp: await isMobileAppRequest(),
      }).catch(() => null)
    : null;
  const billingAnnouncement = billing?.announcement ?? null;
  // Сотруднику без прав на тариф — тонкая плашка, пока руководитель решает.
  const billingStaffNotice = billing?.staffNotice === true;
  const role = session?.user ? resolveMiniRole(session.user) : null;
  // Настройки организации и тариф — «Администратор» (этап 3, AC16): те же
  // правила, что у шапки сайта (`orgAdmin`, `canManagePlan` в layout).
  const orgAdmin = session?.user ? canAdministerOrganization(session.user) : false;
  const canManagePlan = session?.user
    ? canAdministerOrganizationDirectly(session.user) && !isPointScoped(session.user)
    : false;

  return (
    <DomainMessagesBoundary namespaces={["notificationSettings", "miniProfile", "passkeySettings", "masterCabinetUi", "feedbackDialog", "accountDeletion"]}>
    <MiniMeClient
      billingAnnouncement={billingAnnouncement}
      billingStaffNotice={billingStaffNotice}
      telegramBotUsername={process.env.TELEGRAM_BOT_USERNAME ?? ""}
      positionTitle={
        profile?.jobPosition?.name?.trim() ||
        profile?.positionTitle?.trim() ||
        null
      }
      phone={profile?.phone ?? null}
      telegramLinked={Boolean(profile?.telegramChatId)}
      roleGroup={role?.group ?? "staff"}
      platformPanel={session?.user?.isRoot === true || (profile ? effectivePlatformSections(profile).length > 0 : false)}
      orgAdmin={orgAdmin}
      canManagePlan={canManagePlan}
    />
    </DomainMessagesBoundary>
  );
}
