import { db } from "@/lib/db";

/**
 * Кто пишет боту: единственный поиск человека по привязанному чату
 * (решение 5 владельца, 2026-12-18). Только действующий — не уволен и не в
 * архиве: раньше часть обработчиков (/edit, inline, старая «Начать смену»,
 * подпись консультанта в /start) не смотрела на архив, и уволенный с
 * привязанным чатом продолжал работать.
 */
export function linkedTelegramUserWhere(chatId: string) {
  return { telegramChatId: chatId, isActive: true, archivedAt: null } as const;
}

/**
 * Поля для прав по «Роли» (`botRightsFor`) и языка ответа. Галку
 * «Разрешение менять настройки» права бота не читают (Phase 2, P2-E); она
 * здесь только для ACL журналов (`botJournalActor`), который повторяет
 * сессию сайта.
 */
export const LINKED_TELEGRAM_USER_SELECT = {
  id: true,
  name: true,
  organizationId: true,
  role: true,
  isRoot: true,
  canManageSettings: true,
  permissionPreset: true,
  locale: true,
  organization: { select: { locale: true, presetCapabilitiesJson: true } },
} as const;

export type LinkedTelegramUser = {
  id: string;
  name: string;
  organizationId: string;
  role: string;
  isRoot: boolean;
  canManageSettings: boolean;
  permissionPreset: string | null;
  locale: string | null;
  organization: { locale: string | null; presetCapabilitiesJson: unknown };
};

export async function resolveLinkedTelegramUser(
  chatId: number | string | null | undefined
): Promise<LinkedTelegramUser | null> {
  if (chatId === undefined || chatId === null || String(chatId) === "") return null;
  return db.user.findFirst({
    where: linkedTelegramUserWhere(String(chatId)),
    select: LINKED_TELEGRAM_USER_SELECT,
  });
}
