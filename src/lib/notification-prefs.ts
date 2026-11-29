import type { Prisma } from "@prisma/client";

import { db } from "@/lib/db";
import type { NotificationPrefs } from "@/lib/validators";

/**
 * `User.notificationPrefs` пишут двое (2026-11-26): экран настроек
 * уведомлений (полный набор галочек) и бот — «Отложить» на push'е кладёт
 * `snoozedUntil`. Раньше сохранение настроек писало разобранную копию, в
 * схеме которой этого ключа нет, и отменяло отсрочку; а бот и сайт оба
 * «читали → меняли → писали» без блокировки и могли стереть друг друга.
 */

/** Ключи, которые ставит сервер (бот), а не форма настроек. */
const SERVER_OWNED_KEYS = ["snoozedUntil"] as const;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Что записать при сохранении формы: её набор плюс отсрочка бота, если она есть. */
export function prefsForSave(stored: unknown, next: NotificationPrefs): Record<string, unknown> {
  const current = asRecord(stored);
  const out: Record<string, unknown> = { ...next };
  for (const key of SERVER_OWNED_KEYS) {
    if (current[key] !== undefined) out[key] = current[key];
  }
  return out;
}

/** Прочитать и переписать настройки уведомлений под блокировкой строки пользователя. */
export async function updateNotificationPrefs(
  userId: string,
  mutate: (stored: Record<string, unknown>) => Record<string, unknown>,
): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR NO KEY UPDATE`;
    const user = await tx.user.findUnique({ where: { id: userId }, select: { notificationPrefs: true } });
    await tx.user.update({
      where: { id: userId },
      data: { notificationPrefs: mutate(asRecord(user?.notificationPrefs)) as Prisma.InputJsonValue },
    });
  });
}
