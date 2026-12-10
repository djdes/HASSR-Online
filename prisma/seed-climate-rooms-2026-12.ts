/**
 * One-shot (владелец, 2026-12-10): климат помещений без «правила по
 * умолчанию». Что меняется — `src/lib/climate-rooms-migration.ts`:
 *  - «климат выключен» везде пишется пустым значением БД (а не JSON null);
 *  - организациям, где климат не включён ни у одного помещения, он
 *    включается у всех помещений — с нормами из их документа климата.
 *
 * Идёт до перезапуска на новую сборку (блок сидов `scripts/deploy/run.sh`):
 * старая сборка с такими данными работает так же, а новая уже не знает
 * правила «ни у кого — значит у всех». Ключ `once:climate-rooms:v1` — второй
 * раз не запускается; в значении — id изменённых помещений (для отката).
 * Лог выкладки публичный — в лог только итоги.
 *
 * Запуск: npx tsx prisma/seed-climate-rooms-2026-12.ts [--dry-run]
 */
import "dotenv/config";

import { Prisma } from "@prisma/client";

import { db } from "../src/lib/db";
import {
  CLIMATE_DOCUMENT_TEMPLATE_CODE,
  climateRowIdForRoom,
  normalizeClimateDocumentConfig,
  type ClimateRoomNorms,
} from "../src/lib/climate-document";
import { climateRowNorms, planClimateRoomsMigration } from "../src/lib/climate-rooms-migration";

const DRY_RUN = process.argv.includes("--dry-run");
const TAG = DRY_RUN ? "[climate-rooms:dry-run]" : "[climate-rooms]";
const ONCE_KEY = "once:climate-rooms:v1";

async function main() {
  if (await db.platformSetting.findUnique({ where: { key: ONCE_KEY } })) {
    console.log(`${TAG} ${ONCE_KEY}: already done`);
    return;
  }
  const rooms = await db.$queryRaw<Array<{ id: string; organizationId: string; climateNorms: unknown; isDbNull: boolean }>>`
    SELECT r.id, b."organizationId", r."climateNorms", (r."climateNorms" IS NULL) AS "isDbNull"
    FROM "Room" r JOIN "Building" b ON b.id = r."buildingId"`;

  // Нормы строки помещения — из последнего документа климата, где она есть.
  const documentNorms = new Map<string, ClimateRoomNorms>();
  const roomIds = new Set(rooms.map((room) => room.id));
  const byRowId = new Map(rooms.map((room) => [climateRowIdForRoom(room.id), room.id]));
  const documents = await db.journalDocument.findMany({
    where: { template: { code: CLIMATE_DOCUMENT_TEMPLATE_CODE } },
    orderBy: [{ dateFrom: "desc" }, { createdAt: "desc" }],
    select: { config: true },
  });
  for (const document of documents) {
    for (const row of normalizeClimateDocumentConfig(document.config).rooms) {
      const roomId = row.roomId ?? byRowId.get(row.id);
      if (!roomId || !roomIds.has(roomId) || documentNorms.has(roomId)) continue;
      const norms = climateRowNorms(row);
      if (norms) documentNorms.set(roomId, norms);
    }
  }

  const plan = planClimateRoomsMigration(rooms, documentNorms);
  const fromDocuments = plan.enable.filter((room) => documentNorms.has(room.id)).length;
  // Итог — одной строкой и последней: на выкладке лог обрезается `tail`.
  const summary =
    `${TAG} rooms ${rooms.length}; organizations ${DRY_RUN ? "to switch" : "switched"} ${plan.organizations}; ` +
    `climate ${DRY_RUN ? "to enable" : "enabled"} ${plan.enable.length} (norms from journal ${fromDocuments}); ` +
    `json-null ${DRY_RUN ? "to clear" : "cleared"} ${plan.clear.length}`;
  if (DRY_RUN) {
    console.log(summary);
    return;
  }
  await db.$transaction(
    [
      ...(plan.clear.length > 0
        ? [db.room.updateMany({ where: { id: { in: plan.clear } }, data: { climateNorms: Prisma.DbNull } })]
        : []),
      ...plan.enable.map((room) =>
        db.room.update({ where: { id: room.id }, data: { climateNorms: room.norms as Prisma.InputJsonValue } })
      ),
      db.platformSetting.create({
        data: {
          key: ONCE_KEY,
          value: JSON.stringify({
            at: new Date().toISOString(),
            organizations: plan.organizations,
            enabled: plan.enable.map((room) => room.id),
            cleared: plan.clear,
          }),
        },
      }),
    ]
  );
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
