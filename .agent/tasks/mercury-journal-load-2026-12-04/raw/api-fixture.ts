/*
 * Отказы API загрузчика ВСД по правам и тарифу (spec mercury-journal-load-2026-12-04, AC5):
 * организация на пробном (Меркурий есть) — официант без доступа к журналу, сотрудник «только читать»,
 * контроль-группа и повар с правом записи (положительный контроль); организация на «Стандарте»
 * (Меркурия в тарифе нет) — руководитель; организация по точкам — повар точки А и журнал точки Б
 * (маршруты сами проверяют точку документа) и руководитель на все точки. Только локальная база
 * (scripts/e2e/env.ts).
 * Печатает JSON для api-refusals.cjs.
 *
 *   npx tsx .agent/tasks/mercury-journal-load-2026-12-04/raw/api-fixture.ts
 */
import "../../../../scripts/e2e/env";

import bcrypt from "bcryptjs";

import { hasPlanFeature } from "@/lib/billing.server";
import { db } from "@/lib/db";
import { DEFAULT_OFF_JOURNAL_CODES } from "@/lib/health-check-default-off";
import { defaultJournalAutomationJson } from "@/lib/journal-automation";
import { LEGAL_VERSION } from "@/lib/legal-consent";
import { isOrganizationLocked } from "@/lib/org-trial.server";

const ORG_PREFIX = "Смоук Меркурий-API";
const PASSWORD = "smoke-pass-2026";
const RAW = "incoming_raw_materials_control";
const DAY = 86_400_000;

async function main() {
  for (const org of await db.organization.findMany({ where: { name: { startsWith: ORG_PREFIX } }, select: { id: true } })) {
    await db.user.deleteMany({ where: { organizationId: org.id } });
    await db.organization.delete({ where: { id: org.id } });
  }
  const stamp = Date.now().toString(36);
  const passwordHash = await bcrypt.hash(PASSWORD, 10);
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));

  async function makeOrg(label: string, billing: Record<string, unknown>) {
    const org = await db.organization.create({
      data: {
        name: `${ORG_PREFIX} ${label} ${stamp}`,
        type: "restaurant",
        journalAutomationJson: defaultJournalAutomationJson(),
        disabledJournalCodes: [...DEFAULT_OFF_JOURNAL_CODES].filter((code) => code !== RAW),
        ...billing,
      },
    });
    const template = await db.journalTemplate.findFirstOrThrow({ where: { code: RAW }, select: { id: true } });
    const doc = await db.journalDocument.create({
      data: { organizationId: org.id, templateId: template.id, title: "Входной контроль сырья", dateFrom: monthStart, dateTo: monthEnd, status: "active", config: {} },
    });
    const integration = await db.mercuryIntegration.create({
      data: { organizationId: org.id, issuerGuid: `issuer-${label}-${stamp}`, initiatorLogin: "smoke", enabled: true },
    });
    const enterprise = await db.mercuryEnterprise.create({
      data: { integrationId: integration.id, organizationId: org.id, enterpriseGuid: `ent-${label}-${stamp}`, name: "Кухня" },
    });
    const vsd = await db.mercuryVetDocument.create({
      data: {
        integrationId: integration.id,
        organizationId: org.id,
        enterpriseId: enterprise.id,
        uuid: `mjl-api-${label}-${stamp}`,
        number: `77${stamp.slice(-4)}`,
        remoteStatus: "CONFIRMED",
        localStatus: "new",
        deliveryDate: now,
        processingDueAt: new Date(now.getTime() + DAY),
        productName: "Говядина охлаждённая",
        manufacturerName: "ООО «Агрокомплекс»",
        consignorName: "ООО «Мясной двор»",
        volume: 5,
        unit: "kg",
        batchNumber: "П-1",
        accompanyingDocs: "ТТН № 1",
        raw: {},
        lastSyncedAt: now,
      },
    });
    return { org, doc, vsd };
  }

  async function makeUser(organizationId: string, key: string, role: string, extra: Record<string, unknown> = {}) {
    return db.user.create({
      data: {
        email: `mjl-api-${key}-${stamp}@example.test`,
        name: key,
        passwordHash,
        role,
        organizationId,
        journalAccessMigrated: true,
        emailVerifiedAt: new Date(),
        legalVersion: LEGAL_VERSION,
        seenNoticesJson: { [`fill-guide:${RAW}`]: true },
        ...extra,
      },
    });
  }

  // Пробный период: Меркурий есть.
  const trial = await makeOrg("trial", {});
  const waiter = await makeUser(trial.org.id, "waiter", "waiter");
  const reader = await makeUser(trial.org.id, "reader", "cook");
  const control = await makeUser(trial.org.id, "control", "manager", { permissionPreset: "control_group" });
  const cook = await makeUser(trial.org.id, "cook", "cook");
  await db.userJournalAccess.createMany({
    data: [
      { userId: reader.id, templateCode: RAW, canRead: true, canWrite: false },
      { userId: cook.id, templateCode: RAW, canRead: true, canWrite: true },
    ],
  });

  // «Стандарт», оплачен, пробный кончился: организация работает, но Меркурия в тарифе нет.
  const standard = await makeOrg("standard", {
    subscriptionPlan: "standard",
    subscriptionEnd: new Date(now.getTime() + 30 * DAY),
    trialEndsAt: new Date(now.getTime() - DAY),
    createdAt: new Date(now.getTime() - 40 * DAY),
  });
  const standardManager = await makeUser(standard.org.id, "standard", "manager");

  // По точкам: журнал и ВСД точки Б; у повара точки А свой журнал (положительный контроль).
  const points = await makeOrg("points", { perLocationJournals: true });
  const pointA = await db.building.create({ data: { organizationId: points.org.id, name: "Точка А", sortOrder: 0 } });
  const pointB = await db.building.create({ data: { organizationId: points.org.id, name: "Точка Б", sortOrder: 1 } });
  await db.journalDocument.update({ where: { id: points.doc.id }, data: { buildingId: pointB.id } });
  await db.mercuryVetDocument.update({ where: { id: points.vsd.id }, data: { buildingId: pointB.id } });
  const rawTemplate = await db.journalTemplate.findFirstOrThrow({ where: { code: RAW }, select: { id: true } });
  const docA = await db.journalDocument.create({
    data: {
      organizationId: points.org.id,
      templateId: rawTemplate.id,
      buildingId: pointA.id,
      title: "Входной контроль сырья, точка А",
      dateFrom: monthStart,
      dateTo: monthEnd,
      status: "active",
      config: {},
    },
  });
  const pointCook = await makeUser(points.org.id, "point-a", "cook", { buildingIds: [pointA.id] });
  await db.userJournalAccess.create({ data: { userId: pointCook.id, templateCode: RAW, canRead: true, canWrite: true } });
  const pointsManager = await makeUser(points.org.id, "points-manager", "manager");

  const plan = {
    trialHasMercury: await hasPlanFeature(trial.org.id, "mercury"),
    standardHasMercury: await hasPlanFeature(standard.org.id, "mercury"),
    standardLocked: await isOrganizationLocked(standard.org.id),
  };
  if (!plan.trialHasMercury || plan.standardHasMercury || plan.standardLocked) {
    throw new Error(`фикстура тарифа не та: ${JSON.stringify(plan)}`);
  }

  console.log(
    JSON.stringify({
      password: PASSWORD,
      plan,
      trial: { docId: trial.doc.id, vsdId: trial.vsd.id },
      standard: { docId: standard.doc.id, vsdId: standard.vsd.id },
      points: { docA: docA.id, docB: points.doc.id, vsdB: points.vsd.id },
      users: {
        waiter: waiter.email,
        reader: reader.email,
        control: control.email,
        cook: cook.email,
        standard: standardManager.email,
        pointA: pointCook.email,
        pointsManager: pointsManager.email,
      },
    }),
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
