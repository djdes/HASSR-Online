import bcrypt from "bcryptjs";

import { documentBuildingTargets } from "@/lib/building-targets";
import { attachAccountForNewOrganization } from "@/lib/create-organization";
import { db } from "@/lib/db";
import { seedDemoOrganizationData } from "@/lib/demo-organization";
import { defaultJournalAutomationJson } from "@/lib/journal-automation";
import { ensureDocumentsFor } from "@/lib/journal-auto-create";
import { customizeTemplate, getOrgTemplate } from "@/lib/onboarding-templates";
import { applyOrgTemplate } from "@/lib/org-template-apply.server";
import { refreshOrganizationLegalProfile } from "@/lib/org-legal-profile";
import { normalizePhone } from "@/lib/phone";
import {
  autoJournalCodesForSpheres,
  disabledJournalCodesFor,
  effectiveRootAccountPresets,
  rootAccountPlanRow,
  selectedPositionsForSpheres,
  sampleStaffEmail,
  sampleStaffForSpheres,
  templateKindsForSpheres,
  type RootAccountInput,
} from "@/lib/root-account";
import type { OrgSphere } from "@/lib/org-profile";

/**
 * Запись аккаунта, созданного ROOT'ом (`root-account.ts` — что из галок
 * получается). Организация, руководитель, аккаунт тарифа и членство
 * «владелец» — одной транзакцией, как регистрация (/register): аккаунт
 * либо появляется целиком, либо не появляется. Преднастройки — после неё,
 * каждая отдельно: сбой одной (например, заполненных журналов) не отменяет
 * готовый вход, а возвращается в `failed` — ROOT видит, что не встало.
 *
 * Писем, Telegram и оповещений платформы нет: доступ ROOT передаёт сам.
 */

export class RootAccountError extends Error {
  constructor(public readonly code: "emailTaken" | "phone") {
    super(code);
  }
}

export type RootAccountCounts = {
  positions: number;
  journalAccess: number;
  areas: number;
  equipment: number;
  documents: number;
  staff: number;
  entries: number;
};

export type RootAccountResult = {
  organizationId: string;
  userId: string;
  accountId: string;
  enabledJournals: number;
  counts: RootAccountCounts;
  /** Преднастройки, которые не встали (аккаунт при этом создан). */
  failed: string[];
};

/** Набор журналов организации по сферам и галкам — для создания организации. */
export function rootJournalCodes(spheres: readonly OrgSphere[], rawPresets: RootAccountInput["presets"]) {
  const presets = effectiveRootAccountPresets(rawPresets);
  const disabledJournalCodes = disabledJournalCodesFor(spheres, presets.journals);
  const autoJournalCodes = presets.autoDocuments ? autoJournalCodesForSpheres(spheres, disabledJournalCodes) : [];
  return { presets, disabledJournalCodes, autoJournalCodes };
}

/** Почта уже занята кем-то на платформе (без учёта регистра). */
export async function rootEmailTaken(email: string): Promise<boolean> {
  const taken = await db.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    select: { id: true },
  });
  return Boolean(taken);
}

export async function createRootAccount(input: RootAccountInput, now: Date = new Date()): Promise<RootAccountResult> {
  const phone = input.phone ? normalizePhone(input.phone) : null;
  if (input.phone && !phone) throw new RootAccountError("phone");
  if (await rootEmailTaken(input.email)) throw new RootAccountError("emailTaken");

  const spheres = input.spheres;
  const { disabledJournalCodes, autoJournalCodes } = rootJournalCodes(spheres, input.presets);
  const plan = rootAccountPlanRow(input.plan);
  const passwordHash = await bcrypt.hash(input.password, 12);

  const created = await db.$transaction(async (tx) => {
    const organization = await tx.organization.create({
      data: {
        locale: "ru",
        name: input.organizationName,
        type: spheres[0],
        inn: input.inn,
        subscriptionPlan: plan.subscriptionPlan,
        subscriptionEnd: plan.subscriptionEnd,
        journalAutomationJson: defaultJournalAutomationJson() as never,
        disabledJournalCodes: disabledJournalCodes as never,
        autoJournalCodes: autoJournalCodes as never,
      },
      select: { id: true },
    });
    const user = await tx.user.create({
      data: {
        email: input.email,
        name: input.ownerName,
        phone,
        passwordHash,
        mustChangePassword: input.mustChangePassword,
        role: "manager",
        organizationId: organization.id,
        locale: "ru",
        journalAccessMigrated: true,
        emailVerifiedAt: now,
      },
      select: { id: true },
    });
    const { accountId } = await attachAccountForNewOrganization(tx, {
      ownerUserId: user.id,
      organizationId: organization.id,
      subscriptionPlan: plan.subscriptionPlan,
      subscriptionEnd: plan.subscriptionEnd,
    });
    if (plan.planCycle) {
      await tx.account.update({ where: { id: accountId }, data: { planCycle: plan.planCycle, planPoints: plan.planPoints } });
    }
    return { organizationId: organization.id, userId: user.id, accountId };
  });

  const setup = await applyRootOrganizationSetup(
    {
      organizationId: created.organizationId,
      ownerUserId: created.userId,
      spheres,
      presets: input.presets,
      excludedPositions: input.excludedPositions,
      inn: input.inn,
    },
    now,
  );

  return {
    ...created,
    enabledJournals: await countEnabledJournals(disabledJournalCodes),
    counts: await countOrganization(created.organizationId, created.userId, setup.entries),
    failed: setup.failed,
  };
}

export class RootOrganizationError extends Error {
  constructor(public readonly code: "ownerNotFound" | "noAccount") {
    super(code);
  }
}

/**
 * Ещё одна организация в аккаунте существующего владельца (массовое
 * создание «один владелец для всех», клонирование): тариф — как у аккаунта,
 * владелец — членом «owner». Преднастройки — те же, что у нового аккаунта.
 */
export async function createRootOrganizationForOwner(
  input: {
    ownerUserId: string;
    organizationName: string;
    inn: string | null;
    spheres: OrgSphere[];
    presets: RootAccountInput["presets"];
    excludedPositions: readonly string[];
  },
  now: Date = new Date(),
): Promise<RootAccountResult> {
  const owner = await db.user.findFirst({
    where: { id: input.ownerUserId, isRoot: false, archivedAt: null },
    select: { id: true, ownedAccount: { select: { id: true, subscriptionPlan: true, subscriptionEnd: true } } },
  });
  if (!owner) throw new RootOrganizationError("ownerNotFound");
  const account = owner.ownedAccount;
  if (!account) throw new RootOrganizationError("noAccount");

  const spheres = input.spheres;
  const { disabledJournalCodes, autoJournalCodes } = rootJournalCodes(spheres, input.presets);
  const organizationId = await db.$transaction(async (tx) => {
    const organization = await tx.organization.create({
      data: {
        locale: "ru",
        name: input.organizationName,
        type: spheres[0],
        inn: input.inn,
        accountId: account.id,
        subscriptionPlan: account.subscriptionPlan,
        subscriptionEnd: account.subscriptionEnd,
        journalAutomationJson: defaultJournalAutomationJson() as never,
        disabledJournalCodes: disabledJournalCodes as never,
        autoJournalCodes: autoJournalCodes as never,
      },
      select: { id: true },
    });
    await tx.organizationMember.upsert({
      where: { userId_organizationId: { userId: owner.id, organizationId: organization.id } },
      create: { userId: owner.id, organizationId: organization.id, role: "owner" },
      update: { role: "owner" },
    });
    return organization.id;
  });

  const setup = await applyRootOrganizationSetup(
    { organizationId, ownerUserId: owner.id, spheres, presets: input.presets, excludedPositions: input.excludedPositions, inn: input.inn },
    now,
  );
  return {
    organizationId,
    userId: owner.id,
    accountId: account.id,
    enabledJournals: await countEnabledJournals(disabledJournalCodes),
    counts: await countOrganization(organizationId, owner.id, setup.entries),
    failed: setup.failed,
  };
}

export type RootOrganizationSetup = {
  organizationId: string;
  /** Руководитель: от его имени демо-записи; в счёт сотрудников не идёт. */
  ownerUserId: string;
  spheres: readonly OrgSphere[];
  presets: RootAccountInput["presets"];
  excludedPositions: readonly string[];
  inn: string | null;
};

/**
 * Преднастройки свежей организации — каждая отдельно: сбой одной (например,
 * заполненных журналов) не отменяет готовый вход, а возвращается в `failed`.
 * Набор журналов и автосоздание уже записаны в организацию при создании
 * (`rootJournalCodes`).
 */
export async function applyRootOrganizationSetup(
  setup: RootOrganizationSetup,
  now: Date = new Date(),
): Promise<{ entries: number; failed: string[] }> {
  const { organizationId, spheres } = setup;
  const { presets, autoJournalCodes } = rootJournalCodes(spheres, setup.presets);
  let entries = 0;
  const failed: string[] = [];
  const step = async (name: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (error) {
      console.error(`[root-account] preset ${name} failed for ${organizationId}`, error);
      failed.push(name);
    }
  };

  // Заполненные журналы — первыми: заселение рассчитано на свежую организацию
  // (должности и люди без проверки на дубли) и само заводит объект и помещения.
  if (presets.demoHistory) {
    await step("demoHistory", async () => {
      const seeded = await seedDemoOrganizationData({ organizationId, sphere: spheres[0], createdById: setup.ownerUserId });
      entries = seeded.entriesCreated;
    });
  }

  const positionIdByName = new Map<string, string>();
  if (presets.positions) {
    await step("positions", async () => {
      const positions = selectedPositionsForSpheres(spheres, setup.excludedPositions);
      const templates = await db.journalTemplate.findMany({
        where: { code: { in: Array.from(new Set(positions.flatMap((position) => position.journalCodes))) } },
        select: { id: true, code: true },
      });
      const templateIdByCode = new Map(templates.map((template) => [template.code, template.id]));
      for (const [index, position] of positions.entries()) {
        const existing = await db.jobPosition.findUnique({
          where: { organizationId_categoryKey_name: { organizationId, categoryKey: position.category, name: position.name } },
          select: { id: true },
        });
        const row = existing ?? (await db.jobPosition.create({
          data: { organizationId, categoryKey: position.category, name: position.name, sortOrder: index },
          select: { id: true },
        }));
        positionIdByName.set(position.name, row.id);
        const templateIds = position.journalCodes
          .map((code) => templateIdByCode.get(code))
          .filter((id): id is string => Boolean(id));
        if (templateIds.length === 0) continue;
        await db.jobPositionJournalAccess.createMany({
          data: templateIds.map((templateId) => ({ organizationId, jobPositionId: row.id, templateId })),
          skipDuplicates: true,
        });
      }
    });
  }

  // Шаблоны заведения: объект, помещения, цеха, оборудование. Должности —
  // только из пресетов сфер (у них доступ к журналам): должности шаблонов
  // почти те же под другими именами («Посудомойщик» / «Мойщик посуды»),
  // вместе их выходило под сорок. Набор журналов — по сферам, шаблон его не трогает.
  if (presets.premises) {
    for (const kind of templateKindsForSpheres(spheres)) {
      const base = getOrgTemplate(kind);
      if (!base) continue;
      await step(`premises:${kind}`, async () => {
        await applyOrgTemplate(organizationId, customizeTemplate(base, null).template, {
          positions: false,
          premises: true,
          disabledJournalCodes: null,
          source: "root-account",
        });
      });
    }
  }

  if (presets.sampleStaff) {
    await step("sampleStaff", async () => {
      for (const person of sampleStaffForSpheres(spheres)) {
        const jobPositionId = positionIdByName.get(person.positionName) ?? null;
        await db.user.create({
          data: {
            organizationId,
            name: person.fullName,
            email: sampleStaffEmail(organizationId, person.phone),
            passwordHash: "",
            role: "cook",
            phone: person.phone,
            positionTitle: person.positionName,
            jobPositionId,
            locale: "ru",
            journalAccessMigrated: true,
          },
        });
      }
    });
  }

  // Документы текущего периода — сразу, дальше их заводит ночной cron
  // (`autoJournalCodes`). После людей и помещений: документ берёт их в состав.
  if (autoJournalCodes.length > 0) {
    await step("autoDocuments", async () => {
      await ensureDocumentsFor(db, {
        organizationId,
        templateCodes: autoJournalCodes,
        now,
        buildingIds: await documentBuildingTargets(organizationId),
      });
    });
  }

  // Реквизиты по ИНН из ЕГРЮЛ (DaData): не нашлось или нет ключа — шаг в `failed`,
  // ИНН в организации всё равно сохранён.
  if (setup.inn) {
    await step("requisites", async () => {
      const profile = await refreshOrganizationLegalProfile(organizationId, setup.inn as string);
      if (!profile) throw new Error("legal profile not found");
      if (profile.address) {
        await db.organization.updateMany({ where: { id: organizationId, address: null }, data: { address: profile.address } });
      }
    });
  }

  return { entries, failed };
}

/**
 * Что в итоге есть в организации — по базе, а не по сумме шагов (шаги
 * пересекаются: демо-заселение и документы журналов считают одно и то же).
 * Записи — только заполненные демо-заселением: пустые строки, которые
 * документ заводит себе сам, клиент записями не считает.
 */
export async function countOrganization(organizationId: string, ownerUserId: string, entries: number): Promise<RootAccountCounts> {
  const [positions, journalAccess, areas, equipment, documents, staff] = await Promise.all([
    db.jobPosition.count({ where: { organizationId } }),
    db.jobPositionJournalAccess.count({ where: { organizationId } }),
    db.area.count({ where: { organizationId } }),
    db.equipment.count({ where: { area: { organizationId } } }),
    db.journalDocument.count({ where: { organizationId } }),
    db.user.count({ where: { organizationId, id: { not: ownerUserId } } }),
  ]);
  return { positions, journalAccess, areas, equipment, documents, staff, entries };
}

export async function countEnabledJournals(disabled: readonly string[]): Promise<number> {
  const off = new Set(disabled);
  const templates = await db.journalTemplate.findMany({ where: { isActive: true }, select: { code: true } });
  return templates.filter((template) => !off.has(template.code)).length;
}
