/**
 * One-shot (владелец, 2026-12-17: «да, пересчитай старые записи ККТ и в
 * прод»). Отметка «В пределах нормы» в «Мониторинге ККТ» была галочкой по
 * умолчанию «Нет», и записи вроде «39,9 при пределе „Не менее 35“» лежат
 * в журнале как выход за предел. С #591 отметка считается по критическому
 * пределу и факту при сохранении; этот шаг пересчитывает уже сохранённые
 * записи тем же правилом (`planCcpWithinLimitFixes`). Записи, где предел
 * или факт не разобраны, не трогаются; меняется только `withinLimit`,
 * статус «Утверждено» и остальные поля — как были.
 *
 * Идёт после проверки новой сборки (`scripts/deploy/run.sh`): она уже
 * считает отметку сама, и пересчёт забирает всё, что сохранено до неё.
 * По каждой организации — запись в журнал действий
 * (`journals.ccp_within_limit_recalculated`) с id записей и прежними
 * значениями: её можно вернуть. Ключ `once:ccp-within-limit:v1` — второй
 * раз не запускается. Лог выкладки публичный — в лог только итоги.
 *
 * Запуск: npx tsx prisma/seed-ccp-within-limit-2026-12.ts [--dry-run]
 */
import "dotenv/config";

import type { Prisma } from "@prisma/client";

import { db } from "../src/lib/db";
import { CCP_MONITORING_TEMPLATE_CODE, planCcpWithinLimitFixes } from "../src/lib/ccp-monitoring-journal";

const DRY_RUN = process.argv.includes("--dry-run");
const TAG = DRY_RUN ? "[ccp-within-limit:dry-run]" : "[ccp-within-limit]";
const ONCE_KEY = "once:ccp-within-limit:v1";

async function main() {
  if (await db.platformSetting.findUnique({ where: { key: ONCE_KEY } })) {
    console.log(`${TAG} ${ONCE_KEY}: already done`);
    return;
  }
  const entries = await db.journalEntry.findMany({
    where: { template: { code: CCP_MONITORING_TEMPLATE_CODE } },
    select: { id: true, organizationId: true, data: true },
  });
  const fixes = planCcpWithinLimitFixes(entries);
  const byOrganization = new Map<string, typeof fixes>();
  for (const fix of fixes) {
    byOrganization.set(fix.organizationId, [...(byOrganization.get(fix.organizationId) ?? []), fix]);
  }
  const toYes = fixes.filter((fix) => fix.to).length;
  // Итог — одной строкой и последней: на выкладке лог обрезается `tail`.
  const summary =
    `${TAG} entries ${entries.length}; ${DRY_RUN ? "to fix" : "fixed"} ${fixes.length} ` +
    `(to yes ${toYes}, to no ${fixes.length - toYes}); organizations ${byOrganization.size}`;
  if (DRY_RUN) {
    console.log(summary);
    return;
  }
  const dataById = new Map(entries.map((entry) => [entry.id, entry.data as Record<string, unknown>]));
  await db.$transaction([
    ...fixes.map((fix) =>
      db.journalEntry.update({
        where: { id: fix.id },
        data: { data: { ...dataById.get(fix.id), withinLimit: fix.to } as Prisma.InputJsonValue },
      })
    ),
    ...[...byOrganization].map(([organizationId, list]) =>
      db.auditLog.create({
        data: {
          organizationId,
          userName: "WeSetup",
          action: "journals.ccp_within_limit_recalculated",
          entity: "journal_entry",
          // Всё для возврата: какие записи и что в них стояло.
          details: { entries: list.map(({ id, from, to }) => ({ id, from, to })) },
        },
      })
    ),
    db.platformSetting.create({
      data: {
        key: ONCE_KEY,
        value: JSON.stringify({ at: new Date().toISOString(), fixed: fixes.length, organizations: byOrganization.size }),
      },
    }),
  ]);
  console.log(summary);
}

main()
  .catch((error) => {
    console.error(`${TAG} failed:`, error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect();
  });
