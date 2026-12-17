/*
 * Role smoke data (local DB only): one organization with every role / preset combination the
 * cabinet knows, real journal documents for every active template, plus a ROOT user and a
 * point-scoped organization. Prints JSON with the accounts.
 *
 *   DOTENV_CONFIG_PATH=/dev/null DATABASE_URL=... npx tsx .agent/tasks/role-smoke-audit-2026-12-17/raw/seed-roles.ts
 */
import "../../../../scripts/e2e/env";

import bcrypt from "bcryptjs";

import { db } from "@/lib/db";
import { ensureDocumentsFor } from "@/lib/journal-auto-create";
import { defaultJournalAutomationJson } from "@/lib/journal-automation";
import { LEGAL_VERSION } from "@/lib/legal-consent";

const PASSWORD = "role-pass-2026";
const ORG_ID = "org-roles";
const NET_ORG_ID = "org-roles-net";

async function main() {
  // Fresh start.
  for (const id of [ORG_ID, NET_ORG_ID]) {
    // Entries made during verification block user deletion (filledBy FK).
    await db.journalEntry.deleteMany({ where: { organizationId: id } });
    await db.user.deleteMany({ where: { organizationId: id } });
    await db.organization.deleteMany({ where: { id } });
  }
  await db.user.deleteMany({ where: { email: { endsWith: "@roles.test" } } });

  const passwordHash = await bcrypt.hash(PASSWORD, 10);

  const org = await db.organization.create({
    data: {
      id: ORG_ID,
      name: "Кафе «Роли»",
      type: "restaurant",
      subscriptionPlan: "free",
      journalAutomationJson: defaultJournalAutomationJson(),
      disabledJournalCodes: [],
    },
  });

  const templates = await db.journalTemplate.findMany({ where: { isActive: true }, select: { id: true, code: true } });
  const tplId = new Map(templates.map((t) => [t.code, t.id]));

  const position = async (id: string, name: string, categoryKey: string, journalsAuto: boolean | null, codes: string[]) => {
    await db.jobPosition.create({ data: { id, organizationId: org.id, name, categoryKey, journalsAuto } });
    for (const code of codes) {
      const templateId = tplId.get(code);
      if (!templateId) throw new Error(`no template ${code}`);
      await db.jobPositionJournalAccess.create({ data: { organizationId: org.id, jobPositionId: id, templateId } });
    }
  };
  await position("pos-manager", "Управляющий", "management", null, []);
  await position("pos-chef", "Шеф-повар", "management", null, []);
  await position("pos-cook", "Повар", "staff", false, ["hygiene", "med_books", "fryer_oil"]);
  await position("pos-waiter", "Официант", "staff", null, []);
  await position("pos-barista", "Бариста", "staff", true, ["hygiene"]);

  type U = {
    key: string;
    name: string;
    role: string;
    jobPositionId?: string | null;
    extra?: Record<string, unknown>;
    org?: string;
  };
  const users: U[] = [
    { key: "owner", name: "Олег Владелец", role: "manager", jobPositionId: "pos-manager" },
    { key: "manager", name: "Мария Управляющая", role: "manager", jobPositionId: "pos-manager" },
    { key: "legacy_owner", name: "Лев Старый-Владелец", role: "owner", jobPositionId: "pos-manager" },
    { key: "head_chef", name: "Шамиль Шеф", role: "head_chef", jobPositionId: "pos-chef" },
    { key: "technologist", name: "Тамара Технолог", role: "technologist", jobPositionId: "pos-chef" },
    { key: "cook_list", name: "Иван Повар", role: "cook", jobPositionId: "pos-cook" },
    { key: "cook_auto", name: "Борис Бариста", role: "cook", jobPositionId: "pos-barista" },
    { key: "cook_nopos", name: "Никита Без-должности", role: "cook", jobPositionId: null },
    {
      key: "cook_personal",
      name: "Пётр Личный-список",
      role: "cook",
      jobPositionId: "pos-cook",
      extra: { journalAccessMigrated: true },
    },
    { key: "waiter", name: "Анна Официант", role: "waiter", jobPositionId: "pos-waiter" },
    { key: "settings_cook", name: "Сергей Настройки", role: "cook", jobPositionId: "pos-cook", extra: { canManageSettings: true } },
    { key: "observer", name: "Ольга Наблюдатель", role: "cook", jobPositionId: null, extra: { permissionPreset: "observer", qrAccess: false } },
    {
      key: "observer_journals",
      name: "Остап Наблюдатель-журналы",
      role: "cook",
      jobPositionId: null,
      extra: { permissionPreset: "observer", qrAccess: false, observerSections: ["journals"] },
    },
    { key: "observer_manager", name: "Олеся Наблюдатель-управляющая", role: "manager", jobPositionId: "pos-manager", extra: { permissionPreset: "observer", qrAccess: false } },
    { key: "control_group", name: "Кира Контроль", role: "cook", jobPositionId: null, extra: { permissionPreset: "control_group" } },
    { key: "control_manager", name: "Карл Контроль-управляющий", role: "manager", jobPositionId: "pos-manager", extra: { permissionPreset: "control_group" } },
    { key: "cashier", name: "Катя Кассир", role: "cook", jobPositionId: "pos-waiter", extra: { permissionPreset: "cashier" } },
    { key: "cook_admin_preset", name: "Артём Повар-с-админ-набором", role: "cook", jobPositionId: "pos-cook", extra: { permissionPreset: "admin" } },
    { key: "head_chef_admin_preset", name: "Харитон Шеф-админ", role: "head_chef", jobPositionId: "pos-chef", extra: { permissionPreset: "admin" } },
    { key: "manager_cook_preset", name: "Мирон Управляющий-набор-сотрудник", role: "manager", jobPositionId: "pos-manager", extra: { permissionPreset: "cook" } },
    { key: "archived", name: "Аркадий Архив", role: "cook", jobPositionId: "pos-cook", extra: { archivedAt: new Date() } },
    { key: "inactive", name: "Инна Неактивная", role: "cook", jobPositionId: "pos-cook", extra: { isActive: false } },
  ];

  const accounts: Record<string, { id: string; email: string; role: string; org: string }> = {};
  for (const u of users) {
    const email = `${u.key.replace(/_/g, "-")}@roles.test`;
    const created = await db.user.create({
      data: {
        id: `u-${u.key}`,
        email,
        name: u.name,
        role: u.role,
        passwordHash,
        organizationId: u.org ?? org.id,
        jobPositionId: u.jobPositionId ?? null,
        isActive: true,
        emailVerifiedAt: new Date(),
        legalVersion: LEGAL_VERSION,
        ...(u.extra ?? {}),
      },
    });
    accounts[u.key] = { id: created.id, email, role: u.role, org: created.organizationId };
  }

  // Owner account + membership (as registration does).
  const account = await db.account.create({ data: { ownerUserId: "u-owner", subscriptionPlan: "free" } });
  await db.organization.update({ where: { id: org.id }, data: { accountId: account.id } });
  await db.organizationMember.create({ data: { userId: "u-owner", organizationId: org.id, role: "owner" } });

  // Personal list: cleaning read+write, hygiene read only, fryer_oil read+write+finalize.
  await db.userJournalAccess.createMany({
    data: [
      { userId: "u-cook_personal", templateCode: "cleaning", canRead: true, canWrite: true, canFinalize: false },
      { userId: "u-cook_personal", templateCode: "hygiene", canRead: true, canWrite: false, canFinalize: false },
      { userId: "u-cook_personal", templateCode: "fryer_oil", canRead: true, canWrite: true, canFinalize: true },
    ],
  });

  // Head chef with a narrow hierarchy: sees only «Повар».
  await db.managerScope.create({
    data: { organizationId: org.id, managerId: "u-head_chef", viewMode: "job_positions", viewJobPositionIds: ["pos-cook"], viewUserIds: [], assignableJournalCodes: [] },
  });

  // Documents for every active template.
  const reports = await ensureDocumentsFor(db as never, { organizationId: org.id, templateCodes: templates.map((t) => t.code) });
  const docs: Record<string, string> = {};
  for (const r of reports) if (r.documentId) docs[r.code] = r.documentId;

  // ── Point-scoped organization: office + two points, a point manager and a point cook ──
  const net = await db.organization.create({
    data: {
      id: NET_ORG_ID,
      name: "Сеть «Роли»",
      type: "restaurant",
      subscriptionPlan: "free",
      perLocationJournals: true,
      journalAutomationJson: defaultJournalAutomationJson(),
      disabledJournalCodes: [],
    },
  });
  const office = await db.building.create({ data: { organizationId: net.id, name: "Офис", kind: "office" } });
  const pointA = await db.building.create({ data: { organizationId: net.id, name: "Точка А", kind: "point" } });
  const pointB = await db.building.create({ data: { organizationId: net.id, name: "Точка Б", kind: "point" } });
  const netUsers: U[] = [
    { key: "net_owner", name: "Нина Сеть-владелец", role: "manager", org: net.id, extra: { buildingIds: [office.id] } },
    { key: "net_point_manager", name: "Пётр Руководитель-точки", role: "manager", org: net.id, extra: { buildingIds: [pointA.id] } },
    { key: "net_point_cook", name: "Павел Повар-точки-Б", role: "cook", org: net.id, extra: { buildingIds: [pointB.id] } },
  ];
  for (const u of netUsers) {
    const email = `${u.key.replace(/_/g, "-")}@roles.test`;
    const created = await db.user.create({
      data: {
        id: `u-${u.key}`,
        email,
        name: u.name,
        role: u.role,
        passwordHash,
        organizationId: net.id,
        isActive: true,
        emailVerifiedAt: new Date(),
        legalVersion: LEGAL_VERSION,
        ...(u.extra ?? {}),
      },
    });
    accounts[u.key] = { id: created.id, email, role: u.role, org: net.id };
  }
  const netAccount = await db.account.create({ data: { ownerUserId: "u-net_owner", subscriptionPlan: "free" } });
  await db.organization.update({ where: { id: net.id }, data: { accountId: netAccount.id } });
  await db.organizationMember.create({ data: { userId: "u-net_owner", organizationId: net.id, role: "owner" } });
  const netReports = await ensureDocumentsFor(db as never, {
    organizationId: net.id,
    templateCodes: ["hygiene", "cleaning"],
    buildingIds: [pointA.id, pointB.id],
  });
  const netDocs = netReports.filter((r) => r.documentId).map((r) => ({ code: r.code, id: r.documentId }));

  // ROOT in the platform org.
  const platform = await db.organization.upsert({
    where: { id: "platform" },
    update: {},
    create: { id: "platform", name: "Платформа", type: "platform" },
  });
  const root = await db.user.upsert({
    where: { email: "root@roles.test" },
    update: { isRoot: true, passwordHash, isActive: true, legalVersion: LEGAL_VERSION },
    create: {
      id: "u-root",
      email: "root@roles.test",
      name: "Рут Платформа",
      role: "owner",
      passwordHash,
      organizationId: platform.id,
      isRoot: true,
      isActive: true,
      emailVerifiedAt: new Date(),
      legalVersion: LEGAL_VERSION,
    },
  });
  accounts.root = { id: root.id, email: root.email, role: "owner", org: platform.id };

  console.log(
    JSON.stringify({
      password: PASSWORD,
      orgId: org.id,
      netOrgId: net.id,
      buildings: { office: office.id, pointA: pointA.id, pointB: pointB.id },
      accounts,
      docs,
      netDocs,
      templateCount: templates.length,
      createdDocs: Object.keys(docs).length,
      skipped: reports.filter((r) => !r.documentId).map((r) => `${r.code}:${r.reason ?? "?"}`),
    })
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect().catch(() => undefined);
  });
