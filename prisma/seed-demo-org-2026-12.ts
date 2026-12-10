/**
 * One-shot: пустая организация «ООО «Демо»» для показов, вход
 * demo@wesetup.ru (владелец, 2026-12-10: «Создать тестовую организацию пустую
 * … там мы будем входить и показывать, как всё с нуля заполнять»; адрес
 * test@wesetup.ru на проде оказался занят — «сделай вариант с демо, ООО Демо»).
 * Данные — `src/lib/presentation-org.ts`.
 *
 * Создаём так же, как регистрация: организация, руководитель, аккаунт с
 * членством «владелец». Тариф «ВИП» на год (`presentationPlanData`). Писем, Telegram и
 * оповещений платформы нет — организация служебная.
 *
 * Однократно: PlatformSetting `once:demo-org:v1`. Если адрес уже занят, ничего
 * не создаём и тоже ставим отметку — чужой аккаунт шаг не трогает.
 *
 * Запуск: npx tsx prisma/seed-demo-org-2026-12.ts [--dry-run]
 * На деплое — см. scripts/deploy/run.sh.
 */
import "dotenv/config";

import { attachAccountForNewOrganization } from "../src/lib/create-organization";
import { db } from "../src/lib/db";
import { defaultJournalAutomationJson } from "../src/lib/journal-automation";
import {
  PRESENTATION_ORG_EMAIL,
  PRESENTATION_ORG_ONCE_KEY,
  PRESENTATION_ORG_PLAN,
  PRESENTATION_ORG_PLAN_END,
  PRESENTATION_ORG_VIP_YEAR_ONCE_KEY,
  presentationOrganizationData,
  presentationPlanData,
  presentationUserData,
} from "../src/lib/presentation-org";

export const PRESENTATION_ORG_NAME = "ООО «Демо»";
const DRY_RUN = process.argv.includes("--dry-run");

async function main() {
  const tag = DRY_RUN ? "[demo-org:dry-run]" : "[demo-org]";
  if (await db.platformSetting.findUnique({ where: { key: PRESENTATION_ORG_ONCE_KEY } })) {
    console.log(`${tag} already done`);
    return;
  }

  const existing = await db.user.findFirst({
    where: { email: { equals: PRESENTATION_ORG_EMAIL, mode: "insensitive" } },
    select: { id: true, organizationId: true },
  });
  if (existing) {
    console.log(`${tag} ${PRESENTATION_ORG_EMAIL} already exists (org ${existing.organizationId}) — nothing to create`);
    if (!DRY_RUN) await db.platformSetting.create({ data: { key: PRESENTATION_ORG_ONCE_KEY, value: new Date().toISOString() } });
    return;
  }

  console.log(`${tag} create ${PRESENTATION_ORG_NAME}, owner ${PRESENTATION_ORG_EMAIL}, plan ${PRESENTATION_ORG_PLAN} until ${PRESENTATION_ORG_PLAN_END.toISOString()}`);
  if (DRY_RUN) return;

  const created = await db.$transaction(async (tx) => {
    const organization = await tx.organization.create({
      data: { ...presentationOrganizationData(PRESENTATION_ORG_NAME), journalAutomationJson: defaultJournalAutomationJson() },
      select: { id: true },
    });
    const user = await tx.user.create({ data: presentationUserData(organization.id, new Date()), select: { id: true } });
    const { accountId } = await attachAccountForNewOrganization(tx, {
      ownerUserId: user.id,
      organizationId: organization.id,
      subscriptionPlan: PRESENTATION_ORG_PLAN,
      subscriptionEnd: PRESENTATION_ORG_PLAN_END,
    });
    await tx.account.update({ where: { id: accountId }, data: presentationPlanData().account });
    // Тариф уже годовой — шаг перевода на «ВИП» на год здесь не нужен.
    await tx.platformSetting.createMany({
      data: [PRESENTATION_ORG_ONCE_KEY, PRESENTATION_ORG_VIP_YEAR_ONCE_KEY].map((key) => ({ key, value: new Date().toISOString() })),
      skipDuplicates: true,
    });
    return { organizationId: organization.id, userId: user.id, accountId };
  });
  console.log(`${tag} created org=${created.organizationId} user=${created.userId} account=${created.accountId}`);
}

main()
  .catch((error) => {
    console.error("[demo-org] failed", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect().catch(() => undefined);
    process.exit(process.exitCode ?? 0);
  });
