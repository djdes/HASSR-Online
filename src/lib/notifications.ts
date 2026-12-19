import { db } from "@/lib/db";
import { isOrganizationSilenced } from "@/lib/maintenance-mode.server";
import { publishToUser } from "@/lib/live-events";
import { isMobilePushConfigured, sendMobilePushInBackground } from "@/lib/mobile-push";
import { escapeHtml } from "@/lib/html-escape";
import { NOT_READ_ONLY_USER_WHERE } from "@/lib/permission-presets";
import { isUrgentKind, quietUntilFromPrefs } from "@/lib/quiet-hours";
import { decideAlertDelivery, DEFERRED_STATUS } from "@/lib/telegram-delivery-policy";
import { getDbRoleValuesWithLegacy, MANAGEMENT_ROLES } from "@/lib/user-roles";
import { Prisma } from "@prisma/client";
import { resolveLocale } from "@/i18n/locales";
import {
  asNotificationMessageParams, isNotificationMessageKey, notificationPresenter,
  type NotificationMessageKey, type NotificationMessageMetadata, type NotificationMessageParams,
} from "@/i18n/notification-messages";
import { filterRecipientsByPlace } from "@/lib/place-recipients";

/**
 * Shape of a single check-box row inside a Notification.
 *
 * Rendered as a list under the notification title. `id` is the stable
 * identifier of the missing thing (employee id, position id, etc) so the
 * client can send back which ones were dismissed/ticked.
 */
export type NotificationItem = {
  id: string;
  label: string;
  /// Optional secondary text rendered faded to the right (e.g. position).
  hint?: string;
  /// Optional per-item link target. Если задан — клик по подзадаче
  /// ведёт сюда, а не на общий `linkHref` группы. Полезно когда у каждой
  /// подзадачи свой документ/журнал/раздел.
  href?: string;
  labelKey?: NotificationMessageKey;
  labelParams?: NotificationMessageParams;
  hintKey?: NotificationMessageKey;
  hintParams?: NotificationMessageParams;
};

export function asNotificationItems(raw: unknown): NotificationItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is Record<string, unknown> => !!v && typeof v === "object")
    .map((v) => ({
      id: typeof v.id === "string" ? v.id : "",
      label: typeof v.label === "string" ? v.label : "",
      hint: typeof v.hint === "string" ? v.hint : undefined,
      href: typeof v.href === "string" ? v.href : undefined,
      labelKey: isNotificationMessageKey(v.labelKey) ? v.labelKey : undefined,
      labelParams: asNotificationMessageParams(v.labelParams),
      hintKey: isNotificationMessageKey(v.hintKey) ? v.hintKey : undefined,
      hintParams: asNotificationMessageParams(v.hintParams),
    }))
    .filter((it) => it.id && it.label);
}

/**
 * Парсит JSON-массив id'шников подзадач, которые юзер пометил
 * прочитанными. На уровне DB это просто Json — здесь нормализуем
 * к Set<string>, безопасно отбросив всё, что не строка.
 */
export function asDismissedItemIds(raw: unknown): Set<string> {
  if (!Array.isArray(raw)) return new Set();
  return new Set(
    raw.filter((v): v is string => typeof v === "string" && v.length > 0)
  );
}

/**
 * Create or merge a notification. If a row with the same (userId, dedupeKey)
 * already exists and is not dismissed, items are merged in (by id) and the
 * row is surfaced again by clearing readAt.
 */
/**
 * Дублирует уведомление пушем на телефон.
 *
 * Best-effort и намеренно без await в вызывающем коде: push — подсказка,
 * а не бизнес-операция. Провалившаяся отправка не должна отменить то
 * действие, из которого она вызвана.
 *
 * Push уходит только когда уведомление ПОЯВИЛОСЬ или было поднято
 * заново. Слияние подзадач в уже открытое уведомление молчит: иначе
 * ночной крон, дописывающий по одному журналу, будил бы человека
 * десять раз подряд про одно и то же.
 */
function pushNotification(args: NotificationMessageMetadata & {
  organizationId: string;
  userId: string;
  kind: string;
  /**
   * Вид доставки для push, если он срочнее вида колокольчика (например,
   * «Выключено / нет показания» — тревога температуры): тихие часы и
   * «Отложить» его не держат. Не передан — `kind`.
   */
  deliveryKind?: string | null;
  title: string;
  dedupeKey: string;
  linkHref?: string | null;
  items: NotificationItem[];
}): void {
  void (async () => {
    try {
      const recipient = await db.user.findUnique({
        where: { id: args.userId },
        select: {
          locale: true,
          notificationPrefs: true,
          organization: { select: { locale: true, timezone: true } },
          mobileDevices: { where: { pushEnabled: true }, select: { id: true }, take: 1 },
        },
      });
      const locale = resolveLocale({ authenticated: true, userLocale: recipient?.locale, organizationLocale: recipient?.organization.locale });
      const presenter = await notificationPresenter(locale);
      const presented = presenter.row(args);
      const title = presented.title;
      const body = presenter.pushBody(presented.items);
      // Push в приложение — по тому же правилу, что Telegram и MAX (AC18):
      // срочное сразу, «Отложить» — без push, тихие часы — push утром.
      const now = new Date();
      const deliveryKind = args.deliveryKind ?? args.kind;
      const decision = decideAlertDelivery({
        kind: deliveryKind,
        prefs: recipient?.notificationPrefs,
        now,
        quietUntil: isUrgentKind(deliveryKind)
          ? null
          : quietUntilFromPrefs(recipient?.notificationPrefs, recipient?.organization.timezone, now),
      });
      // Both transports are best-effort and remain independent.
      try {
        if (decision.action === "send") {
          sendMobilePushInBackground(args.userId, { title, body, url: toMiniUrl(args.linkHref), tag: args.dedupeKey }, "bell");
        } else if (decision.action === "defer" && isMobilePushConfigured() && recipient?.mobileDevices.length) {
          // Отложенный push — строка `deferred` с пустым chatId (`flushDeferredDeliveries`).
          await db.telegramLog.create({
            data: {
              chatId: "",
              body: `${escapeHtml(title)}\n${escapeHtml(body)}`,
              userId: args.userId,
              organizationId: args.organizationId,
              kind: args.kind,
              status: DEFERRED_STATUS,
              deliverAfter: decision.until,
              attempts: 0,
            },
          });
        }
      } catch (error) {
        console.error("[notifications] mobile push failed", error);
      }
      const { sendPushToUser } = await import("@/lib/web-push");
      await sendPushToUser(args.userId, {
        title,
        body,
        url: toMiniUrl(args.linkHref),
        // Тег — тот же ключ дедупликации: повторное уведомление о том же
        // заменит прежнее в шторке, а не ляжет рядом.
        tag: args.dedupeKey,
      });
    } catch (error) {
      console.error("[notifications] push failed", error);
    }
  })();
}

/**
 * Ссылки в уведомлениях ведут на дашборд (`/journals/...`), а push
 * открывается в кабинете. Переписываем на его пространство, а незнакомое
 * ведём на главную: чужой или битый адрес хуже, чем главный экран.
 */
export function toMiniUrl(href?: string | null): string {
  if (!href || !href.startsWith("/")) return "/mini";
  if (href.startsWith("/mini")) return href;
  if (href.startsWith("/journals")) return `/mini${href}`;
  // «Запросы PIN» и прочее по сотрудникам — раздел сотрудников Mini App.
  if (href.startsWith("/settings/users")) return "/mini/staff";
  return "/mini";
}

export async function upsertNotification(args: NotificationMessageMetadata & {
  organizationId: string;
  userId: string;
  kind: string;
  /**
   * Вид доставки для push, если он срочнее вида колокольчика (например,
   * «Выключено / нет показания» — тревога температуры): тихие часы и
   * «Отложить» его не держат. Не передан — `kind`.
   */
  deliveryKind?: string | null;
  dedupeKey: string;
  title: string;
  linkHref?: string | null;
  linkLabel?: string | null;
  items: NotificationItem[];
  /**
   * false — без push: вызывающий шлёт push сам или не шлёт вовсе
   * (рассылка ROOT: колокольчик и push — отдельные галочки).
   */
  push?: boolean;
}): Promise<void> {
  // «Режим работ»: аккаунт настраивают — колокольчик и push не копим.
  if (await isOrganizationSilenced(args.organizationId)) return;
  const messageMetadata = {
    messageKey: args.messageKey ?? null,
    messageParams: args.messageParams ?? Prisma.DbNull,
    linkLabelKey: args.linkLabelKey ?? null,
  };
  const content = {
    ...messageMetadata,
    title: args.title,
    linkHref: args.linkHref ?? null,
    linkLabel: args.linkLabel ?? null,
  };
  // Одна транзакция на (userId, dedupeKey), 2026-11-26. Раньше «прочитал →
  // решил → записал» шёл без блокировки: одновременные вызовы (несколько
  // сотрудников отмечают гигиену разом) оба не находили строку, и upsert
  // второго заменял `items` первого; слияние в открытую строку тоже теряло
  // пункты. Теперь: вставка `ON CONFLICT DO NOTHING`, а если строка уже
  // была — `SELECT … FOR UPDATE` и слияние по свежему чтению.
  const outcome = await db.$transaction(async (tx) => {
    const inserted = await tx.notification.createMany({
      data: [
        {
          ...content,
          organizationId: args.organizationId,
          userId: args.userId,
          kind: args.kind,
          dedupeKey: args.dedupeKey,
          items: args.items as unknown as object,
        },
      ],
      skipDuplicates: true,
    });
    if (inserted.count > 0) return "created" as const;
    await tx.$queryRaw`SELECT id FROM "Notification" WHERE "userId" = ${args.userId} AND "dedupeKey" = ${args.dedupeKey} FOR UPDATE`;
    const existing = await tx.notification.findUnique({
      where: { userId_dedupeKey: { userId: args.userId, dedupeKey: args.dedupeKey } },
      select: { id: true, items: true, dismissedAt: true },
    });
    if (!existing) return "gone" as const;
    if (existing.dismissedAt) {
      // Закрытое уведомление открывается заново с новыми пунктами; скрытые
      // раньше пункты не наследуются — иначе пункт с тем же id остался бы
      // невидимым в заново поднятом уведомлении.
      await tx.notification.update({
        where: { id: existing.id },
        data: {
          ...content,
          items: args.items as unknown as object,
          dismissedItemIds: [],
          readAt: null,
          dismissedAt: null,
        },
      });
      return "reopened" as const;
    }
    await tx.notification.update({
      where: { id: existing.id },
      data: {
        ...content,
        items: mergeNotificationItems(asNotificationItems(existing.items), args.items) as unknown as object,
        readAt: null,
      },
    });
    return "merged" as const;
  });
  // Строку удалили между вставкой и блокировкой — создаём заново.
  if (outcome === "gone") return upsertNotification(args);
  if (outcome !== "merged" && args.push !== false) pushNotification(args);
  // Живое событие вкладке: колокольчик перечитает список сразу, а не
  // через минуту по опросу. Данных не передаём — см. live-events.ts.
  publishToUser(args.userId, { type: "notification", kind: args.kind });
}

/**
 * Merge by id — если incoming item имеет тот же id, что и существующий,
 * ОБНОВЛЯЕМ его (label/hint/href). Раньше тут был игнор «if (!merged.some)»
 * — это значит: если notifications был создан со старым href, новый
 * bulk-assign-today его не перезапишет. После фикса href в коде это
 * означало что юзеры долго оставались с устаревшим линком.
 */
export function mergeNotificationItems(
  existingItems: readonly NotificationItem[],
  incomingItems: readonly NotificationItem[],
): NotificationItem[] {
  const incomingById = new Map(incomingItems.map((it) => [it.id, it]));
  const merged: NotificationItem[] = [];
  const seenIds = new Set<string>();
  for (const old of existingItems) {
    const fresh = incomingById.get(old.id);
    if (fresh) {
      merged.push(fresh); // обновляем
      seenIds.add(fresh.id);
    } else {
      merged.push(old); // оставляем старое, если incoming не упомянул
    }
  }
  for (const incoming of incomingItems) {
    if (!seenIds.has(incoming.id)) merged.push(incoming);
  }
  return merged;
}

/**
 * Fan-out: create the same notification for every management user in the
 * organisation (manager/head_chef and legacy owner/technologist). New
 * employees trigger a notification to every boss, not just one.
 */
export async function notifyManagement(args: NotificationMessageMetadata & {
  organizationId: string;
  kind: string;
  /**
   * Вид доставки для push, если он срочнее вида колокольчика (например,
   * «Выключено / нет показания» — тревога температуры): тихие часы и
   * «Отложить» его не держат. Не передан — `kind`.
   */
  deliveryKind?: string | null;
  dedupeKey: string;
  title: string;
  linkHref?: string | null;
  linkLabel?: string | null;
  items: NotificationItem[];
  /**
   * Точка события: её руководители и офис; без точки — общее, офису
   * (фаза 3 «Офис и точки», `filterRecipientsByPlace`).
   */
  buildingId?: string | null;
}): Promise<void> {
  // Раньше: inline-list ["manager", "head_chef", "owner", "technologist"].
  // Если когда-нибудь добавим новую management-роль (или legacy alias),
  // это inline-listing забывал бы её. Используем стандартный helper —
  // согласовано с другими fan-out местами (compliance cron, expiry cron).
  const managers = await db.user.findMany({
    where: {
      organizationId: args.organizationId,
      isActive: true,
      archivedAt: null,
      // «Разрешение менять настройки» — тоже руководство (2026-09-22).
      OR: [{ role: { in: getDbRoleValuesWithLegacy(MANAGEMENT_ROLES) } }, { canManageSettings: true }],
      // Наблюдатель и контроль-группа только смотрят — тревог руководству не получают (AC18).
      AND: [NOT_READ_ONLY_USER_WHERE],
    },
    select: { id: true, buildingIds: true },
  });
  const recipients = await filterRecipientsByPlace(args.organizationId, managers, args.buildingId);
  await Promise.all(
    recipients.map((m) =>
      upsertNotification({
        organizationId: args.organizationId,
        userId: m.id,
        kind: args.kind,
        deliveryKind: args.deliveryKind ?? null,
        dedupeKey: args.dedupeKey,
        title: args.title,
        messageKey: args.messageKey,
        messageParams: args.messageParams,
        linkLabelKey: args.linkLabelKey,
        linkHref: args.linkHref ?? null,
        linkLabel: args.linkLabel ?? null,
        items: args.items,
      })
    )
  );
}
