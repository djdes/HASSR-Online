import { db } from "@/lib/db";
import { seedDemoOrganizationData } from "@/lib/demo-organization";
import { defaultJournalAutomationJson } from "@/lib/journal-automation";
import {
  computeAutoJournalCodes,
  computeDisabledJournalCodes,
  getOnboardingPreset,
} from "@/lib/onboarding-presets";
import { normalizeSphere, sphereToPreset } from "@/lib/org-profile";
import { forgetSessionVersions } from "@/lib/session-version";
import { defaultDisabledCodesFor } from "@/lib/sphere-journal-rules";

import { canResetOrganization } from "./presentation-reset";

/**
 * «Сбросить» кабинет показа (владелец, 2026-12-11): всё, что в нём сделали
 * на показе, исчезает, а вход, аккаунт, тариф и менеджер остаются. Как
 * переустановка общей демо: новая организация с тем же названием и тарифом,
 * владелец и аккаунт переходят в неё, прежняя удаляется целиком (каскад
 * сносит людей, документы, записи, помещения). Карточка лида, задачи и
 * платежи переезжают в новую. «Наполнить данными» — сразу заселяем демо-
 * данными за неделю, как общую демо. Сеансы владельца завершаются: в них
 * прежняя организация.
 */

export class ResetError extends Error {
  constructor(public readonly code: "notFound" | "notResettable" | "noOwner") {
    super(code);
  }
}

export type ResetResult = {
  organizationId: string;
  removed: { users: number; documents: number; entries: number };
  seeded: { staff: number; documents: number; entries: number } | null;
};

export async function resetPresentationOrganization(input: {
  organizationId: string;
  fill: boolean;
}): Promise<ResetResult> {
  const platformOrgId = process.env.PLATFORM_ORG_ID || "platform";
  const org = await db.organization.findUnique({
    where: { id: input.organizationId },
    select: {
      id: true,
      name: true,
      type: true,
      locale: true,
      timezone: true,
      isDemo: true,
      demoExpiresAt: true,
      accountId: true,
      accountManagerId: true,
      subscriptionPlan: true,
      subscriptionEnd: true,
      trialEndsAt: true,
      account: { select: { owner: { select: { id: true, email: true, organizationId: true, isActive: true } } } },
    },
  });
  if (!org) throw new ResetError("notFound");
  const owner = org.account?.owner ?? null;
  if (!canResetOrganization({ id: org.id, isDemo: org.isDemo, ownerEmail: owner?.email ?? null }, platformOrgId)) {
    throw new ResetError("notResettable");
  }
  if (!owner) throw new ResetError("noOwner");

  const [users, documents, docEntries, entries] = await Promise.all([
    db.user.count({ where: { organizationId: org.id, id: { not: owner.id } } }),
    db.journalDocument.count({ where: { organizationId: org.id } }),
    db.journalDocumentEntry.count({ where: { document: { organizationId: org.id } } }),
    db.journalEntry.count({ where: { organizationId: org.id } }),
  ]);

  const sphere = normalizeSphere(org.type);
  const preset = getOnboardingPreset(sphereToPreset(sphere));
  const fresh = await db.$transaction(
    async (tx) => {
      const created = await tx.organization.create({
        data: {
          name: org.name,
          type: org.type,
          locale: org.locale,
          timezone: org.timezone,
          accountId: org.accountId,
          accountManagerId: org.accountManagerId,
          subscriptionPlan: org.subscriptionPlan,
          subscriptionEnd: org.subscriptionEnd,
          trialEndsAt: org.trialEndsAt,
          isDemo: org.isDemo,
          demoExpiresAt: org.demoExpiresAt,
          journalAutomationJson: defaultJournalAutomationJson() as never,
          // С данными — весь набор пресета, как у общей демо: иначе половина
          // заполненных журналов спрятана за «выключено». Пустой — как после
          // регистрации.
          ...(input.fill
            ? {
                disabledJournalCodes: computeDisabledJournalCodes(preset) as never,
                autoJournalCodes: computeAutoJournalCodes(preset) as never,
              }
            : { disabledJournalCodes: defaultDisabledCodesFor(sphere) as never }),
        },
        select: { id: true },
      });
      await tx.organizationMember.upsert({
        where: { userId_organizationId: { userId: owner.id, organizationId: created.id } },
        create: { userId: owner.id, organizationId: created.id, role: "owner" },
        update: { role: "owner" },
      });
      if (owner.organizationId === org.id) {
        await tx.user.update({
          where: { id: owner.id },
          data: { organizationId: created.id, sessionVersion: { increment: 1 } },
        });
      }
      await tx.user.updateMany({
        where: { lastActiveOrganizationId: org.id },
        data: { lastActiveOrganizationId: null },
      });
      // Что ведёт продажа, переезжает: карточка лида, задачи, платежи.
      const moved = { organizationId: created.id };
      const from = { organizationId: org.id };
      await tx.crmContact.updateMany({ where: from, data: moved });
      await tx.crmTask.updateMany({ where: from, data: moved });
      await tx.paymentOrder.updateMany({ where: from, data: moved });
      await tx.closingDocument.updateMany({ where: from, data: moved });
      // Записи людей прежней организации (у JournalEntry связь с автором
      // без каскада) удаляем явно до самой организации.
      await tx.journalEntry.deleteMany({ where: from });
      await tx.organization.delete({ where: { id: org.id } });
      return created;
    },
    { timeout: 180_000, maxWait: 20_000 },
  );
  forgetSessionVersions([owner.id]);

  let seeded: ResetResult["seeded"] = null;
  if (input.fill) {
    const seed = await seedDemoOrganizationData({ organizationId: fresh.id, sphere: org.type });
    seeded = { staff: seed.staffCreated, documents: seed.documentsCreated, entries: seed.entriesCreated };
  }
  return {
    organizationId: fresh.id,
    removed: { users, documents, entries: docEntries + entries },
    seeded,
  };
}
