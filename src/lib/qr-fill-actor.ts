import crypto from "node:crypto";
import bcrypt from "bcryptjs";

import { getServerSession } from "@/lib/server-session";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { ORG_ROSTER_WHERE, ORG_SIGNER_WHERE } from "@/lib/journal-roster";
import { isReadOnlyMember } from "@/lib/permission-presets";
import { isManagementRole } from "@/lib/user-roles";
import { decryptSecret, encryptSecret, isIntegrationCryptoConfigured } from "@/lib/integration-crypto";
import { generateQrPin, validateQrPin } from "@/lib/qr-pin-rules";

/**
 * Кто заполняет QR-форму — общая проверка для журналов, холодильников и
 * помещений по режиму организации `qrFillMode`:
 *   • public — сотрудник из списка (как было);
 *   • pin    — сотрудник + личный PIN (bcrypt, 5 ошибок → блок на 15 мин);
 *   • auth   — сессия кабинета; линейный сотрудник только от своего имени,
 *              руководитель — от имени любого.
 */

export type QrFillMode = "public" | "pin" | "auth";
export const PIN_MAX_FAILURES = 5;
export const PIN_LOCK_MS = 15 * 60 * 1000;

export function normalizeQrFillMode(raw: unknown): QrFillMode {
  return raw === "pin" || raw === "auth" ? raw : "public";
}

export type QrFillActorResult =
  | { ok: true; employee: { id: string; name: string; role: string | null } }
  | { ok: false; status: number; error: string; errorCode?: string; errorParams?: Record<string, string | number> };

/**
 * «Доступ к QR» выключен в карточке сотрудника — QR-формы, наклейки и общий
 * планшет запись от его имени не принимают. null — можно продолжать.
 */
export const QR_ACCESS_OFF_ERROR = "У сотрудника выключен доступ к QR. Включить его может руководитель в карточке сотрудника.";
export const QR_ACCESS_OFF_CODE = "equipmentFill.errors.qrAccessOff";

export function qrAccessRefusal(employee: { qrAccess: boolean }, requireQrAccess: boolean): QrFillActorResult | null {
  if (!requireQrAccess || employee.qrAccess) return null;
  return { ok: false, status: 403, error: QR_ACCESS_OFF_ERROR, errorCode: QR_ACCESS_OFF_CODE };
}

/**
 * «Роль» только смотрит (наблюдатель, контроль-группа; спецификация
 * 2026-12-18, AC14): журналы через QR, наклейки, общий планшет и
 * офлайн-конверты от такого человека не принимаются — даже если «Доступ к
 * QR» остался включён. ROOT не отказываем никогда. `allowReadOnly` — только
 * для того, что не запись журнала: вход по личному QR и своё ознакомление.
 */
export const QR_READ_ONLY_ERROR = "У вашей роли только просмотр — заполнять журналы нельзя.";
export const QR_READ_ONLY_CODE = "equipmentFill.errors.readOnlyRole";

export function qrReadOnlyRefusal(
  person: { isRoot?: boolean | null; permissionPreset?: string | null },
  allowReadOnly = false
): Extract<QrFillActorResult, { ok: false }> | null {
  if (allowReadOnly || !isReadOnlyMember(person)) return null;
  return { ok: false, status: 403, error: QR_READ_ONLY_ERROR, errorCode: QR_READ_ONLY_CODE };
}

export async function resolveQrFillActor(params: {
  mode: QrFillMode;
  organizationId: string;
  employeeId: string;
  pin?: string | null;
  /** Бракеражи: членов сторонней комиссии тоже ищем. */
  includeCommission?: boolean;
  /**
   * PIN уже подтверждён на своём шаге (пропуск `qr-pin-pass`): второй раз
   * не спрашиваем. Раньше в public-режиме сотрудника с PIN спрашивали
   * повторно при сохранении.
   */
  pinVerified?: boolean;
  /**
   * Запись через QR (формы журналов, наклейки объектов, общий планшет):
   * человеку с выключенным «Доступом к QR» отказываем до проверки PIN,
   * чтобы не тратить его попытки.
   */
  requireQrAccess?: boolean;
  /**
   * Не запись журнала (вход по личному QR, своё ознакомление с ППК):
   * человеку с «Ролью» «только смотрит» не отказываем.
   */
  allowReadOnly?: boolean;
}): Promise<QrFillActorResult> {
  const employee = await db.user.findFirst({
    where: { id: params.employeeId, organizationId: params.organizationId, ...(params.includeCommission ? ORG_SIGNER_WHERE : ORG_ROSTER_WHERE) },
    select: { id: true, name: true, role: true, isRoot: true, permissionPreset: true, qrAccess: true, qrPinHash: true, qrPinFailedCount: true, qrPinLockedUntil: true },
  });
  if (!employee) return { ok: false, status: 404, error: "Сотрудник не найден", errorCode: "equipmentFill.errors.employeeNotFound" };
  // Только смотрит — отказ до «Доступа к QR» и до PIN: попытки не тратятся.
  const readOnly = qrReadOnlyRefusal(employee, params.allowReadOnly === true);
  if (readOnly) return readOnly;
  const refusal = qrAccessRefusal(employee, params.requireQrAccess === true);
  if (refusal) return refusal;

  if (params.mode === "auth") {
    const session = await getServerSession(authOptions);
    if (!session) return { ok: false, status: 401, error: "Нужно войти в кабинет", errorCode: "equipmentFill.errors.loginRequired" };
    const actor = await db.user.findUnique({ where: { id: session.user.id }, select: { organizationId: true, role: true, permissionPreset: true } });
    const actorRefusal = qrAuthActorRefusal({
      actor,
      sessionUser: { id: session.user.id, isRoot: session.user.isRoot },
      organizationId: params.organizationId,
      employeeId: employee.id,
      allowReadOnly: params.allowReadOnly === true,
    });
    if (actorRefusal) return actorRefusal;
    return { ok: true, employee: { id: employee.id, name: employee.name, role: employee.role } };
  }

  // PIN спрашиваем всегда, когда он у сотрудника задан — и в публичном режиме:
  // один и тот же код на QR-формах, страницах объектов и общем планшете.
  const pinRequired = params.mode === "pin" || (params.mode === "public" && Boolean(employee.qrPinHash));
  if (pinRequired && !params.pinVerified) {
    if (!employee.qrPinHash) {
      return { ok: false, status: 403, error: "У сотрудника не задан PIN. Попросите руководителя задать его в карточке сотрудника.", errorCode: "equipmentFill.errors.noPinHelp" };
    }
    if (employee.qrPinLockedUntil && employee.qrPinLockedUntil.getTime() > Date.now()) {
      const minutes = Math.ceil((employee.qrPinLockedUntil.getTime() - Date.now()) / 60_000);
      return { ok: false, status: 423, error: `PIN заблокирован после ошибок. Попробуйте через ${minutes} мин.`, errorCode: "equipmentFill.errors.pinLocked", errorParams: { minutes } };
    }
    const pin = (params.pin ?? "").trim();
    const valid = /^\d{4,6}$/.test(pin) && (await bcrypt.compare(pin, employee.qrPinHash));
    if (!valid) {
      const failed = employee.qrPinFailedCount + 1;
      await db.user.update({
        where: { id: employee.id },
        data: {
          qrPinFailedCount: failed >= PIN_MAX_FAILURES ? 0 : failed,
          qrPinLockedUntil: failed >= PIN_MAX_FAILURES ? new Date(Date.now() + PIN_LOCK_MS) : null,
        },
      });
      return {
        ok: false,
        status: 401,
        error:
          failed >= PIN_MAX_FAILURES
            ? "Неверный PIN 5 раз — вход заблокирован на 15 минут."
            : `Неверный PIN. Осталось попыток: ${PIN_MAX_FAILURES - failed}.`, errorCode: failed >= PIN_MAX_FAILURES ? "equipmentFill.errors.pinLockedNow" : "equipmentFill.errors.pinWrong", errorParams: { attempts: PIN_MAX_FAILURES - failed },
      };
    }
    if (employee.qrPinFailedCount > 0 || employee.qrPinLockedUntil) {
      await db.user.update({ where: { id: employee.id }, data: { qrPinFailedCount: 0, qrPinLockedUntil: null } });
    }
  }
  return { ok: true, employee: { id: employee.id, name: employee.name, role: employee.role } };
}

/**
 * Режим `auth`: может ли вошедший записать от имени `employeeId`.
 *   • аккаунт другой организации — отказ;
 *   • вошедший только смотрит — отказ и за себя, и за другого, даже если в
 *     базе у него осталась руководящая роль;
 *   • за другого — руководство по роли и ROOT; галка «Разрешение менять
 *     настройки» больше не учитывается (свёрнута в «Администратора»).
 */
export function qrAuthActorRefusal(params: {
  actor: { organizationId: string; role: string | null; permissionPreset?: string | null } | null;
  sessionUser: { id: string; isRoot?: boolean | null };
  organizationId: string;
  employeeId: string;
  allowReadOnly?: boolean;
}): Extract<QrFillActorResult, { ok: false }> | null {
  const { actor, sessionUser } = params;
  if (!actor || actor.organizationId !== params.organizationId) {
    return { ok: false, status: 403, error: "Вы вошли под аккаунтом другой организации", errorCode: "equipmentFill.errors.otherOrganization" };
  }
  const readOnly = qrReadOnlyRefusal({ permissionPreset: actor.permissionPreset, isRoot: sessionUser.isRoot }, params.allowReadOnly === true);
  if (readOnly) return readOnly;
  if (sessionUser.id !== params.employeeId && !isManagementRole(actor.role) && sessionUser.isRoot !== true) {
    return { ok: false, status: 403, error: "Записать можно только от своего имени", errorCode: "equipmentFill.errors.ownNameOnly" };
  }
  return null;
}

/** Сотрудник сессии для страниц QR в режиме `auth` (null — сессии нет). */
export async function sessionEmployeeForQr(organizationId: string): Promise<
  | { ok: true; employee: { id: string; name: string; positionTitle: string | null; canPickOthers: boolean; qrAccess: boolean } }
  | { ok: false; reason: "no-session" | "other-org" }
> {
  const session = await getServerSession(authOptions);
  if (!session) return { ok: false, reason: "no-session" };
  const user = await db.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, name: true, positionTitle: true, role: true, organizationId: true, permissionPreset: true, qrAccess: true },
  });
  if (!user || user.organizationId !== organizationId) return { ok: false, reason: "other-org" };
  return { ok: true, employee: qrSessionEmployee(user, session.user.isRoot === true) };
}

/**
 * Что разрешено вошедшему на странице QR в режиме `auth`. Только смотрит
 * («Роль» наблюдатель или контроль-группа) — ни за другого, ни за себя:
 * `qrAccess: false` показывает готовый экран-объяснение вместо формы.
 * За другого — руководство по роли и ROOT, без галки настроек.
 */
export function qrSessionEmployee(
  user: { id: string; name: string; positionTitle: string | null; role: string | null; permissionPreset?: string | null; qrAccess: boolean },
  isRoot: boolean
): { id: string; name: string; positionTitle: string | null; canPickOthers: boolean; qrAccess: boolean } {
  const readOnly = isReadOnlyMember({ permissionPreset: user.permissionPreset, isRoot });
  return {
    id: user.id,
    name: user.name,
    positionTitle: user.positionTitle ?? null,
    canPickOthers: !readOnly && (isManagementRole(user.role) || isRoot),
    // «Доступ к QR» выключен — страница QR покажет объяснение вместо формы.
    qrAccess: !readOnly && user.qrAccess,
  };
}

/**
 * Автогенерация 4-значного ПИН: система выдаёт код, руководитель его не
 * придумывает. Отсеиваем тривиальные (одинаковые цифры, `1234`, `0000`),
 * чтобы результат гарантированно проходил `setEmployeeQrPin`.
 */
export function generateEmployeeQrPin(): string {
  return generateQrPin((max) => crypto.randomInt(0, max));
}

/** Установить/снять PIN. Возвращает ошибку валидации или null. */
export async function setEmployeeQrPin(userId: string, pin: string | null): Promise<string | null> {
  if (pin === null || pin === "") {
    await db.user.update({ where: { id: userId }, data: { qrPinHash: null, qrPinEncrypted: null, qrPinFailedCount: 0, qrPinLockedUntil: null } });
    return null;
  }
  const invalid = validateQrPin(pin);
  if (invalid) return invalid;
  const hash = await bcrypt.hash(pin, 10);
  const qrPinEncrypted = isIntegrationCryptoConfigured() ? encryptSecret(pin) : null;
  await db.user.update({ where: { id: userId }, data: { qrPinHash: hash, qrPinEncrypted, qrPinFailedCount: 0, qrPinLockedUntil: null } });
  return null;
}

/**
 * Установить PIN по уже посчитанному хэшу — одобренный запрос сотрудника
 * (`QrPinRequest`): сам PIN знает только сотрудник, руководитель одобряет.
 */
export async function setEmployeeQrPinHash(
  userId: string,
  params: { hash: string; encrypted: string | null }
): Promise<void> {
  await db.user.update({
    where: { id: userId },
    data: { qrPinHash: params.hash, qrPinEncrypted: params.encrypted, qrPinFailedCount: 0, qrPinLockedUntil: null },
  });
}

/** Показать PIN руководителю: null — не задан или задан до того, как код стали хранить для показа. */
export async function revealEmployeeQrPin(userId: string): Promise<string | null> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { qrPinHash: true, qrPinEncrypted: true } });
  if (!user?.qrPinHash || !user.qrPinEncrypted || !isIntegrationCryptoConfigured()) return null;
  try {
    return decryptSecret(user.qrPinEncrypted);
  } catch {
    return null;
  }
}
