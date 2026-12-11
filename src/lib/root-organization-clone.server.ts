import bcrypt from "bcryptjs";

import { documentBuildingTargets } from "@/lib/building-targets";
import { attachAccountForNewOrganization, copyPositions } from "@/lib/create-organization";
import { db } from "@/lib/db";
import { defaultJournalAutomationJson } from "@/lib/journal-automation";
import { ensureDocumentsFor } from "@/lib/journal-auto-create";
import type { AreaSpec, EquipmentSpec, OrgTemplate } from "@/lib/onboarding-templates";
import { applyOrgTemplate } from "@/lib/org-template-apply.server";
import { normalizePhone } from "@/lib/phone";
import { countOrganization, rootEmailTaken, type RootAccountCounts } from "@/lib/root-account.server";

/**
 * «Клонировать» организацию (владелец, 2026-12-11): вторая точка сети или
 * новый клиент того же формата за минуту. Копируется настройка, не жизнь:
 * набор журналов, автосоздание и автоматика, должности с доступом к
 * журналам; по галкам — помещения с оборудованием и документы текущего
 * периода. Люди и записи журналов не копируются никогда.
 */

export type CloneOwner =
  | { kind: "same" }
  | { kind: "new"; email: string; ownerName: string; phone: string | null; password: string; mustChangePassword: boolean };

export type CloneInput = {
  sourceOrganizationId: string;
  name: string;
  owner: CloneOwner;
  premises: boolean;
  documents: boolean;
};

export class CloneError extends Error {
  constructor(public readonly code: "notFound" | "noAccount" | "emailTaken" | "phone") {
    super(code);
  }
}

export type CloneResult = {
  organizationId: string;
  userId: string;
  accountId: string;
  counts: RootAccountCounts;
  failed: string[];
};

/** Помещения и оборудование источника — в виде шаблона заведения для `applyOrgTemplate`. */
export async function premisesTemplateOf(organizationId: string): Promise<OrgTemplate> {
  const [areas, rooms] = await Promise.all([
    db.area.findMany({
      where: { organizationId },
      orderBy: { name: "asc" },
      select: { name: true, equipment: { select: { name: true, type: true, tempMin: true, tempMax: true } } },
    }),
    db.room.findMany({ where: { building: { organizationId } }, select: { name: true, kind: true } }),
  ]);
  const kindByName = new Map(rooms.map((room) => [room.name.trim().toLowerCase(), room.kind]));
  const seen = new Set<string>();
  const areaSpecs: AreaSpec[] = [];
  const equipment: EquipmentSpec[] = [];
  for (const area of areas) {
    const key = area.name.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    areaSpecs.push({ name: area.name, kind: kindByName.get(key) ?? "other" });
    for (const item of area.equipment) {
      equipment.push({
        name: item.name,
        type: item.type,
        ...(item.tempMin !== null ? { tempMin: item.tempMin } : {}),
        ...(item.tempMax !== null ? { tempMax: item.tempMax } : {}),
        areaName: area.name,
      });
    }
  }
  return {
    kind: "restaurant",
    label: "clone",
    description: "",
    emoji: "",
    staffSize: "",
    positions: [],
    areas: areaSpecs,
    equipment,
    enabledJournals: null,
  } as OrgTemplate;
}

export async function cloneOrganization(input: CloneInput, now: Date = new Date()): Promise<CloneResult> {
  const source = await db.organization.findUnique({
    where: { id: input.sourceOrganizationId },
    select: {
      id: true,
      type: true,
      locale: true,
      accountId: true,
      disabledJournalCodes: true,
      autoJournalCodes: true,
      journalAutomationJson: true,
      account: { select: { id: true, ownerUserId: true, subscriptionPlan: true, subscriptionEnd: true } },
    },
  });
  if (!source) throw new CloneError("notFound");

  const settings = {
    name: input.name,
    type: source.type,
    locale: source.locale,
    disabledJournalCodes: (source.disabledJournalCodes ?? []) as never,
    autoJournalCodes: (source.autoJournalCodes ?? []) as never,
    journalAutomationJson: (source.journalAutomationJson ?? defaultJournalAutomationJson()) as never,
  };

  let created: { organizationId: string; userId: string; accountId: string };
  if (input.owner.kind === "same") {
    const account = source.account;
    if (!account) throw new CloneError("noAccount");
    created = await db.$transaction(async (tx) => {
      const organization = await tx.organization.create({
        data: { ...settings, accountId: account.id, subscriptionPlan: account.subscriptionPlan, subscriptionEnd: account.subscriptionEnd },
        select: { id: true },
      });
      await tx.organizationMember.upsert({
        where: { userId_organizationId: { userId: account.ownerUserId, organizationId: organization.id } },
        create: { userId: account.ownerUserId, organizationId: organization.id, role: "owner" },
        update: { role: "owner" },
      });
      return { organizationId: organization.id, userId: account.ownerUserId, accountId: account.id };
    });
  } else {
    const owner = input.owner;
    const phone = owner.phone ? normalizePhone(owner.phone) : null;
    if (owner.phone && !phone) throw new CloneError("phone");
    if (await rootEmailTaken(owner.email)) throw new CloneError("emailTaken");
    const passwordHash = await bcrypt.hash(owner.password, 12);
    created = await db.$transaction(async (tx) => {
      const organization = await tx.organization.create({ data: { ...settings, subscriptionPlan: "free" }, select: { id: true } });
      const user = await tx.user.create({
        data: {
          email: owner.email,
          name: owner.ownerName,
          phone,
          passwordHash,
          mustChangePassword: owner.mustChangePassword,
          role: "manager",
          organizationId: organization.id,
          locale: source.locale || "ru",
          journalAccessMigrated: true,
          emailVerifiedAt: now,
        },
        select: { id: true },
      });
      const { accountId } = await attachAccountForNewOrganization(tx, { ownerUserId: user.id, organizationId: organization.id });
      return { organizationId: organization.id, userId: user.id, accountId };
    });
  }

  const organizationId = created.organizationId;
  const failed: string[] = [];
  const step = async (name: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (error) {
      console.error(`[root-clone] ${name} failed for ${organizationId}`, error);
      failed.push(name);
    }
  };

  await step("positions", () => copyPositions(source.id, organizationId));
  if (input.premises) {
    await step("premises", async () => {
      const template = await premisesTemplateOf(source.id);
      if (template.areas.length === 0) return;
      await applyOrgTemplate(organizationId, template, { positions: false, premises: true, disabledJournalCodes: null, source: "root-clone" });
    });
  }
  if (input.documents) {
    await step("documents", async () => {
      const current = await db.journalDocument.findMany({
        where: { organizationId: source.id, status: "active", dateTo: { gte: now } },
        select: { template: { select: { code: true } } },
      });
      const codes = Array.from(new Set(current.map((document) => document.template.code)));
      if (codes.length === 0) return;
      await ensureDocumentsFor(db, { organizationId, templateCodes: codes, now, buildingIds: await documentBuildingTargets(organizationId) });
    });
  }

  return { ...created, counts: await countOrganization(organizationId, created.userId, 0), failed };
}
