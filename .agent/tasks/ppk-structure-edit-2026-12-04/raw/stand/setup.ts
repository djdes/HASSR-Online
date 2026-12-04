/* Local stand data for the PPK structure edit check (never committed). */
import "/home/user/HASSR-Online/scripts/e2e/env";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { LEGAL_VERSION } from "@/lib/legal-consent";

const PREFIX = "Стенд ППК";
const PASSWORD = "stand-pass-2026";

async function main() {
  const old = await db.organization.findMany({ where: { name: { startsWith: PREFIX } }, select: { id: true } });
  for (const org of old) {
    await db.ppkRecord.deleteMany({ where: { organizationId: org.id } });
    await db.user.deleteMany({ where: { organizationId: org.id } });
    await db.organization.delete({ where: { id: org.id } }).catch((error) => console.error("cleanup", org.id, String(error).slice(0, 200)));
  }
  const stamp = Date.now().toString(36);
  const org = await db.organization.create({ data: { name: `${PREFIX} ${stamp}`, type: "restaurant", subscriptionPlan: "free" } });
  const manager = `stand-manager-${stamp}@example.test`;
  const cook = `stand-cook-${stamp}@example.test`;
  const hash = await bcrypt.hash(PASSWORD, 10);
  await db.user.create({
    data: { email: manager, name: "Анна Руководитель", passwordHash: hash, role: "manager", organizationId: org.id, journalAccessMigrated: true, emailVerifiedAt: new Date(), legalVersion: LEGAL_VERSION },
  });
  await db.user.create({
    data: { email: cook, name: "Иван Повар", passwordHash: hash, role: "cook", organizationId: org.id, journalAccessMigrated: true, emailVerifiedAt: new Date(), legalVersion: LEGAL_VERSION },
  });
  console.log(JSON.stringify({ orgId: org.id, manager, cook, password: PASSWORD }));
}

main()
  .then(() => db.$disconnect())
  .catch(async (error) => {
    console.error(error);
    await db.$disconnect();
    process.exit(1);
  });
