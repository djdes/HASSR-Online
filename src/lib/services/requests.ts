/**
 * Оформление заявки на платную услугу.
 *
 * Заявка и заказ — одно целое (заказы, 11.12.2026):
 *
 *  1. Цена фиксированная, заказывает руководитель из кабинета — сразу заказ
 *     (`PaymentOrder`, tariffKey "service"): галочка «Списать с баланса»
 *     (по умолчанию стоит) списывает сколько есть, на остаток — счёт; заявка
 *     связана с заказом (`paymentOrderId`).
 *  2. Цена «от» / «по запросу», заявка с сайта без авторизации или без прав —
 *     заявка без заказа («Ждёт расчёта»): цену назначит сотрудник кнопкой
 *     «Выставить», и дальше тот же путь.
 *
 * Админ в обоих случаях получает одно уведомление и видит один список.
 */

import { formatAdminAlert } from "@/lib/admin-alert-format";
import { db } from "@/lib/db";
import { createServiceInvoiceOrder } from "@/lib/invoices/service";
import {
  notifyPlatformAdmin,
  sendToPlatformAdminEmails,
} from "@/lib/platform-admin";
import { sendRawEmail } from "@/lib/email";
import { formatServicePrice, isInstantPayable, type PlatformServiceItem } from "./catalog";

export type ServiceRequestInput = {
  service: PlatformServiceItem;
  organizationId: string | null;
  organizationName: string | null;
  userId: string | null;
  /** Почта заказчика для счёта (вход в кабинет), если контактной нет. */
  userEmail?: string | null;
  contactName: string;
  contactPhone: string;
  contactEmail: string | null;
  comment: string | null;
  source: "app" | "site";
  /** Галочка «Списать с баланса»: проверку прав делаем здесь ещё раз. */
  payFromBalance: boolean;
  /** Прошёл ли заказчик проверку прав руководителя. */
  canSpend: boolean;
  /** Запрос клиента — место и время в уведомлении продажам. */
  request?: Request | null;
};

export type ServiceRequestResult = {
  id: string;
  /** Списано с баланса при оформлении. */
  paidRub: number;
  /** Заказ по заявке (фиксированная цена); null — заявка ждёт расчёта. */
  orderId: number | null;
  /** Остаток счётом; 0 — заказ оплачен балансом целиком. */
  toInvoiceRub: number;
  /** Почему заказа нет, хотя цена фиксированная (нет ИНН и т. п.). */
  orderError: string | null;
};

/** Заводит заявку и, если цена фиксированная и права есть, — заказ к ней. */
export async function createServiceRequest(
  input: ServiceRequestInput
): Promise<ServiceRequestResult> {
  const created = await db.serviceRequest.create({
    data: {
      serviceKey: input.service.key,
      serviceTitle: input.service.title,
      organizationId: input.organizationId,
      organizationName: input.organizationName,
      userId: input.userId,
      contactName: input.contactName,
      contactPhone: input.contactPhone,
      contactEmail: input.contactEmail,
      comment: input.comment,
      source: input.source,
      paidRub: 0,
    },
    select: { id: true },
  });

  let orderId: number | null = null;
  let paidRub = 0;
  let toInvoiceRub = 0;
  let orderError: string | null = null;
  if (isInstantPayable(input.service) && input.canSpend && input.organizationId) {
    const result = await createServiceInvoiceOrder({
      organizationId: input.organizationId,
      userId: input.userId,
      email: input.contactEmail || input.userEmail || "",
      line: { title: input.service.title, qty: 1, unit: "усл. ед.", priceRub: input.service.priceRub!, discountPercent: 0 },
      useBalance: input.payFromBalance,
      serviceRequestId: created.id,
    }).catch((error) => {
      console.error("[services] заказ по заявке не оформлен:", error);
      return { ok: false as const, status: 500, error: "Заказ не оформлен — свяжемся и выставим счёт" };
    });
    if (result.ok) {
      orderId = result.order.id;
      paidRub = result.order.pointsSpent;
      toInvoiceRub = Number(result.order.amountRub);
      if (paidRub > 0) await db.serviceRequest.update({ where: { id: created.id }, data: { paidRub } }).catch(() => undefined);
    } else {
      orderError = result.error;
    }
  }

  await notifyAdmin({ ...input, requestId: created.id, paidRub, orderId, toInvoiceRub });

  return { id: created.id, paidRub, orderId, toInvoiceRub, orderError };
}

/**
 * Уведомление владельцу: Telegram и почта.
 *
 * Отметки о доставке пишем в саму заявку — по ним в /root/service-requests
 * видно, что канал промолчал, а не только по console.error.
 * Ошибки отправки не роняют запрос: заявка уже в базе, и потерять её
 * из-за недоступного Telegram нельзя.
 */
async function notifyAdmin(
  input: ServiceRequestInput & { requestId: string; paidRub: number; orderId: number | null; toInvoiceRub: number }
): Promise<void> {
  const fmt = (value: number) => `${value.toLocaleString("ru-RU")} ₽`;
  const priceLine =
    input.orderId === null
      ? `Цена по прайсу: ${formatServicePrice(input.service)} — заказ ждёт расчёта (/root/orders)`
      : `Заказ №${input.orderId}: ${[input.paidRub > 0 ? `с баланса ${fmt(input.paidRub)}` : null, input.toInvoiceRub > 0 ? `счёт на ${fmt(input.toInvoiceRub)}` : null].filter(Boolean).join(", ")}`;

  const lines = [
    "🧾 Заявка на услугу",
    "",
    `Услуга: ${input.service.title}`,
    priceLine,
    `Организация: ${input.organizationName ?? "не указана (заявка с сайта)"}`,
    `Контакт: ${input.contactName}, ${input.contactPhone}`,
    input.contactEmail ? `Почта: ${input.contactEmail}` : null,
    input.comment ? `Комментарий: ${input.comment}` : null,
  ].filter(Boolean) as string[];

  const text = formatAdminAlert({
    icon: "🧾",
    title: "Заявка на услугу",
    fields: [
      ["🛠", "Услуга", escapeHtml(input.service.title)],
      ["💰", input.orderId === null ? "Цена по прайсу" : "Заказ", escapeHtml(priceLine.replace(/^(Цена по прайсу|Заказ): ?/, ""))],
      ["🏢", "Организация", escapeHtml(input.organizationName ?? "не указана (заявка с сайта)")],
      ["👤", "Контакт", escapeHtml(`${input.contactName}, ${input.contactPhone}`)],
      input.contactEmail ? ["✉️", "Почта", escapeHtml(input.contactEmail)] : null,
    ],
    note: input.comment ? `💬 Комментарий: ${escapeHtml(input.comment)}` : null,
  });

  const tgOk = await notifyPlatformAdmin(text, {
    kind: "service",
    dedupeKey: input.requestId,
    audience: "sales",
    // Своё письмо — ниже, всем администраторам.
    email: false,
    client: {
      request: input.request ?? null,
      organizationId: input.organizationId,
      userId: input.userId,
      email: input.contactEmail,
      phone: input.contactPhone,
    },
  }).catch(() => false);

  let emailOk = false;
  {
    const html = `<h2>Заявка на услугу</h2><p>${lines
      .slice(2)
      .map((line) => escapeHtml(line))
      .join("<br>")}</p>`;
    emailOk = await sendToPlatformAdminEmails((to) =>
      sendRawEmail(to, `Заявка на услугу: ${input.service.title}`, html),
      "sales"
    ).catch(() => false);
  }

  await db.serviceRequest
    .update({
      where: { id: input.requestId },
      data: {
        adminTgNotifiedAt: tgOk ? new Date() : null,
        adminEmailedAt: emailOk ? new Date() : null,
      },
    })
    .catch((error) => {
      console.error("[services] не удалось отметить доставку заявки:", error);
    });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
