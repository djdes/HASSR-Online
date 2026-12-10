/**
 * One-shot: «ООО «Демо»» (вход demo@wesetup.ru) — на тариф «ВИП» на год
 * (владелец, 2026-12-10: «Установи на этот demo аккаунт тариф вип
 * максимальный на год»). Организацию создал `seed-demo-org-2026-12.ts`
 * с «ВИП» до 2036 года без периода оплаты; здесь — «ВИП», период «год»,
 * оплачен до 10.12.2027 23:59:59 МСК. Данные — `presentationPlanData()` в
 * `src/lib/presentation-org.ts`.
 *
 * Меняем только аккаунт, которым владеет demo@wesetup.ru, и его «домашнюю»
 * организацию. Нет такого пользователя — ничего не меняем.
 *
 * Однократно: PlatformSetting `once:demo-org-vip-year:v1` (новая база
 * получает его сразу из шага создания — там тариф уже годовой).
 *
 * Запуск: npx tsx prisma/seed-demo-org-vip-year-2026-12.ts [--dry-run]
 * На деплое — см. scripts/deploy/run.sh.
 */
import "dotenv/config";

import { db } from "../src/lib/db";
import {
  PRESENTATION_ORG_EMAIL,
  PRESENTATION_ORG_VIP_YEAR_ONCE_KEY,
  presentationPlanData,
} from "../src/lib/presentation-org";

const DRY_RUN = process.argv.includes("--dry-run");

async function main() {
  const tag = DRY_RUN ? "[demo-org-vip:dry-run]" : "[demo-org-vip]";
  if (await db.platformSetting.findUnique({ where: { key: PRESENTATION_ORG_VIP_YEAR_ONCE_KEY } })) {
    console.log(`${tag} already done`);
    return;
  }
  const markDone = async () => {
    if (!DRY_RUN) {
      await db.platformSetting.create({ data: { key: PRESENTATION_ORG_VIP_YEAR_ONCE_KEY, value: new Date().toISOString() } });
    }
  };

  const user = await db.user.findFirst({
    where: { email: { equals: PRESENTATION_ORG_EMAIL, mode: "insensitive" } },
    select: { id: true, organizationId: true },
  });
  const account = user
    ? await db.account.findUnique({
        where: { ownerUserId: user.id },
        select: { id: true, subscriptionPlan: true, subscriptionEnd: true, planCycle: true, planPoints: true },
      })
    : null;
  if (!user || !account) {
    console.log(`${tag} ${PRESENTATION_ORG_EMAIL} ${user ? "owns no account" : "not found"} — nothing to change`);
    await markDone();
    return;
  }

  const plan = presentationPlanData();
  console.log(
    `${tag} account=${account.id} ${account.subscriptionPlan}/${account.planCycle ?? "-"}/${account.planPoints}pt ` +
      `until ${account.subscriptionEnd?.toISOString() ?? "-"} → ${plan.account.subscriptionPlan}/${plan.account.planCycle} ` +
      `until ${plan.account.subscriptionEnd.toISOString()}; org=${user.organizationId}`,
  );
  if (DRY_RUN) return;

  await db.$transaction(async (tx) => {
    await tx.account.update({ where: { id: account.id }, data: plan.account });
    await tx.organization.update({ where: { id: user.organizationId }, data: plan.organization });
    await tx.platformSetting.create({ data: { key: PRESENTATION_ORG_VIP_YEAR_ONCE_KEY, value: new Date().toISOString() } });
  });
  console.log(`${tag} done`);
}

main()
  .catch((error) => {
    console.error("[demo-org-vip] failed", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect().catch(() => undefined);
    process.exit(process.exitCode ?? 0);
  });
