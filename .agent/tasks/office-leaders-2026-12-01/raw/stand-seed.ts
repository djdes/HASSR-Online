/**
 * Local stand for the "Офис → Руководство" investigation (scratchpad only).
 * Creates an organization exactly like /register does (owner = role manager,
 * no jobPosition, empty positionTitle), two objects and an opened office,
 * plus a few employees. Idempotent by email.
 */
import "dotenv/config";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { attachAccountForNewOrganization } from "@/lib/create-organization";
import { openOrganizationOffice } from "@/lib/organization-office.server";

const OWNER_EMAIL = "owner@stand.local";
const PASSWORD = "Stand-12345";

async function main() {
  const existing = await db.user.findUnique({ where: { email: OWNER_EMAIL }, select: { organizationId: true } });
  if (existing) {
    console.log("stand already exists, org:", existing.organizationId);
    return;
  }
  const passwordHash = await bcrypt.hash(PASSWORD, 10);
  const { organization, owner } = await db.$transaction(async (tx) => {
    const organization = await tx.organization.create({
      data: { name: "Кафе «Стенд»", type: "restaurant", locale: "ru", subscriptionPlan: "premium" },
    });
    const owner = await tx.user.create({
      data: {
        email: OWNER_EMAIL,
        name: "Олег Владелец",
        passwordHash,
        role: "manager",
        organizationId: organization.id,
        locale: "ru",
        journalAccessMigrated: true,
        emailVerifiedAt: new Date(),
      },
    });
    await attachAccountForNewOrganization(tx, {
      ownerUserId: owner.id,
      organizationId: organization.id,
      subscriptionPlan: "premium",
      subscriptionEnd: new Date(Date.now() + 365 * 24 * 3600 * 1000),
    });
    return { organization, owner };
  });
  const lenina = await db.building.create({
    data: { organizationId: organization.id, name: "Кафе на Ленина", address: "ул. Ленина, 1", sortOrder: 0 },
  });
  const mira = await db.building.create({
    data: { organizationId: organization.id, name: "Кафе на Мира", address: "пр. Мира, 5", sortOrder: 1 },
  });
  const opened = await openOrganizationOffice(organization.id, { source: "stand", actor: { id: owner.id, name: owner.name } });
  console.log("office opened:", JSON.stringify(opened));

  const cook = await db.jobPosition.create({
    data: { organizationId: organization.id, name: "Повар", categoryKey: "staff", sortOrder: 0 },
  });
  const chef = await db.jobPosition.create({
    data: { organizationId: organization.id, name: "Шеф-повар", categoryKey: "management", sortOrder: 0 },
  });
  const staff = [
    { name: "Иванов Иван", jobPositionId: cook.id, role: "cook", buildingIds: [lenina.id] },
    { name: "Петрова Анна", jobPositionId: cook.id, role: "cook", buildingIds: [mira.id] },
    { name: "Сидоров Павел", jobPositionId: chef.id, role: "head_chef", buildingIds: [lenina.id] },
  ];
  for (const [index, person] of staff.entries()) {
    await db.user.create({
      data: {
        email: `staff${index}@stand.local`,
        name: person.name,
        role: person.role,
        jobPositionId: person.jobPositionId,
        organizationId: organization.id,
        buildingIds: person.buildingIds,
        passwordHash: "",
        journalAccessMigrated: true,
        isActive: true,
      },
    });
  }
  console.log("stand created:", organization.id, "login:", OWNER_EMAIL);
}

main()
  .catch((error) => {
    console.error(String(error).slice(0, 3000));
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
