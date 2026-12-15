/*
 * Local-only data for the browser check of /settings/backup and /settings/api.
 * Run from the repo root: npx tsx /tmp/.../browser-setup.ts
 */
import "/home/user/HASSR-Online/scripts/e2e/env";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { LEGAL_VERSION } from "@/lib/legal-consent";
import { snapshotDocument, snapshotBeforeDelete } from "@/lib/journal-versions.server";

const PREFIX = "Проверка копий";
const PASSWORD = "check-pass-2026";

async function main() {
  const old = await db.organization.findMany({ where: { name: { startsWith: PREFIX } }, select: { id: true } });
  for (const org of old) {
    await db.user.deleteMany({ where: { organizationId: org.id } });
    await db.organization.delete({ where: { id: org.id } });
  }
  const stamp = Date.now().toString(36);
  const org = await db.organization.create({
    data: { name: `${PREFIX} ${stamp}`, type: "restaurant", subscriptionPlan: "free", timezone: "Europe/Moscow", subscriptionEnd: new Date(Date.now() + 30 * 86_400_000) },
  });
  const hash = await bcrypt.hash(PASSWORD, 10);
  const mk = (email: string, name: string, role: string) =>
    db.user.create({
      data: { email, name, passwordHash: hash, role, organizationId: org.id, journalAccessMigrated: false, emailVerifiedAt: new Date(), legalVersion: LEGAL_VERSION },
    });
  const manager = await mk(`check-mgr-${stamp}@example.test`, "Ольга Руководитель", "manager");
  const cook = await mk(`check-cook-${stamp}@example.test`, "Иван Повар", "cook");
  const cook2 = await mk(`check-cook2-${stamp}@example.test`, "Мария Повар", "cook");
  const point = await db.building.create({ data: { organizationId: org.id, name: "Кафе на Ленина" } });
  const template = await db.journalTemplate.findFirstOrThrow({ where: { code: "hygiene" }, select: { id: true } });
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
  const day = (n: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), n));
  const doc = await db.journalDocument.create({
    data: { organizationId: org.id, templateId: template.id, title: "Гигиена — декабрь", dateFrom: monthStart, dateTo: monthEnd, status: "active", buildingId: point.id, config: {} },
  });
  for (const user of [cook, cook2]) {
    for (const n of [1, 2, 3]) {
      await db.journalDocumentEntry.create({ data: { documentId: doc.id, employeeId: user.id, date: day(n), data: { status: "healthy" } } });
    }
  }
  await snapshotDocument({ documentId: doc.id, organizationId: org.id, reason: "manual", actor: { id: manager.id, name: manager.name } });
  // After the copy: one cell changed, one removed, one added.
  await db.journalDocumentEntry.updateMany({ where: { documentId: doc.id, employeeId: cook.id, date: day(2) }, data: { data: { status: "sick" } } });
  await db.journalDocumentEntry.deleteMany({ where: { documentId: doc.id, employeeId: cook2.id, date: day(3) } });
  await db.journalDocumentEntry.create({ data: { documentId: doc.id, employeeId: cook.id, date: day(4), data: { status: "healthy" } } });

  const gone = await db.journalDocument.create({
    data: { organizationId: org.id, templateId: template.id, title: "Гигиена — ноябрь (удалён)", dateFrom: monthStart, dateTo: monthEnd, status: "closed", buildingId: point.id, config: {} },
  });
  for (const n of [1, 2]) {
    await db.journalDocumentEntry.create({ data: { documentId: gone.id, employeeId: cook.id, date: day(n), data: { status: "healthy" } } });
  }
  await snapshotBeforeDelete({ organizationId: org.id, documentIds: [gone.id], actor: { id: manager.id, name: manager.name } });
  await db.journalDocument.delete({ where: { id: gone.id } });

  console.log(JSON.stringify({ orgId: org.id, manager: manager.email, cook: cook.email, password: PASSWORD, docId: doc.id, goneId: gone.id }));
  await db.$disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await db.$disconnect();
  process.exit(1);
});
