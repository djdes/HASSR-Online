/**
 * Каналы, которыми человеку приходят уведомления: Telegram, MAX, push в
 * приложение WeSetup. Настройки уведомлений открыты, если подключён хотя
 * бы один (AC18) — не только Telegram. Чистая функция — для API и тестов.
 */
export type NotificationChannels = { telegram: boolean; max: boolean; push: boolean; any: boolean };

export function connectedNotificationChannels(input: {
  telegramChatId: string | null | undefined;
  maxChatId: string | null | undefined;
  hasPushDevice: boolean;
  /** Push в приложение настроен на сервере (Firebase). */
  pushConfigured: boolean;
  /** Бот MAX настроен. */
  maxConfigured: boolean;
}): NotificationChannels {
  const telegram = Boolean(input.telegramChatId);
  const max = input.maxConfigured && Boolean(input.maxChatId);
  const push = input.pushConfigured && input.hasPushDevice;
  return { telegram, max, push, any: telegram || max || push };
}
