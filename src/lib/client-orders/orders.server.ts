import type { PaymentOrder, Prisma } from "@prisma/client";

import { applyBalanceChange, DuplicateBalanceChangeError, InsufficientBalanceError } from "@/lib/balance/ledger";
import { TOPUP_TARIFF_KEY } from "@/lib/balance/topup-core";
import { db } from "@/lib/db";
import { SERVICE_TARIFF_KEY, readServiceLine } from "@/lib/invoices/service-line";

import {
  clientOrderKind,
  clientOrderStatus,
  isListedClientOrder,
  orderReleaseDedupeKey,
  orderSettleDedupeKey,
  orderSpendDedupeKey,
  pickOrdersToSettle,
  splitOrderPayment,
  type ClientOrderKind,
  type ClientOrderStatus,
  type OrderPaymentSplit,
} from "./core";

/**
 * Заказы с балансом — сервер (правила — `core.ts`).
 *
 *  • `placeOrderWithBalance` — оформление: одна транзакция «баланс → заказ →
 *    строка списания»; остаток — счётом (`pending`), иначе заказ сразу оплачен;
 *  • `cancelPendingOrder(s)` — отмена неоплаченного заказа с возвратом
 *    списанного (`order_release`);
 *  • `settlePendingOrdersFromBalance` — пополнение пришло другим путём:
 *    заказы «Ждёт оплаты» закрываются с баланса;
 *  • `loadClientOrders` — список для «Заказов» в кабинете и панели.
 */

type Tx = Prisma.TransactionClient;

type OrderData = Omit<
  Prisma.PaymentOrderUncheckedCreateInput,
  "amountRub" | "pointsSpent" | "status" | "paymentMethod" | "paidAt" | "organizationId" | "rawResult" | "invoiceDueAt"
>;

export type PlaceOrderInput = {
  organizationId: string;
  totalRub: number;
  /** Галочка «Списать с баланса». */
  useBalance: boolean;
  actorUserId: string | null;
  data: OrderData;
  /** Срок оплаты счёта на остаток. */
  invoiceDueAt: Date;
  /** Что заказано — в строке списания: «Оплата заказа №N с баланса: …». */
  title: string;
};

export type PlacedOrder = {
  order: PaymentOrder;
  split: OrderPaymentSplit;
  /** Заказ закрыт балансом целиком — счёта нет. */
  paid: boolean;
};

async function placeOnce(input: PlaceOrderInput): Promise<PlacedOrder> {
  return db.$transaction(async (tx) => {
    const org = await tx.organization.findUnique({ where: { id: input.organizationId }, select: { balanceRub: true } });
    if (!org) throw new Error(`Организация ${input.organizationId} не найдена`);
    const split = splitOrderPayment({ totalRub: input.totalRub, balanceRub: org.balanceRub, useBalance: input.useBalance });
    const paid = split.toInvoiceRub === 0;
    const now = new Date();
    const order = await tx.paymentOrder.create({
      data: {
        ...input.data,
        organizationId: input.organizationId,
        amountRub: split.toInvoiceRub,
        pointsSpent: split.fromBalanceRub,
        paymentMethod: paid ? "balance" : "invoice",
        status: paid ? "paid" : "pending",
        paidAt: paid ? now : null,
        invoiceDueAt: paid ? null : input.invoiceDueAt,
        rawResult: paid ? { paidBy: "balance", pointsSpent: split.fromBalanceRub } : undefined,
      },
    });
    if (split.fromBalanceRub > 0) {
      await applyBalanceChange(tx, {
        organizationId: input.organizationId,
        amount: -split.fromBalanceRub,
        kind: "order_spend",
        description: `Оплата заказа №${order.id} с баланса: ${input.title}`,
        dedupeKey: orderSpendDedupeKey(order.id),
        paymentOrderId: order.id,
        actorUserId: input.actorUserId,
      });
    }
    return { order, split, paid };
  });
}

/**
 * Оформить заказ: списать с баланса сколько можно (галочка), на остаток —
 * счёт. Баланс потратили между чтением и списанием — пересчитываем заново
 * (до трёх раз). Оплачен целиком — `completePaidOrder` после коммита:
 * подписка продлевается, по услуге — уведомление.
 */
export async function placeOrderWithBalance(input: PlaceOrderInput): Promise<PlacedOrder> {
  let placed: PlacedOrder | null = null;
  for (let attempt = 0; attempt < 3 && !placed; attempt += 1) {
    try {
      placed = await placeOnce(input);
    } catch (error) {
      if (!(error instanceof InsufficientBalanceError) || attempt === 2) throw error;
    }
  }
  if (!placed) throw new Error("Не удалось оформить заказ");
  console.info(
    `[orders] placed #${placed.order.id} org=${input.organizationId} total=${placed.split.totalRub} balance=${placed.split.fromBalanceRub} invoice=${placed.split.toInvoiceRub}`,
  );
  if (placed.paid) {
    const { completePaidOrder } = await import("@/lib/payment-fulfillment");
    await completePaidOrder(placed.order).catch((error) => console.error(`[orders] complete #${placed!.order.id} failed`, error));
  }
  return placed;
}

async function releaseSpent(tx: Tx, order: { id: number; pointsSpent: number; organizationId: string | null }, reason: string) {
  if (order.pointsSpent <= 0 || !order.organizationId) return;
  const dedupeKey = orderReleaseDedupeKey(order.id);
  const already = await tx.balanceTransaction.findUnique({ where: { dedupeKey }, select: { id: true } });
  if (already) return;
  await applyBalanceChange(tx, {
    organizationId: order.organizationId,
    amount: order.pointsSpent,
    kind: "order_release",
    description: `Возврат на баланс по заказу №${order.id}: ${reason}`,
    dedupeKey,
    paymentOrderId: order.id,
  });
}

/**
 * Отменить неоплаченный заказ (счёт аннулируется), списанное с баланса —
 * обратно. `organizationId` — отмена из кабинета: только свой заказ.
 * `true` — отменил этот вызов.
 */
export async function cancelPendingOrder(orderId: number, opts: { organizationId?: string; reason?: string } = {}): Promise<boolean> {
  const cancelled = await db.$transaction(async (tx) => {
    const claimed = await tx.paymentOrder.updateMany({
      where: {
        id: orderId,
        status: "pending",
        paymentMethod: "invoice",
        ...(opts.organizationId ? { organizationId: opts.organizationId } : {}),
      },
      data: { status: "cancelled" },
    });
    if (claimed.count === 0) return false;
    const order = await tx.paymentOrder.findUnique({ where: { id: orderId }, select: { id: true, pointsSpent: true, organizationId: true } });
    if (order) await releaseSpent(tx, order, opts.reason ?? "отменён");
    await tx.serviceRequest.updateMany({ where: { paymentOrderId: orderId, status: { not: "done" } }, data: { status: "cancelled" } });
    return true;
  });
  if (cancelled) {
    console.info(`[orders] cancelled #${orderId}`);
    // Оборудование ВИП: посылки и аренда по отменённому заказу не нужны.
    const requests = await db.serviceRequest.findMany({ where: { paymentOrderId: orderId }, select: { id: true } }).catch(() => []);
    if (requests.length > 0) {
      const { cancelShipmentsForRequest } = await import("@/lib/equipment-shipments.server");
      for (const request of requests) {
        await cancelShipmentsForRequest(request.id).catch((error) => console.error(`[orders] shipments for #${orderId}`, error));
        await db.equipmentRental
          .updateMany({ where: { serviceRequestId: request.id, status: "pending" }, data: { status: "ended", endedAt: new Date() } })
          .catch(() => undefined);
      }
    }
  }
  return cancelled;
}

/** Закрыть несколько неоплаченных счетов (новый счёт на подписку заменяет прежние). */
export async function cancelPendingOrders(where: Prisma.PaymentOrderWhereInput, reason: string): Promise<number> {
  const rows = await db.paymentOrder.findMany({
    where: { ...where, status: "pending", paymentMethod: "invoice" },
    select: { id: true },
  });
  let count = 0;
  for (const row of rows) {
    if (await cancelPendingOrder(row.id, { reason })) count += 1;
  }
  return count;
}

/**
 * Пополнение пришло (счёт на пополнение, касса, перевод, начисление):
 * заказы «Ждёт оплаты» этой организации закрываются с баланса — от старых
 * к новым, пока хватает. Остаток заказа списывается строкой
 * `order_settle:<id>`, заказ становится оплаченным (`amountRub = 0`, всё в
 * `pointsSpent`), счёт на остаток больше не нужен. Возвращает номера
 * оплаченных заказов. Best-effort: сбой не отменяет само пополнение.
 */
export async function settlePendingOrdersFromBalance(organizationId: string, actorUserId: string | null = null): Promise<number[]> {
  const [org, pending] = await Promise.all([
    db.organization.findUnique({ where: { id: organizationId }, select: { balanceRub: true } }),
    db.paymentOrder.findMany({
      where: {
        organizationId,
        status: "pending",
        paymentMethod: "invoice",
        heldAt: null,
        tariffKey: { not: TOPUP_TARIFF_KEY },
      },
      select: { id: true, amountRub: true, createdAt: true },
      take: 50,
    }),
  ]);
  if (!org || pending.length === 0 || org.balanceRub <= 0) return [];
  const picked = pickOrdersToSettle(
    pending.map((order) => ({ ...order, amountRub: Number(order.amountRub) })),
    org.balanceRub,
  );
  const settled: number[] = [];
  for (const candidate of picked) {
    const amount = Math.round(candidate.amountRub);
    try {
      await db.$transaction(async (tx) => {
        const claimed = await tx.paymentOrder.updateMany({
          where: { id: candidate.id, status: "pending", amountRub: candidate.amountRub },
          data: {
            status: "paid",
            paidAt: new Date(),
            amountRub: 0,
            pointsSpent: { increment: amount },
            rawResult: { paidBy: "balance", settledFromBalance: amount },
          },
        });
        if (claimed.count === 0) throw new DuplicateBalanceChangeError();
        await applyBalanceChange(tx, {
          organizationId,
          amount: -amount,
          kind: "order_spend",
          description: `Оплата заказа №${candidate.id} с баланса (остаток по счёту)`,
          dedupeKey: orderSettleDedupeKey(candidate.id),
          paymentOrderId: candidate.id,
          actorUserId,
        });
      });
      settled.push(candidate.id);
    } catch (error) {
      if (error instanceof InsufficientBalanceError || error instanceof DuplicateBalanceChangeError) continue;
      console.error(`[orders] settle #${candidate.id} from balance failed`, error);
    }
  }
  if (settled.length === 0) return settled;
  console.info(`[orders] settled from balance org=${organizationId} orders=${settled.join(",")}`);
  const { completePaidOrder } = await import("@/lib/payment-fulfillment");
  for (const id of settled) {
    const order = await db.paymentOrder.findUnique({ where: { id } });
    if (order) await completePaidOrder(order).catch((error) => console.error(`[orders] complete #${id} failed`, error));
  }
  return settled;
}

/** То же, но не роняет вызывающего (хук после пополнения). */
export function settlePendingOrdersQuietly(organizationId: string | null | undefined, actorUserId: string | null = null): Promise<void> {
  if (!organizationId) return Promise.resolve();
  return settlePendingOrdersFromBalance(organizationId, actorUserId)
    .then(() => undefined)
    .catch((error) => console.error(`[orders] settle after credit failed org=${organizationId}`, error));
}

/** Услуга выполнена (сотрудник). `false` — не оплаченная услуга или уже отмечена. */
export async function markServiceOrderDone(orderId: number): Promise<boolean> {
  const now = new Date();
  const updated = await db.paymentOrder.updateMany({
    where: { id: orderId, tariffKey: SERVICE_TARIFF_KEY, status: { in: ["paid", "completed"] }, fulfilledAt: null },
    data: { fulfilledAt: now },
  });
  if (updated.count === 0) return false;
  await db.serviceRequest.updateMany({ where: { paymentOrderId: orderId }, data: { status: "done" } });
  return true;
}

export type ClientOrderRow = {
  key: string;
  orderId: number | null;
  requestId: string | null;
  kind: ClientOrderKind;
  status: ClientOrderStatus;
  title: string;
  createdAt: Date;
  paidAt: Date | null;
  totalRub: number | null;
  fromBalanceRub: number;
  toInvoiceRub: number;
  /** По заказу выставлялся счёт (PDF доступен). */
  hasInvoice: boolean;
  organizationId: string | null;
  organizationName: string | null;
  createdByStaff: boolean;
  contact: string | null;
};

const ORDER_SELECT = {
  id: true,
  tariffKey: true,
  status: true,
  amountRub: true,
  pointsSpent: true,
  description: true,
  bundleConfig: true,
  paymentMethod: true,
  createdAt: true,
  paidAt: true,
  fulfilledAt: true,
  refundedAt: true,
  organizationId: true,
  createdByUserId: true,
} as const;

function orderTitle(order: { tariffKey: string; description: string; bundleConfig: unknown }): string {
  if (order.tariffKey === SERVICE_TARIFF_KEY) {
    const line = readServiceLine(order.bundleConfig);
    if (line) return line.qty === 1 ? line.title : `${line.title} × ${line.qty} ${line.unit}`;
  }
  return order.description.replace(/\s*\((счёт|оплата|заказ)[^)]*\)\s*$/u, "").trim() || order.description;
}

/**
 * «Заказы»: заказы подписки и услуг (без пополнений и брошенных попыток
 * кассы) плюс заявки из каталога, которым ещё не назначили цену.
 */
export async function loadClientOrders(filter: {
  organizationId?: string;
  kind?: ClientOrderKind | null;
  status?: ClientOrderStatus | null;
  orderId?: number | null;
  take?: number;
}): Promise<ClientOrderRow[]> {
  const take = filter.take ?? 200;
  const orderWhere: Prisma.PaymentOrderWhereInput = {
    ...(filter.organizationId ? { organizationId: filter.organizationId } : { organizationId: { not: null } }),
    tariffKey: filter.kind === "service" ? SERVICE_TARIFF_KEY : filter.kind === "subscription" ? { notIn: [SERVICE_TARIFF_KEY, TOPUP_TARIFF_KEY] } : { not: TOPUP_TARIFF_KEY },
    ...(filter.orderId ? { id: filter.orderId } : {}),
    OR: [{ paymentMethod: "invoice" }, { status: { in: ["paid", "completed"] } }],
  };
  const wantRequests = !filter.orderId && filter.kind !== "subscription" && (!filter.status || filter.status === "quote");
  const [orders, requests] = await Promise.all([
    filter.status === "quote"
      ? Promise.resolve([])
      : db.paymentOrder.findMany({ where: orderWhere, select: ORDER_SELECT, orderBy: { createdAt: "desc" }, take }),
    wantRequests
      ? db.serviceRequest.findMany({
          where: {
            paymentOrderId: null,
            status: { in: ["new", "in_progress"] },
            ...(filter.organizationId ? { organizationId: filter.organizationId } : { organizationId: { not: null } }),
          },
          orderBy: { createdAt: "desc" },
          take,
        })
      : Promise.resolve([]),
  ]);
  const orgIds = [...new Set([...orders.map((o) => o.organizationId), ...requests.map((r) => r.organizationId)].filter((id): id is string => Boolean(id)))];
  const orgs = orgIds.length > 0 ? await db.organization.findMany({ where: { id: { in: orgIds } }, select: { id: true, name: true } }) : [];
  const orgName = new Map(orgs.map((o) => [o.id, o.name]));

  const rows: ClientOrderRow[] = [];
  for (const order of orders) {
    if (!isListedClientOrder(order)) continue;
    const kind = clientOrderKind(order.tariffKey);
    if (!kind) continue;
    const toInvoiceRub = Number(order.amountRub);
    rows.push({
      key: `o:${order.id}`,
      orderId: order.id,
      requestId: null,
      kind,
      status: clientOrderStatus(order),
      title: orderTitle(order),
      createdAt: order.createdAt,
      paidAt: order.paidAt,
      totalRub: toInvoiceRub + order.pointsSpent,
      fromBalanceRub: order.pointsSpent,
      toInvoiceRub,
      // После автосписания остаток переехал в pointsSpent, но счёт был — PDF доступен.
      hasInvoice: order.paymentMethod === "invoice",
      organizationId: order.organizationId,
      organizationName: order.organizationId ? (orgName.get(order.organizationId) ?? null) : null,
      createdByStaff: Boolean(order.createdByUserId),
      contact: null,
    });
  }
  for (const request of requests) {
    rows.push({
      key: `r:${request.id}`,
      orderId: null,
      requestId: request.id,
      kind: "service",
      status: "quote",
      title: request.serviceTitle,
      createdAt: request.createdAt,
      paidAt: null,
      totalRub: null,
      fromBalanceRub: 0,
      toInvoiceRub: 0,
      hasInvoice: false,
      organizationId: request.organizationId,
      organizationName: request.organizationName ?? (request.organizationId ? (orgName.get(request.organizationId) ?? null) : null),
      createdByStaff: false,
      contact: [request.contactName, request.contactPhone].filter(Boolean).join(", ") || null,
    });
  }
  const filtered = filter.status ? rows.filter((row) => row.status === filter.status) : rows;
  return filtered.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, take);
}
