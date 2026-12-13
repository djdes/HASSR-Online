import { ownerContact, readTrialSettings, sendOwnerNotice } from "@/lib/billing.server";
import { isReallyPaid, trialEndFor } from "@/lib/billing-period";
import { createCrmTask, notifyTaskAssignee } from "@/lib/crm/tasks.server";
import { db } from "@/lib/db";
import {
  MAINTENANCE_STALE_DAYS,
  extendedTrialEnd,
  maintenancePausedDays,
  normalizeCallbackPhone,
  staleReminderKey,
} from "@/lib/maintenance-mode";
import { invalidateMaintenanceCache, type MaintenanceChannel } from "@/lib/maintenance-mode.server";
import { invalidateOrganizationLock } from "@/lib/org-trial.server";
import { formalGreeting } from "@/lib/russian-names";

/**
 * «Режим работ» со стороны платформы (2026-12-13): включение и выключение с
 * паузой пробного периода, «Аккаунт готов» владельцу, автоотключение по дате,
 * напоминание менеджеру о забытой галочке, «Перезвоните мне» с экрана и
 * сводка для карточки клиента. Экран и проверки входа — `maintenance-mode.ts`
 * и `maintenance-mode.server.ts`.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const APP_URL = () => (process.env.NEXTAUTH_URL || process.env.APP_URL || "https://wesetup.ru").replace(/\/+$/, "");

export type MaintenanceActor = { id: string | null; name: string | null };

export type MaintenanceToggleResult = {
  enabled: boolean;
  changed: boolean;
  pausedDays: number;
  /** Новый конец пробного периода, если вернули дни настройки. */
  trialExtendedUntil: Date | null;
  notice: { telegram: boolean; email: boolean; max: boolean } | null;
};

/** Когда включили режим: поле, а у включённых до 2026-12-13 — запись аудита. */
async function maintenanceStart(organizationId: string, startedAt: Date | null): Promise<Date | null> {
  if (startedAt) return startedAt;
  const audit = await db.auditLog.findFirst({
    where: { organizationId, action: "root.maintenance.on" },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  return audit?.createdAt ?? null;
}

/**
 * Вернуть дни настройки в пробный период: свои 14 дней организации, иначе
 * пробный аккаунта (если не платит). Только если пробный шёл, когда режим
 * включили. Возвращает новый конец пробного или null.
 */
async function returnTrialDays(organizationId: string, startedAt: Date, pausedDays: number, now: Date): Promise<Date | null> {
  const org = await db.organization.findUnique({
    where: { id: organizationId },
    select: {
      trialEndsAt: true,
      accountId: true,
      account: { select: { id: true, createdAt: true, trialEndsAt: true, subscriptionPlan: true, subscriptionEnd: true } },
    },
  });
  if (!org) return null;
  if (org.trialEndsAt) {
    const next = extendedTrialEnd(org.trialEndsAt, startedAt, pausedDays);
    if (!next) return null;
    await db.organization.update({ where: { id: organizationId }, data: { trialEndsAt: next } });
    if (org.accountId) {
      const siblings = await db.organization.findMany({ where: { accountId: org.accountId }, select: { id: true } });
      invalidateOrganizationLock(siblings.map((row) => row.id));
    } else {
      invalidateOrganizationLock([organizationId]);
    }
    return next;
  }
  const account = org.account;
  if (!account || isReallyPaid(account.subscriptionPlan, account.subscriptionEnd, now)) return null;
  const settings = await readTrialSettings();
  const next = extendedTrialEnd(trialEndFor(account.createdAt, settings, account.trialEndsAt), startedAt, pausedDays);
  if (!next) return null;
  await db.account.update({ where: { id: account.id }, data: { trialEndsAt: next } });
  return next;
}

function ruDate(date: Date): string {
  return date.toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow", day: "numeric", month: "long", year: "numeric" });
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
}

/** «Аккаунт готов»: Telegram (или письмо) владельцу и сообщение в MAX, если привязан. */
async function sendReadyNotice(
  organizationId: string,
  organizationName: string,
  trialExtendedUntil: Date | null,
): Promise<{ telegram: boolean; email: boolean; max: boolean }> {
  const owner = await ownerContact(organizationId);
  const greeting = formalGreeting(owner?.name && !owner.name.includes("@") ? owner.name : null);
  const lead = `Мы закончили настройку «${organizationName}»: журналы, сотрудники и QR-коды работают — можно входить и заполнять.`;
  const trial = trialExtendedUntil
    ? `Дни настройки в пробный период не вошли: он продлён до ${ruDate(trialExtendedUntil)}.`
    : null;
  const url = `${APP_URL()}/dashboard`;

  const result = await sendOwnerNotice({
    organizationId,
    kind: "maintenance:ready",
    telegramText: [`✅ <b>Аккаунт готов</b>`, `${escapeHtml(greeting)} ${escapeHtml(lead)}`, trial ? escapeHtml(trial) : null]
      .filter(Boolean)
      .join("\n\n"),
    buttonLabel: "Открыть кабинет",
    buttonHref: "/mini",
    email: {
      subject: "Аккаунт готов — можно начинать",
      title: "Аккаунт готов",
      html: [
        `<p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${escapeHtml(greeting)}</p>`,
        `<p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${escapeHtml(lead)}</p>`,
        trial ? `<p style="margin:0 0 16px;color:#3f3f46;line-height:1.6">${escapeHtml(trial)}</p>` : "",
        `<p style="margin:0 0 24px"><a href="${url}" style="display:inline-block;background:#5566f6;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;font-size:14px">Открыть кабинет</a></p>`,
      ].join(""),
    },
  }).catch((error) => {
    console.error("[maintenance] ready notice failed", { organizationId, error });
    return { telegram: false, email: false };
  });

  let max = false;
  if (owner) {
    try {
      const user = await db.user.findUnique({ where: { id: owner.userId }, select: { maxIdentity: { select: { privateChatId: true } } } });
      const chatId = user?.maxIdentity?.privateChatId;
      const { maxBotConfigured } = await import("@/lib/mailing/channels.server");
      if (chatId && maxBotConfigured()) {
        const { maxSend } = await import("@/lib/max/client");
        await maxSend(chatId, ["✅ Аккаунт готов", `${greeting} ${lead}`, trial].filter(Boolean).join("\n\n"), [
          [{ type: "link", text: "Открыть кабинет", url }],
        ]);
        max = true;
      }
    } catch (error) {
      console.error("[maintenance] MAX ready notice failed", { organizationId, error });
    }
  }
  return { ...result, max };
}

/**
 * Включить или выключить режим работ. Выключение возвращает дни настройки в
 * пробный период, закрывает задачи «режим стоит долго» и (по флагу) пишет
 * владельцу «Аккаунт готов».
 */
export async function setMaintenanceMode(args: {
  organizationId: string;
  enabled: boolean;
  actor: MaintenanceActor;
  notifyOwner?: boolean;
  source?: "root" | "auto";
  now?: Date;
}): Promise<MaintenanceToggleResult | null> {
  const now = args.now ?? new Date();
  const org = await db.organization.findUnique({
    where: { id: args.organizationId },
    select: { id: true, name: true, maintenanceMode: true, maintenanceStartedAt: true },
  });
  if (!org) return null;
  const unchanged: MaintenanceToggleResult = { enabled: org.maintenanceMode, changed: false, pausedDays: 0, trialExtendedUntil: null, notice: null };
  if (org.maintenanceMode === args.enabled) return unchanged;

  if (args.enabled) {
    await db.$transaction([
      db.organization.update({
        where: { id: org.id },
        data: { maintenanceMode: true, maintenanceStartedAt: now, maintenanceStartedBy: args.actor.name?.trim() || null },
      }),
      db.auditLog.create({
        data: {
          organizationId: org.id,
          userId: args.actor.id,
          userName: args.actor.name,
          action: "root.maintenance.on",
          entity: "organization",
          entityId: org.id,
          details: { enabled: true, source: args.source ?? "root" },
        },
      }),
    ]);
    invalidateMaintenanceCache();
    return { enabled: true, changed: true, pausedDays: 0, trialExtendedUntil: null, notice: null };
  }

  const startedAt = await maintenanceStart(org.id, org.maintenanceStartedAt);
  const pausedDays = startedAt ? maintenancePausedDays(startedAt, now) : 0;
  const trialExtendedUntil = startedAt
    ? await returnTrialDays(org.id, startedAt, pausedDays, now).catch((error) => {
        console.error("[maintenance] trial extension failed", { organizationId: org.id, error });
        return null;
      })
    : null;
  await db.$transaction([
    db.organization.update({
      where: { id: org.id },
      data: { maintenanceMode: false, maintenanceStartedAt: null, maintenanceStartedBy: null, maintenanceAutoOffAt: null },
    }),
    db.crmTask.updateMany({
      where: { organizationId: org.id, kind: "maintenance_stale", status: "open" },
      data: { status: "done", result: "Режим работ выключен", closedAt: now },
    }),
    db.auditLog.create({
      data: {
        organizationId: org.id,
        userId: args.actor.id,
        userName: args.actor.name,
        action: "root.maintenance.off",
        entity: "organization",
        entityId: org.id,
        details: {
          enabled: false,
          source: args.source ?? "root",
          pausedDays,
          trialExtendedUntil: trialExtendedUntil?.toISOString() ?? null,
          notifyOwner: args.notifyOwner === true,
        },
      },
    }),
  ]);
  invalidateMaintenanceCache();
  const notice = args.notifyOwner ? await sendReadyNotice(org.id, org.name, trialExtendedUntil) : null;
  return { enabled: false, changed: true, pausedDays, trialExtendedUntil, notice };
}

/** Свой текст экрана и дата автоотключения. */
export async function updateMaintenanceSettings(args: {
  organizationId: string;
  actor: MaintenanceActor;
  message?: string | null;
  autoOffAt?: Date | null;
}): Promise<void> {
  const data: { maintenanceMessage?: string | null; maintenanceAutoOffAt?: Date | null } = {};
  if (args.message !== undefined) data.maintenanceMessage = args.message?.trim() || null;
  if (args.autoOffAt !== undefined) data.maintenanceAutoOffAt = args.autoOffAt;
  if (!Object.keys(data).length) return;
  await db.$transaction([
    db.organization.update({ where: { id: args.organizationId }, data }),
    db.auditLog.create({
      data: {
        organizationId: args.organizationId,
        userId: args.actor.id,
        userName: args.actor.name,
        action: "root.maintenance.settings",
        entity: "organization",
        entityId: args.organizationId,
        details: {
          ...(data.maintenanceMessage !== undefined ? { message: data.maintenanceMessage } : {}),
          ...(data.maintenanceAutoOffAt !== undefined ? { autoOffAt: data.maintenanceAutoOffAt?.toISOString() ?? null } : {}),
        },
      },
    }),
  ]);
}

export class MaintenanceCallbackError extends Error {
  constructor(message: string, readonly status = 400, readonly code?: "need_phone" | "not_in_maintenance") {
    super(message);
  }
}

const CALLBACKS_PER_ORG_PER_DAY = 20;

const CHANNEL_LABELS: Record<MaintenanceChannel, string> = {
  cabinet: "с экрана кабинета",
  mini: "из мини-приложения",
  qr: "с QR-кода",
};

/**
 * «Перезвоните мне» с экрана режима работ: задача в CRM ответственному
 * менеджеру (нет его — общая очередь РОП) и уведомление ему. Одна задача на
 * номер в день; не больше 20 в день на организацию — форма QR открыта всем.
 */
export async function requestMaintenanceCallback(args: {
  organizationId: string;
  channel: MaintenanceChannel;
  userId?: string | null;
  phone?: unknown;
  now?: Date;
}): Promise<{ created: boolean; phone: string }> {
  const now = args.now ?? new Date();
  const org = await db.organization.findUnique({
    where: { id: args.organizationId },
    select: { id: true, name: true, maintenanceMode: true, accountManagerId: true },
  });
  if (!org?.maintenanceMode) throw new MaintenanceCallbackError("Аккаунт уже открыт — обновите страницу", 409, "not_in_maintenance");

  const user = args.userId
    ? await db.user.findUnique({ where: { id: args.userId }, select: { name: true, phone: true, organizationId: true } })
    : null;
  const phone = normalizeCallbackPhone(args.phone) ?? normalizeCallbackPhone(user?.phone ?? null);
  if (!phone) throw new MaintenanceCallbackError("Укажите телефон, по которому перезвонить", 422, "need_phone");

  const dayStart = new Date(now.getTime() - DAY_MS);
  const today = await db.crmTask.count({ where: { organizationId: org.id, kind: "maintenance_callback", createdAt: { gte: dayStart } } });
  if (today >= CALLBACKS_PER_ORG_PER_DAY) return { created: false, phone };

  const who = user?.name && !user.name.includes("@") ? user.name : "Сотрудник клиента";
  const task = await createCrmTask({
    kind: "maintenance_callback",
    title: `Перезвонить: ${who}, ${org.name}`,
    note: [
      `Аккаунт в режиме работ, просят перезвонить ${CHANNEL_LABELS[args.channel]}.`,
      `Телефон: ${phone}`,
      user ? null : "Номер оставлен на QR-странице без входа.",
    ]
      .filter(Boolean)
      .join("\n"),
    organizationId: org.id,
    assigneeId: org.accountManagerId ?? null,
    dueAt: new Date(now.getTime() + 30 * 60 * 1000),
    dedupeKey: `maintenance-callback:${org.id}:${phone.replace(/\D/g, "")}:${now.toISOString().slice(0, 10)}`,
  });
  if (task) {
    await notifyTaskAssignee(task).catch((error) => console.error("[maintenance] callback notify failed", { organizationId: org.id, error }));
  }
  return { created: Boolean(task), phone };
}

/**
 * Раз в 5 минут из крона CRM: выключить режим, у которого подошла дата
 * автоотключения (с «Аккаунт готов» владельцу), и поставить менеджеру задачу,
 * если режим стоит неделю и дольше — вдруг галочку забыли. Старше 90 дней
 * попытки входа удаляются.
 */
export async function runMaintenanceJob(now: Date = new Date()): Promise<{ autoOff: number; reminders: number; purged: number }> {
  let autoOff = 0;
  let reminders = 0;
  const due = await db.organization.findMany({
    where: { maintenanceMode: true, maintenanceAutoOffAt: { lte: now } },
    select: { id: true },
  });
  for (const org of due) {
    const result = await setMaintenanceMode({
      organizationId: org.id,
      enabled: false,
      actor: { id: null, name: "Автоматически по дате" },
      notifyOwner: true,
      source: "auto",
      now,
    }).catch((error) => {
      console.error("[maintenance] auto-off failed", { organizationId: org.id, error });
      return null;
    });
    if (result?.changed) autoOff += 1;
  }

  const stale = await db.organization.findMany({
    where: { maintenanceMode: true, maintenanceStartedAt: { lte: new Date(now.getTime() - MAINTENANCE_STALE_DAYS * DAY_MS) } },
    select: { id: true, name: true, accountManagerId: true, maintenanceStartedAt: true, maintenanceAutoOffAt: true },
  });
  for (const org of stale) {
    if (!org.maintenanceStartedAt) continue;
    const key = staleReminderKey(org.id, org.maintenanceStartedAt, now);
    if (!key) continue;
    const days = Math.floor((now.getTime() - org.maintenanceStartedAt.getTime()) / DAY_MS);
    const attempts = await db.maintenanceAttempt.count({ where: { organizationId: org.id, createdAt: { gte: org.maintenanceStartedAt } } });
    const task = await createCrmTask({
      kind: "maintenance_stale",
      title: `Режим работ ${days} дн.: ${org.name}`,
      note: [
        "Сотрудники клиента не могут войти, пока режим работ включён.",
        attempts ? `Пытались войти: ${attempts} раз.` : null,
        org.maintenanceAutoOffAt ? null : "Настройка закончена — снимите галочку в карточке клиента; нет — поставьте дату автоотключения.",
        `${APP_URL()}/root/organizations/${org.id}`,
      ]
        .filter(Boolean)
        .join("\n"),
      organizationId: org.id,
      assigneeId: org.accountManagerId ?? null,
      dueAt: now,
      dedupeKey: key,
    }).catch((error) => {
      console.error("[maintenance] stale task failed", { organizationId: org.id, error });
      return null;
    });
    if (task) {
      reminders += 1;
      await notifyTaskAssignee(task).catch((error) => console.error("[maintenance] stale notify failed", { organizationId: org.id, error }));
    }
  }

  const purged = await db.maintenanceAttempt
    .deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 90 * DAY_MS) } } })
    .then((result) => result.count)
    .catch(() => 0);
  return { autoOff, reminders, purged };
}

export type MaintenanceAdminView = {
  enabled: boolean;
  startedAt: string | null;
  startedBy: string | null;
  autoOffAt: string | null;
  message: string | null;
  attempts: {
    total: number;
    people: number;
    recent: { id: string; userName: string | null; channel: string; createdAt: string }[];
  };
  callbacks: { id: string; title: string; status: string; createdAt: string }[];
};

/** Сводка для карточки клиента: кто включил, попытки входа, просьбы перезвонить. */
export async function loadMaintenanceAdminView(organizationId: string): Promise<MaintenanceAdminView | null> {
  const org = await db.organization.findUnique({
    where: { id: organizationId },
    select: { maintenanceMode: true, maintenanceStartedAt: true, maintenanceStartedBy: true, maintenanceAutoOffAt: true, maintenanceMessage: true },
  });
  if (!org) return null;
  let startedAt = org.maintenanceStartedAt;
  let startedBy = org.maintenanceStartedBy;
  if (org.maintenanceMode && !startedAt) {
    const audit = await db.auditLog.findFirst({
      where: { organizationId, action: "root.maintenance.on" },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true, userName: true },
    });
    startedAt = audit?.createdAt ?? null;
    startedBy = startedBy ?? audit?.userName ?? null;
  }
  const since = org.maintenanceMode ? (startedAt ?? new Date(0)) : null;
  const [total, people, recent, callbacks] = since
    ? await Promise.all([
        db.maintenanceAttempt.count({ where: { organizationId, createdAt: { gte: since } } }),
        db.maintenanceAttempt
          .groupBy({ by: ["userId"], where: { organizationId, createdAt: { gte: since }, userId: { not: null } } })
          .then((rows) => rows.length),
        db.maintenanceAttempt.findMany({
          where: { organizationId, createdAt: { gte: since } },
          orderBy: { createdAt: "desc" },
          take: 8,
          select: { id: true, userName: true, channel: true, createdAt: true },
        }),
        db.crmTask.findMany({
          where: { organizationId, kind: "maintenance_callback", createdAt: { gte: since } },
          orderBy: { createdAt: "desc" },
          take: 5,
          select: { id: true, title: true, status: true, createdAt: true },
        }),
      ])
    : [0, 0, [], []];
  return {
    enabled: org.maintenanceMode,
    startedAt: startedAt?.toISOString() ?? null,
    startedBy,
    autoOffAt: org.maintenanceAutoOffAt?.toISOString() ?? null,
    message: org.maintenanceMessage,
    attempts: {
      total,
      people,
      recent: recent.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
    },
    callbacks: callbacks.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
  };
}
