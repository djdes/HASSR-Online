// Local verification data: one org, three positions, four people.
const { createRequire } = require("node:module");
const req = createRequire("/home/user/HASSR-Online/package.json");
const { PrismaClient } = req("@prisma/client");
const { PrismaPg } = req("@prisma/adapter-pg");
const pg = req("pg");
const bcrypt = req("bcryptjs");

async function main() {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const db = new PrismaClient({ adapter: new PrismaPg(pool) });
  const passwordHash = await bcrypt.hash("check-pass-1", 10);
  const org = await db.organization.upsert({
    where: { id: "org-check" },
    update: {},
    create: { id: "org-check", name: "Кафе «Проверка»", type: "restaurant" },
  });
  const pos = async (id, name, categoryKey, journalsAuto, codes) => {
    await db.jobPosition.upsert({
      where: { id },
      update: { journalsAuto },
      create: { id, organizationId: org.id, name, categoryKey, journalsAuto },
    });
    for (const code of codes) {
      const template = await db.journalTemplate.findUnique({ where: { code } });
      if (!template) continue;
      await db.jobPositionJournalAccess.upsert({
        where: { jobPositionId_templateId: { jobPositionId: id, templateId: template.id } },
        update: {},
        create: { organizationId: org.id, jobPositionId: id, templateId: template.id },
      });
    }
  };
  await pos("pos-manager", "Управляющий", "management", null, []);
  await pos("pos-cook", "Повар", "staff", false, ["hygiene", "med_books"]);
  await pos("pos-waiter", "Официант", "staff", null, []);
  const user = async (id, email, name, role, jobPositionId, extra = {}) =>
    db.user.upsert({
      where: { email },
      update: { ...extra },
      create: { id, email, name, role, passwordHash, organizationId: org.id, jobPositionId, isActive: true, ...extra },
    });
  await user("u-manager", "manager@check.local", "Ольга Управляющая", "manager", "pos-manager");
  await user("u-cook", "cook@check.local", "Иван Повар", "cook", "pos-cook");
  await user("u-waiter", "waiter@check.local", "Анна Официант", "waiter", "pos-waiter");
  await user("u-observer", "observer@check.local", "Пётр Наблюдатель", "cook", null, {
    permissionPreset: "observer",
    qrAccess: false,
    observerSections: ["journals", "monitoring"],
  });
  const doc = async (id, code, title) => {
    const template = await db.journalTemplate.findUnique({ where: { code } });
    if (!template) { console.log("no template", code); return; }
    await db.journalDocument.upsert({
      where: { id },
      update: {},
      create: { id, templateId: template.id, organizationId: org.id, title, dateFrom: new Date("2026-12-01"), dateTo: new Date("2026-12-31") },
    });
  };
  await doc("doc-hygiene", "hygiene", "Гигиенический журнал — декабрь");
  await doc("doc-fryer", "fryer_oil", "Журнал фритюрных жиров — декабрь");
  console.log("seeded", org.id);
  await db.$disconnect();
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
