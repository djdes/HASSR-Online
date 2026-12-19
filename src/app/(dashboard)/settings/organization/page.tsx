import { forbidden, notFound } from "next/navigation";
import { requireAuth, getActiveOrgId, isImpersonating } from "@/lib/auth-helpers";
import { canAdministerOrganization, canAdministerOrganizationDirectly } from "@/lib/role-access";
import { db } from "@/lib/db";
import { OrganizationInfoForm } from "@/components/settings/organization-info-form";
import { PartnerConversionCard } from "@/components/settings/partner-conversion-card";
import { PublicBadgeCard } from "@/components/settings/public-badge-card";
import { DeleteOrganizationCard } from "@/components/settings/delete-organization-card";
import { describeBadge } from "@/lib/badge/describe";
import { prepareBadgeCode } from "@/lib/badge/prepare";
import { getBadgeStatusForOrganization } from "@/lib/badge/status";
import { getBadgePoints } from "@/lib/badge/today-data";
import { loadConversionPreview } from "@/lib/partners/org-conversion";
import { readLegalProfile } from "@/lib/org-legal-profile";
import { PageGuide } from "@/components/ui/page-guide";
import { PageHeader } from "@/components/ui/page-header";
import { getTranslations } from "next-intl/server";
import { DomainMessagesBoundary } from "@/components/i18n/domain-messages-boundary";
import { EmailVerifyCard } from "@/components/settings/email-verify-card";
import { isEmailVerified } from "@/lib/email-verification";
import { QuickStartCard } from "@/components/dashboard/quick-start-card";
import { OrgHealthWidget } from "@/components/dashboard/org-health-widget";
import { runOrgHealthCheck } from "@/lib/org-health-check";
import { ConsultantCard } from "@/components/dashboard/consultant-card";
import { getVisibleOrgBranding } from "@/lib/partners/branding";
import { isPointScoped } from "@/lib/point-scope";
import { InspectionSpecialModeCard } from "@/components/inspection/inspection-special-mode-card";
import { toConsultantContact } from "@/lib/partners/consultant-contact";

export const dynamic = "force-dynamic";

export default async function OrganizationInfoPage() {
  const t = await getTranslations("settingsManagement.organizationProfile");
  const session = await requireAuth();
  if (!canAdministerOrganization(session.user)) forbidden();
  const organizationId = getActiveOrgId(session);

  const org = await db.organization.findUnique({
    where: { id: organizationId },
    select: {
      name: true,
      type: true,
      ownershipKind: true,
      locationsCount: true,
      inn: true,
      address: true,
      legalProfileJson: true,
      legalProfileUpdatedAt: true,
      shiftEndHour: true,
      lockPastDayEdits: true,
      requireAdminForJournalEdit: true,
      subscriptionPlan: true,
      subscriptionEnd: true,
      createdAt: true,
      badgeEnabled: true,
      badgeCode: true,
      badgeTodayEnabled: true,
      perLocationJournals: true,
      deletionRequestedAt: true,
    },
  });
  if (!org) notFound();
  // Бейдж: код заводится заранее (ничего не публикует — страница открывается
  // только у включённого), процент считается и для живого примера.
  const [badgeCode, badgeStatus, badgePoints, conversion, me, healthCheck, branding] = await Promise.all([
    prepareBadgeCode(organizationId, org.badgeCode),
    getBadgeStatusForOrganization(organizationId).catch(() => null),
    getBadgePoints({ id: organizationId, perLocationJournals: org.perLocationJournals }).catch(() => []),
    // «Перевести в партнёрский кабинет» — только владельцу с партнёрским
    // кабинетом; null — блок не показывается.
    loadConversionPreview({
      userId: session.user.id,
      organizationId,
      inForeignMode: Boolean(session.user.partnerAccess) || isImpersonating(session),
    }).catch((error) => {
      console.error(`[partners] conversion preview failed org=${organizationId}`, error);
      return null;
    }),
    // Ниже — бывшие блоки главной (меню 2026-10-16): почта, быстрый
    // старт, самопроверка настройки и консультант — всё про компанию.
    db.user.findUnique({ where: { id: session.user.id }, select: { email: true, emailVerifiedAt: true } }),
    runOrgHealthCheck(organizationId),
    getVisibleOrgBranding(organizationId),
  ]);
  const consultant = toConsultantContact(branding);
  const badge = describeBadge(
    { badgeEnabled: org.badgeEnabled, badgeCode, badgeTodayEnabled: org.badgeTodayEnabled, type: org.type },
    badgeStatus?.percent ?? null,
    badgePoints,
  );

  return (
    <DomainMessagesBoundary namespaces={["settingsManagement", "inspectionDay"]}>
    <div className="space-y-5">
      <PageHeader
        title={t("page.title")}
        description={t("page.description")}
      />

      {me && !isEmailVerified(me) ? <EmailVerifyCard email={me.email} /> : null}
      <QuickStartCard organizationId={organizationId} />
      {healthCheck.scorePercent < 100 ? (
        <OrgHealthWidget
          checks={healthCheck.checks}
          scorePercent={healthCheck.scorePercent}
          warnCount={healthCheck.warnCount}
          okCount={healthCheck.okCount}
          totalCount={healthCheck.totalCount}
        />
      ) : null}
      {consultant ? <ConsultantCard consultant={consultant} /> : null}

      {conversion ? (
        <PartnerConversionCard
          view={{
            organizationId: conversion.organizationId,
            organizationName: conversion.organizationName,
            partnerBrandName: conversion.partnerBrandName,
            blockers: conversion.plan.ok ? [] : conversion.plan.blockers,
            consequences: conversion.plan.ok ? conversion.plan.consequences : null,
          }}
        />
      ) : null}

      <PageGuide
        title={t("guide.title")}
        storageKey="settings-organization-v1"
        bullets={[
          { title: t("guide.nameTitle"), body: t("guide.nameBody") },
          { title: t("guide.addressTitle"), body: t("guide.addressBody") },
          { title: t("guide.sphereTitle"), body: t("guide.sphereBody") },
        ]}
        // Вопрос про логотип и цвет — на «Логотипе и цветах».
        qa={[{ q: t("guide.innQuestion"), a: t("guide.innAnswer") }]}
      />

      <OrganizationInfoForm
        initial={{
          name: org.name,
          type: org.type,
          ownershipKind: org.ownershipKind,
          inn: org.inn,
          address: org.address,
          shiftEndHour: org.shiftEndHour,
          lockPastDayEdits: org.lockPastDayEdits,
          requireAdminForJournalEdit: org.requireAdminForJournalEdit,
        }}
        legal={{
          profile: readLegalProfile(org.legalProfileJson),
          updatedAt: org.legalProfileUpdatedAt?.toISOString() ?? null,
        }}
        meta={{
          locationsCount: org.locationsCount,
          subscriptionPlan: org.subscriptionPlan,
          subscriptionEnd: org.subscriptionEnd?.toISOString() ?? null,
          createdAt: org.createdAt.toISOString(),
        }}
      />

      {/* Спецрежим (владелец, 2026-11-25): включить и настроить можно и здесь,
          не только в «Пришла проверка». Он на всю компанию — руководителю
          точки только просмотр, как в API. */}
      <InspectionSpecialModeCard canManage={!isPointScoped(session.user)} />

      <PublicBadgeCard initial={badge} organizationName={org.name} />

      {/* Запросить удаление может только администратор компании напрямую
          (не партнёр и не ROOT через «Войти как») — как в API удаления. */}
      {canAdministerOrganizationDirectly(session.user) && !session.user.isRoot ? (
        <DeleteOrganizationCard organizationName={org.name} deletionRequestedAt={org.deletionRequestedAt?.toISOString() ?? null} />
      ) : null}
    </div>
    </DomainMessagesBoundary>
  );
}
