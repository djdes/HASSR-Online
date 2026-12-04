/*
 * Данные для проверки загрузчика ВСД в браузере (spec mercury-journal-load-2026-12-04, AC8/AC9):
 * организация на пробном (Меркурий есть), руководитель и повар с правом записи в оба журнала
 * приёмки, журнал сырья и журнал продукции, Меркурий подключён, пять ВСД в трёх накладных.
 * Только локальная база (scripts/e2e/env.ts). Печатает JSON для browser-check.cjs.
 *
 *   npx tsx .agent/tasks/mercury-journal-load-2026-12-04/raw/browser-fixture.ts
 */
import "../../../../scripts/e2e/env";

import bcrypt from "bcryptjs";

import { db } from "@/lib/db";
import { DEFAULT_OFF_JOURNAL_CODES } from "@/lib/health-check-default-off";
import { defaultJournalAutomationJson } from "@/lib/journal-automation";
import { LEGAL_VERSION } from "@/lib/legal-consent";

const ORG_PREFIX = "Смоук Меркурий-браузер";
const PASSWORD = "smoke-pass-2026";

async function main() {
  for (const org of await db.organization.findMany({ where: { name: { startsWith: ORG_PREFIX } }, select: { id: true } })) {
    await db.user.deleteMany({ where: { organizationId: org.id } });
    await db.organization.delete({ where: { id: org.id } });
  }
  const stamp = Date.now().toString(36);
  const org = await db.organization.create({
    data: {
      name: `${ORG_PREFIX} ${stamp}`,
      type: "restaurant",
      subscriptionPlan: "free",
      journalAutomationJson: defaultJournalAutomationJson(),
      disabledJournalCodes: [...DEFAULT_OFF_JOURNAL_CODES].filter(
        (code) => code !== "incoming_raw_materials_control" && code !== "incoming_control",
      ),
    },
  });
  const passwordHash = await bcrypt.hash(PASSWORD, 10);
  const user = (role: string, name: string) =>
    db.user.create({
      data: {
        email: `mjl-${role}-${stamp}@example.test`,
        name,
        passwordHash,
        role,
        organizationId: org.id,
        journalAccessMigrated: true,
        emailVerifiedAt: new Date(),
        legalVersion: LEGAL_VERSION,
        // «Инструкция» обоих журналов уже показана — она не перекрывает окна проверки.
        seenNoticesJson: { "fill-guide:incoming_raw_materials_control": true, "fill-guide:incoming_control": true },
      },
    });
  const manager = await user("manager", "Ольга Руководитель");
  const cook = await user("cook", "Иван Повар");
  await db.userJournalAccess.createMany({
    data: ["incoming_raw_materials_control", "incoming_control"].map((templateCode) => ({
      userId: cook.id,
      templateCode,
      canRead: true,
      canWrite: true,
    })),
  });

  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
  const doc = async (code: string, title: string) => {
    const template = await db.journalTemplate.findFirstOrThrow({ where: { code }, select: { id: true } });
    return db.journalDocument.create({
      data: { organizationId: org.id, templateId: template.id, title, dateFrom: monthStart, dateTo: monthEnd, status: "active", config: {} },
    });
  };
  const rawDoc = await doc("incoming_raw_materials_control", "Входной контроль сырья");
  const productDoc = await doc("incoming_control", "Приёмка продукции");

  const integration = await db.mercuryIntegration.create({
    data: { organizationId: org.id, issuerGuid: `issuer-${stamp}`, initiatorLogin: "smoke", enabled: true },
  });
  const enterprise = await db.mercuryEnterprise.create({
    data: { integrationId: integration.id, organizationId: org.id, enterpriseGuid: `ent-${stamp}`, name: "Кухня на Ленина" },
  });
  const day = 86_400_000;
  const today = now.toISOString().slice(0, 10);
  const yesterday = new Date(now.getTime() - day).toISOString().slice(0, 10);
  const items = [
    { product: "Говядина охлаждённая", maker: "ООО «Агрокомплекс»", consignor: "ООО «Мясной двор»", inn: "7701000001", docs: `ТТН № 701 от ${yesterday}`, date: yesterday, volume: 12.5, unit: "kg", batch: "П-0412", due: -2 },
    { product: "Свинина охлаждённая", maker: "ООО «Агрокомплекс»", consignor: "ООО «Мясной двор»", inn: "7701000001", docs: `ТТН № 701 от ${yesterday}`, date: yesterday, volume: 8, unit: "kg", batch: "П-0413", due: -2 },
    { product: "Молоко 3,2%", maker: "АО «Молочный край»", consignor: "АО «Молочный край»", inn: "7702000002", docs: `ТТН № 9823 от ${today}`, date: today, volume: 40, unit: "l", batch: "М-1204", due: 20 },
    { product: "Сметана 20%", maker: "АО «Молочный край»", consignor: "АО «Молочный край»", inn: "7702000002", docs: `ТТН № 9823 от ${today}`, date: today, volume: 6, unit: "kg", batch: "С-1204", due: 20 },
    { product: "Сыр российский", maker: "ООО «Сыроварня»", consignor: "ООО «Сыроварня»", inn: "7703000003", docs: `УПД № 55 от ${today}`, date: today, volume: 6, unit: "kg", batch: "СР-77", due: 20 },
  ];
  await db.mercuryVetDocument.createMany({
    data: items.map((item, index) => ({
      integrationId: integration.id,
      organizationId: org.id,
      enterpriseId: enterprise.id,
      uuid: `mjl-${stamp}-${index + 1}`,
      number: `${4100 + index}${stamp.slice(-3)}`,
      remoteStatus: "CONFIRMED",
      localStatus: "new",
      deliveryDate: new Date(`${item.date}T07:00:00.000Z`),
      issueDate: new Date(`${item.date}T05:00:00.000Z`),
      processingDueAt: new Date(now.getTime() + item.due * 3_600_000),
      productName: item.product,
      manufacturerName: item.maker,
      consignorName: item.consignor,
      consignorInn: item.inn,
      volume: item.volume,
      unit: item.unit,
      batchNumber: item.batch,
      productionDate: new Date(now.getTime() - 2 * day),
      expiryDate: new Date(now.getTime() + 7 * day),
      accompanyingDocs: item.docs,
      transportInfo: "Рефрижератор А123ВС77",
      raw: {},
      lastSyncedAt: now,
    })),
  });

  console.log(
    JSON.stringify({
      password: PASSWORD,
      managerEmail: manager.email,
      cookEmail: cook.email,
      organizationId: org.id,
      rawDocId: rawDoc.id,
      productDocId: productDoc.id,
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
