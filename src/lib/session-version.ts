import { db } from "@/lib/db";

/**
 * Версия сессий пользователя — способ «выйти на всех устройствах» при
 * JWT-сессиях без серверного хранилища. В токен при входе кладётся
 * `sv`; каждая проверка сессии сравнивает его с `User.sessionVersion`.
 * «Завершить все сессии» увеличивает версию — все выданные ранее
 * токены (включая текущий) перестают проходить.
 *
 * Сравнение делается на каждом запросе, поэтому версия кешируется на
 * минуту: один запрос в базу на человека в минуту, а не на каждый клик.
 * После bump кеш обновляется сразу — в этом процессе новая версия видна
 * немедленно; воркер один (PM2 fork), так что этого достаточно.
 */
const TTL_MS = 60_000;
/** Версия удалённого пользователя: в токенах версии ≥ 0, совпадения не будет. */
const DELETED_USER_VERSION = -1;
// Кеш — один на процесс (globalThis): Next грузит модуль отдельными копиями
// для страниц и API-маршрутов, и bump из API иначе доходил до страниц
// только через минуту (2026-09-22).
type CacheEntry = { version: number; blocked: boolean; at: number };
const cacheHost = globalThis as typeof globalThis & { __wesetupSessionVersionCache?: Map<string, CacheEntry> };
const cache = (cacheHost.__wesetupSessionVersionCache ??= new Map<string, CacheEntry>());

/**
 * Сессия человека не живёт, когда его выключили или перевели в архив
 * (ревью ролей 2026-12-17): раньше уволенный продолжал работать в кабинете
 * и мини-приложении с выданной до увольнения cookie — проверка смотрела
 * только на версию.
 */
export function sessionUserBlocked(row: { isActive: boolean; archivedAt: Date | null } | null): boolean {
  return !row || row.isActive !== true || row.archivedAt !== null;
}

/**
 * «Выключен / в архиве» не кешируем: человека возвращают из архива разными
 * путями (архив, отмена увольнения, карточка, приглашение в бота), и после
 * возврата он должен войти сразу, а не через минуту (повторная проверка
 * ревью 2026-12-17). Запрос по первичному ключу — дёшево.
 */
export function shouldCacheSessionEntry(entry: Pick<CacheEntry, "blocked">): boolean {
  return !entry.blocked;
}

async function loadEntry(userId: string): Promise<CacheEntry> {
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit;
  const row = await db.user.findUnique({
    where: { id: userId },
    select: { sessionVersion: true, isActive: true, archivedAt: true },
  });
  // Пользователя нет (удалён вместе с организацией) — ни один токен не
  // совпадёт: старая сессия на телефоне не должна жить с чужим именем
  // и удалённой организацией (2026-09-30, «ООО Цветочек»).
  const entry = {
    version: row ? row.sessionVersion : DELETED_USER_VERSION,
    blocked: sessionUserBlocked(row),
    at: Date.now(),
  };
  if (shouldCacheSessionEntry(entry)) cache.set(userId, entry);
  else cache.delete(userId);
  return entry;
}

export async function getSessionVersion(userId: string): Promise<number> {
  return (await loadEntry(userId)).version;
}

/** Токен без claim'а (выдан до этой фичи) считается версией 0. */
export async function isSessionVersionCurrent(userId: string, claimed: unknown): Promise<boolean> {
  if (!userId) return false;
  const claimedVersion = typeof claimed === "number" && Number.isFinite(claimed) ? claimed : 0;
  try {
    const entry = await loadEntry(userId);
    return !entry.blocked && entry.version === claimedVersion;
  } catch (error) {
    // База недоступна — не выкидывать всех из кабинета из-за этого.
    console.error("[session-version] check failed", error);
    return true;
  }
}

export async function bumpSessionVersion(userId: string): Promise<number> {
  const row = await db.user.update({
    where: { id: userId },
    data: { sessionVersion: { increment: 1 } },
    select: { sessionVersion: true },
  });
  // Состояние «выключен/в архиве» перечитается при следующей проверке.
  cache.delete(userId);
  return row.sessionVersion;
}

/**
 * Сбросить кеш версии — после массового bump через `updateMany`
 * (переход на бесплатный тариф завершает сессии ушедших в архив).
 */
export function forgetSessionVersions(userIds: string[]): void {
  for (const id of userIds) cache.delete(id);
}
