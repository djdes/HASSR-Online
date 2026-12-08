/**
 * One-shot: отметка «Служебные уведомления» (`User.platformNotify`) для
 * admin@wesetup.ru и alexey@wesetup.ru (владелец, 2026-12-08: «только им и
 * должно»). До этого получатели были зашиты в код списком почт.
 *
 * Однократно: после записи — PlatformSetting `once:platform-notify:v1`;
 * дальше получателей ведёт владелец переключателем в /root/team, и
 * следующий деплой снятую отметку не вернёт. Пока кого-то из двоих нет —
 * маркер не пишем, шаг повторится.
 *
 * Запуск: npx tsx prisma/seed-platform-notify-2026-12.ts [--dry-run]
 * На деплое — см. scripts/deploy/run.sh.
 */
import "dotenv/config";

import { db } from "../src/lib/db";

const ONCE_KEY = "once:platform-notify:v1";
const RECIPIENTS = ["admin@wesetup.ru", "alexey@wesetup.ru"];
const DRY_RUN = process.argv.includes("--dry-run");

async function main() {
  const tag = DRY_RUN ? "[platform-notify:dry-run]" : "[platform-notify]";
  if (await db.platformSetting.findUnique({ where: { key: ONCE_KEY } })) {
    console.log(`${tag} already done`);
    return;
  }
  const users = await db.user.findMany({
    where: { archivedAt: null, OR: RECIPIENTS.map((email) => ({ email: { equals: email, mode: "insensitive" as const } })) },
    select: { id: true, email: true, platformNotify: true, telegramChatId: true },
  });
  for (const email of RECIPIENTS) {
    const user = users.find((row) => row.email.toLowerCase() === email);
    console.log(`${tag} ${email}: ${user ? `notify ${user.platformNotify} → true, telegram ${user.telegramChatId ? "linked" : "NOT linked"}` : "not found"}`);
  }
  if (DRY_RUN) return;
  if (users.length) {
    await db.user.updateMany({ where: { id: { in: users.map((user) => user.id) } }, data: { platformNotify: true } });
  }
  if (users.length < RECIPIENTS.length) {
    console.log(`${tag} not everyone found — will retry next deploy`);
    return;
  }
  await db.platformSetting.create({ data: { key: ONCE_KEY, value: new Date().toISOString() } });
  console.log(`${tag} done`);
}

main()
  .catch((error) => {
    console.error("[platform-notify] failed", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect().catch(() => undefined);
    process.exit(process.exitCode ?? 0);
  });
