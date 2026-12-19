import bcrypt from "bcryptjs";

import { db } from "@/lib/db";
import { encryptSecret, isIntegrationCryptoConfigured } from "@/lib/integration-crypto";
import { getDbRoleValuesWithLegacy, MANAGEMENT_ROLES } from "@/lib/user-roles";
import { upsertNotification } from "@/lib/notifications";
import { notifyEmployee } from "@/lib/telegram";
import { sendPinRequestEmail } from "@/lib/email";
import { resolveLocale, type Locale } from "@/i18n/locales";
import { setEmployeeQrPinHash } from "@/lib/qr-fill-actor";
import { filterRecipientsByPlace, placeOfEvent } from "@/lib/place-recipients";
import { STAFF_OUT_OF_SCOPE_ERROR, staffInScope, staffScopeWhere, type PointScopeActor } from "@/lib/point-scope";
import {
  isPinRequestActionable,
  pinRequestExpiresAt,
  pinRequestKindLabel,
  validatePinRequestInput,
  type PinRequestKind,
} from "@/lib/qr-pin-requests-core";

/**
 * Запросы PIN с QR-страниц: «Запросить доступ» (PIN ещё нет) и «Запросить
 * смену PIN». Сотрудник сам придумывает PIN, руководитель одобряет в
 * «Сотрудниках» — тогда PIN начинает работать. До решения храним только
 * bcrypt-хэш (и шифрованную копию для «Показать PIN»), после — стираем.
 */

export const PIN_REQUESTS_HREF = "/settings/users?pinRequests=1#pin-requests";

/**
 * Кому сигнал: ответственный по журналу (если он руководитель) + руководители
 * точки сотрудника (журнала) и офис — руководителю другой точки чужие
 * запросы не шлём (`filterRecipientsByPlace`).
 */
async function resolvePinRequestApprovers(params: {
  organizationId: string;
  userId: string;
  documentId?: string | null;
}): Promise<string[]> {
  const managerRoles = getDbRoleValuesWithLegacy(MANAGEMENT_ROLES);
  const [managers, place] = await Promise.all([
    db.user.findMany({
      where: { organizationId: params.organizationId, isActive: true, archivedAt: null, role: { in: managerRoles } },
      select: { id: true, buildingIds: true },
    }),
    placeOfEvent(params.organizationId, { documentId: params.documentId, userId: params.userId }),
  ]);
  const ids = new Set((await filterRecipientsByPlace(params.organizationId, managers, place)).map((user) => user.id));
  if (params.documentId) {
    const document = await db.journalDocument.findUnique({
      where: { id: params.documentId },
      select: { organizationId: true, responsibleUserId: true },
    });
    // Ответственный по журналу получает сигнал, даже если он не в списке
    // руководителей: одобрить сможет руководитель, но журнал — его зона.
    if (document?.organizationId === params.organizationId && document.responsibleUserId) {
      ids.add(document.responsibleUserId);
    }
  }
  return Array.from(ids);
}

export async function createQrPinRequest(params: {
  organizationId: string;
  userId: string;
  kind: PinRequestKind;
  pin: string;
  repeat: string;
  source: "journal-fill" | "room-fill" | "equipment-fill";
  journalCode?: string | null;
  documentId?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const invalid = validatePinRequestInput({ pin: params.pin, repeat: params.repeat });
  if (invalid) return { ok: false, error: invalid };
  const user = await db.user.findFirst({
    where: { id: params.userId, organizationId: params.organizationId, isActive: true, archivedAt: null },
    select: { id: true, name: true },
  });
  if (!user) return { ok: false, error: "Сотрудник не найден" };

  const pinHash = await bcrypt.hash(params.pin, 10);
  const pinEncrypted = isIntegrationCryptoConfigured() ? encryptSecret(params.pin) : null;
  const created = await db.$transaction(async (tx) => {
    // Одна ожидающая заявка на сотрудника и вид: новая заменяет прежнюю.
    await tx.qrPinRequest.updateMany({
      where: { organizationId: params.organizationId, userId: user.id, kind: params.kind, status: "pending" },
      data: { status: "superseded", pinHash: null, pinEncrypted: null },
    });
    return tx.qrPinRequest.create({
      data: {
        organizationId: params.organizationId,
        userId: user.id,
        kind: params.kind,
        pinHash,
        pinEncrypted,
        source: params.source,
        journalCode: params.journalCode ?? null,
        documentId: params.documentId ?? null,
        ip: params.ip ? params.ip.slice(0, 64) : null,
        userAgent: params.userAgent ? params.userAgent.slice(0, 300) : null,
        expiresAt: pinRequestExpiresAt(),
      },
      select: { id: true },
    });
  });

  await notifyPinRequest({
    organizationId: params.organizationId,
    requestId: created.id,
    userId: user.id,
    employeeName: user.name,
    kind: params.kind,
    documentId: params.documentId ?? null,
  }).catch((error) => console.error("[qr-pin-request] notify failed", error));

  return { ok: true, id: created.id };
}

/** Адреса и язык писем руководителям, одобряющим запросы PIN. */
async function pinRequestMailboxes(organizationId: string, userIds: string[]): Promise<Map<string, { email: string; locale: Locale }>> {
  if (userIds.length === 0) return new Map();
  const [users, organization] = await Promise.all([
    db.user.findMany({
      where: { id: { in: userIds }, organizationId, isActive: true },
      select: { id: true, email: true, locale: true },
    }),
    db.organization.findUnique({ where: { id: organizationId }, select: { locale: true } }),
  ]);
  const out = new Map<string, { email: string; locale: Locale }>();
  for (const user of users) {
    if (!user.email?.includes("@")) continue;
    out.set(user.id, {
      email: user.email,
      locale: resolveLocale({ authenticated: true, userLocale: user.locale, organizationLocale: organization?.locale }),
    });
  }
  return out;
}

async function notifyPinRequest(params: {
  organizationId: string;
  requestId: string;
  userId: string;
  employeeName: string;
  kind: PinRequestKind;
  documentId: string | null;
}): Promise<void> {
  const approvers = await resolvePinRequestApprovers({
    organizationId: params.organizationId,
    userId: params.userId,
    documentId: params.documentId,
  });
  const label = `${params.employeeName} — ${pinRequestKindLabel(params.kind).toLowerCase()}`;
  // Почта — тем же руководителям: без неё запрос видели только те, у кого
  // привязан Telegram или открыт кабинет (2026-12-09). Сбой поиска адресов
  // не мешает колокольчику и Telegram.
  const mailboxById = await pinRequestMailboxes(params.organizationId, approvers).catch(
    () => new Map<string, { email: string; locale: Locale }>(),
  );
  await Promise.all(
    approvers.map(async (userId) => {
      await upsertNotification({
        organizationId: params.organizationId,
        userId,
        kind: "qr_pin_request",
        // Одно уведомление «Запросы PIN» на организацию, по пункту на запрос.
        dedupeKey: `qr-pin-requests:${params.organizationId}`,
        title: "Запросы PIN от сотрудников",
        messageKey: "pinRequests",
        linkHref: PIN_REQUESTS_HREF,
        linkLabel: "Рассмотреть",
        linkLabelKey: "reviewPinRequests",
        items: [{ id: params.requestId, label, labelKey: "pinRequestItem", labelParams: { name: params.employeeName, kind: params.kind }, hint: "с QR-страницы", hintKey: "fromQrPage", href: PIN_REQUESTS_HREF }],
      });
      await notifyEmployee(
        userId,
        `🔑 ${params.employeeName} просит ${params.kind === "change" ? "сменить PIN" : "выдать PIN"} для QR-журналов. Одобрите или отклоните в разделе «Сотрудники».`,
        { label: "Открыть запросы", miniAppUrl: "/mini/staff" },
        // Push уже ушёл из колокольчика (upsertNotification выше).
        { appPush: false }
      ).catch(() => undefined);
      const mailbox = mailboxById.get(userId);
      if (mailbox) {
        await sendPinRequestEmail({
          to: mailbox.email,
          employeeName: params.employeeName,
          kind: params.kind === "change" ? "change" : "issue",
          organizationId: params.organizationId,
          locale: mailbox.locale,
        }).catch((error) => console.error("[qr-pin-request] email failed", error));
      }
    })
  );
}

export type PinRequestListItem = {
  id: string;
  userId: string;
  userName: string;
  positionTitle: string | null;
  kind: PinRequestKind;
  journalCode: string | null;
  source: string;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  expiresAt: string;
  /**
   * Смотрящему можно решить запрос (этап 3, AC17): одобрение и отказ — как
   * выдача PIN в карточке (`staffTargetPermissions(...).access`). Считает страница.
   */
  canApprove?: boolean;
};

/** Запрос с фактами о сотруднике — страница считает по ним `canApprove`. */
export type PendingQrPinRequest = PinRequestListItem & {
  requester: { id: string; role: string | null; isRoot: boolean; canManageSettings: boolean };
};

/** `viewer` — руководитель точки видит запросы только людей своих точек. */
export async function listPendingQrPinRequests(
  organizationId: string,
  viewer?: PointScopeActor | null,
): Promise<PendingQrPinRequest[]> {
  const now = new Date();
  const requests = await db.qrPinRequest.findMany({
    where: { organizationId, status: "pending", expiresAt: { gte: now } },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  if (requests.length === 0) return [];
  const users = await db.user.findMany({
    where: { id: { in: requests.map((request) => request.userId) }, organizationId, ...staffScopeWhere(viewer) },
    select: {
      id: true,
      name: true,
      positionTitle: true,
      jobPosition: { select: { name: true } },
      role: true,
      isRoot: true,
      canManageSettings: true,
    },
  });
  const byId = new Map(users.map((user) => [user.id, user]));
  return requests
    .filter((request) => byId.has(request.userId))
    .map((request) => {
      const user = byId.get(request.userId)!;
      return {
        id: request.id,
        userId: request.userId,
        userName: user.name,
        positionTitle: user.jobPosition?.name ?? user.positionTitle ?? null,
        kind: request.kind === "change" ? "change" : "issue",
        journalCode: request.journalCode,
        source: request.source,
        ip: request.ip,
        userAgent: request.userAgent,
        createdAt: request.createdAt.toISOString(),
        expiresAt: request.expiresAt.toISOString(),
        requester: {
          id: user.id,
          role: user.role,
          isRoot: user.isRoot === true,
          canManageSettings: user.canManageSettings === true,
        },
      };
    });
}

/** Последний запрос сотрудника за неделю — статус на QR-странице. */
export async function latestQrPinRequestFor(params: { organizationId: string; userId: string }) {
  return db.qrPinRequest.findFirst({
    where: {
      organizationId: params.organizationId,
      userId: params.userId,
      status: { in: ["pending", "approved", "rejected"] },
      createdAt: { gte: new Date(Date.now() - 7 * 24 * 3600 * 1000) },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, kind: true, status: true, decisionNote: true, createdAt: true, decidedAt: true },
  });
}

export async function decideQrPinRequest(params: {
  organizationId: string;
  requestId: string;
  decidedById: string;
  approve: boolean;
  note?: string | null;
  /** Кто решает: руководитель точки — только по людям своих точек. */
  actor?: PointScopeActor | null;
}): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const request = await db.qrPinRequest.findUnique({ where: { id: params.requestId } });
  if (!request || request.organizationId !== params.organizationId) {
    return { ok: false, status: 404, error: "Запрос не найден" };
  }
  if (params.actor) {
    const employee = await db.user.findFirst({
      where: { id: request.userId, organizationId: params.organizationId },
      select: { buildingIds: true },
    });
    if (employee && !staffInScope(params.actor, employee.buildingIds)) {
      return { ok: false, status: 403, error: STAFF_OUT_OF_SCOPE_ERROR };
    }
  }
  if (!isPinRequestActionable(request)) {
    return { ok: false, status: 409, error: "Запрос уже решён или устарел" };
  }
  if (params.approve) {
    if (!request.pinHash) return { ok: false, status: 409, error: "Запрос устарел — попросите отправить заново" };
    await setEmployeeQrPinHash(request.userId, { hash: request.pinHash, encrypted: request.pinEncrypted });
  }
  await db.qrPinRequest.update({
    where: { id: request.id },
    data: {
      status: params.approve ? "approved" : "rejected",
      pinHash: null,
      pinEncrypted: null,
      decidedById: params.decidedById,
      decidedAt: new Date(),
      decisionNote: params.note ? params.note.trim().slice(0, 300) || null : null,
    },
  });
  // Сотруднику — в Telegram, если он привязан; на QR-странице статус виден и так.
  const text = params.approve
    ? request.kind === "change"
      ? "✅ Руководитель одобрил ваш новый PIN. Теперь входите в QR-журналы с ним."
      : "✅ Руководитель одобрил ваш PIN. Теперь им можно подтверждать записи в QR-журналах."
    : `Руководитель отклонил запрос на PIN${params.note ? `: ${params.note}` : ""}.`;
  await notifyEmployee(request.userId, text).catch(() => undefined);
  return { ok: true };
}
