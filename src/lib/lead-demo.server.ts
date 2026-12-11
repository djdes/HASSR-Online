import { documentBuildingTargets } from "@/lib/building-targets";
import type { CrmActor } from "@/lib/crm/actions.server";
import { db } from "@/lib/db";
import { SHARED_DEMO_ORG_ID } from "@/lib/demo-organization.shared";
import { ensureDocumentsFor } from "@/lib/journal-auto-create";
import { sendLoginAccess, type LoginAccessOutcome } from "@/lib/login-access.server";
import { generateInstantPassword } from "@/lib/instant-account.server";
import { rootAccountPlanRow } from "@/lib/root-account";
import { createRootAccount, RootAccountError } from "@/lib/root-account.server";

import { isSeededStaffEmail } from "./activation";
import { canConvertDemo, leadDemoExpiresAt, type ConvertDemoInput, type LeadDemoInput } from "./lead-demo";

/**
 * Личный демо-кабинет лида и его перевод в рабочий (владелец, 2026-12-11).
 * Чистая часть и схемы — `lead-demo.ts`.
 */

export class LeadDemoError extends Error {
  constructor(public readonly code: "contactNotFound" | "notYours" | "hasCabinet" | "emailTaken" | "failed") {
    super(code);
  }
}

export type LeadDemoResult = {
  organizationId: string;
  userId: string;
  expiresAt: Date;
  entries: number;
  failed: string[];
  access: LoginAccessOutcome | null;
};

export async function createLeadDemo(contactId: string, input: LeadDemoInput, actor: CrmActor, now: Date = new Date()): Promise<LeadDemoResult> {
  const contact = await db.crmContact.findUnique({ where: { id: contactId }, select: { id: true, ownerId: true, organizationId: true } });
  if (!contact) throw new LeadDemoError("contactNotFound");
  // Менеджер («свои») — только для своего лида; свободного сначала берёт себе.
  if (actor.own && contact.ownerId !== actor.id) throw new LeadDemoError("notYours");
  // Ссылка на удалённую организацию (истёкшая демо, удалена вручную) кабинетом не считается.
  if (contact.organizationId && (await db.organization.findUnique({ where: { id: contact.organizationId }, select: { id: true } }))) {
    throw new LeadDemoError("hasCabinet");
  }

  let created;
  try {
    created = await createRootAccount(
      {
        organizationName: input.organizationName,
        email: input.email,
        ownerName: input.ownerName,
        phone: null,
        // Пароль не выдаём: клиент входит по ссылке из письма и задаёт свой.
        password: generateInstantPassword(),
        mustChangePassword: true,
        inn: null,
        spheres: [input.sphere],
        presets: { journals: true, positions: true, premises: true, autoDocuments: true, sampleStaff: false, demoHistory: true },
        excludedPositions: [],
        plan: { tier: "trial", cycle: "month", points: 1, paidUntil: null },
      },
      now,
    );
  } catch (error) {
    if (error instanceof RootAccountError && error.code === "emailTaken") throw new LeadDemoError("emailTaken");
    throw error;
  }

  const expiresAt = leadDemoExpiresAt(now, input.days);
  await db.$transaction([
    db.organization.update({
      where: { id: created.organizationId },
      data: { isDemo: true, demoExpiresAt: expiresAt, accountManagerId: contact.ownerId ?? actor.id },
    }),
    db.crmContact.update({
      where: { id: contact.id },
      data: { organizationId: created.organizationId, userId: created.userId, lastActivityAt: now },
    }),
  ]);

  let access: LoginAccessOutcome | null = null;
  if (input.sendAccess) {
    const sent = await sendLoginAccess({ organizationId: created.organizationId, userId: created.userId, channels: ["email"] }).catch((error) => {
      console.error("[lead-demo] login access failed", error instanceof Error ? error.message : "unknown");
      return null;
    });
    access = sent?.email ?? "failed";
  }

  return {
    organizationId: created.organizationId,
    userId: created.userId,
    expiresAt,
    entries: created.counts.entries,
    failed: created.failed,
    access,
  };
}

export class ConvertDemoError extends Error {
  constructor(public readonly code: "notFound" | "notDemo") {
    super(code);
  }
}

export type ConvertDemoResult = {
  documents: number;
  entries: number;
  staffDeleted: number;
  staffArchived: number;
  documentsCreated: number;
};

/**
 * «Перевести в рабочий»: организация перестаёт быть демо (очистка её больше
 * не тронет), получает тариф; по галкам — без демо-записей (документы
 * удаляются и заводятся заново пустыми на текущий период) и без людей из
 * заселения (с записями, которые остались, — в архив). Должности, помещения,
 * оборудование и настройки остаются.
 */
export async function convertDemoOrganization(organizationId: string, input: ConvertDemoInput, now: Date = new Date()): Promise<ConvertDemoResult> {
  const platformOrgId = process.env.PLATFORM_ORG_ID || "platform";
  const org = await db.organization.findUnique({ where: { id: organizationId }, select: { id: true, isDemo: true, accountId: true } });
  if (!org) throw new ConvertDemoError("notFound");
  if (!canConvertDemo(org, SHARED_DEMO_ORG_ID, platformOrgId)) throw new ConvertDemoError("notDemo");
  const accountId = org.accountId as string;

  const plan = rootAccountPlanRow(input.plan);
  await db.$transaction([
    db.organization.update({
      where: { id: organizationId },
      data: { isDemo: false, demoExpiresAt: null, subscriptionPlan: plan.subscriptionPlan, subscriptionEnd: plan.subscriptionEnd },
    }),
    db.account.update({
      where: { id: accountId },
      data: {
        subscriptionPlan: plan.subscriptionPlan,
        subscriptionEnd: plan.subscriptionEnd,
        ...(plan.planCycle ? { planCycle: plan.planCycle, planPoints: plan.planPoints } : {}),
      },
    }),
  ]);

  const result: ConvertDemoResult = { documents: 0, entries: 0, staffDeleted: 0, staffArchived: 0, documentsCreated: 0 };
  if (input.deleteRecords) {
    const current = await db.journalDocument.findMany({
      where: { organizationId, status: "active", dateTo: { gte: now } },
      select: { template: { select: { code: true } } },
    });
    const codes = Array.from(new Set(current.map((document) => document.template.code)));
    const [documentEntries, entries] = await db.$transaction(
      [
        db.journalDocumentEntry.deleteMany({ where: { document: { organizationId } } }),
        db.journalEntry.deleteMany({ where: { organizationId } }),
      ],
    );
    const documents = await db.journalDocument.deleteMany({ where: { organizationId } });
    result.entries = documentEntries.count + entries.count;
    result.documents = documents.count;
    if (codes.length > 0) {
      const before = await db.journalDocument.count({ where: { organizationId } });
      await ensureDocumentsFor(db, { organizationId, templateCodes: codes, now, buildingIds: await documentBuildingTargets(organizationId) });
      result.documentsCreated = (await db.journalDocument.count({ where: { organizationId } })) - before;
    }
  }

  if (input.deleteSampleStaff) {
    const people = await db.user.findMany({ where: { organizationId, isRoot: false }, select: { id: true, email: true } });
    for (const person of people.filter((row) => isSeededStaffEmail(row.email))) {
      try {
        await db.user.delete({ where: { id: person.id } });
        result.staffDeleted += 1;
      } catch {
        // Остались записи с этим человеком (записи не удаляли) — в архив.
        await db.user.update({ where: { id: person.id }, data: { isActive: false, archivedAt: now } });
        result.staffArchived += 1;
      }
    }
  }
  return result;
}
