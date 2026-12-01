import "dotenv/config";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { attachAccountForNewOrganization } from "@/lib/create-organization";
// Org without objects (single location, as after /register): owner only.
async function main() {
  const email = "solo@stand.local";
  if (await db.user.findUnique({ where: { email } })) return console.log("exists");
  const passwordHash = await bcrypt.hash("Stand-12345", 10);
  await db.$transaction(async (tx) => {
    const organization = await tx.organization.create({ data: { name: "Столовая «Соло»", type: "restaurant", locale: "ru" } });
    const owner = await tx.user.create({
      data: { email, name: "Мария Соло", passwordHash, role: "manager", organizationId: organization.id, locale: "ru", journalAccessMigrated: true, emailVerifiedAt: new Date(), legalVersion: "2026-09-30" },
    });
    await attachAccountForNewOrganization(tx, { ownerUserId: owner.id, organizationId: organization.id, subscriptionPlan: "premium", subscriptionEnd: new Date(Date.now() + 365 * 864e5) });
    const cook = await tx.jobPosition.create({ data: { organizationId: organization.id, name: "Повар", categoryKey: "staff", sortOrder: 0 } });
    await tx.user.create({ data: { email: "solo-cook@stand.local", name: "Кузнецов Олег", passwordHash: "", role: "cook", jobPositionId: cook.id, organizationId: organization.id, journalAccessMigrated: true } });
    console.log("solo org", organization.id);
  });
}
main().catch((e) => { console.error(String(e).slice(0, 2000)); process.exitCode = 1; }).finally(() => db.$disconnect());
