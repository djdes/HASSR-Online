import "dotenv/config";
import { db } from "@/lib/db";
async function main() {
  const owner = await db.user.findUnique({ where: { email: "owner@stand.local" }, select: { organizationId: true } });
  if (!owner) return console.log("nothing");
  const orgId = owner.organizationId;
  await db.user.deleteMany({ where: { organizationId: orgId } });
  await db.jobPosition.deleteMany({ where: { organizationId: orgId } });
  await db.auditLog.deleteMany({ where: { organizationId: orgId } });
  await db.organizationMember.deleteMany({ where: { organizationId: orgId } });
  await db.building.deleteMany({ where: { organizationId: orgId } });
  await db.organization.delete({ where: { id: orgId } });
  await db.account.deleteMany({ where: { organizations: { none: {} } } });
  console.log("reset", orgId);
}
main().catch((e) => { console.error(String(e).slice(0, 2000)); process.exitCode = 1; }).finally(() => db.$disconnect());
